import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installWeixinApprovals } from "../plugins/notification-center/weixin-approvals.mjs";
import { createMediaNotifications } from "../plugins/connectors/media-notifications.mjs";

const memory = () => {
  const rows = new Map();
  return { get: k => rows.get(k), set: (k, v) => rows.set(k, structuredClone(v)), delete: k => rows.delete(k),
    list: prefix => [...rows].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) };
};
test("one-time Weixin codes require an explicitly paired private chat, expire, and are revoked", async () => {
  let now = Date.now(), calls = 0;
  const sent = [], events = new Map(), routes = new Map();
  const channel = { id: "weixin-test", pluginId: "channels", platform: "weixin", status: "ready",
    capabilities: { receive: true, send: true }, receiveEnabled: true };
  const ctx = { kv: memory(),
    runs: { decideWeixin(id, approve) { calls++; return { id, status: approve ? "queued" : "rejected" }; } },
    events: { on: (event, handler) => events.set(event, handler) },
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    channels: { get: id => id === channel.id ? channel : undefined, list: () => [channel],
      async send(id, msg) { sent.push({ id, msg }); return { ok: true }; } },
  };
  const service = installWeixinApprovals(ctx, () => now);
  const inbound = (text, fields = {}, source = "channels") => events.get("channel.message.received")({ source,
    payload: { channelId: channel.id, platform: "weixin", senderId: "owner", conversationId: "owner",
      timestamp: new Date(now).toISOString(), messageId: randomUUID(), isDefaultConversation: true, text, ...fields } });
  const prepare = () => service.prepare({ run_id: "run_" + randomUUID(), action: "ops.restart" });
  const read = routes.get("GET /weixin-approvals"), create = routes.get("POST /weixin-approvals/pair");
  assert.equal(create.auth, "admin");
  await prepare();
  assert.equal(sent.length, 0);
  const command = create.handler({ body: { channelId: channel.id } }).body.command;
  await inbound(command, {}, "spoof");
  await inbound(command, { isDefaultConversation: false });
  assert.equal(read.handler({}).body.paired, false);
  await inbound(command);
  assert.equal(read.handler({}).body.paired, true);
  await prepare();
  const approve = sent.at(-1).msg.text.match(/同意 [A-Z2-7]{8}/)[0];
  await inbound(approve, { senderId: "other", conversationId: "other" });
  assert.equal(calls, 0);
  await inbound(approve);
  assert.equal(calls, 1);
  await inbound(approve);
  assert.equal(calls, 1);
  await prepare();
  const later = sent.at(-1).msg.text.match(/拒绝 [A-Z2-7]{8}/)[0];
  now += 11 * 60_000;
  await inbound(later);
  assert.equal(calls, 1);
  routes.get("DELETE /weixin-approvals").handler({});
  assert.equal(read.handler({}).body.paired, false);
});

test("media polling baselines existing events, deduplicates after reload, and attaches only registered public links", async () => {
  let now = 1_800_000_000_000, publicLink = true;
  const notices = [];
  const row = (id, title, at) => ({ id: String(id).repeat(32), title, at });
  let sample = [row(1, "older", now - 60000)];
  const entry = { record: { id: "fixture", name: "Jellyfin", driver: "jellyfin", baseUrl: "http://media", enabled: true },
    driver: { mediaEvents: async () => sample } };
  const services = new Map([
    ["gateway", { get: () => ({ enabled: true, ingressMode: "port" }), publicAllowed: () => publicLink,
      entryUrl: () => "https://example.test:8443/" }],
    ["notify", { send: async notice => { notices.push(notice); return { ok: true }; } }],
  ]);
  const ctx = { kv: memory(), getService: id => services.get(id) };
  const cfg = { entries: () => [entry], isCurrent: candidate => candidate === entry, signal: new AbortController().signal, now: () => now };
  let media = createMediaNotifications(ctx, cfg);
  assert.equal(media.status().enabled, false);
  media.configure({ enabled: true, proxySlug: "jellyfin" });
  await media.poll();
  assert.equal(notices.length, 0);
  now += 60000;
  sample = [...sample, row(2, "new movie\nhttps://wrong.test/path", now)];
  await media.poll();
  assert.equal(notices.length, 1);
  assert.equal(notices[0].weixinOnly, true);
  assert.equal(notices[0].url, "https://example.test:8443/");
  assert.doesNotMatch(notices[0].body, /wrong\.test/);
  media = createMediaNotifications(ctx, cfg);
  await media.poll();
  assert.equal(notices.length, 1);
  now += 60000;
  publicLink = false;
  entry.record.driver = "qbittorrent";
  sample = [...sample, row(3, "download", now)];
  await media.poll();
  assert.equal(notices[1].title, "qBittorrent 下载完成");
  assert.equal(notices[1].url, undefined);
});
