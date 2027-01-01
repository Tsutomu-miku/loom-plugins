import { openStore, choose, normalize } from "./store.mjs";
import { ensure, idOK, mik, bgm, label, published } from "./mikan.mjs";
import { network } from "./network.mjs";
import { sameGroups } from "./delivery.mjs";
import { syncService } from "./sync.mjs";

const hour = 3600000;
const seasons = ["winter", "spring", "summer", "autumn"];
export function current(now = Date.now()) {
  const date = new Date(now + 8 * hour);
  return { year: date.getUTCFullYear(), season: seasons[Math.floor(date.getUTCMonth() / 3)] };
}
function basic(m) {
  ensure(idOK(m.id) && label(m.title));
  return {
    id: m.id,
    title: label(m.title),
    original: label(m.titleOriginal),
    day: label(m.dayOfWeek),
    type: label(m.type),
    date: m.startDate?.slice(0, 10),
    updated: m.updatedAt,
    cover: m.coverUrl,
    seasons: m.seasons,
  };
}
const defaults = {
  preferredGroups: [],
  blockedGroups: [],
  resolution: "1080p",
  enabled: false,
  minScore: 8,
  minVotes: 100,
  excludeTypes: [],
  excludeTags: [],
  wait: 6,
};
function checkWait(value) {
  ensure(Number.isInteger(value) && value >= 0 && value <= 72, "等待时间应为 0 至 72 小时");
}
function validate(rule) {
  checkWait(rule.wait);
  ensure(["1080p", "2160p"].includes(rule.resolution), "请选择清晰度");
  for (const ids of [rule.preferredGroups, rule.blockedGroups])
    ensure(
      Array.isArray(ids) && ids.length <= 200 && ids.every(idOK) && new Set(ids).size === ids.length,
      "字幕组列表无效",
    );
  ensure(!rule.preferredGroups.some((id) => rule.blockedGroups.includes(id)), "不能同时优先并屏蔽同一字幕组");
  ensure(
    typeof rule.enabled === "boolean" &&
      Number.isFinite(rule.minScore) &&
      rule.minScore >= 0 &&
      rule.minScore <= 10 &&
      Number.isInteger(rule.minVotes) &&
      rule.minVotes >= 0,
    "评分或人数无效",
  );
  for (const list of [rule.excludeTypes, rule.excludeTags])
    ensure(
      Array.isArray(list) && list.length <= 80 && list.every((s) => label(s) && s === label(s)),
      "请检查排除条件",
    );
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, rule[k]]));
}

export function library(ctx, signal, request) {
  const store = openStore(ctx.dataDir),
    net = network(ctx, signal, request),
    pending = new Map();
  const rules = () => ({ ...defaults, ...store.get("rules") });
  let progress = { completed: 0, total: 0, failed: 0 };
  async function groupCoverage(input) {
    const { items } = await season(input);
    return store.coverage(items.map((x) => x.id));
  }
  function preference({ id, mode }) {
    ensure(idOK(id) && ["prefer", "block", "reset"].includes(mode), "字幕组偏好无效");
    const r = rules();
    r.blockedGroups = r.blockedGroups.filter((v) => v !== id);
    r.preferredGroups = r.preferredGroups.filter((v) => v !== id);
    if (mode === "prefer") r.preferredGroups.unshift(id);
    if (mode === "block") r.blockedGroups.push(id);
    return configure(r);
  }
  function once(key, fn) {
    if (!pending.has(key))
      pending.set(
        key,
        Promise.resolve()
          .then(fn)
          .finally(() => pending.delete(key)),
      );
    return pending.get(key);
  }
  async function cached(key, ttl, fn, stale = false, index) {
    if (Date.now() - store.stamp(key) < ttl) return store.get(key);
    return once(key, async () => {
      try {
        const value = await fn();
        signal.throwIfAborted();
        store.atomic(() => {
          index?.(value);
          store.set(key, value);
        });
        return value;
      } catch (e) {
        const saved = store.get(key);
        if (stale && saved) return saved;
        throw e;
      }
    });
  }
  function summary(v) {
    const info = store.get("info:" + v.id),
      meta = store.get("meta:" + v.id);
    return {
      ...v,
      following: !!store.sub(v.id),
      score: meta?.score,
      votes: meta?.votes,
      subject: info?.subject,
      groups: info?.groups,
      cn: store.get("cn:" + v.id),
    };
  }
  async function season({ year = current().year, season = current().season } = {}) {
    ensure(Number.isInteger(year) && year >= 1990 && year <= 2100 && seasons.includes(season), "季度无效");
    const key = "season:" + year + season;
    const data = await cached(
      key,
      hour,
      async () => {
        const items = (await net.pages(mik + "bangumi?year=" + year + "&season=" + season)).map(basic);
        return items;
      },
      true,
      (items) => {
        for (const item of items) store.set("base:" + item.id, item);
      },
    );
    return { year, season, items: data.map(summary), asOf: store.stamp(key) };
  }
  async function search({ keyword }) {
    ensure(label(keyword), "请输入番名");
    const q = label(keyword);
    const result = new Map(
      (await season()).items
        .filter((x) => [x.title, x.original].some((s) => s.toLowerCase().includes(q.toLowerCase())))
        .map((x) => [x.id, x]),
    );
    const page = await net.json(mik + "search?q=" + encodeURIComponent(q) + "&pageSize=100");
    store.atomic(() => {
      for (const row of page.items)
        if (idOK(row.bangumiId) && !result.has(row.bangumiId)) {
          const id = row.bangumiId;
          const base = store.get("base:" + id) ?? { id, title: label(row.bangumiTitle) };
          if (base.title) {
            store.set("base:" + id, base);
            result.set(id, summary(base));
          }
        }
    });
    return { items: [...result.values()] };
  }
  async function info(id) {
    ensure(idOK(id), "请选择番剧");
    return cached(
      "info:" + id,
      hour,
      async () => {
        const m = await net.json(mik + "bangumi/" + id);
        ensure(m.id === id);
        const subject = Number(
          /^https?:\/\/(?:bgm\.tv|bangumi\.tv|chii\.in)\/subject\/(\d+)\/?$/.exec(m.bangumiUrl)?.[1],
        );
        const base = basic(m);
        return {
          ...base,
          subject: idOK(subject) ? subject : null,
          groups: (m.subtitleGroups ?? [])
            .filter((g) => idOK(g.id))
            .map((g) => ({ id: g.id, name: label(g.name), count: g.episodeCount })),
          description: m.description?.slice(0, 4000),
          total: m.totalEpisode,
        };
      },
      true,
      ({ id, title, original, day, type, date, updated, cover, seasons }) =>
        store.set("base:" + id, { id, title, original, day, type, date, updated, cover, seasons }),
    );
  }
  async function metadata(item) {
    if (!item.subject) return {};
    return cached(
      "meta:" + item.id,
      6 * hour,
      async () => {
        const url = bgm + "subjects/" + item.subject;
        const m = await net.json(url);
        ensure(m.id === item.subject && m.type === 2);
        const relations = await net.json(url + "/subjects").catch(() => []);
        return {
          subject: m.id,
          score: m.rating?.score,
          votes: m.rating?.total,
          rank: m.rating?.rank,
          tags: (m.tags ?? []).map((x) => label(x.name)),
          summary: m.summary?.slice(0, 4000),
          relations: relations
            .filter((r) => idOK(r.id))
            .map((r) => ({ id: r.id, title: label(r.name_cn || r.name), relation: label(r.relation) })),
        };
      },
      true,
    );
  }
  async function releases(id, stamp) {
    const key = "stream:" + id;
    if (Date.now() - store.stamp(key) < hour / 2) return stamp ? undefined : store.rows(id);
    if (stamp && store.get("updated:" + id) === stamp && Date.now() - store.stamp(key) < 24 * hour) return;
    return once(key, async () => {
      const raw = await net.pages(mik + "bangumi/" + id + "/episodes");
      const rows = [...new Map(raw.map((r) => [r.id, normalize(r, id)])).values()];
      signal.throwIfAborted();
      store.atomic(() => {
        store.update(id, rows);
        store.set("cn:" + id, [
          ...new Set(rows.filter((x) => x.rank && idOK(x.subtitleGroupId)).map((x) => x.subtitleGroupId)),
        ]);
        store.set(key, rows.length);
        store.set("updated:" + id, stamp ?? null);
      });
      return rows;
    });
  }
  function decide(id, rows = store.rows(id)) {
    const sub = store.sub(id) ?? { id };
    const picks = choose(rows, { ...rules(), ...sub, wait: sub.wait ?? rules().wait }, Date.now(), sub.locks);
    store.record(id, picks);
    return picks;
  }
  async function detail({ id }) {
    const data = await info(id);
    const [meta, rows] = await Promise.all([metadata(data).catch(() => ({})), releases(id)]);
    return { ...data, ...meta, sub: store.sub(id), rows, picks: decide(id, rows) };
  }
  async function waitForDelivery(id, timeout = 4500) {
    const task = pending.get("deliver:" + id);
    if (task) {
      let timer;
      try {
        await Promise.race([
          task,
          new Promise((resolve) => {
            timer = setTimeout(resolve, timeout);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    return store.sub(id);
  }
  async function subscribe(input, auto = false) {
    const saved = commit(input, auto ? "auto" : "local");
    if (!saved || auto) return saved;
    return waitForDelivery(saved.id);
  }
  function retry({ id }) {
    ensure(idOK(id), "请选择番剧");
    return sync.exclusive(async () => {
      const sub = store.sub(id);
      ensure(sub, "番剧已退订");
      decide(id);
      const next = sync.delivery.start(sub);
      return sync.delivery.publish(next);
    });
  }
  // Panel writes persist their intent before any remote I/O. Serialize remote
  // writes with account operations and resume unfinished jobs on the next tick.
  function guard(id) {
    ensure(idOK(id), "请选择番剧");
    sync.assertWritable();
    ensure(!pending.has("deliver:" + id), "这部番正在同步");
  }
  function enqueue(id) {
    void once("deliver:" + id, () =>
      sync.exclusive(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        signal.throwIfAborted();
        const sub = store.sub(id);
        if (!sub) return sync.delivery.remove(id);
        if (!sync.delivery.pending(sub)) return;
        if (sub.delivery.state === "checking") return sync.delivery.publish(sub);
        try {
          const item = await info(id);
          sub.title = item.title;
          const rows = await releases(id);
          decide(id, rows);
        } catch {
          if (!signal.aborted)
            store.follow({
              ...sub,
              delivery: { ...sub.delivery, state: "retry", message: "发布记录获取失败，将自动重试" },
            });
          return;
        }
        await sync.delivery.publish(sub);
      }, true),
    ).catch(() => {});
  }
  function commit(input, source = "local") {
    const { id } = input;
    if (source === "local" || source === "auto") guard(id);
    else ensure(idOK(id));
    const old = store.sub(id),
      base = store.get("base:" + id);
    if (source === "auto" && (old || store.blocked().some((x) => x.id === id) || !rules().enabled)) return;
    const infoGroups = store.get("info:" + id)?.groups;
    const groups = input.groups === undefined ? (old?.groups ?? []) : input.groups;
    ensure(
      Array.isArray(groups) &&
        groups.every((g) => idOK(g) && (!infoGroups || infoGroups.some((x) => x.id === g))),
      "请先核对字幕组",
    );
    const wait = input.wait === undefined ? old?.wait : input.wait;
    if (wait != null) checkWait(wait);
    const sub = {
      ...old,
      id,
      title: base?.title ?? old?.title ?? "正在获取番名",
      groups: [...new Set(groups)],
      wait,
      locks: old?.locks ?? {},
      since: old?.since ?? Date.now(),
      source: old?.source ?? (source === "import" || source === "auto" ? "Bangumi" : "Loom"),
    };
    if (source === "pull") {
      store.atomic(() => {
        sync.delivery.confirmed(sub, sub.groups);
        decide(id);
      });
      return store.sub(id);
    }
    const changed = old && !sameGroups(groups, old.groups);
    if (changed) delete sub.languages;
    if (!old || changed || old.delivery?.state === "manual") {
      const previous =
        changed &&
        (old.delivery?.state === "verified" && sync.delivery.bound(id)
          ? old.delivery.groups
          : !old.delivery && old.groups.length
            ? old.groups
            : null);
      sync.delivery.start(sub, previous);
    } else if (old.wait !== sub.wait)
      store.atomic(() => {
        store.follow(sub);
        decide(id);
      });
    const saved = store.sub(id);
    if (sync.delivery.pending(saved)) enqueue(id);
    return saved;
  }
  function retryPanel({ id }) {
    guard(id);
    const sub = store.sub(id);
    if (!sub) {
      const job = store.get("remove:" + id);
      ensure(
        job && ["retry", "checking"].includes(job.state) && sync.delivery.bound(id),
        "请到账号与同步核对退订差异",
      );
      const delivery = { ...job, state: "syncing", message: "正在重新核对退订" };
      store.set("remove:" + id, delivery);
      enqueue(id);
      return { id, blocked: true, delivery };
    }
    const previous = sync.delivery.bound(id) ? sub.delivery?.previous : undefined;
    const saved = sync.delivery.start(sub, previous);
    enqueue(id);
    return saved;
  }
  function unsubscribe({ id }) {
    guard(id);
    const old = store.sub(id);
    ensure(old, "这部番不在追番清单");
    const result = sync.delivery.drop(old);
    if (result.delivery.state === "syncing") enqueue(id);
    return result;
  }
  function unblock({ id }) {
    guard(id);
    ensure(!sync.delivery.pending({ delivery: store.get("remove:" + id) }), "退订尚未核实，请先核对差异");
    store.unblock(id);
    return { id };
  }
  function lock({ id, episode, releaseId }, background = false) {
    guard(id);
    const sub = store.sub(id);
    const rows = store.rows(id);
    const pick =
      sub &&
      choose(rows, { ...rules(), ...sub, wait: sub.wait ?? rules().wait }, Date.now(), sub.locks).find(
        (x) => x.episode === episode,
      );
    ensure(sub && (pick?.release || releaseId !== undefined), "请先追番并选择有中文字幕的集数");
    if (releaseId !== undefined) {
      const row = rows.find((x) => x.id === releaseId);
      ensure(
        row && row.episode === episode && row.rank && row.magnet && published(row.publishedAt) <= Date.now(),
        "请选择本集有效的中文字幕版本",
      );
    }
    sub.locks[episode] = releaseId ?? pick.release;
    let picks;
    store.atomic(() => {
      store.follow(sub);
      picks = decide(id, rows);
    });
    if (background && sync.delivery.pending(sub)) {
      enqueue(id);
      return picks;
    }
    if (sync.delivery.pending(sub)) return sync.exclusive(() => sync.delivery.publish(sub)).then(() => picks);
    return picks;
  }
  function following() {
    const counts = store.counts(),
      latest = store.latest();
    return {
      items: store.subs().map(({ id, title, groups, since, source, delivery }) => {
        const { cover, updated, seasons, day } = store.get("base:" + id) ?? {};
        const names = store.get("info:" + id)?.groups ?? [];
        const { episode, language, status, due, groupId, group, time, locked } = latest.get(id) ?? {};
        const ids = delivery?.groups?.length
          ? delivery.groups
          : groups.length
            ? groups
            : groupId
              ? [groupId]
              : [];
        const groupNames = ids.map(
          (g) => names.find((x) => x.id === g)?.name || (g === groupId && group) || "未知字幕组",
        );
        return {
          id,
          title,
          cover,
          updated: updated ?? (time ? new Date(time).toISOString() : null),
          day,
          seasons,
          groups,
          since,
          source,
          delivery,
          groupNames,
          latest: { episode, language, status, due, locked },
          ...counts.get(id),
        };
      }),
      blocked: store.blocked(),
    };
  }
  function listing() {
    return {
      items: store
        .subs()
        .map((x) => ({ ...summary(store.get("base:" + x.id) ?? x), ...x, picks: store.picks(x.id) })),
      blocked: store.blocked(),
    };
  }
  async function preview(input = {}) {
    const rule = validate({ ...rules(), ...input });
    const { items, asOf } = await season();
    const blocked = new Set(store.blocked().map((x) => x.id));
    const matches = [],
      today = new Date(Date.now() + 8 * hour).toISOString().slice(0, 10);
    let unchecked = 0;
    for (const x of items) {
      if (
        !x.date ||
        x.date > today ||
        (x.date < new Date(Date.now() + 8 * hour - 90 * 24 * hour).toISOString().slice(0, 10) &&
          !(
            x.seasons?.some(
              (v) => v.year === current().year && v.season === "冬春夏秋"[seasons.indexOf(current().season)],
            ) &&
            published(x.updated) >= Date.now() - 30 * 24 * hour &&
            published(x.updated) <= Date.now()
          )) ||
        !x.updated ||
        x.following ||
        blocked.has(x.id) ||
        rule.excludeTypes.includes(x.type)
      )
        continue;
      if (x.cn) x.cn = x.cn.filter((id) => !rule.blockedGroups.includes(id));
      const meta = store.get("meta:" + x.id);
      if (
        x.cn === undefined ||
        (x.cn.length &&
          (!meta || meta.subject !== x.subject || Date.now() - store.stamp("meta:" + x.id) > 12 * hour))
      ) {
        unchecked++;
        continue;
      }
      if (
        x.cn.length &&
        meta.score >= rule.minScore &&
        meta.votes >= rule.minVotes &&
        !meta.tags.some((t) => rule.excludeTags.includes(t))
      )
        matches.push(x);
    }
    return { rule, matches, unchecked, asOf };
  }
  async function index({ auto = false } = {}) {
    return once("index", async () => {
      progress = { completed: 0, total: 0, failed: 0 };
      const { items } = await season();
      progress.total = items.filter((x) => x.updated).length;
      const failed = [];
      for (const x of items
        .filter((x) => x.updated)
        .sort((a, b) => published(b.updated) - published(a.updated))) {
        signal.throwIfAborted();
        try {
          const d = await info(x.id);
          if (d.subject) await metadata(d).catch(() => failed.push(x.id));
          await releases(x.id, x.updated);
        } catch {
          failed.push(x.id);
        } finally {
          progress.completed++;
          progress.failed = failed.length;
        }
      }
      if (auto && rules().enabled) {
        const result = await preview();
        if (Date.now() - result.asOf < 2 * hour)
          for (const x of result.matches) {
            if (!failed.includes(x.id) && rules().enabled) await subscribe({ id: x.id }, true);
          }
      }
      return { failed };
    });
  }
  function configure(input) {
    const old = rules();
    const value = validate({ ...old, ...input });
    const preferencesChanged = ["preferredGroups", "blockedGroups"].some(
      (k) => JSON.stringify(old[k]) !== JSON.stringify(value[k]),
    );
    store.atomic(() => {
      store.set("rules", value);
      for (const sub of store.subs()) {
        if (
          old.resolution !== value.resolution ||
          (old.wait !== value.wait && sub.wait == null) ||
          (!sub.groups.length && preferencesChanged)
        )
          decide(sub.id);
      }
    });
    return value;
  }
  const sync = syncService({ ctx, store, net, info, search, subscribe: commit, waitForDelivery });
  async function tick() {
    await once("tick", async () => {
      for (const row of store.blocked())
        if (sync.delivery.pending(row))
          await once("deliver:" + row.id, () => sync.exclusive(() => sync.delivery.remove(row.id), true));
      const queue = store
        .subs()
        .sort((a, b) => Number(sync.delivery.pending(b)) - Number(sync.delivery.pending(a)));
      for (const sub of queue) {
        signal.throwIfAborted();
        try {
          await releases(sub.id);
          decide(sub.id);
        } catch {
          decide(sub.id);
        }
        const latest = store.sub(sub.id);
        if (latest && !pending.has("deliver:" + sub.id))
          await sync
            .exclusive(async () => {
              const current = store.sub(sub.id);
              if (!current) return;
              if (sync.delivery.pending(current)) {
                if (current.delivery.state !== "checking")
                  current.title = (store.get("info:" + current.id) ?? (await info(current.id))).title;
                await sync.delivery.publish(current);
              } else if (
                !current.groups.length &&
                current.delivery?.state === "verified" &&
                sync.delivery.bound(current.id)
              ) {
                const groups = sync.delivery.target(current);
                if (!sameGroups(current.delivery.groups, groups)) {
                  const upgrade = sync.delivery.start(current, current.delivery.groups, groups);
                  await sync.delivery.publish(upgrade);
                }
              }
            })
            .catch(() => {});
      }
      if (rules().enabled) {
        await index({ auto: true });
        await Promise.allSettled(
          [...pending].filter(([k]) => k.startsWith("deliver:")).map(([, task]) => task),
        );
      }
      await sync.check();
    });
  }
  const status = () => ({
    ...sync.status(),
    rule: rules(),
    subs: store.subs().length,
    indexing: pending.has("index"),
    progress: { ...progress },
  });
  return {
    season,
    search,
    info,
    detail,
    subscribe,
    unsubscribe,
    retry,
    retryPanel,
    listing,
    following,
    waitForDelivery,
    groupCoverage,
    preference,
    panel: commit,
    unblock,
    lock,
    configure,
    preview,
    index,
    tick,
    status,
    sync,
    poster: (id) => once("cover:" + id, () => net.poster(id, store.get("base:" + id)?.cover)),
    close: async () => {
      await Promise.allSettled([...pending.values()]);
      store.close();
    },
  };
}
