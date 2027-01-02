import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply } from "../plugins/anime/host.mjs";
import { deliveryService } from "../plugins/anime/delivery.mjs";
import { syncService } from "../plugins/anime/sync.mjs";
import { library } from "../plugins/anime/library.mjs";
import { choose, normalize } from "../plugins/anime/store.mjs";
const now = Date.now(),
  hour = 3600000;
const release = (id = 1, language = "简中", time = now - hour) => ({
  id,
  bangumiId: 22,
  subtitleGroupId: id,
  subtitleGroupName: "组" + id,
  hash: "b".repeat(40),
  title: "番剧 [01][" + language + "]",
  publishedAt: new Date(time).toISOString(),
  torrentUrl: "http://mikanani.me/Download/20261231/" + "b".repeat(40) + ".torrent",
});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "anime-"));
  const model = { writes: [], notifications: [], items: [], subject: 42, expired: false };
  const ctx = {
    kv: new Map(),
    dataDir: dir,
    getService: () => ({ send: (x) => model.notifications.push(x) }),
  };
  const item = {
    id: 22,
    title: "番剧",
    coverUrl: "/images/Bangumi/202701/cover.jpg",
    type: "TV",
    startDate: new Date(now - hour * 48).toISOString(),
    updatedAt: new Date().toISOString(),
    subtitleGroups: [
      { id: 1, name: "组1" },
      { id: 2, name: "组2" },
    ],
  };
  const call = async (url, { body, headers, redirect }) => {
    const u = new URL(url),
      p = u.pathname;
    assert.equal(redirect, "manual");
    if (p === "/Account/Login") {
      if (!body)
        return new Response('<input name="__RequestVerificationToken" value="anti">', {
          headers: { "set-cookie": "xs=abc; Path=/" },
        });
      assert.equal(headers.Cookie, "xs=abc");
      assert.deepEqual(Object.fromEntries(body), {
        UserName: "user",
        Password: "pw-test",
        RememberMe: "true",
        __RequestVerificationToken: "anti",
      });
      return new Response(null, {
        status: 302,
        headers: { "set-cookie": "session=secret-cookie; Secure; HttpOnly" },
      });
    }
    if (p.startsWith("/Home/")) {
      assert.match(headers.Cookie, /session=secret-cookie/);
      if (model.expired) return new Response(null, { status: 302 });
      if (p === "/Home/MyBangumi") return new Response('<a href="/RSS/MyBangumi?token=private-token">');
      if (p === "/Home/AntiforgeryToken") return Response.json({ token: "post-csrf" });
      assert.equal(headers.RequestVerificationToken, "post-csrf");
      const payload = JSON.parse(body);
      model.writes.push([p, payload]);
      if (model.echo && p === "/Home/UnsubscribeBangumi")
        model.items = model.items.filter((x) => x.bangumiId !== payload.BangumiID);
      if (model.echo && p === "/Home/SubscribeBangumi") {
        model.items = model.items.filter(
          (x) => x.bangumiId !== payload.BangumiID || x.subtitleGroupId !== payload.SubtitleGroupID,
        );
        model.items.push({
          language: model.forcedLanguage ?? ["ALL", "CHS", "CHT"][payload.Language ?? 0],
          bangumiId: payload.BangumiID,
          subtitleGroupId: payload.SubtitleGroupID,
          bangumiTitle: "番剧",
        });
      }
      if (model.lost) throw Error("no response");
      return Response.json({ success: true });
    }
    assert.equal(headers.Cookie, undefined);
    if (p === "/api/v1/subscriptions") {
      assert.equal(u.searchParams.get("token"), "private-token");
      if (model.down) throw Error("offline");
      return Response.json({ items: model.items });
    }
    if (p === "/v0/me" || p.includes("collections")) {
      assert.equal(headers.Authorization, "Bearer private-bgm");
      if (body) {
        model.writes.push([p, JSON.parse(body)]);
        return new Response(null, { status: 204 });
      }
      return Response.json(
        p === "/v0/me" ? { id: 8 } : { total: 1, data: [{ subject_id: 42, subject: { name_cn: "番剧" } }] },
      );
    }
    assert.equal(headers.Authorization, undefined);
    if (p === "/images/Bangumi/202701/cover.jpg") {
      model.covers = (model.covers ?? 0) + 1;
      return new Response(new Uint8Array([255, 216, 255, 217]));
    }
    if (p.endsWith("/episodes"))
      return Response.json({
        items: [release(Number(u.searchParams.get("page")), model.lang || "简中")],
        hasMore: u.searchParams.get("page") === "1",
      });
    if (p === "/api/v1/bangumi/22")
      return Response.json({ ...item, bangumiUrl: "https://bgm.tv/subject/42" });
    if (p === "/v0/subjects/42")
      return Response.json({
        id: model.subject,
        type: 2,
        rating: { score: 8.2, total: 112, rank: 101 },
        tags: [{ name: "漫画改" }],
      });
    if (p === "/v0/subjects/42/subjects")
      return Response.json([{ id: 21, name_cn: "第一季", relation: "前传" }]);
    if (p === "/api/v1/bangumi" || p === "/api/v1/search")
      return Response.json({
        items: [{ ...item, seasons: model.seasons, startDate: model.date ?? item.startDate }],
      });
    throw Error("unexpected request " + p);
  };
  const l = library(ctx, new AbortController().signal, call);
  t.after(async () => {
    await l.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { ctx, l, call, model };
}
test("per-episode state transitions, scoped groups and durable locks", async (t) => {
  const rows = [release(), release(2, "繁日双语"), release(3, "简日双语")].map((r) => normalize(r, 22));
  const pick = (rows, time = now, opts = {}, locks) => choose(rows, { id: 22, ...opts }, time, locks)[0];
  assert.equal(pick([rows[0]]).status, "waiting_bilingual");
  assert.equal(pick([rows[0]], now + 5 * hour).status, "selected");
  assert.equal(pick([rows[0]], now, { wait: 0 }).status, "selected");
  assert.equal(pick(rows).release, 3);
  assert.equal(pick(rows, now, { groups: [2] }).release, 2);
  assert.equal(pick(rows, now, {}, { 1: 1 }).release, 1);
  assert.equal(pick([normalize(release(4, "EN"), 22)]).status, "skipped");
  const { l, ctx, call } = fixture(t);
  await l.subscribe({ id: 22 });
  assert.equal((await l.detail({ id: 22 })).rows.length, 2);
  l.lock({ id: 22, episode: 1 });
  const db = library(ctx, new AbortController().signal, call);
  const [x] = db.listing().items[0].picks;
  assert.ok(x.locked);
  assert.equal(x.status, "selected");
  assert.match(x.magnet, /^magnet:/);
  assert.match(x.torrent, /^https:\/\/mikanani.me/);
  await db.close();
});
test("form CSRF, encrypted-store boundary, revision conflicts, imports, write-back, logout and expiry", async (t) => {
  const { l, ctx, model } = fixture(t);
  const login = () => l.sync.account({ op: "login", username: "user", password: "pw-test" });
  await login();
  assert.doesNotMatch(JSON.stringify(ctx.kv.get("mikan")), /pw-test/);
  model.items = [{ bangumiId: 22, bangumiTitle: "番剧", subtitleGroupName: "组1" }];
  const pull = await l.sync.mikan();
  assert.equal(l.listing().items.length, 0);
  assert.doesNotMatch(JSON.stringify(pull), /secret-cookie|private-token/);
  model.items = [];
  await assert.rejects(l.sync.mikan(pull), /变化/);
  model.items = [{ bangumiId: 22, bangumiTitle: "番剧", subtitleGroupName: "组1" }];
  await l.sync.mikan(pull);
  assert.deepEqual(l.listing().items[0].groups, [1]);
  model.items = [];
  const push = await l.sync.mikan({ direction: "both" });
  assert.deepEqual(model.writes, []);
  model.echo = true;
  await l.sync.mikan(push);
  assert.deepEqual(model.writes[0], [
    "/Home/SubscribeBangumi",
    { BangumiID: 22, SubtitleGroupID: 1, Language: 1 },
  ]);
  model.items = [{ bangumiId: 22, bangumiTitle: "番剧", subtitleGroupId: 2 }];
  assert.equal((await l.sync.mikan({ direction: "both" })).conflicts.length, 1);
  l.unsubscribe({ id: 22 });
  await l.waitForDelivery(22);
  const remove = await l.sync.mikan({ direction: "push" });
  await l.sync.mikan(remove);
  assert.equal(model.writes[1][0], "/Home/UnsubscribeBangumi");
  model.expired = true;
  await assert.rejects(l.sync.mikan(), /失效/);
  assert.equal(l.status().mikan, "expired");
  assert.equal(model.notifications.length, 1);
  model.expired = false;
  await login();
  await l.sync.account({ op: "logout", name: "mikan" });
  assert.equal(l.status().mikan, "offline");
  assert.doesNotMatch(
    readFileSync(join(ctx.dataDir, "anime.sqlite-wal")).toString(),
    /pw-test|secret-cookie|private-token/,
  );
});
test("Bangumi rules verify identity, score, votes, tags, types, opt-in, dry run and manual exclusion", async (t) => {
  const { l } = fixture(t);
  await l.index();
  assert.equal((await l.preview()).matches.length, 1);
  for (const rule of [
    { minScore: 9 },
    { minVotes: 113 },
    { excludeTags: ["漫画改"] },
    { excludeTypes: ["TV"] },
  ])
    assert.deepEqual((await l.preview(rule)).matches, []);
  await l.tick();
  assert.equal(l.listing().items.length, 0);
  l.configure({ enabled: true });
  await l.tick();
  assert.equal(l.listing().items.length, 1);
  l.unsubscribe({ id: 22 });
  await l.tick();
  assert.equal(l.listing().items.length, 0);
  await l.sync.account({ op: "bind", token: "private-bgm" });
  assert.equal((await l.sync.account({ op: "collections" })).items.length, 2);
  await l.sync.account({ op: "import", subject: 42, keyword: "番剧" });
  await l.sync.account({ op: "collect", id: 22, type: 3 });
});
test("unverified subject and untagged subtitles never qualify", async (t) => {
  for (const opts of [{ subject: 43 }, { lang: "EN" }, { date: "2005-04-15" }]) {
    const { model, l } = fixture(t);
    Object.assign(model, opts);
    await l.index();
    assert.deepEqual((await l.preview()).matches, []);
  }
});
test("Bot and admin routes share state, no credential action, write dry-runs inert", async (t) => {
  const { ctx, call } = fixture(t);
  const actions = {},
    routes = {};
  let dispose;
  t.mock.method(globalThis, "fetch", call);
  apply({
    ...ctx,
    registerRoute: (r) => (routes[r.path] = r),
    registerAction: (a) => (actions[a.id] = a),
    onActivate: () => {},
    onDispose: (fn) => (dispose = fn),
  });
  try {
    assert.equal(Object.keys(actions).length, 10);
    assert.equal(routes["/account"].auth, "admin");
    assert.equal(routes["/following"].auth, "admin");
    assert.equal(routes["/poster/:id"].auth, "admin");
    const run = async (key, input = {}, dry_run = false) => {
      const r = await actions[key].handler({ input, dry_run });
      assert.equal(r.ok, true, r.summary);
      return r.data;
    };
    for (const key of [
      "browse_season",
      "get_detail",
      "list_subgroup",
      "list_subscriptions",
      "search",
      "preview_bangumi_rules",
    ])
      await run(key, { id: 22, keyword: "番剧" });
    await run("configure_bangumi_rules", { enabled: true }, true);
    await run("subscribe", { id: 22 }, true);
    assert.equal((await run("list_subscriptions")).items.length, 0);
    await run("subscribe", { id: 22 });
    assert.equal((await routes["/list_subscriptions"].handler({})).body.items.length, 1);
    const summary = (await routes["/following"].handler({})).body.items[0];
    assert.equal(summary.id, 22);
    assert.equal(summary.selected + summary.waiting, 1);
    assert.equal("picks" in summary, false);
    await run("unsubscribe", { id: 22 });
    await routes["/account"].handler({ body: { op: "login", username: "user", password: "pw-test" } });
    await run("sync_mikan", { direction: "pull" }, true);
    assert.equal((await routes["/status"].handler({})).body.rule.enabled, false);
  } finally {
    await dispose();
  }
});
test("fixed-origin poster cache serves an image buffer without refetching", async (t) => {
  const { l, model } = fixture(t);
  await l.season();
  const image = await l.poster(22);
  assert.equal(image.contentType, "image/jpeg");
  assert.ok(Buffer.isBuffer(image.raw));
  assert.deepEqual((await l.poster(22)).raw, image.raw);
  assert.equal(model.covers, 1);
  await assert.rejects(l.poster(999));
});

async function connected(t, options = {}) {
  const data = fixture(t);
  Object.assign(data.model, { echo: true, lang: "简日双语" }, options);
  await data.l.sync.account({ op: "login", username: "user", password: "pw-test" });
  return data;
}
test("automatic push selects one group, verifies RSS membership and never replays or broadens on preview", async (t) => {
  const { l, model } = await connected(t);
  const sub = await l.subscribe({ id: 22 });
  assert.equal(sub.delivery.state, "verified");
  assert.deepEqual(sub.groups, []);
  assert.deepEqual(sub.delivery.groups, [2]);
  assert.deepEqual(model.writes, [
    ["/Home/SubscribeBangumi", { BangumiID: 22, SubtitleGroupID: 2, Language: 1 }],
  ]);
  await l.subscribe({ id: 22 });
  await l.tick();
  for (const direction of ["push", "pull", "both"])
    assert.deepEqual((await l.sync.mikan({ direction })).changes, []);
  assert.equal(model.writes.length, 1);
  l.unsubscribe({ id: 22 });
  assert.equal(model.writes.length, 1);
});
test("wait, skip and manual lock never publish the all-groups feed", async (t) => {
  const { l, model } = await connected(t, { lang: "简中" });
  assert.equal((await l.subscribe({ id: 22 })).delivery.state, "waiting");
  await l.tick();
  assert.deepEqual((await l.sync.mikan({ direction: "push" })).changes, []);
  assert.equal(model.writes.length, 0);
  await l.lock({ id: 22, episode: 1 });
  assert.equal(model.writes[0][1].SubtitleGroupID, 2);
  const other = await connected(t, { lang: "EN" });
  await other.l.subscribe({ id: 22 });
  await other.l.tick();
  assert.deepEqual(other.model.writes, []);
});
test("Bangumi auto follow uses the same write-through, existing remote groups are left untouched", async (t) => {
  const { l, model } = await connected(t);
  l.configure({ enabled: true });
  await l.tick();
  assert.equal(model.writes.length, 1);
  const other = await connected(t, { items: [{ bangumiId: 22, subtitleGroupName: "组1" }] });
  assert.equal((await other.l.subscribe({ id: 22, groups: [2] })).delivery.state, "conflict");
  assert.equal(other.model.writes.length, 0);
  assert.equal((await other.l.sync.mikan({ direction: "push" })).changes[0].op, "replace");
});
test("pending jobs survive reload, verify lost responses and never post to another login", async (t) => {
  const { l, ctx, call, model } = await connected(t, { down: true });
  assert.equal((await l.subscribe({ id: 22, groups: [1] })).delivery.state, "retry");
  assert.equal(model.writes.length, 0);
  model.down = false;
  model.lost = true;
  const db = library(ctx, new AbortController().signal, call);
  try {
    await db.tick();
    assert.equal(db.listing().items[0].delivery.state, "checking");
    await db.tick();
    assert.equal(db.listing().items[0].delivery.state, "verified");
    assert.equal(model.writes.length, 1);
  } finally {
    await db.close();
  }
  const other = await connected(t, { down: true });
  await other.l.subscribe({ id: 22 });
  other.model.down = false;
  await other.l.sync.account({ op: "logout", name: "mikan" });
  await other.l.sync.account({ op: "login", username: "user", password: "pw-test" });
  await other.l.tick();
  assert.equal(other.model.writes.length, 0);
  assert.equal(other.l.listing().items[0].delivery.state, "manual");
  await other.l.retry({ id: 22 });
  assert.equal(other.model.writes.length, 1);
});
test("missing acknowledgment remains visible, no periodic duplicate or write on account expiry", async (t) => {
  const { l, model } = await connected(t, { echo: false });
  assert.equal((await l.subscribe({ id: 22 })).delivery.state, "checking");
  await l.tick();
  assert.equal(model.writes.length, 1);
  const other = await connected(t);
  other.model.expired = true;
  assert.equal((await other.l.subscribe({ id: 22 })).delivery.state, "manual");
  assert.deepEqual(other.model.writes, []);
});
test("panel, Bot and Bangumi imports publish, dry runs do not", async (t) => {
  const { ctx, model, call, l } = await connected(t);
  const actions = {},
    routes = {};
  let dispose;
  t.mock.method(globalThis, "fetch", call);
  apply({
    ...ctx,
    registerRoute: (r) => (routes[r.path] = r),
    registerAction: (a) => (actions[a.id] = a),
    onActivate: () => {},
    onDispose: (fn) => (dispose = fn),
  });
  try {
    await actions.subscribe.handler({ input: { id: 22 }, dry_run: true });
    assert.deepEqual(model.writes, []);
    const bot = await actions.subscribe.handler({ input: { id: 22 } });
    assert.match(bot.summary, /蜜柑已确认/);
    const panel = await routes["/subscribe"].handler({ body: { id: 22 } });
    assert.equal(panel.body.delivery.state, "verified");
    assert.equal(model.writes.length, 1);
    l.unsubscribe({ id: 22 });
    await l.waitForDelivery(22);
    const prior = model.writes.length;
    model.items = [];
    await l.sync.account({ op: "import", subject: 42, keyword: "番剧" });
    assert.equal(model.writes.length, prior + 1);
  } finally {
    await dispose();
  }
});

test("panel commits before network, verifies replacement, explicit episode choice and removal", async (t) => {
  const { l, model } = await connected(t);
  await l.season();
  const start = performance.now();
  const saved = l.panel({ id: 22 });
  assert.equal(saved.delivery.state, "syncing");
  assert.equal(l.following().items[0].id, 22);
  assert.equal(model.writes.length, 0);
  t.diagnostic("Local subscribe plus list read (ms) " + (performance.now() - start).toFixed(1));
  await l.waitForDelivery(22);
  assert.equal(l.following().items[0].delivery.state, "verified");
  assert.equal(l.panel({ id: 22, groups: [1] }).delivery.state, "syncing");
  await l.waitForDelivery(22);
  assert.deepEqual(
    model.items.map((x) => x.subtitleGroupId),
    [1],
  );
  assert.equal(l.lock({ id: 22, episode: 1, releaseId: 2 })[0].release, 2);
  assert.throws(() => l.lock({ id: 22, episode: 2, releaseId: 2 }));
  assert.equal(l.unsubscribe({ id: 22 }).delivery.state, "syncing");
  await l.waitForDelivery(22);
  assert.deepEqual(model.items, []);
  assert.equal(l.following().blocked[0].delivery.state, "verified");
  l.unblock({ id: 22 });
  assert.deepEqual(l.following().blocked, []);
  assert.equal(l.following().items.length, 0);
});
test("drifted remote is preserved and lost unsubscribe response is verified only", async (t) => {
  const { l, model } = await connected(t);
  await l.subscribe({ id: 22, groups: [1] });
  model.items[0].subtitleGroupId = 2;
  l.unsubscribe({ id: 22 });
  await l.waitForDelivery(22);
  assert.equal(l.following().blocked[0].delivery.state, "conflict");
  assert.equal(model.writes.length, 1);
  const other = await connected(t);
  await other.l.subscribe({ id: 22 });
  other.model.lost = true;
  other.l.unsubscribe({ id: 22 });
  await other.l.waitForDelivery(22);
  assert.equal(other.l.following().blocked[0].delivery.state, "checking");
  await other.l.tick();
  assert.equal(other.model.writes.length, 2);
  assert.equal(other.l.following().blocked[0].delivery.state, "verified");
});
test("currently airing cross-season shows remain eligible", async (t) => {
  const date = new Date(Date.now() + 8 * hour);
  const { l } = await connected(t, {
    date: "2024-10-01",
    seasons: [{ year: date.getUTCFullYear(), season: "冬春夏秋"[Math.floor(date.getUTCMonth() / 3)] }],
  });
  await l.index();
  assert.equal((await l.preview()).matches.length, 1);
});

test("only consecutive higher-ranked new episodes upgrade the verified cross-group feed", () => {
  const picks = [
    { episode: 1, status: "selected", groupId: 11, rank: 2 },
    { episode: 2, status: "selected", groupId: 22, rank: 4 },
  ];
  const d = deliveryService({ store: { picks: () => picks } });
  const sub = { id: 22, groups: [], delivery: { groups: [11], state: "verified" } };
  assert.deepEqual(d.target(sub), [11]);
  picks.push({ ...picks[1], episode: 3, historical: true });
  assert.deepEqual(d.target(sub), [11]);
  picks[2].historical = false;
  assert.deepEqual(d.target(sub), [22]);
  assert.deepEqual(d.target({ ...sub, groups: [11] }), [11]);
});

test("cold panel write, retry and removal return before network and survive a lost receipt", async (t) => {
  const { l, model } = await connected(t, { down: true });
  const saved = l.panel({ id: 22 });
  assert.equal(saved.delivery.state, "syncing");
  assert.equal(l.listing().items[0].id, 22);
  assert.equal(model.writes.length, 0);
  await l.waitForDelivery(22);
  assert.equal(l.following().items[0].delivery.state, "retry");
  model.down = false;
  assert.equal(l.retryPanel({ id: 22 }).delivery.state, "syncing");
  assert.equal(model.writes.length, 0);
  await l.waitForDelivery(22);
  assert.equal(l.following().items[0].delivery.state, "verified");
  assert.equal(l.following().items[0].title, "番剧");
  model.lost = true;
  l.unsubscribe({ id: 22 });
  await l.waitForDelivery(22);
  assert.equal(l.following().blocked[0].delivery.state, "checking");
  assert.equal(l.retryPanel({ id: 22 }).blocked, true);
  await l.waitForDelivery(22);
  assert.equal(l.following().blocked[0].delivery.state, "verified");
  assert.equal(model.writes.length, 2);
});
test("even a cold client cannot send an unknown group to Mikan", async (t) => {
  const { l, model } = await connected(t);
  l.panel({ id: 22, groups: [9999] });
  await l.waitForDelivery(22);
  assert.deepEqual(model.writes, []);
  assert.equal(l.following().items[0].delivery.state, "conflict");
});
test("upgrades still work after bilingual releases replaced every prior winner", () => {
  const picks = [1, 2].map((episode) => ({ episode, status: "selected", groupId: 22, rank: 4 }));
  const d = deliveryService({ store: { picks: () => picks } });
  const sub = { id: 22, groups: [], delivery: { groups: [11], state: "verified", rank: 2 } };
  assert.deepEqual(d.target(sub), [22]);
  picks[1].locked = true;
  assert.deepEqual(d.target(sub), [11]);
});
test("an explicit group to cross-group change verifies the replacement", async (t) => {
  const { l, model } = await connected(t);
  await l.subscribe({ id: 22, groups: [1] });
  const changed = l.panel({ id: 22, groups: [] });
  assert.equal(changed.delivery.state, "syncing");
  await l.waitForDelivery(22);
  assert.deepEqual(
    model.items.map((row) => row.subtitleGroupId),
    [2],
  );
  assert.equal(l.following().items[0].delivery.state, "verified");
});

test("cross-group policies respect language, quality, explicit subscriptions and individual locks", () => {
  const rows = [
    [1, 1, "简日双语", "1080p"],
    [2, 1, "简日双语", "4K"],
    [3, 2, "简日双语", "720p"],
    [4, 3, "繁日双语", "1080p"],
  ].map(([id, subtitleGroupId, language, res]) => {
    const r = release(id, language, now - id * hour);
    return normalize({ ...r, subtitleGroupId, title: r.title + "[" + res + "]" }, 22);
  });
  const pick = (opts = {}, locks = {}) => choose(rows, { id: 22, ...opts }, now, locks)[0].release;
  assert.equal(pick(), 1);
  assert.equal(pick({ resolution: "2160p" }), 2);
  assert.equal(pick({ preferredGroups: [3, 2] }), 3);
  assert.equal(pick({ blockedGroups: [1, 2] }), 4);
  assert.equal(pick({ blockedGroups: [1], groups: [1] }), 1);
  assert.equal(pick({ blockedGroups: [1] }, { 1: 2 }), 2);
});
test("following and progress expose real picks, group and coverage after indexing", async (t) => {
  const { l } = await connected(t);
  await l.index();
  assert.ok(l.status().progress.total > 0);
  assert.equal(l.status().progress.completed, l.status().progress.total);
  assert.equal((await l.groupCoverage({}))[2], 1);
  await l.subscribe({ id: 22 });
  const [row] = l.following().items;
  assert.deepEqual(row.groupNames, ["组2"]);
  assert.equal(row.latest.episode, 1);
  assert.equal(row.latest.language, "简日双语");
  assert.equal(row.latest.status, "selected");
  assert.ok(row.updated);
  l.preference({ id: 2, mode: "prefer" });
  assert.deepEqual(l.status().rule.preferredGroups, [2]);
  l.preference({ id: 2, mode: "block" });
  assert.deepEqual(l.status().rule.preferredGroups, []);
  assert.deepEqual(l.status().rule.blockedGroups, [2]);
});

test("bulk previews scope push, reuse catalog matches, limit cold fanout and recheck before apply", async () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    bangumiId: i + 1,
    bangumiTitle: "番" + i,
    subtitleGroupName: "组1",
  }));
  const item = { groups: [{ id: 1, name: "组1" }] };
  const store = {
    blocked: () => [],
    subs: () => [],
    sub: () => null,
    stamp: () => Date.now() - 7200000,
    get: () => item,
  };
  let active = 0,
    peak = 0,
    calls = 0;
  const sync = syncService({
    ctx: { kv: new Map() },
    store,
    net: { subscriptions: async () => rows },
    info: async (id) => {
      calls++;
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return id === 1 ? { groups: [] } : item;
    },
  });
  assert.equal((await sync.mikan({ direction: "push" })).changes.length, 0);
  const preview = await sync.mikan({ direction: "both" });
  assert.equal(calls, 0);
  assert.equal(preview.changes.length, 9);
  await assert.rejects(sync.mikan(preview), /变化/);
  assert.equal(calls, 9);
  assert.equal(peak, 3);
  store.stamp = () => 0;
  calls = 0;
  await sync.mikan({ direction: "push" });
  assert.equal(calls, 0);
  const cold = await sync.mikan({ direction: "both" });
  assert.equal(calls, 9);
  assert.equal(cold.conflicts.length, 1);
  assert.deepEqual(
    cold.changes.map((x) => x.id),
    [2, 3, 4, 5, 6, 7, 8, 9],
  );
});

test("Mikan simplified-only correction is opt-in, scoped and updates ALL in place", async (t) => {
  const { l, model } = await connected(t);
  await l.subscribe({ id: 22, groups: [1, 2] });
  assert.deepEqual(
    model.writes.map(([, p]) => p.Language),
    [1, 1],
  );
  model.items[0].language = "ALL";
  model.items[1].language = "CHT";
  model.items.push({ bangumiId: 99, subtitleGroupId: 1, language: "ALL" });
  model.writes = [];
  const preview = await l.sync.mikan({ direction: "chs" });
  assert.deepEqual(
    preview.changes.map((c) => [c.op, c.id, c.groups]),
    [["chs", 22, [1]]],
  );
  for (const ids of [undefined, [], [99], [22, 22]])
    await assert.rejects(l.sync.mikan({ ...preview, ids }), /选择/);
  model.items[0].language = "CHT";
  await assert.rejects(l.sync.mikan({ ...preview, ids: [22] }), /变化/);
  model.items[0].language = "ALL";
  assert.equal(model.writes.length, 0);
  assert.equal((await l.sync.mikan({ ...preview, ids: [22] })).applied, 1);
  assert.deepEqual(model.writes, [
    ["/Home/SubscribeBangumi", { BangumiID: 22, SubtitleGroupID: 1, Language: 1 }],
  ]);
  assert.deepEqual(
    model.items.map((x) => x.language),
    ["CHT", "ALL", "CHS"],
  );
  assert.deepEqual((await l.sync.mikan({ direction: "chs" })).changes, []);
  assert.deepEqual((await l.sync.mikan({ direction: "push" })).changes, []);
});

test("same group is insufficient when Mikan ignores the language", async (t) => {
  const { l, model } = await connected(t, { forcedLanguage: "ALL" });
  const saved = await l.subscribe({ id: 22, groups: [1] });
  assert.equal(saved.delivery.state, "conflict");
  assert.match(saved.delivery.message, /语言/);
  const diff = await l.sync.mikan({ direction: "chs" });
  await assert.rejects(l.sync.mikan({ ...diff, ids: [22] }), /未确认/);
  assert.equal(model.writes.length, 2);
  model.items[0].subtitleGroupId = 2;
  const drift = await l.sync.mikan({ direction: "chs" });
  assert.equal(drift.changes.length, 0);
  assert.equal(drift.conflicts.length, 1);
});

test("bulk restore converts API language strings to the numeric Mikan form", async (t) => {
  for (const [language, expected] of [
    ["ALL", 1],
    ["CHS", 1],
    ["CHT", 2],
  ]) {
    const { l, model } = await connected(t);
    model.items = [{ bangumiId: 22, subtitleGroupId: 1, language }];
    await l.sync.mikan(await l.sync.mikan());
    model.items = [];
    await l.sync.mikan(await l.sync.mikan({ direction: "push" }));
    assert.equal(model.writes[0][1].Language, expected);
  }
});
