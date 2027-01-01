import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseRelease, selectEpisodes, published, ensure, idOK } from "./mikan.mjs";

export function choose(items, sub, now, locks = {}) {
  // The comparison view includes historical episodes. A lock explicitly
  // overrides the group filter for this episode only.
  const indexed = new Map(items.map((row) => [row.id, row]));
  const rows = items.filter(
    (x) =>
      (sub.groups?.length
        ? sub.groups.includes(x.subtitleGroupId)
        : !sub.blockedGroups?.includes(x.subtitleGroupId)) || locks[x.episode] === x.id,
  );
  const choices = selectEpisodes(rows, { ...sub, since: 0 }, now);
  const byEpisode = new Map();
  for (const row of items) {
    const episode = row.episode;
    if (episode) byEpisode.set(episode, { episode, status: "skipped" });
  }
  for (const choice of choices) {
    const lock = indexed.get(locks[choice.episode]);
    const locked =
      lock?.episode === choice.episode ? selectEpisodes([lock], { ...sub, since: 0 }, now)[0] : undefined;
    const winner = locked ?? choice;
    const row = indexed.get(winner.release);
    byEpisode.set(choice.episode, {
      ...winner,
      historical: !!sub.since && winner.first < sub.since,
      groupId: row.subtitleGroupId,
      locked: !!locked,
      ready: !!locked || winner.ready,
      status: locked || winner.ready ? "selected" : "waiting_bilingual",
      due: choice.first + (sub.wait ?? 6) * 3600000,
      magnet: row.magnet,
      torrent: row.torrent,
    });
  }
  return [...byEpisode.values()].sort((a, b) => a.episode - b.episode);
}
// Identify an otherwise unmarked episode for display only. Never grants eligibility.
export function numberOnly(title) {
  const match = /(?:\[|第| - |\bEP|S\d+E)(\d{1,4})(?:v\d)?(?=\]|话|話|集|\s|$)/i.exec(title);
  return match ? Number(match[1]) : undefined;
}
export function normalize(row, id) {
  ensure(
    row.bangumiId === id &&
      idOK(row.id) &&
      typeof row.title === "string" &&
      Number.isFinite(published(row.publishedAt)),
  );
  const hash = String(row.hash).toLowerCase();
  const link = /^https?:\/\/mikanani\.me(\/Download\/\d+\/([\da-f]{40})\.torrent)$/i.exec(row.torrentUrl);
  const valid = /^[0-9a-f]{40}$/.test(hash);
  const parsed = valid ? parseRelease(row.title) : undefined;
  return {
    id: row.id,
    bangumiId: id,
    subtitleGroupId: row.subtitleGroupId,
    subtitleGroupName: String(row.subtitleGroupName ?? ""),
    size: String(row.size ?? ""),
    publishedAt: row.publishedAt,
    title: row.title,
    hash,
    episode: parsed?.episode ?? numberOnly(row.title),
    language: parsed?.language,
    rank: parsed?.rank ?? 0,
    magnet: valid ? "magnet:?xt=urn:btih:" + hash : undefined,
    torrent: valid && link?.[2].toLowerCase() === hash ? "https://mikanani.me" + link[1] : undefined,
  };
}
export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "anime.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS catalog (key TEXT PRIMARY KEY, value TEXT NOT NULL, stamp INTEGER);
 CREATE TABLE IF NOT EXISTS releases (show INTEGER,id INTEGER,value TEXT NOT NULL,PRIMARY KEY(show,id));
 CREATE TABLE IF NOT EXISTS subscriptions (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS blocked (id INTEGER PRIMARY KEY,title TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS picks (show INTEGER,episode INTEGER,status TEXT,magnet TEXT,torrent TEXT,value TEXT,PRIMARY KEY(show,episode));`);
  const get = (sql, ...args) => {
    const row = db.prepare(sql).get(...args);
    return row && JSON.parse(row.value);
  };
  const list = (sql, ...args) =>
    db
      .prepare(sql)
      .all(...args)
      .map((x) => JSON.parse(x.value));
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  function atomic(fn) {
    if (db.isTransaction) return fn();
    db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return {
    atomic,
    close: () => db.close(),
    get: (key) => get("SELECT value FROM catalog WHERE key=?", key),
    stamp: (key) => db.prepare("SELECT stamp FROM catalog WHERE key=?").get(key)?.stamp ?? 0,
    set: (key, v) => run("INSERT OR REPLACE INTO catalog VALUES(?,?,?)", key, JSON.stringify(v), Date.now()),
    sub: (id) => get("SELECT value FROM subscriptions WHERE id=?", id),
    subs: () => list("SELECT value FROM subscriptions"),
    blocked: () =>
      db
        .prepare("SELECT * FROM blocked")
        .all()
        .map(({ id, title }) => ({
          id,
          title,
          delivery: get("SELECT value FROM catalog WHERE key=?", "remove:" + id),
        })),
    unblock(id) {
      atomic(() => {
        run("DELETE FROM blocked WHERE id=?", id);
        run("DELETE FROM catalog WHERE key=?", "remove:" + id);
      });
    },
    follow(s, binding) {
      atomic(() => {
        if (binding !== undefined)
          run(
            "INSERT OR REPLACE INTO catalog VALUES(?,?,?)",
            "binding:" + s.id,
            JSON.stringify(binding),
            Date.now(),
          );
        run("DELETE FROM blocked WHERE id=?", s.id);
        run("DELETE FROM catalog WHERE key=?", "remove:" + s.id);
        run("INSERT OR REPLACE INTO subscriptions VALUES(?,?)", s.id, JSON.stringify(s));
      });
    },
    unfollow(id, title, job = null, binding) {
      atomic(() => {
        if (binding !== undefined)
          run(
            "INSERT OR REPLACE INTO catalog VALUES(?,?,?)",
            "binding:" + id,
            JSON.stringify(binding),
            Date.now(),
          );
        run("DELETE FROM subscriptions WHERE id=?", id);
        run("DELETE FROM picks WHERE show=?", id);
        run("INSERT OR REPLACE INTO blocked VALUES(?,?)", id, title);
        run("INSERT OR REPLACE INTO catalog VALUES(?,?,?)", "remove:" + id, JSON.stringify(job), Date.now());
      });
    },
    // Apply parser improvements to cached releases on read, without fetching
    // a whole season or rewriting the release table during activation.
    rows: (id) =>
      list("SELECT value FROM releases WHERE show=? ORDER BY id DESC", id).map((row) => {
        if (row.rank || !row.magnet) return row;
        const parsed = parseRelease(row.title);
        return parsed ? { ...row, ...parsed } : row;
      }),
    update(id, rows) {
      const insert = db.prepare("INSERT OR REPLACE INTO releases VALUES(?,?,?)");
      atomic(() => {
        run("DELETE FROM releases WHERE show=?", id);
        for (const row of rows) insert.run(id, row.id, JSON.stringify(row));
      });
    },
    latest: () =>
      new Map(
        db
          .prepare(
            "SELECT p.show,p.value FROM picks p JOIN (SELECT show,max(episode) episode FROM picks GROUP BY show) latest USING(show,episode)",
          )
          .all()
          .map((row) => [row.show, JSON.parse(row.value)]),
      ),
    coverage(ids) {
      const counts = new Map();
      const rows = db.prepare("SELECT value FROM releases WHERE show=?");
      for (const id of ids) {
        const groups = new Set();
        for (const row of rows.iterate(id)) {
          const x = JSON.parse(row.value);
          if (x.magnet && (x.rank >= 3 || (!x.rank && parseRelease(x.title)?.rank >= 3)))
            groups.add(x.subtitleGroupId);
        }
        for (const g of groups) counts.set(g, (counts.get(g) ?? 0) + 1);
      }
      return Object.fromEntries(counts);
    },
    counts: () =>
      new Map(
        db
          .prepare(
            "SELECT show, sum(status='selected') selected, sum(status='waiting_bilingual') waiting FROM picks GROUP BY show",
          )
          .all()
          .map((row) => [row.show, { selected: row.selected, waiting: row.waiting }]),
      ),
    picks: (id) => list("SELECT value FROM picks WHERE show=? ORDER BY episode", id),
    record(id, choices) {
      // Avoid a WAL commit for every unchanged show on each inspection.
      const old = db.prepare("SELECT value FROM picks WHERE show=? ORDER BY episode").all(id);
      const values = choices.map((x) => JSON.stringify(x));
      if (old.length === values.length && old.every((x, i) => x.value === values[i])) return;
      const save = db.prepare("INSERT INTO picks VALUES(?,?,?,?,?,?)");
      atomic(() => {
        run("DELETE FROM picks WHERE show=?", id);
        for (const [i, x] of choices.entries())
          save.run(id, x.episode, x.status, x.magnet ?? null, x.torrent ?? null, values[i]);
      });
    },
  };
}
