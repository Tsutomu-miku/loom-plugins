import assert from "node:assert/strict";
import test from "node:test";
import { createTransport, ilinkBase } from "../src/channels/transport.mjs";
import { openWeixinTyping } from "../src/channels/weixin-typing.mjs";

test("WeChat typing stops at its deadline and releases the lease exactly once", async t => {
  const keepAlive = setTimeout(() => {}, 5_000);
  t.after(() => clearTimeout(keepAlive));
  const statuses = [];
  const ended = Promise.withResolvers();
  const stop = openWeixinTyping(async () => "ticket", async (ticket, status) => {
    assert.equal(ticket, "ticket");
    statuses.push(status);
  }, new AbortController().signal, { maxDuration: 20, onClosed: ended.resolve });
  await ended.promise;
  await stop();
  await stop();
  assert.deepEqual(statuses, [1, 2]);
});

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

test("Weixin rejects include bounded numeric diagnostics only", async () => {
  const account = { type: "weixin-ilink", config: { token: "fixture", userId: "fixture", context: "fixture", baseUrl: ilinkBase } };
  for (const [errcode, expected] of [[-14, "weixin_rejected_ret_1_errcode_-14"], ["private", "weixin_rejected_ret_1"]]) {
    const transport = createTransport({ fetcher: async () => Response.json({ ret: 1, errcode, errmsg: "private" }) });
    await assert.rejects(transport.deliver(account, { text: "fixture" }), { message: expected });
  }
});

test("Feishu app sends to an Open ID or Chat ID and requires an explicit provider acknowledgement", async () => {
  const requests = [];
  let reject = false;
  const transport = createTransport({ fetcher:async (url,init)=>{
    const payload = JSON.parse(init.body);
    if(url.endsWith("/tenant_access_token/internal")){
      assert.deepEqual(payload,{app_id:"cli_example",app_secret:"secret"});
      return Response.json({code:0,tenant_access_token:"access"});
    }
    assert.equal(init.headers.Authorization,"Bearer access");
    assert.equal(JSON.parse(payload.content).text,"Report\n你好");
    requests.push([url,payload.receive_id]);
    return Response.json(reject ? {code:1234,msg:"private"} : {code:0,data:{message_id:"om_confirmed"}});
  }});
  const send = conversationId => transport.deliver({type:"feishu-bot",config:{
    appId:"cli_example",appSecret:"secret",target:"ou_default"}},{title:"Report",text:"你好",conversationId});
  assert.equal(await send(),"om_confirmed");
  await send("group:oc_team");
  await send("user:ou_reader");
  const api = "https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=";
  assert.deepEqual(requests,[[api+"open_id","ou_default"],[api+"chat_id","oc_team"],[api+"open_id","ou_reader"]]);
  await assert.rejects(send("group:ou_wrong"),/invalid_target/);
  reject = true;
  await assert.rejects(send(),{message:"feishu_rejected"});
});
