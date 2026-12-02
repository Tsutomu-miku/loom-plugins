import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installWeixinApprovals } from "../plugins/notification-center/weixin-approvals.mjs";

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

test("Weixin groups non-Bot runs, claims Bot batches, and consumes only the selected items once", async () => {
  let now = Date.now(), activate, dispose;
  const sent = [], decisions = [], routes = new Map(), events = new Map();
  const linked = { channelId: "weixin-test", conversationId: "bound" };
  const channel = { id: linked.channelId, pluginId: "channels", platform: "weixin", status: "ready",
    capabilities: { receive: true, send: true } };
  const ctx = { kv: memory(), actions: { catalog: () => [{ id: "connectors", actions: [{ id: "moviepilot_add_download", name: "添加 MoviePilot 下载" }] }] },
    onActivate(fn) { activate = fn; }, onDispose(fn) { dispose = fn; },
    runs: { decideWeixin() { throw Error("legacy route unexpected"); }, decideWeixinBatch(ids, approve) {
      decisions.push({ ids, approve });
      return ids.map(id => ({ id, status: approve ? "queued" : "rejected" }));
    } },
    events: { on: (name, handler) => events.set(name, handler) },
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    channels: { list: () => [channel], get: id => id === channel.id ? channel : undefined,
      async send(_id, msg) { sent.push(msg.text); return { ok: true }; } },
  };
  const service = installWeixinApprovals(ctx, () => now);
  const event = (text, extra) => ({
    ...linked, platform: "weixin", senderId: "bound", isDefaultConversation: true,
    timestamp: new Date(now).toISOString(), messageId: randomUUID(), text, ...extra,
  });
  const send = payload => events.get("channel.message.received")({ source: "channels", payload });
  const pair = routes.get("POST /weixin-approvals/pair").handler({ body: { channelId: channel.id } }).body.command;
  const paused = async (ms) => { now += ms; activate(); await new Promise(resolve => setTimeout(resolve, 20)); };
  const prepare = (actor, input) => {
    const id = "run_" + randomUUID();
    service.prepare({ run_id: id, actor, action: "connectors.moviepilot_add_download", input });
    return id;
  };
  try {
    await send(event(pair));
    assert.equal(service.service.willHandle(event("同意")), false);
    const actor = "agent:plugin:loom-bot";
    const first = [prepare(actor, { title: "示例影视" }), prepare(actor, { title: "https://nas/?token=private" }), prepare(actor)];
    assert.deepEqual(service.service.claimForRuns(first, { ...linked, conversationId: "unbound" }).covered, []);
    const { batches: [batch], covered } = service.service.claimForRuns(first, linked);
    assert.deepEqual(covered, first);
    assert.match(batch.code, /^\d{4}$/);
    assert.equal(batch.items[0].detail, "示例影视");
    assert.equal(batch.items[1].detail, undefined);
    assert.match(service.service.formatBatch(batch), /添加 MoviePilot 下载[\s\S]*```\n同意 \d{4}\n```/);
    assert.equal(service.service.willHandle(event("同意 1 2")), true);
    assert.equal(service.service.willHandle(event("同意", { senderId: "wrong", conversationId: "wrong" })), false);
    const partial = event("同意 1 2");
    await send(partial);
    assert.deepEqual(decisions, [{ ids: first.slice(0, 2), approve: true }]);
    assert.match(sent.at(-1), /^已放行 2 项/);
    const count = sent.length;
    await send(partial);
    assert.equal(sent.length, count);

    const second = [prepare("schedule"), prepare("schedule")];
    await paused(1500);
    assert.equal(sent.length, count + 1);
    const code = sent.at(-1).match(/同意 (\d{4})/)[1];
    assert.notEqual(code, batch.code);
    await send(event("全部同意"));
    assert.match(sent.at(-1), /多个待审批批次/);
    assert.equal(decisions.length, 1);
    await send(event("拒绝 " + batch.code + " 3"));
    await send(event("approve all " + code));
    assert.deepEqual(decisions.slice(1), [{ ids: [first[2]], approve: false }, { ids: second, approve: true }]);
    assert.equal(service.service.willHandle(event("同意")), false);

    const late = prepare(actor);
    await paused(15_000);
    const fallbackCount = sent.length;
    assert.match(sent.at(-1), /同意 \d{4}/);
    assert.deepEqual(service.service.claimForRuns([late], linked), { batches: [], covered: [late] });
    await paused(10 * 60_000);
    assert.equal(sent.length, fallbackCount);
    assert.equal(service.service.willHandle(event("拒绝")), false);
  } finally { dispose(); }
});
