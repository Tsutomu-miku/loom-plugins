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
