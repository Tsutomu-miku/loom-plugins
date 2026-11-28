import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { apply as applyMemory } from "../plugins/memory/host.mjs";
import { engineEnvironment, createOutputReader } from "../plugins/loom-bot/engine.mjs";
import { installBot } from "../plugins/loom-bot/host.mjs";

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), "loom-agent-"));
  const services = new Map(), actions = new Map(), routes = new Map(), kv = new Map(), handlers = new Map(), stops = [];
  t.after(async () => {
    for (const stop of stops.reverse()) await stop();
    await rm(dataDir, { recursive: true, force: true });
  });
  const ctx = {
    dataDir, config: {}, kv, getService: id => services.get(id),
    channels: { list: () => [] }, events: { on: (id, listener) => handlers.set(id, listener) },
    provideService: (id, service) => services.set(id, service),
    onDispose: stop => stops.push(stop),
    registerRoute: route => routes.set(route.method + route.path, route.handler),
    registerAction: action => actions.set(action.id, action),
  };
  const call = (path, body, params = {}, query = {}) => routes.get(path)({ params, body, query });
  const action = (id, input, actor = "human:admin") => actions.get(id).handler({ input, actor });
  return { ctx, services, actions, handlers, call, action, kv };
}

test("Markdown edits, trigram and short Chinese searches, dedup and deletion stay in sync", async t => {
  const f = await fixture(t);
  applyMemory(f.ctx);
  const service = f.services.get("memory");
  assert.equal((await f.action("read_core", {}).then(result => result.data)).user.trim(), "# USER");
  await f.call("PUT/core", { target: "user", content: "# USER\n喜欢无糖燕麦拿铁\n" });
  assert.equal((await service.search("无糖燕麦"))[0].kind, "core");
  const input = { content: "升级后不要重启线上容器", source: "fixture", tags: ["运维"], dedupKey: "unique" };
  const saved = await f.action("remember", input);
  assert.ok(saved.ok);
  assert.equal((await service.remember({ ...input, content: "duplicate" })).id, saved.data.id);
  assert.equal((await service.search("容器", { tags: ["运维"], source: "fixture" }))[0].id, saved.data.id);
  assert.equal((await service.search("器")).length, 1);
  assert.equal((await service.search("容器", { source: "other" })).length, 0);
  const entries = (await f.action("list_daily", {})).data.items;
  assert.match(await readFile(join(f.ctx.dataDir, "daily", entries[0].date + ".md"), "utf8"), /线上容器/);
  assert.equal((await f.action("forget", { id: saved.data.id })).data.removed, true);
  assert.equal((await service.search("容器")).length, 0);
  await writeFile(join(f.ctx.dataDir, "MEMORY.md"), "# Custom\n青竹台灯");
  assert.equal((await f.action("search", { query: "青竹" })).data.items[0].source, "manual");
});

test("Bot persists native continuity and memory, switches engine, and serializes allowlisted inbound replies", async t => {
  const server = createServer((_, response) => response.end(JSON.stringify([{ id: "memory", actions: [{ id: "read_core", risk: "read" }] }])));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const f = await fixture(t);
  applyMemory(f.ctx);
  let revoked = 0;
  f.ctx.createMcpBridge = () => ({ env: { LOOM_API_URL: "http://127.0.0.1:" + server.address().port, LOOM_TOKEN: "fixture" },
    dispose() { revoked++; } });
  const invocations = [], deliveries = [];
  f.ctx.channels.send = async (id, message) => {
    if (!deliveries.length) await pause(50);
    deliveries.push({ id, ...message });
    return { ok: true };
  };
  installBot(f.ctx, async request => {
    invocations.push(request);
    const tools = request.prompt.includes("approval-probe") ? [{ action: "ops.confirm", status: "pending_approval", runId: "run_fixture" }] : [];
    return { text: "Acknowledged", nativeId: request.engine + "-fixture", tools };
  });
  const remembered = await f.action("send_message", { text: "/remember 喜欢无糖燕麦拿铁" });
  const id = remembered.data.sessionId;
  assert.match(remembered.data.reply.content, /已记住/);
  assert.match((await f.action("send_message", { sessionId: id, text: "/memory 燕麦" })).data.reply.content, /无糖燕麦/);
  await f.action("send_message", { sessionId: id, text: "以后使用简洁格式" });
  await f.action("send_message", { sessionId: id, text: "继续 memory probe" });
  assert.equal(invocations[1].nativeId, "codex-fixture");
  await f.action("send_message", { sessionId: id, text: "/engine dsh" });
  const approval = await f.action("send_message", { sessionId: id, text: "approval-probe" });
  assert.equal(invocations[2].engine, "dsh");
  assert.equal(invocations[2].nativeId, null);
  assert.match(invocations[2].prompt, /继续 memory probe/);
  assert.match(invocations[2].prompt, /无糖燕麦/);
  assert.match(approval.data.reply.content, /待人工审批/);
  assert.match((await f.action("send_message", { sessionId: id, text: "/tools" })).data.reply.content, /read_core/);
  await f.action("send_message", { sessionId: id, text: "/new" });
  assert.equal((await f.services.get("memory").search("简洁格式"))[0].kind, "daily");
  assert.equal((await f.action("send_message", { text: "blocked" }, "agent:plugin:loom-bot")).ok, false);
  assert.equal(revoked, 4);

  await f.call("PUT/settings", { enabledChannels: ["weixin:one", "qq:other"], allowedSenders: ["user-id"] });
  const inbound = f.handlers.get("channel.message.received");
  const message = { platform: "weixin", channelId: "weixin:one", senderId: "stranger", conversationId: "conversation", text: "blocked" };
  inbound({ payload: message });
  assert.equal(f.kv.get("denied").count, 1);
  for (const messageId of ["first", "second"]) inbound({ payload: { ...message, senderId: "user-id", messageId, contextToken: "context" } });
  for (let i = 0; i < 50 && deliveries.length < 2; i++) await pause(10);
  assert.deepEqual(deliveries.map(item => item.replyTo), ["first", "second"]);
  assert.equal(deliveries[0].contextToken, "context");
  assert.equal((await f.action("list_sessions", {})).data.sessions.filter(item => item.source === "channel").length, 1);
});

test("missing memory degrades, and runner output captures only safe MCP metadata", async t => {
  const f = await fixture(t);
  installBot(f.ctx);
  assert.match((await f.action("send_message", { text: "/remember something" })).data.reply.content, /尚未启用/);
  const env = engineEnvironment({ PATH: "/bin", MULTICA_TOKEN: "secret", LOOM_ADMIN_TOKEN: "secret", NODE_OPTIONS: "secret" }, "/sandbox");
  assert.deepEqual(env, { PATH: "/bin", TMPDIR: "/sandbox", TMP: "/sandbox", TEMP: "/sandbox", NO_COLOR: "1" });
  const { read, state } = createOutputReader("codex");
  read(JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", server: "loom", tool: "invoke_action",
    arguments: { fqn: "memory.remember", input: { secret: "not-retained" } },
    result: { content: [{ type: "text", text: JSON.stringify({ status: "pending_approval", run_id: "run_aabbccdd-8899-4123-aabb-001122334455" }) }] },
  } }));
  assert.equal(state.tools[0].status, "pending_approval");
  assert.doesNotMatch(JSON.stringify(state.tools), /not-retained/);
});
