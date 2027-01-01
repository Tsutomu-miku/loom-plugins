import assert from "node:assert/strict";
import test from "node:test";
import { parseRelease, selectEpisodes } from "../plugins/anime/mikan.mjs";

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

test("season and subtitle metadata do not turn single episodes into packs", () => {
  for (const [title, episode, rank] of [
    [
      "[LoliHouse] 【我推的孩子】 第三季 / Oshi no Ko S3 - 11 [WebRip 1080p HEVC-10bit AAC][简繁内封字幕]",
      11,
      2,
    ],
    [
      "[梦蓝字幕组]New Doraemon 哆啦A梦新番[536][2018.09.14][哆啦A梦之歌 &关系图卡片][HDTV][BIG5_JP][MP4]",
      536,
      3,
    ],
    [
      "名侦探光之美少女！ - EP47 [简／繁] (1080p H.264 AAC SRTx2) {名侦探光之美少女！ | Meitantei Precure! | 名探侦プリキュア！}",
      47,
      2,
    ],
    ["[2026][GB_JP] Test S2 - 01 [2025.09.06]", 1, 4],
    ["Test Part 2 - 03 [TC_JP]", 3, 3],
    ["Test2 - 01 [SC_JP]", 1, 4],
    ["标题 2 - 01 [GB_JP]", 1, 4],
    ["Test [简/繁] [12]", 12, 2],
  ]) {
    const x = parseRelease(title);
    assert.deepEqual([x?.episode, x?.rank], [episode, rank], title);
  }
  for (const title of [
    "S3 - 01~11 [简中]",
    "[01 - 12][GB_JP]",
    "Test EP01 - 12 [简中]",
    "[797.5][GB_JP]",
    "[2026][简中]",
    "[简中字幕组] Test - 01 [Dual Audio]",
    "[SC_JP] Test [OVA][01]",
    "Test [01] [RAW][GB_JP]",
  ])
    assert.equal(parseRelease(title), undefined, title);
});
