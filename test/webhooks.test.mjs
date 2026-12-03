import assert from "node:assert/strict";
import test from "node:test";
import { installNotificationCenter } from "../plugins/notification-center/host.mjs";

test("inbound hooks isolate credentials and scopes, normalize messages and use the existing inbox and Weixin routing", async () => {
  const kv = new Map(), routes = new Map(), sent = [], registered = new Set(), events = [];
  let now = 1_800_000_000_000;
  const channel = { id: "weixin:fixture", platform: "weixin", name: "Weixin", capabilities: { send: true } };
  kv.set("settings", { rules: [{ category: "media", minimum: "info", channels: [channel.id] }] });
  installNotificationCenter({
    kv: { get: key => structuredClone(kv.get(key)), set: (key, value) => kv.set(key, structuredClone(value)),
      delete: key => kv.delete(key), list: prefix => [...kv].filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, value: structuredClone(value) })) },
    channels: { list: () => [channel], send: async (id, message) => { sent.push({ id, message }); return { ok: true }; } },
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    registerSecret: secret => { registered.add(secret); return () => registered.delete(secret); },
    registerAction() {}, provideService() {}, onActivate() {}, onDispose() {},
    events: { on() {}, emit: (topic, context) => events.push({ topic, context }) },
  }, () => now);
  const route = (key, opts = {}) => routes.get(key).handler({ params: {}, query: {}, ...opts });
  const add = routes.get("POST /hooks");
  assert.equal(add.auth, "admin");
  const { raw } = add.handler({ body: { name: "Media", sourceLabel: "MoviePilot", category: "media",
    defaultLevel: "warn", defaultUrl: "https://media.example/", eventType: "notice.message" } });
  assert.equal(raw.status, 201);
  assert.equal(raw.headers.get("cache-control"), "no-store");
  const { hook, secret } = await raw.json();
  assert.match(secret, /^[a-f0-9]{64}$/);
  assert.equal(hook.allowPublic, false);
  assert.ok(registered.has(secret));
  assert.ok(!JSON.stringify(route("GET /hooks")).includes(secret));
  const params = { id: hook.id };
  const inbound = routes.get("POST /hooks/:id/:secret");
  assert.equal(inbound.maxBodyBytes, 128 * 1024);
  assert.equal(inbound.webhookToken(params), secret);
  const receive = (body, accessScope = "lan") => inbound.handler({ params, body, accessScope });
  const payload = { type: "notice.message", data: { title: "New\u0000 movie", text: "Hello\r\n" + secret, dedupKey: "mp-one" } };
  assert.equal((await receive(payload, "public")).status, 403);
  assert.deepEqual((await receive({ type: "system.event" })).body, { accepted: false });
  assert.equal((await receive(payload)).status, 202);
  assert.equal((await receive(payload)).status, 202);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { topic: "notification.webhook.received", context: {
    hookId: hook.id, hookName: "Media", category: "media", eventType: "notice.message",
    title: "New movie", body: "Hello\n[REDACTED]", level: "warn", source: "MoviePilot", url: "https://media.example/",
  } });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { id: channel.id, message: { title: "New movie", text: "Hello\n[REDACTED]", url: "https://media.example/" } });
  assert.equal((await route("GET /inbox")).body.groups[0].newest.level, "warn");
  assert.equal(route("GET /hooks").body.hooks[0].triggerCount, 2);
  assert.equal((await route("POST /hooks/:id/test", { params })).body.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(route("PUT /hooks/:id", { params, body: { name: "Generic", allowPublic: true, eventType: "" } }).body.name, "Generic");
  const rotated = await route("POST /hooks/:id/rotate", { params }).raw.json();
  assert.notEqual(rotated.secret, secret);
  assert.equal(inbound.webhookToken(params), rotated.secret);
  assert.ok(!registered.has(secret) && registered.has(rotated.secret));
  assert.equal((await receive({ text: "top-level", level: "info", url: "/runs" }, "public")).status, 202);
  assert.equal((await receive({ data: {} })).status, 422);
  for (let i = 0; i < 26; i++) assert.equal((await receive({ message: "Duplicate" })).status, 202);
  assert.equal((await receive({ content: "rate limited" })).status, 429);
  now += 60_000;
  assert.equal((await receive({ content: "After one minute" })).status, 202);
  const robot = await receive({ msgtype: "markdown", markdown: { title: "MoviePilot v3", text: "**入库完成**" } });
  assert.deepEqual(robot, { status: 200, body: { errcode: 0, errmsg: "ok", accepted: true } });
  assert.deepEqual(sent.at(-1).message, { title: "MoviePilot v3", text: "**入库完成**", url: "https://media.example/" });
  route("PUT /hooks/:id", { params, body: { enabled: false } });
  assert.equal((await receive({ title: "Disabled" })).status, 403);
  assert.equal(route("DELETE /hooks/:id", { params }).body.ok, true);
  assert.equal(inbound.webhookToken(params), undefined);
  assert.equal(registered.size, 0);
});
