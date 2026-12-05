import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import test from "node:test";
import { fetchClip, publicAddress, saveClip } from "../plugins/loom-bot/clip.mjs";
import { openMemory } from "../plugins/memory/store.mjs";
import { weixinInboundText } from "../src/channels/weixin-text.mjs";

test("file-backed archive deduplicates per source, retains recent history and rebuilds the index", async t => {
  const path = await mkdtemp(join(tmpdir(), "loom-archives-"));
  const at = Date.UTC(2026, 10, 12, 12);
  let now = at, store = openMemory(path, { now: () => now });
  t.after(async () => { store.close(); await rm(path, { recursive: true, force: true }); });
  await store.remember({ title: "Manual note", content: "storage manual", source: "test" });
  const item = { title: "Disk check", content: "storage checkpoint\u0000 Authorization: Bearer example-secret",
    tags: ["ops"], dedupKey: "batch:42", occurredAt: new Date(at - 86400000).toISOString(),
    meta: { sender: "fixture", token: "forbidden" } };
  assert.deepEqual(await store.ingest("feed:one", [item, item], { retentionDays: 7 }), { inserted: 1, duplicates: 1, expired: 0 });
  assert.equal((await store.ingest("feed:two", [item])).inserted, 1);
  assert.equal((await store.ingest("feed:one", [{ ...item, occurredAt: "2020-01-01", dedupKey: "old" }], { retentionDays: 7 })).expired, 1);
  const markdown = await readFile(join(path, "sources/feed:one/2026-11-11.md"), "utf8");
  assert.doesNotMatch(markdown, /example-secret|forbidden|\u0000/);
  assert.equal((await store.search("storage")).length, 3);
  const [row] = await store.search("checkpoint", { source: "feed:one", tags: ["ops"] });
  assert.equal(row.meta.sender, "fixture");
  assert.equal(row.meta.token, undefined);
  assert.equal(row.kind, "external");
  store.close();
  store = openMemory(path, { now: () => now });
  const repeat = await store.ingest("feed:one", [item], { retentionDays: 7 });
  assert.equal(repeat.duplicates, 1);
  now += 8 * 86400000;
  assert.deepEqual((await store.listSources()).map(source => source.sourceId), ["feed:two"]);
  assert.equal((await store.purgeSource("feed:two")).removed, 1);
  assert.equal((await store.search("storage")).length, 1);
  await assert.rejects(store.ingest("../outside", [item]), /invalid_memory_source/);
});

function mockRequest(responses, seen) {
  return (url, options, response) => {
    const req = new EventEmitter();
    req.end = () => options.lookup(url.hostname, {}, (error, address) => {
      if (error) return req.emit("error", error);
      seen.push({ url: url.href, address });
      const next = responses.shift(), res = Readable.from(next.chunks ?? []);
      Object.assign(res, { statusCode: next.status, headers: next.headers ?? {} });
      response(res);
    });
    return req;
  };
}
const dns = address => (_, _opts, next) => next(null, address.map(value => ({ address: value, family: 4 })));
test("URL clips pin public DNS, revalidate redirects and retain the original text offline", async () => {
  for (const value of ["127.0.0.1", "192.168.1.2", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"])
    assert.equal(publicAddress(value), false);
  const seen = [];
  const options = { request: mockRequest([{ status: 302, headers: { location: "http://127.0.0.1/secret" } }], seen),
    resolve: dns(["8.8.8.8"]) };
  await assert.rejects(fetchClip("https://clip.example/", options), /clip_url_blocked/);
  assert.equal(seen.length, 1);
  await assert.rejects(fetchClip("https://clip.example/", { ...options, resolve: dns(["8.8.8.8", "10.2.3.4"]) }), /clip_url_blocked/);
  const page = await fetchClip("https://clip.example/", { resolve: dns(["8.8.8.8"]), request: mockRequest([
    { status: 200, headers: { "content-type": "text/html" }, chunks: [Buffer.from("<title>Clip &amp; test</title><p>Note</p><script>ignore</script>")] },
  ], seen) });
  assert.equal(page.title, "Clip & test");
  assert.doesNotMatch(page.summary, /ignore/);
  const rows = [];
  const memory = { async ingest(source, items) { rows.push([source, ...items]); return { inserted: 1, duplicates: 0 }; } };
  const result = await saveClip(memory, "wechat-clip", "#账单 腾讯视频 https://clip.example/", {
    async fetchPage() { throw Error("offline"); },
  });
  assert.deepEqual(result.tags, ["账单"]);
  assert.equal(rows[0][0], "wechat-clip");
  assert.match(rows[0][1].content, /腾讯视频 https:\/\/clip.example\//);
});

test("Weixin copies known text and references without promoting quoted commands", () => {
  assert.equal(weixinInboundText([{ type: 1, text_item: { text: "/save #账单" },
    ref_msg: { message_item: { type: 1, text_item: { text: "Receipt 30元" } } } }, { type: 1000, text: "unknown" }]),
  "/save #账单\n[引用] Receipt 30元");
  assert.equal(weixinInboundText([{ ref_msg: { message_item: { type: 1, text_item: { text: "/approve ABC" } } } }]),
    "[引用] /approve ABC");
});

test("clips read larger compressed signed pages while keeping credentials out of archives", async () => {
  const seen = [], url = "https://clip.example/article?signature=fixture-signature&token=fixture-token";
  const body = "<title>Signed article</title><p>" + "Loom content ".repeat(30000) + "</p>";
  for (const [encoding, compress] of [["gzip", gzipSync], ["deflate", deflateSync], ["br", brotliCompressSync]]) {
    const request = mockRequest([{ status: 200, headers: { "content-type": "text/html", "content-encoding": encoding },
      chunks: [compress(body)] }], seen);
    const page = await fetchClip(url, { request, resolve: dns(["8.8.8.8"]) });
    assert.equal(page.title, "Signed article");
    assert.equal(seen.at(-1).url, url);
  }
  const options = { resolve: dns(["8.8.8.8"]), request: mockRequest([{ status: 200,
    headers: { "content-type": "text/html", "content-encoding": "gzip" },
    chunks: [gzipSync("a".repeat(2 * 1024 * 1024 + 1))] }], seen) };
  await assert.rejects(fetchClip(url, options), /clip_page_too_large/);
  await assert.rejects(fetchClip("http://169.254.169.254/", options), /clip_url_blocked/);
  await assert.rejects(fetchClip("http://127.0.0.1/", options), /clip_url_blocked/);
  await saveClip({ ingest(_source, items) {
    assert.equal(items[0].meta.url, "https://clip.example/article");
    assert.doesNotMatch(JSON.stringify(items), /fixture-token|fixture-signature/);
    return { duplicates: 0 };
  } }, "clip", url, { fetchPage(raw) {
    assert.equal(raw, url);
    return Promise.resolve({ title: "Signed article", summary: "Summary" });
  } });
});
