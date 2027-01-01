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
const defaults = { enabled: false, minScore: 8, minVotes: 100, excludeTypes: [], excludeTags: [], wait: 6 };
function checkWait(value) {
  ensure(Number.isInteger(value) && value >= 0 && value <= 72, "等待时间应为 0 至 72 小时");
}
function validate(rule) {
  checkWait(rule.wait);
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
  const rules = () => store.get("rules") ?? defaults;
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
  async function cached(key, ttl, fn, stale = false) {
    if (Date.now() - store.stamp(key) < ttl) return store.get(key);
    return once(key, async () => {
      try {
        const value = await fn();
        signal.throwIfAborted();
        store.set(key, value);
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
        for (const item of items) store.set("base:" + item.id, item);
        return items;
      },
      true,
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
    for (const row of page.items)
      if (idOK(row.bangumiId) && !result.has(row.bangumiId)) {
        const id = row.bangumiId;
        result.set(id, summary(store.get("base:" + id) ?? { id, title: label(row.bangumiTitle) }));
      }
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
        store.set("base:" + id, base);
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
      store.update(id, rows);
      store.set("cn:" + id, [
        ...new Set(rows.filter((x) => x.rank && idOK(x.subtitleGroupId)).map((x) => x.subtitleGroupId)),
      ]);
      store.set(key, rows.length);
      store.set("updated:" + id, stamp ?? null);
      return rows;
    });
  }
  function decide(id, rows = store.rows(id)) {
    const sub = store.sub(id) ?? { id };
    const picks = choose(rows, { ...sub, wait: sub.wait ?? rules().wait }, Date.now(), sub.locks);
    store.record(id, picks);
    return picks;
  }
  async function detail({ id }) {
    const data = await info(id);
    const [meta, rows] = await Promise.all([metadata(data).catch(() => ({})), releases(id)]);
    return { ...data, ...meta, sub: store.sub(id), rows, picks: decide(id, rows) };
  }
  async function follow({ id, groups, wait }, source) {
    const auto = source === "auto";
    ensure(idOK(id), "请选择番剧");
    const old = store.sub(id);
    if (groups === undefined) groups = old?.groups ?? [];
    if (wait === undefined) wait = old?.wait;
    const item = await info(id);
    if (wait != null) checkWait(wait);
    ensure(
      Array.isArray(groups) && groups.every((g) => item.groups.some((x) => x.id === g)),
      "字幕组不属于这部番",
    );
    const rows = await releases(id);
    if (auto && (store.sub(id) || store.blocked().some((x) => x.id === id) || !rules().enabled)) return;
    const sub = {
      ...old,
      id,
      title: item.title,
      groups: [...new Set(groups)],
      wait,
      locks: old?.locks ?? {},
      since: old?.since ?? Date.now(),
      source: old?.source ?? (auto || source === "import" ? "Bangumi" : "Loom"),
    };

    const { delivery } = sync;
    if (source === "pull") {
      delivery.confirmed(sub, sub.groups);
      decide(id, rows);
      return store.sub(id);
    }
    const changed = old && !sameGroups(sub.groups, old.groups);
    if (changed) delete sub.languages;
    if (!old || changed || sub.delivery?.state === "manual") {
      delivery.start(sub);
    } else store.follow(sub);
    const saved = store.sub(id);
    decide(id, rows);
    if (delivery.pending(saved)) return delivery.publish(saved);
    return saved;
  }
  function subscribe(input, auto = false) {
    return sync.exclusive(() => follow(input, auto ? "auto" : "local"));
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
  function unsubscribe({ id }) {
    sync.assertIdle();
    const old = store.sub(id);
    ensure(old, "这部番不在追番清单");
    store.unfollow(id, old.title);
    return { id, blocked: true };
  }
  function lock({ id, episode }) {
    sync.assertIdle();
    const sub = store.sub(id);
    const pick = decide(id).find((x) => x.episode === episode);
    ensure(sub && pick?.release, "请先追番并选择有中文字幕的集数");
    sub.locks[episode] = pick.release;
    store.follow(sub);
    const picks = decide(id);
    if (sync.delivery.pending(sub)) return sync.exclusive(() => sync.delivery.publish(sub)).then(() => picks);
    return picks;
  }
  function listing() {
    return {
      items: store
        .subs()
        .map((x) => ({ ...summary(store.get("base:" + x.id)), ...x, picks: store.picks(x.id) })),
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
        x.date < new Date(Date.now() + 8 * hour - 90 * 24 * hour).toISOString().slice(0, 10) ||
        !x.updated ||
        x.following ||
        blocked.has(x.id) ||
        rule.excludeTypes.includes(x.type)
      )
        continue;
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
      const { items } = await season();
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
    const value = validate({ ...rules(), ...input });
    store.set("rules", value);
    for (const sub of store.subs()) decide(sub.id);
    return value;
  }
  const sync = syncService({ ctx, store, net, info, search, subscribe: follow });
  async function tick() {
    await once("tick", async () => {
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
        if (latest && sync.delivery.pending(latest))
          await sync.exclusive(() => sync.delivery.publish(latest)).catch(() => {});
      }
      if (rules().enabled) await index({ auto: true });
      await sync.check();
    });
  }
  const status = () => ({
    ...sync.status(),
    rule: rules(),
    subs: store.subs().length,
    indexing: pending.has("index"),
  });
  return {
    season,
    search,
    info,
    detail,
    subscribe,
    unsubscribe,
    retry,
    listing,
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
