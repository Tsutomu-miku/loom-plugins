import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { installNotifier } from "../plugins/notifier/host.mjs";
import { createTransport, ilinkBase } from "../plugins/notifier/transport.mjs";

test("official transports use scoped credentials and bind recipients", async () => {
  let retained;
  class FakeSocket extends EventTarget {
    readyState = 1;
    constructor(url) {
      super();
      assert.equal(url.host, "api.sgroup.qq.com");
      queueMicrotask(() => this.emit({ op: 10, d: { heartbeat_interval: 30000 } }));
    }
    emit(value) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) })); }
    send(message) {
      const payload = JSON.parse(message);
      assert.deepEqual(payload, { op: 2, d: { token: "QQBot qq-token", intents: 1 << 25, shard: [0, 1] } });
      queueMicrotask(() => {
        this.emit({ op: 0, t: "C2C_MESSAGE_CREATE", d: { content: "unrelated", author: { user_openid: "wrong" } } });
        this.emit({ op: 0, s: 1, t: "C2C_MESSAGE_CREATE", d: { content: "LOOM-sample", author: { user_openid: "right" } } });
      });
    }
    close() { this.readyState = 3; }
  }
  const transport = createTransport({ Socket: FakeSocket, async fetcher(url, request) {
    const path = new URL(url).pathname;
    const body = request.body && JSON.parse(request.body);
    assert.equal(request.redirect, "error");
    if (path.endsWith("/get_bot_qrcode")) {
      assert.equal(request.method, "POST");
      assert.deepEqual(body.local_token_list, []);
      return Response.json({ qrcode: "pair-code", qrcode_img_content: "https://weixin.qq.com/sample" });
    }
    if (path.endsWith("/get_qrcode_status")) return Response.json({ status: "confirmed", bot_token: "wx-token", ilink_user_id: "owner" });
    if (path.endsWith("/getupdates")) return Response.json({ msgs: [
      { message_type: 1, from_user_id: "other", context_token: "wrong" },
      { message_type: 1, from_user_id: "owner", context_token: "right" },
    ], get_updates_buf: "cursor" });
    if (path.endsWith("/sendmessage")) {
      assert.equal(request.headers.Authorization, "Bearer wx-token");
      assert.equal(body.msg.context_token, "right");
      return Response.json({ ret: 0, message_id: "wx-message-id" });
    }
    if (path.endsWith("/getAppAccessToken")) {
      assert.deepEqual(body, { appId: "sample", clientSecret: "qq-secret" });
      return Response.json({ access_token: "qq-token" });
    }
    if (path === "/gateway") return Response.json({ url: "wss://api.sgroup.qq.com/ws" });
    if (path === "/v2/users/right/messages") {
      retained = body;
      assert.equal(request.headers.Authorization, "QQBot qq-token");
      return Response.json({ id: "qq-message-id" });
    }
    throw new Error("unexpected destination");
  } });
  const login = await transport.startWeixin({});
  const session = await transport.pollWeixin({ qrcode: login.qrcode, baseUrl: ilinkBase });
  const config = { baseUrl: ilinkBase, token: session.bot_token, userId: session.ilink_user_id };
  const active = await transport.activateWeixin(config);
  assert.deepEqual(active, { cursor: "cursor", context: "right" });
  const message = { title: "Loom", body: "Test" };
  await transport.deliver({ type: "weixin-ilink", config: { ...config, ...active } }, message);
  const qq = { appId: "sample", appSecret: "qq-secret" };
  const destination = await transport.bindQq(qq, "LOOM-sample");
  assert.deepEqual(destination, { type: "user", openid: "right" });
  await transport.deliver({ type: "qq-bot", config: { ...qq, openid: destination.openid } }, message);
  assert.deepEqual(retained, { content: "Loom\nTest", msg_type: 0 });
  await assert.rejects(transport.activateWeixin({ ...config, baseUrl: "https://weixin.qq.com.example.org" }), /invalid_weixin_server/);
});

test("HTTP adapters recognize provider results and redact upstream failures", async () => {
  const calls = [];
  const replies = {
    "wxpusher.zjiecode.com": { code: 1000 },
    "www.pushplus.plus": { code: 200 },
    "sctapi.ftqq.com": { code: 0 },
  };
  const transport = createTransport({ async fetcher(raw, request) {
    const url = new URL(raw);
    calls.push({ url, request });
    if (url.pathname.includes("gettoken")) return Response.json({ errcode: 0, access_token: "temporary-value" });
    if (url.pathname.includes("message/send") && !replies[url.host]) return Response.json({ errcode: 0 });
    if (url.pathname.endsWith("send_group_msg")) return Response.json({ retcode: 0 });
    if (url.pathname.endsWith("feishu")) return Response.json({ code: 0 });
    if (url.pathname.endsWith("error")) return new Response("webhook credential: hidden", { status: 403 });
    return Response.json(replies[url.host] ?? { ok: true });
  } });
  const message = { title: "Test", body: "Loom" };
  const config = { token: "secret", target: "123", targetType: "group", url: "http://localhost:7878", corpId: "id", agentId: "3" };
  for (const type of ["wxpusher", "pushplus", "serverchan", "wecom-app", "qq-onebot"]) {
    await transport.deliver({ type, config }, message);
  }
  for (const [type, path] of [["feishu-webhook", "feishu"], ["generic-webhook", "generic"]]) {
    await transport.deliver({ type, config: { ...config, url: config.url + "/" + path } }, message);
  }
  assert.equal(calls.length, 8);
  await assert.rejects(transport.deliver({ type: "generic-webhook", config: { url: "https://example.test/error" } }, message),
    error => error.message === "HTTP 403");
});

test("required notification policies and host actions share real webhook delivery with encrypted-host KV semantics", async (t) => {
  const inbox = [];
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    inbox.push({ message: JSON.parse(text), authorization: request.headers.authorization });
    response.writeHead(204).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const routes = new Map(), actions = new Map(), events = new Map(), storage = new Map();
  let notify;
  let now = Date.parse("2026-01-01T00:01:00Z");
  installNotifier({
    kv: {
      get: key => structuredClone(storage.get(key)),
      set: (key, value) => storage.set(key, structuredClone(value)),
      delete: key => storage.delete(key),
      list: prefix => [...storage].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })),
    },
    registerRoute: entry => routes.set(entry.method + entry.path, entry.handler),
    registerAction: definition => actions.set(definition.id, definition),
    registerSecret() {},
    events: { on: (name, handler) => events.set(name, handler) },
    provideService(name, value) { assert.equal(name, "notify"); notify = value; },
    onDispose: fn => t.after(fn),
  }, createTransport(), () => now);
  const call = async (route, body, params) => routes.get(route)({ body, params, signal: t.signal });
  const { body: channel } = await call("POST/channels", { name: "Local", enabled: true, type: "generic-webhook",
    config: { url: "http://127.0.0.1:" + server.address().port + "/inbox", token: "fixture-secret" } });
  assert.equal(channel.type, "generic-webhook");
  assert.deepEqual(channel.stored.sort(), ["token", "url"]);
  assert.doesNotMatch(JSON.stringify(channel), /fixture-secret|127\.0\.0\.1/);
  const send = { title: "Loom", body: "Fixture", dedupKey: "test" };
  assert.equal((await notify.send(send)).delivered.length, 1);
  assert.equal((await notify.send(send)).skipped, "duplicate");
  const flags = { runFailed: true, approvalRequested: true, boardRuns: true, quietStart: "23:00", quietEnd: "02:00", cooldown: 60 };
  assert.ok((await call("PUT/settings", flags)).body.saved);
  assert.equal((await notify.send(send)).skipped, "muted");
  const action = await actions.get("test_channel").handler({ input: { channel_id: channel.id } }, { signal: t.signal });
  assert.equal(action.ok, true);
  now += 3 * 60 * 60 * 1000;
  await events.get("core.run.failed")({ source: "core", payload: { run_id: "run-fixture", action: "other.do" } });
  assert.equal(inbox.length, 3);
  assert.equal(inbox[2].message.topic, "core.run.failed");
  assert.equal(inbox[2].authorization, "Bearer fixture-secret");
  const status = await call("GET/settings");
  assert.equal(status.body.history.length, 3);
  assert.doesNotMatch(JSON.stringify(status.body), /fixture-secret|127\.0\.0\.1|run-fixture/);
});
