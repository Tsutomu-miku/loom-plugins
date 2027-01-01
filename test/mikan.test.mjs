import assert from "node:assert/strict";
import test from "node:test";
import { feeds, parseRelease, selectEpisodes } from "../plugins/connectors/mikan.mjs";
import { mikanLibrary } from "../plugins/connectors/mikan-library.mjs";

const now = Date.parse("2027-01-01T10:00:00Z"),
  hour = 3600000;
const row = (title, id = 1, age = 8) => ({
  id,
  bangumiId: 22,
  hash: String(id).padStart(40, "a"),
  subtitleGroupName: "group" + id,
  publishedAt: new Date(now - age * hour).toISOString(),
  title,
});
const show = { id: 22, title: "正片 第二季", subjectId: 42 };
const raw = [
  row("Test S02E01 [繁中]", 12),
  row("Test [01][简体内嵌]", 13),
  row("【组】正片 第二季 - 01 [1080p][CHS_JP]", 14),
  row("Test [02][简繁内封]", 15, 1),
];

test("Chinese subtitles only, exclude collections, non-episodes and ambiguous metadata", () => {
  for (const title of [
    "Test [01-13 Fin][简日]",
    "[简中字幕组] Test [01][1080p]",
    "Test 1080p 简中",
    "Test [01][中日双语][无字幕]",
    "Test [01][JP][EN]",
    "Test [01][双语]",
    "Test [01][RAW]",
    "Test [01][中字なし]",
    "Test [01][中日双语配音]",
    "Test [01][2 GB]",
    "Test [OVA][01][简体]",
    "Test 第01集 [双语配音]",
    "Test - 01 [1080p][日语]",
    "Test [01][03][简中]",
    "Test [01][无中文字幕][CHS]",
    "Test [01+02] [简中]",
    "Test [12.5][繁体]",
  ])
    assert.equal(parseRelease(title), undefined, title);
  for (const [title, rank] of [
    ["Test 第12话 简中", 2],
    ["Test - 01v2 [CHT]", 1],
    ["Test [02][简繁日内封]", 4],
    ["Test [02][繁日双语]", 3],
    ["Test [02][中日双语]", 4],
    ["Test [02][CHS][日语音频]", 2],
    ["Test 第01集 繁體內嵌", 1],
    ["Test [EP03][GB]", 2],
  ])
    assert.equal(parseRelease(title)?.rank, rank, title);
});
test("one choice per series/episode, waits for bilingual, blocks late backfill", () => {
  const select = (rows, sub = {}) => selectEpisodes(rows, { id: 22, since: 0, ...sub }, now);
  assert.deepEqual(
    select(raw).map((v) => [v.episode, v.release, v.ready]),
    [
      [1, 14, true],
      [2, 15, false],
    ],
  );
  assert.equal(select(raw.slice(0, 2))[0].release, 13);
  assert.equal(select([raw[0]])[0].ready, true);
  assert.equal(select([{ ...raw[0], bangumiId: 99 }]).length, 0);
  assert.equal(select([raw[0], row("Test [01][简日]", 16, 1)], { since: now - 3 * hour }).length, 0);
  assert.equal(select(raw, { done: { 1: 14 } }).length, 1);
});
test("calendar requires enough votes, current dates, unique title and matching Bangumi subject link", async () => {
  const entry = {
    type: 2,
    name_cn: show.title,
    air_date: "2026-12-31",
    id: 42,
    rating: { score: 8.5, total: 105 },
  };
  const season = [{ ...show, type: "TV" }];
  let url = "https://bgm.tv/subject/42";
  const src = feeds(async (path) =>
    path.includes("/calendar")
      ? [{ items: [entry] }]
      : path.endsWith("/22")
        ? { ...show, bangumiUrl: url }
        : { items: season },
  );
  const rank = () => src.ranked({ minScore: 8, minVotes: 100 }, now);
  assert.equal((await rank())[0].id, 22);
  url = "https://bgm.tv/subject/43";
  assert.deepEqual(await rank(), []);
  url = "https://bgm.tv/subject/42";
  entry.rating.total = 90;
  assert.deepEqual(await rank(), []);
  entry.rating.total = 150;
  entry.air_date = "2027-01-05";
  assert.deepEqual(await rank(), []);
  entry.air_date = "2026-12-29";
  season.push({ ...season[0], id: 23 });
  assert.deepEqual(await rank(), []);
});

function fixture() {
  const kv = new Map(),
    posts = [],
    signal = new AbortController().signal;
  const data = { time: now, rows: [...raw], job: {}, status: { login_status: { state: "valid" } } };
  const entry = {
    record: { id: "a" },
    driver: {
      async request(url, { json }) {
        let result = data.status;
        if (url.endsWith("/manual_status")) result = data.job;
        if (url.endsWith("/manual_submit")) {
          posts.push(json);
          result = data.job = { id: String(posts.length), status: "running" };
        }
        return { body: { success: true, data: result } };
      },
    },
  };
  const check = mikanLibrary({ kv }, () => data.time, {
    detail: async () => show,
    ranked: async () => [show],
    releases: async () => data.rows,
  });
  const run = (op, input = {}, dry = false) => check("mikan_" + op, entry, input, signal, dry);
  return { data, kv, run, posts };
}
test("default opt-in, automatic follows only new episodes, cancel prevents re-add", async () => {
  const { run, data, posts, kv } = fixture();
  assert.equal((await run("sync")).idle, true);
  await run("subscribe", { mikanId: 22 }, true);
  assert.equal(kv.size, 0);
  await run("rule", { enabled: true });
  assert.deepEqual((await run("sync")).added, [show.title]);
  assert.equal(posts.length, 0);
  data.time += 2 * hour;
  data.rows.push(row("Test [03][简日]", 17, -1));
  assert.equal((await run("sync", {}, true)).queued.length, 1);
  assert.equal(posts.length, 0);
  await run("sync");
  assert.deepEqual(posts, [{ links: "magnet:?xt=urn:btih:" + data.rows.at(-1).hash, force: false }]);
  assert.equal((await run("sync")).pending, true);
  data.job = { ...data.job, status: "success", results: [{ index: 1, status: "success" }] };
  assert.equal((await run("sync")).submitted, 1);
  data.rows.push(row("Test [03][简日]", 18, -1));
  await run("sync");
  assert.equal(posts.length, 1);
  await run("unsubscribe", { mikanId: 22 });
  data.time += 7 * hour;
  assert.deepEqual((await run("sync")).added, []);
  assert.deepEqual((await run("list")).subscriptions, []);
});
test("manual backfill only on request, no login no POST, lost receipt pins exact hash", async () => {
  const { run, data, posts } = fixture();
  await run("subscribe", { mikanId: 22, fromEpisode: 1 });
  data.status.login_status.state = "invalid";
  await assert.rejects(run("sync"), /login_required/);
  assert.equal(posts.length, 0);
  data.status.login_status.state = "valid";
  await run("sync");
  assert.equal(posts.length, 1);
  data.rows.push(row("Test [01][简日]", 50));
  data.job = { id: "unrelated", status: "success", results: [{ index: 1, status: "success" }] };
  assert.equal((await run("sync")).failures[0].reason, "unknown_receipt");
  assert.deepEqual(posts[0], posts[1]);
  data.job = { ...data.job, status: "success", results: [{ index: 1, status: "duplicated" }] };
  assert.equal((await run("sync")).duplicates, 1);
  assert.equal(posts.length, 2);
});
