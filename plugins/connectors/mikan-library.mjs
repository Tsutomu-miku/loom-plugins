import { ConnectorError } from "./client.mjs";
import { feeds, selectEpisodes } from "./mikan.mjs";

const maxShows = 24;
const maxBatch = 10;
const path = "/api/v1/plugin/CloudAutoSearch/";
const initial = () => ({ shows: {}, blocked: [], rule: { enabled: false, minScore: 8, minVotes: 100 } });
const summary = ({ done, ...sub }) => ({ ...sub, submitted: Object.keys(done).length });
const choice = ({ episode, language, group, title, ready }) => ({ episode, language, group, title, ready });
const problem = (code) => {
  throw new ConnectorError(code);
};

export function mikanLibrary(ctx, clock, feed = feeds()) {
  const busy = new Set();
  return async function execute(action, entry, input, signal, dryRun = false) {
    const key = "mikan:" + entry.record.id;
    const now = clock();
    const state = structuredClone(ctx.kv.get(key) ?? initial());
    const save = () => {
      signal.throwIfAborted();
      if (!dryRun) ctx.kv.set(key, state);
    };
    const rule = { ...state.rule, ...input };
    const id = input.mikanId;
    const ranked = () => feed.ranked(rule, now, signal);
    const list = () => Object.values(state.shows);
    if (action === "mikan_search") return { shows: await feed.search(input.keyword, signal) };
    if (action === "mikan_ranking")
      return { minScore: rule.minScore, minVotes: rule.minVotes, shows: await ranked() };
    if (action === "mikan_list")
      return {
        subscriptions: list().map(summary),
        rule: state.rule,
        excluded: state.blocked,
        pending: state.batch?.items.map(({ id, episode }) => ({ id, episode })) ?? [],
        lastSync: state.lastSync,
      };
    if (action === "mikan_preview") {
      const item = await feed.detail(id, signal);
      const candidates = selectEpisodes(await feed.releases(id, signal), { id, since: 0 }, now);
      return { show: item, episodes: candidates.slice(-30).map(choice), waitHours: 6 };
    }
    if (busy.has(key)) problem("mikan_busy");
    busy.add(key);
    try {
      if (action === "mikan_rule") {
        state.rule = { enabled: input.enabled, minScore: rule.minScore, minVotes: rule.minVotes };
        save();
        return { rule: state.rule };
      }
      if (action === "mikan_unsubscribe") {
        if (!state.shows[id]) problem("mikan_not_subscribed");
        delete state.shows[id];
        state.blocked = [...new Set([...state.blocked, id])];
        save();
        return { id, subscribed: false };
      }
      if (action === "mikan_subscribe") {
        if (!state.shows[id]) {
          if (list().length >= maxShows) problem("mikan_subscription_limit");
          const show = await feed.detail(id, signal);
          state.shows[id] = {
            ...show,
            since: now,
            fromEpisode: input.fromEpisode,
            source: "manual",
            done: {},
          };
          state.blocked = state.blocked.filter((x) => x !== id);
          save();
        }
        return { subscription: summary(state.shows[id]) };
      }
      if (action !== "mikan_sync") problem("invalid_action");
      if (!list().length && !state.rule.enabled && !state.batch) return { idle: true };
      const result = { added: [], submitted: 0, duplicates: 0, failures: [], queued: [], waiting: 0 };
      const request = async (name, json) => {
        const { body } = await entry.driver.request(path + name, {
          signal,
          ...(json && { method: "POST", json }),
          timeoutMs: 10000,
        });
        if (!body?.success || !body.data) problem("mikan_mp_unavailable");
        return body.data;
      };
      // MP's manual endpoint only acknowledges queueing. Match the job and
      // positions before marking episodes done. Never substitute a second group
      // for an ambiguous submission: retry the same hash with MP dedup enabled.
      let retry = [];
      if (state.batch) {
        const job = await request("manual_status");
        if (job.status === "running") return { pending: true };
        for (const [idx, item] of state.batch.items.entries()) {
          const sub = state.shows[item.id];
          if (!sub || sub.since !== item.since) continue;
          const row = state.batch.jobId && state.batch.jobId === job.id ? job.results?.[idx] : undefined;
          if (row?.index === idx + 1 && ["success", "duplicated"].includes(row.status)) {
            sub.done[item.episode] = item.release;
            if (row.status === "success") result.submitted++;
            else result.duplicates++;
          } else {
            result.failures.push({
              id: item.id,
              episode: item.episode,
              reason: row?.status === "failed" ? "mp_failed" : "unknown_receipt",
            });
            retry.push(item);
          }
        }
        state.batch = retry.length ? { items: retry } : null;
        save();
      }
      if (state.rule.enabled && (!state.rankedAt || now - state.rankedAt >= 6 * 3600000)) {
        try {
          const candidates = await ranked();
          for (const item of candidates) {
            if (state.shows[item.id] || state.blocked.includes(item.id)) continue;
            if (list().length >= maxShows) {
              result.failures.push({ reason: "subscription_limit" });
              break;
            }
            state.shows[item.id] = { ...item, source: "bangumi", since: now, done: {} };
            result.added.push(item.title);
          }
          state.rankedAt = now;
          save();
        } catch {
          result.failures.push({ reason: "ranking_unavailable" });
        }
      }
      const items = [...retry];
      for (const sub of list()) {
        signal.throwIfAborted();
        if (items.length >= maxBatch) break;
        try {
          const rows = await feed.releases(sub.id, signal);
          for (const item of selectEpisodes(rows, sub, now)) {
            if (items.length >= maxBatch) break;
            if (!item.ready) {
              result.waiting++;
              continue;
            }
            if (items.some((x) => x.id === sub.id && x.episode === item.episode)) continue;
            items.push({
              id: sub.id,
              since: sub.since,
              episode: item.episode,
              release: item.release,
              hash: item.hash,
              language: item.language,
              group: item.group,
            });
          }
        } catch {
          result.failures.push({ id: sub.id, reason: "release_feed_unavailable" });
        }
      }
      result.queued = items.map(({ id, episode, language, group }) => ({ id, episode, language, group }));
      if (items.length && !dryRun) {
        const status = await request("status");
        if (status.login_status?.state !== "valid") problem("mikan_115_login_required");
        if (status.running || status.manual_job?.status === "running") problem("mikan_mp_busy");
        state.batch = { items };
        save();
        const job = await request("manual_submit", {
          force: false,
          links: items.map((x) => "magnet:?xt=urn:btih:" + x.hash).join("\n"),
        });
        if (!job.id) problem("mikan_unknown_receipt");
        state.batch.jobId = job.id;
      }
      state.lastSync = { at: now, ...result };
      save();
      return result;
    } finally {
      busy.delete(key);
    }
  };
}
