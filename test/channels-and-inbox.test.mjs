import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createTransport } from "../src/channels/transport.mjs";
import { installChannelProvider } from "../src/channels/channel-host.mjs";
import { installNotificationCenter } from "../plugins/notification-center/host.mjs";
import { migrateNotifier } from "../scripts/migrate-notifier.mjs";
import { migrateChannels } from "../scripts/migrate-channels.mjs";
import { installChannels } from "../src/channels/entry.mjs";

function fixture() {
  const stores=new Map(), live=new Map(), services=new Map(), listeners=new Map(), events=[];
  const store=id=>{
    if (stores.has(id)) return stores.get(id);
    const records=new Map();
    const kv={
      get: key=>structuredClone(records.get(key)), set: (key,value)=>records.set(key,structuredClone(value)),
      delete: key=>records.delete(key), list: prefix=>[...records].sort(([a],[b])=>a.localeCompare(b)).filter(([key])=>key.startsWith(prefix)).map(([key,value])=>({key,value:structuredClone(value)})),
    };
    stores.set(id,kv);
    return kv;
  };
  function plugin(id) {
    const routes=new Map(), actions=new Map(), dispose=[], start=[];
    const ctx={
      kv:store(id),
      registerRoute: route=>routes.set(route.method+route.path,route),
      registerAction: action=>actions.set(action.id,action),
      onActivate: fn=>start.push(fn), onDispose: fn=>dispose.push(fn),
      events:{on: (event, handler)=>listeners.set(event,handler)},
      registerChannel(registration){
        assert.ok(!live.has(registration.id));
        live.set(registration.id,registration);
        return ()=>live.delete(registration.id);
      },
      provideService: (name,value)=>services.set(name,value),
      channels:{
        list:()=>[...live.values()].map(({id,platform,capabilities,name,getStatus})=>({id,platform,capabilities,name,...getStatus()})),
        send: async (id,message)=>live.get(id)?.send(message) ?? {ok:false,error:"channel_not_found",latencyMs:0},
        emitInbound: async message=>events.push(message),
      },
    };
    return {ctx, routes, actions, start:()=>start.forEach(fn=>fn()), close:()=>dispose.forEach(fn=>fn()),
      call: (route,body,params={},query={})=>routes.get(route).handler({body,params,query})};
  }
  return {store,plugin,services,events,listeners};
}

test("web inbox retains earlier notices and paginates while grouping and filtering", async () => {
  const world=fixture(), center=world.plugin("center");
  let now=Date.parse("2026-01-01T18:00:00Z");
  installNotificationCenter(center.ctx,()=>now++);
  center.start();
  const service=world.services.get("notify");
  const notice={title:"Ops report",body:"QNAP is available",topic:"docker.update",groupKey:"qnap"};
  const id=(await service.send(notice)).id;
  await service.send(notice);
  await service.send({title:"Invoice",body:"Due tomorrow",category:"billing"});
  let data=(await center.call("GET/inbox")).body;
  assert.equal(data.unread,3);
  assert.equal(data.groups.length,2);
  assert.equal(data.groups.find(g=>g.newest.category==="ops").items.length,2);
  assert.equal((await center.call("GET/inbox",undefined,{}, {category:"billing"})).body.groups.length,1);
  await center.call("PATCH/inbox/:id",{status:"archived"},{id});
  await center.call("POST/read-all",{});
  assert.equal((await center.call("GET/unread")).body.count,0);
  assert.equal((await center.call("GET/inbox",undefined,{}, {status:"archived"})).body.groups[0].newest.id,id);
  for(let i=0;i<500;i++) await service.send({title:"Retention",body:""});
  assert.equal(world.store("center").list("notice:").length,503);
  const first=(await center.call("GET/inbox",undefined,{}, {limit:"100"})).body;
  assert.equal(first.unread,500);
  assert.equal(first.nextOffset,100);
  const last=(await center.call("GET/inbox",undefined,{}, {offset:"499"})).body;
  assert.equal(last.groups.length,1);
  assert.equal(last.nextOffset,null);
  assert.equal((await center.call("GET/inbox",undefined,{}, {status:"archived"})).body.groups[0].newest.id,id);
  center.close();
});

test("matching routes send a real webhook and quiet hours and dedup apply to external delivery only", async t => {
  const inbox=[];
  const server=createServer(async(req,res)=>{
    let body="";
    for await(const chunk of req)body+=chunk;
    inbox.push({body:JSON.parse(body),auth:req.headers.authorization});
    res.writeHead(204).end();
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const world=fixture(), center=world.plugin("center"), webhook=world.plugin("channel-webhook");
  let now=Date.parse("2026-01-01T18:00:00Z");
  installNotificationCenter(center.ctx,()=>now++);
  installChannelProvider(webhook.ctx,"webhook",createTransport());
  center.start(); webhook.start();
  t.after(()=>{center.close();webhook.close();});
  const account=(await webhook.call("POST/channels",{name:"Fixture",enabled:true,type:"generic-webhook",
    config:{url:"http://127.0.0.1:"+server.address().port+"/inbox",token:"fixture-secret"}})).body;
  assert.doesNotMatch(JSON.stringify(account),/fixture-secret|127\.0\.0\.1/);
  const channel=account.channelId;
  await center.call("PUT/preferences",{desktop:false,runFailed:true,approvalRequested:true,quietStart:"23:00",quietEnd:"02:00",
    cooldown:60,rules:[{category:"ops",minimum:"warn",channels:[channel]}]});
  assert.equal((await center.call("GET/preferences")).body.channels.length,1);
  const notify=world.services.get("notify").send;
  assert.equal((await notify({title:"Ignored outside",body:"",category:"ops",level:"info"})).delivered.length,0);
  const message={title:"Alert",body:"QA",category:"ops",level:"warn",dedupKey:"same"};
  assert.equal((await notify(message)).delivered[0].ok,true);
  assert.equal((await notify(message)).delivered.length,0);
  now=Date.parse("2026-01-02T00:00:00Z");
  assert.equal((await notify({...message,dedupKey:"quiet"})).delivered.length,0);
  assert.equal((await notify({...message,dedupKey:"urgent",level:"error"})).delivered[0].ok,true);
  assert.equal(inbox.length,2);
  assert.equal(inbox[1].auth,"Bearer fixture-secret");
  assert.equal((await center.call("GET/unread")).body.count,5);
  await webhook.call("PUT/channels/:id",{name:"Fixture",enabled:false,type:"generic-webhook",config:{}},{id:account.id});
  assert.equal((await center.call("GET/preferences")).body.channels.length,0);
});

test("iLink stores reply context, QQ Gateway emits inbound, and OneBot has a per-account signed endpoint", async t => {
  const world=fixture();
  const weixin=world.plugin("channel-weixin"), qq=world.plugin("channel-qq");
  const controller=new AbortController();
  let stats=0, delivered;
  t.after(()=>{controller.abort();weixin.close();qq.close();});
  const transport={
    async receiveWeixin(_config,signal) {
      if (stats++) { await delay(60000,undefined,{signal}); return; }
      return {cursor:"new-cursor",messages:[{from_user_id:"owner", message_id:"w1",context_token:"wx-context",
        item_list:[{type:1,text_item:{text:"WeChat event"}}]}]};
    },
    async deliver(account,message){delivered={account,message};return "new-message";},
    async listenQq(_config,onEvent,signal,onReady){
      onReady();
      await onEvent({type:"group",openid:"g1",sender:"q1",text:"QQ event",messageId:"q-msg"});
      await delay(60000,undefined,{signal});
    },
  };
  const wechatId="weixin-fixture";
  weixin.ctx.kv.set("channel:"+wechatId,{id:wechatId,name:"wx",type:"weixin-ilink",enabled:true,receive:true,
    config:{token:"fixture-private",userId:"owner",baseUrl:"https://ilinkai.weixin.qq.com"}});
  const persistence = [];
  const save = weixin.ctx.kv.set;
  weixin.ctx.kv.set = (key, data) => { persistence.push(structuredClone(data)); save(key, data); };
  installChannelProvider(weixin.ctx,"weixin",transport);
  installChannelProvider(qq.ctx,"qq",transport);
  const qqBot=(await qq.call("POST/channels",{name:"QQ",enabled:true,receive:true,type:"qq-bot",
    config:{appId:"test-app",appSecret:"fixture-private"}})).body;
  const onebot=(await qq.call("POST/channels",{name:"OneBot",enabled:true,receive:true,type:"qq-onebot",
    config:{url:"http://127.0.0.1:3000",target:"123",signingSecret:"fixture-onebot-signing"}})).body;
  const endpoint=qq.routes.get("POST/events/:id");
  assert.equal(endpoint.signedWebhook({id:onebot.id}),"fixture-onebot-signing");
  assert.equal(endpoint.signedWebhook({id:qqBot.id}),undefined);
  weixin.start();qq.start();
  assert.equal((await endpoint.handler({params:{id:onebot.id},body:{post_type:"message",message_type:"private",
    self_id:1,user_id:123,message_id:-2,raw_message:"OneBot event"}})).status,204);
  await delay(20,undefined,{signal:controller.signal});
  const wechat=world.events.find(item=>item.channelId==="weixin:"+wechatId);
  assert.equal(wechat.contextToken,"wx-context");
  assert.equal(wechat.text,"WeChat event");
  assert.notEqual(persistence[0].config.cursor, "new-cursor");
  assert.deepEqual(persistence.at(-1).seen, ["owner\0w1"]);
  assert.equal(persistence.at(-1).config.cursor, "new-cursor");
  assert.equal(persistence.at(-1).contexts[0].token, "wx-context");
  assert.ok(world.events.some(item=>item.channelId===qqBot.channelId && item.conversationId==="group:g1"));
  assert.ok(world.events.some(item=>item.channelId===onebot.channelId && item.conversationId==="user:123"));
  await weixin.ctx.channels.send("weixin:"+wechatId,{text:"Reply",conversationId:"owner"});
  assert.equal(delivered.message.contextToken,"wx-context");
  assert.ok(Number.isSafeInteger(persistence.at(-1).lastOutbound.contextAgeSeconds));
  assert.doesNotMatch(JSON.stringify((await weixin.call("GET/settings")).body),/wx-context|fixture-private/);
});

test("iLink skips unchanged empty polls and persists a new cursor once", async t => {
  const world = fixture(), provider = world.plugin("channel-weixin");
  const key = "channel:fixture";
  provider.ctx.kv.set(key, { id: "fixture", name: "WeChat", type: "weixin-ilink", enabled: true, receive: true,
    config: { token: "fixture-token", cursor: "initial" } });
  const set = provider.ctx.kv.set;
  const writes = [];
  provider.ctx.kv.set = (name, value) => {
    if (name === key) writes.push(value.config.cursor);
    return set(name, value);
  };
  let polls = 0;
  let reached;
  const finished = new Promise(resolve => { reached = resolve; });
  installChannelProvider(provider.ctx, "weixin", {
    async receiveWeixin(config, signal) {
      if (++polls === 1) return { cursor: config.cursor, messages: [] };
      if (polls === 2) return { cursor: "advanced", messages: [] };
      reached();
      await delay(60_000, undefined, { signal });
    },
  });
  t.after(() => provider.close());
  provider.start();
  await finished;
  assert.deepEqual(writes, ["advanced"]);
});

test("Weixin retries a failed inbound handoff before advancing the cursor and accepts distinct zero-ID messages", {timeout:5000}, async t => {
  const world=fixture(), provider=world.plugin("channels");
  const key="channel:fixture", message=(id, text)=>({from_user_id:"owner", message_id:id,
    client_id:"client-"+text, item_list:[{type:1,text_item:{text}}]});
  provider.ctx.kv.set(key,{id:"fixture",name:"WeChat",type:"weixin-ilink",enabled:true,receive:true,
    config:{token:"fixture",userId:"owner",cursor:"before"}});
  let polls=0, attempts=0, done;
  const completed=new Promise(resolve=>{done=resolve;});
  provider.ctx.channels.emitInbound=async input=>{
    assert.equal(provider.ctx.kv.get(key).config.cursor,"before");
    if(++attempts===1) throw Error("temporary handoff failure");
    world.events.push(input);
  };
  installChannelProvider(provider.ctx,"weixin",{async receiveWeixin(config,signal) {
    if(++polls<=2) {
      assert.equal(config.cursor,"before");
      return {cursor:"after",messages:[message(0,"one"),message(0,"two")]};
    }
    assert.equal(config.cursor,"after");
    done();
    await delay(60000,undefined,{signal});
  }});
  t.after(provider.close);
  provider.start();
  await completed;
  const view=(await provider.call("GET/settings")).body.channels[0];
  assert.deepEqual(world.events.map(item=>item.text),["one","two"]);
  assert.equal(view.polling.lastBatch.accepted,2);
  assert.equal(view.polling.lastFailure.code,"channel_operation_failed");
});

test("legacy migration keeps account IDs, receipts and quiet settings and can be rerun", () => {
  const world=fixture(), old=world.store("notifier");
  old.set("channel:wechat-existing",{id:"wechat-existing",type:"weixin-ilink",name:"wx",enabled:true,config:{token:"fixture-private"}});
  old.set("settings",{quietStart:"23:00",quietEnd:"07:00",cooldown:200});
  old.set("history",[{at:Date.parse("2026-01-01"),channelId:"wechat-existing",type:"weixin-ilink",ok:true,latencyMs:42}]);
  assert.deepEqual(migrateNotifier(old,world.store),{preservedAccounts:1,preservedReceipts:1});
  assert.equal(world.store("channel-weixin").get("channel:wechat-existing").config.token,"fixture-private");
  const center=world.store("notification-center");
  assert.equal(center.get("settings").cooldown,200);
  assert.equal(center.get("settings").rules[0].channels[0],"weixin:wechat-existing");
  assert.equal(center.list("notice:").length,1);
  assert.deepEqual(migrateNotifier(old,world.store),{alreadyMigrated:true});
});

test("unified channel migration preserves account IDs and routing", async () => {
  const world = fixture();
  const original = { id: "same-id", type: "qq-onebot", name: "QQ", enabled: true, receive: true,
    config: { url: "http://localhost:30303", target: "42", signingSecret: "legacy-token-private" },
    seen: ["18"], contexts: [] };
  world.store("channel-qq").set("channel:same-id", original);
  world.store("channel-weixin").set("channel:offline-id", {
    id: "offline-id", name: "Disabled WeChat", type: "weixin-ilink", enabled: false, config: {},
  });
  assert.deepEqual(migrateChannels(world.store), { accounts: 2 });
  assert.deepEqual(migrateChannels(world.store), { accounts: 2 });
  const unified = world.plugin("channels"), center = world.plugin("notification-center");
  const captured = [];
  installChannels(unified.ctx, { deliver: async (account, message) => {
    captured.push({ name: account.name, message });
    return "result";
  } });
  installNotificationCenter(center.ctx);
  unified.start(); center.start();
  try {
    assert.deepEqual([...unified.actions.keys()], ["list", "send", "test"]);
    const account = (await unified.call("GET/qq/settings")).body.channels[0];
    assert.equal(account.channelId, "qq:same-id");
    assert.doesNotMatch(JSON.stringify(account), /legacy-token-private/);
    assert.equal((await unified.call("GET/weixin/settings")).body.channels.length, 1);
    const listed = (await unified.actions.get("list").handler({ input: {} })).data.channels;
    assert.deepEqual(listed.map(item => [item.id, item.status]), [["weixin:offline-id", "disabled"], ["qq:same-id", "ready"]]);
    assert.equal(unified.routes.get("POST/qq/events/:id").signedWebhook({ id: "same-id" }), original.config.signingSecret);
    assert.equal(world.services.has("channel-defaults"), false);
    assert.equal(listed.find(item => item.id === "qq:same-id").receiveEnabled, true);
    await unified.call("POST/qq/events/:id", { post_type: "message", message_type: "private",
      user_id: 42, self_id: 7, message_id: 19, raw_message: "hello" }, { id: "same-id" });
    assert.equal(world.events[0].channelId, "qq:same-id");
    assert.equal(world.events[0].isDefaultConversation, true);
    assert.equal((await unified.actions.get("test").handler({ input: { channelId: "qq:same-id" } })).ok, true);
    await center.call("PUT/preferences", { desktop: false, runFailed: false, approvalRequested: true, cooldown: 60,
      quietStart: "", quietEnd: "", rules: [{ category: "ops", minimum: "info", channels: ["qq:same-id"] }] });
    assert.equal((await world.services.get("notify").send({ title: "Alert", body: "Body", category: "ops" })).delivered[0].ok, true);
    assert.equal(captured.length, 2);
    const preferences = (await center.call("GET/preferences")).body.settings;
    await center.call("PUT/preferences", { ...preferences, runFailed: true });
    await world.listeners.get("core.run.failed")({
      source: "core", payload: { action: "channels.send", run_id: "channel-delivery-failure" },
    });
    assert.equal((await center.call("GET/inbox")).body.unread, 1);
  } finally { unified.close(); center.close(); }
});

test("WeChat activation enables inbound polling for a previously paused binding", async t => {
  const world = fixture(), provider = world.plugin("channels");
  provider.ctx.kv.set("channel:paused", { id: "paused", enabled: true, name: "WeChat", type: "weixin-ilink", receive: false,
    config: { token: "fixture", userId: "paired", context: "context" } });
  installChannelProvider(provider.ctx, "weixin", {
    async receiveWeixin(_config, signal) { await delay(60000, undefined, { signal }); },
  }, "/weixin");
  provider.start();
  t.after(provider.close);
  assert.equal(provider.ctx.channels.list()[0].receiveEnabled, false);
  await provider.call("POST/weixin/weixin/:id/activate", {}, { id: "paused" }, {}, AbortSignal.timeout(25));
  assert.equal(provider.ctx.channels.list()[0].receiveEnabled, true);
});

test("custom notification categories route using the configured local time zone", async () => {
  const world = fixture(), center = world.plugin("center");
  let attempted = 0;
  installNotificationCenter(center.ctx, () => Date.parse("2026-11-28T16:30:00Z"));
  installChannelProvider(center.ctx, "webhook", { deliver: async () => { attempted++; return "ok"; } });
  center.start();
  try {
    const { body: { channelId } } = await center.call("POST/channels", { name:"local", type:"generic-webhook", enabled:true,
      config:{ url:"http://127.0.0.1:31888" } });
    const { body: { settings } } = await center.call("GET/preferences");
    const prefs = { ...settings, quietZone: "Asia/Shanghai", quietStart: "00:00", quietEnd: "07:00",
      rules: [{ minimum: "warn", category: "calendar", channels: [channelId] }] };
    assert.equal((await center.call("PUT/preferences", prefs)).body.ok, true);
    const notify = world.services.get("notify");
    await notify.send({ title:"Quiet", body:"", category:"calendar", level: "warn" });
    assert.equal(attempted, 0);
    await notify.send({ title:"Urgent", body:"", category:"calendar", level: "error" });
    assert.equal(attempted, 1);
    assert.ok((await center.call("GET/preferences")).body.categories.includes("calendar"));
  } finally { center.close(); }
});

test("approval and failure are distinct; only definitively failed destinations retry immediately", async t => {
  const world = fixture(), center = world.plugin("notification-center"), sent = [];
  t.after(center.close);
  const channels = ["wx:1", "mail:1"];
  center.ctx.channels.list = () => channels.map(id => ({ id, platform: "webhook", capabilities: { send: true } }));
  let failure;
  center.ctx.channels.send = async (id, msg) => {
    sent.push([id, msg.title]);
    return failure && id === channels[0] ? { ok: false, error: failure } : { ok: true };
  };
  center.ctx.kv.set("settings", { rules: [{ category: "*", minimum: "info", channels }] });
  installNotificationCenter(center.ctx);
  center.start();
  const payload = { run_id: "run_01234567-0123-0123-0123-0123456789ab", action: "demo.run" };
  for (const event of ["core.approval.requested", "core.run.failed", "core.run.failed"])
    await world.listeners.get(event)({ source: "core", payload });
  assert.deepEqual(sent.map(([, title]) => title), ["Loom 有待审批运行", "Loom 有待审批运行", "Loom 运行失败", "Loom 运行失败"]);
  const notify = world.services.get("notify");
  const message = { source: "Workflows", title: "Report", body: "scanned", dedupKey: "flow:step", groupKey: "workflows:1" };
  failure = "weixin_rejected_errcode_-14";
  assert.equal((await notify.send(message)).ok, false);
  failure = null;
  assert.equal(await notify.retryFailed(message.dedupKey, message.groupKey), true);
  assert.equal(await notify.retryFailed(message.dedupKey, message.groupKey), false);
  assert.deepEqual(sent.slice(4).map(([id]) => id), [...channels, channels[0]]);
  failure = "timeout";
  message.dedupKey = "flow:next";
  assert.equal((await notify.send(message)).ok, false);
  const uncertain = await notify.send(message);
  assert.equal(uncertain.ok, false);
  assert.deepEqual(uncertain.delivered, []);
  assert.deepEqual(uncertain.suppressed.map(item => item.reason), ["unconfirmed", "delivered"]);
});

test("channel history isolates replies, preserves rejects, ages the selected token and omits private data", async t => {
  const provider = fixture().plugin("channel-weixin");
  t.after(provider.close);
  const kv = provider.ctx.kv;
  kv.set("channel:fixture", { id: "fixture", name: "WX", type: "weixin-ilink", enabled: true, receive: false,
    config: { token: "private-key", userId: "private-recipient", context: "private-context", baseUrl: "https://ilinkai.weixin.qq.com" },
    contexts: [{ id: "private-recipient", token: "private-context", receivedAt: Date.now() - 90_000_000 }]
  });
  let reject = true;
  installChannelProvider(provider.ctx, "weixin", createTransport({
    fetcher: async () => Response.json(reject ? { ret: -2, errcode: 103, errmsg: "private-text" } : { message_id: "private-id" })
  }));
  const send = (extra = {}) => provider.ctx.channels.send("weixin:fixture", { text: "private-body", ...extra });
  const history = async () => (await provider.call("GET/settings")).body.channels[0].recentOutbound;
  const first = await send();
  assert.equal(first.error, "weixin_rejected_ret_-2_errcode_103");
  assert.ok(first.contextAgeSeconds >= 90000);
  assert.match(first.deliveryId, /^[a-f0-9-]{36}$/);
  reject = false;
  const reply = await send({ replyTo: "private-id", contextToken: "private-different" });
  assert.equal(reply.contextAgeSeconds, undefined);
  const rows = await history();
  assert.deepEqual(rows.map(x => [x.kind, x.ok]), [["reply", true], ["default", false]]);
  assert.equal(rows[1].deliveryId, first.deliveryId);
  assert.equal(rows[1].error, first.error);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  await Promise.all(Array.from({length: 22}, () => send()));
  assert.equal((await history()).length, 20);
  assert.equal(new Set((await history()).map(row => row.deliveryId)).size, 20);
  assert.ok(!(await history()).some(row => row.deliveryId === first.deliveryId));
  const set = kv.set;
  kv.set = () => { throw new Error("private-store-error"); };
  t.mock.method(console, "warn", () => {});
  assert.equal((await send()).ok, true);
  assert.doesNotMatch(JSON.stringify(console.warn.mock.calls[0].arguments), /private/);
  kv.set = set;
  await provider.call("POST/weixin/:id/unbind", {}, {id: "fixture"});
  assert.deepEqual(await history(), []);
});

test("Feishu uses the registered SDK dispatcher, pairs only by DM and stops on disable", async t => {
  const world = fixture(), provider = world.plugin("channels");
  t.after(() => provider.close());
  const connected = Promise.withResolvers();
  let closed = false;
  const { EventDispatcher } = await import("../plugins/channels/generated-feishu.mjs");
  class Socket {
    constructor(options) { this.options = options; }
    async start({eventDispatcher}) { this.options.onReady(); connected.resolve(eventDispatcher); }
    close() { closed = true; }
  }
  installChannels(provider.ctx, createTransport({
    loadFeishu: async () => ({ EventDispatcher, WSClient: Socket }),
    fetcher: async url => Response.json(url.endsWith("/info") ? { code:0, bot:{ open_id:"ou_bot" } } :
      { code:0, tenant_access_token:"fake-token" }),
  }));
  provider.start();
  const body = { name:"Office", type:"feishu-bot", enabled:true, receive:true,
    config:{appId:"cli_0123456789abcdef",appSecret:"private-secret"} };
  const account = (await provider.call("POST/feishu/channels", body)).body;
  assert.match(account.channelId, /^feishu:/);
  assert.equal(account.ready,false);
  assert.ok(!JSON.stringify(account).includes("private-secret"));
  assert.equal((await provider.call("POST/feishu/channels", body)).body.error,"duplicate_feishu_listener");
  const {id} = account;
  const dispatcher = await connected.promise;
  const emit = (text, messageId, group = false, mention = "ou_bot", sender = "user") =>
    dispatcher.invoke({schema:"2.0",header:{event_type:"im.message.receive_v1"},
      event:{sender:{sender_type:sender,sender_id:{open_id:"ou_reader"}},message:{
        message_id:messageId,message_type:"text",chat_id:"oc_team",chat_type:group?"group":"p2p",
        content:JSON.stringify({text:group?"@_user_1 "+text:text}),
        mentions:[{key:"@_user_1",id:{open_id:mention}}]}}},
    {needCheck:false});
  const settings = async () => (await provider.call("GET/feishu/settings")).body.channels[0];
  const old = (await provider.call("POST/feishu/channels/:id/pair",{}, {id})).body;
  await provider.call("DELETE/feishu/channels/:id/pair/:challenge",undefined,{id,challenge:old.challengeId});
  await emit(old.code,"om_cancelled");
  assert.equal((await settings()).ready,false);
  const { code } = (await provider.call("POST/feishu/channels/:id/pair",{}, {id})).body;
  assert.match(code,/^LOOM-/);
  await emit(code,"om_1",true);
  assert.equal((await settings()).ready,false);
  await emit(code,"om_2");
  assert.equal((await settings()).config.target,"ou_reader");
  await emit("test","om_3");
  await emit("test","om_3");
  await emit("ignored","om_4",true,"ou_other");
  await emit("loop","om_5",false,"ou_bot","app");
  await emit("group","om_6",true);
  assert.deepEqual(world.events.map(row=>[row.conversationId,row.text,row.isDefaultConversation]),
    [["user:ou_reader","test",true],["group:oc_team","group",false]]);
  await provider.call("PATCH/feishu/channels/:id/receive",{receive:false},{id});
  assert.equal(closed,true);
  await emit("late","om_7");
  assert.equal(world.events.length,2);
  assert.equal((await provider.call("GET/webhook/settings")).body.channels.length,0);
});
