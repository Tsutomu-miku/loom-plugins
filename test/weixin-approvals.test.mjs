import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { installWeixinApprovals } from "../plugins/notification-center/weixin-approvals.mjs";

const memory = () => {
  const rows = new Map();
  return { get: k => rows.get(k), set: (k, v) => rows.set(k, structuredClone(v)), delete: k => rows.delete(k),
    list: prefix => [...rows].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) };
};
function fixture(t) {
  let now = Date.now(), activate, recipient = "bound";
  const sent = [], decisions = [], pending = new Map(), routes = new Map(), events = new Map();
  const channel = { id: "weixin-test", pluginId: "channels", platform: "weixin", status: "ready",
    capabilities: { receive: true, send: true } };
  const kv = memory();
  const ctx = { kv,
    actions: { catalog: () => [{ id: "connectors", actions: [{ id: "moviepilot_add_download", name: "添加 MoviePilot 下载" }] }] },
    onActivate(fn) { activate = fn; }, onDispose(fn) { t.after(fn); },
    runs: {
      listPending() { return [...pending.values()]; },
      decideWeixinBatch(ids, approve) {
        decisions.push({ ids, approve });
        return ids.map(id => pending.delete(id) ? { id, status: approve ? "queued" : "rejected" } : { id, error: "not_pending" });
      },
    },
    events: { on: (name, handler) => events.set(name, handler) },
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    channels: { list: () => [channel], get: id => id === channel.id ? channel : undefined,
      defaultWeixinRecipient: id => id === channel.id ? recipient : undefined,
      async send(_id, msg) { sent.push(msg); return { ok: true }; } },
  };
  const { prepare, service } = installWeixinApprovals(ctx, () => now);
  const event = (text, extra) => ({
    channelId: channel.id, conversationId: recipient, platform: "weixin", senderId: recipient, isDefaultConversation: true,
    timestamp: new Date(now).toISOString(), messageId: randomUUID(), text, ...extra,
  });
  const send = (text, extra, source = "channels") => events.get("channel.message.received")({ source, payload: event(text, extra) });
  const mode = routes.get("PUT /weixin-approvals");
  const switchOn = enabled => mode.handler({ body: { enabled, channelId: channel.id } });
  const advance = async ms => { now += ms; activate(); await new Promise(resolve => setTimeout(resolve, 30)); };
  function add(actor, { emit = true, input } = {}) {
    const run = { run_id: "run_" + randomUUID(), actor, action: "connectors.moviepilot_add_download", input };
    pending.set(run.run_id, run);
    if (emit) prepare(run);
    return run.run_id;
  }
  return { sent, decisions, pending, add, send, event, switchOn, advance, service, channel, kv, mode,
    changeRecipient(id) { recipient = id; } };
}
const codeIn = text => text.match(/\/approve (\d{4})/)?.[1];

test("explicit slash commands list existing and expired approvals, select items, and leave ordinary messages alone", async t => {
  const f = fixture(t);
  const old = f.add("human", { emit: false });
  assert.equal(f.mode.auth, "admin");
  await f.send("/approvals");
  assert.match(f.sent.at(-1).text, /未在此私聊启用/);
  assert.equal(f.switchOn(true).body.channelReady, true);
  const before = f.sent.length;
  for (const phrase of ["同意", "审批通过", "全部拒绝", "approve ABCDEFGH"])
    assert.equal(f.service.willHandle(f.event(phrase)), false);
  await f.send("同意");
  await f.send("/approvals", { senderId: "other", conversationId: "other" });
  await f.send("/approvals", { isDefaultConversation: false });
  await f.send("/approvals", {}, "other-plugin");
  assert.equal(f.sent.length, before);

  await f.send("/approvals");
  const first = codeIn(f.sent.at(-1).text);
  assert.match(f.sent.at(-1).text, /添加 MoviePilot 下载/);
  assert.match(f.sent.at(-1).text, new RegExp("\\n/reject " + first + "\\n"));
  assert.equal(f.service.activeCodes([old])[old].code, first);
  await f.advance(10 * 60_000 + 1);
  await f.send("/approve " + first);
  assert.match(f.sent.at(-1).text, /没有匹配的有效批次/);
  await f.send("/approvals");
  const renewed = codeIn(f.sent.at(-1).text);
  assert.match(renewed, /^\d{4}$/);
  assert.equal(f.service.activeCodes([old])[old].code, renewed);
  await f.send("/approve");
  assert.deepEqual(f.decisions, [{ ids: [old], approve: true }]);
  assert.match(f.sent.at(-1).text, /已通过 1 项：1\. 排队中/);
  await f.send("/approvals");
  assert.equal(f.sent.at(-1).text, "当前没有待审批项。");
});

test("legacy bindings preserve the pinned user, Bot retains 90 seconds, and decisions are one-time", async t => {
  const f = fixture(t);
  const route = createHash("sha256").update(JSON.stringify([f.channel.id, "bound", "bound"])).digest("hex");
  f.kv.set("weixin-approval:binding", { channelId: f.channel.id, generation: "legacy", route, createdAt: Date.now() });
  assert.equal(f.service.status().channelReady, true);
  const source = "agent:plugin:loom-bot";
  const first = [f.add(source, { input: { title: "示例资料" } }), f.add(source, { input: { title: "https://nas/?token=private" } }), f.add(source)];
  await f.advance(89_000);
  assert.equal(f.sent.length, 0);
  const { batches: [batch], covered } = f.service.claimForRuns(first, f.event("/help"));
  assert.deepEqual(covered, first);
  assert.equal(batch.items[0].detail, "示例资料");
  assert.equal(batch.items[1].detail, undefined);
  assert.match(f.service.formatBatch(batch), /\/approve \d{4}[\s\S]*\/reject \d{4}/);
  const partial = { messageId: "one-command" };
  await f.send("/approve 1 2", partial);
  await f.send("/approve 1 2", partial);
  assert.deepEqual(f.decisions, [{ ids: first.slice(0, 2), approve: true }]);
  assert.equal(f.sent.length, 1);
  const second = [f.add("schedule"), f.add("schedule")];
  await f.advance(1500);
  assert.equal(f.sent.length, 2);
  assert.equal(f.sent.at(-1).conversationId, "bound");
  const code = codeIn(f.sent.at(-1).text);
  assert.notEqual(code, batch.code);
  await f.send("/reject");
  assert.match(f.sent.at(-1).text, /多个待审批批次/);
  await f.send("/reject " + batch.code + " 3");
  await f.send("/approve " + code);
  assert.deepEqual(f.decisions.slice(1), [{ ids: [first[2]], approve: false }, { ids: second, approve: true }]);
  const late = f.add(source);
  await f.advance(90_000);
  assert.deepEqual(f.service.claimForRuns([late], f.event("/help")), { batches: [], covered: [late] });

  f.changeRecipient("someone-else");
  assert.equal(f.service.status().enabled, true);
  assert.equal(f.service.status().channelReady, false);
  await f.send("/approve");
  assert.equal(f.pending.has(late), true);
  assert.equal(f.switchOn(false).body.enabled, false);
  assert.equal(f.kv.list("weixin-approval:batch:").length, 0);
  await f.send("/approvals");
  assert.match(f.sent.at(-1).text, /未在此私聊启用/);
});
