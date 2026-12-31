import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { apply as applyMemory } from "../plugins/memory/host.mjs";
import { engineEnvironment, createOutputReader } from "../plugins/ai-engines/runner.mjs";
import { markdown } from "../plugins/loom-bot/ui/markdown.js";
import { mount as mountBot } from "../plugins/loom-bot/ui/entry.js";
import { scopedDshConfig } from "../plugins/ai-engines/dsh-models.mjs";
import { installBot } from "../plugins/loom-bot/host.mjs";
import { installChannelProvider } from "../src/channels/channel-host.mjs";
import { createTransport, ilinkBase } from "../src/channels/transport.mjs";

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), "loom-agent-"));
  const services = new Map(), actions = new Map(), routes = new Map(), kv = new Map(), handlers = new Map(), stops = [];
  t.after(async () => {
    for (const stop of stops.reverse()) await stop();
    await rm(dataDir, { recursive: true, force: true });
  });
  const ctx = {
    dataDir, config: {}, kv, getService: id => services.get(id),
    channels: { list: () => [], get: () => ({ capabilities: { receive: true }, receiveEnabled: true }) },
    engines: { list: () => [], get: () => undefined }, events: { on: (id, listener) => handlers.set(id, listener) },
    provideService: (id, service) => services.set(id, service),
    onDispose: stop => stops.push(stop),
    registerRoute: route => routes.set(route.method + route.path, route.handler),
    registerAction: action => actions.set(action.id, action),
  };
  const call = (path, body, params = {}, query = {}) => routes.get(path)({ params, body, query });
  const action = (id, input, actor = "human:admin") => actions.get(id).handler({ input, actor });
  return { ctx, services, actions, handlers, routes, call, action, kv };
}

test("older conversations remain addressable and earlier messages have a cursor", async t => {
  const f = await fixture(t);
  installBot(f.ctx);
  const old=(await f.call("POST/sessions",{title:"Earlier thread"})).body;
  const db=new DatabaseSync(join(f.ctx.dataDir,"bot.sqlite"));
  try {
    const newer=db.prepare("INSERT INTO sessions(id,title,source,engine,created_at,updated_at,locale) VALUES (?,?,'web','',?,?,'en')");
    const insert=db.prepare("INSERT INTO messages(session_id,role,content,tools,created_at) VALUES (?,'user',?,'[]',?)");
    for(let n=0;n<100;n++)newer.run("fixture-"+n,"New thread "+n,"2099-01-01","2099-01-01");
    for(let n=0;n<117;n++)insert.run(old.id,"message "+n,"2026-12-01");
  } finally { db.close(); }
  const state=(await f.call("GET/sessions",undefined,{}, {thread:old.id})).body;
  assert.equal(state.thread.session.id,old.id);
  assert.equal(state.nextSessionOffset,100);
  assert.equal(state.thread.messages.length,100);
  const older=(await f.call("GET/sessions/:id",undefined,{id:old.id},{before:String(state.thread.nextBefore)})).body;
  assert.equal(older.messages.length,17);
  assert.equal(older.messages[0].content,"message 0");
  assert.equal(older.nextBefore,null);
  assert.deepEqual((await f.call("GET/sessions",undefined,{}, {offset:"100"})).body.sessions.map(row=>row.id),[old.id]);
});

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

test("Bot /save archives and redacts a note without using the engine or fetching a local URL", async t => {
  const f = await fixture(t);
  applyMemory(f.ctx);
  installBot(f.ctx);
  const reply = await f.action("send_message", { text: "/save #账单 续费30元 http://127.0.0.1/ test token=private" });
  assert.match(reply.data.reply.content, /已归档/);
  const [clip] = await f.services.get("memory").search("续费", { source: "clip", tags: ["账单"] });
  assert.match(clip.content, /http:\/\/127.0.0.1/);
  assert.doesNotMatch(clip.content, /private/);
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
  const engines = ["codex", "any-engine"].map(id => ({ id, supportsMcp: true, status: "ready" }));
  f.ctx.engines = { list: () => engines, get: id => engines.find(engine => engine.id === id), listModels: async () => [{ id: "dynamic/model" }], async run(engine, request) {
    invocations.push({ ...request, engine });
    const tools = request.prompt.includes("approval-probe") ? [
      { action: "ops.confirm", status: "pending_approval", runId: "run_00000000-0000-4000-8000-000000000001" },
    ] : [];
    return { ok: true, text: "Acknowledged", nativeSessionId: engine + "-fixture", tools };
  } };
  installBot(f.ctx);
  const remembered = await f.action("send_message", { text: "/remember 喜欢无糖燕麦拿铁" });
  const id = remembered.data.sessionId;
  assert.match(remembered.data.reply.content, /已记住/);
  assert.match((await f.action("send_message", { sessionId: id, text: "/memory 燕麦" })).data.reply.content, /无糖燕麦/);
  await f.action("send_message", { sessionId: id, text: "以后使用简洁格式" });
  await f.action("send_message", { sessionId: id, text: "继续 memory probe" });
  assert.equal(invocations[1].nativeSessionId, "codex-fixture");
  await f.action("send_message", { sessionId: id, text: "/engine any-engine" });
  await f.action("send_message", { sessionId: id, text: "/model dynamic/model" });
  const approval = await f.action("send_message", { sessionId: id, text: "approval-probe" });
  assert.equal(invocations[2].engine, "any-engine");
  assert.equal(invocations[2].model, "dynamic/model");
  assert.equal(invocations[2].nativeSessionId, null);
  assert.match(invocations[2].prompt, /继续 memory probe/);
  assert.match(invocations[2].prompt, /无糖燕麦/);
  assert.equal(approval.data.reply.content, "Acknowledged");
  assert.equal(approval.data.reply.tools[0].status, "pending_approval");
  assert.equal(revoked, 4);
  assert.match((await f.action("send_message", { sessionId: id, text: "/tools" })).data.reply.content, /read_core/);
  await f.action("send_message", { sessionId: id, text: "/new" });
  assert.equal(invocations.length, 3);
  assert.equal((await f.services.get("memory").search("简洁格式")).length, 0);
  assert.ok(f.services.get("bot-history").listRecentSince(0).messages.some(message => message.content === "以后使用简洁格式"));
  assert.equal((await f.action("send_message", { text: "blocked" }, "agent:plugin:loom-bot")).ok, false);
  assert.equal(revoked, 5);

  await f.call("PUT/settings", { enabledChannels: ["telegram:one"], allowedSenders: ["user-id"] });
  const inbound = f.handlers.get("channel.message.received");
  const message = { platform: "telegram", channelId: "telegram:one", senderId: "stranger", conversationId: "conversation", text: "blocked" };
  inbound({ payload: message });
  assert.equal(f.kv.get("diagnostic:telegram:one").rejected, 1);
  for (const messageId of ["first", "second"]) inbound({ payload: { ...message, senderId: "user-id", messageId, contextToken: "context" } });
  for (let i = 0; i < 50 && deliveries.length < 2; i++) await pause(10);
  assert.deepEqual(deliveries.map(item => item.replyTo), ["first", "second"]);
  assert.equal(deliveries[0].contextToken, "context");
  assert.ok(f.kv.get("diagnostic:telegram:one").reply);
  assert.equal((await f.action("list_sessions", {})).data.sessions.filter(item => item.source === "channel").length, 1);
});

test("the Bot stops an authorized channel's typing before the final reply", async t => {
  const f = await fixture(t);
  const steps = [];
  f.ctx.channels.get = () => ({ capabilities: { receive: true, typing: true }, receiveEnabled: true });
  f.ctx.channels.setTyping = async (_id, event) => {
    assert.equal(event.conversationId, "owner");
    steps.push(event.active ? "typing started" : "typing stopped");
    return true;
  };
  const engine = { id: "codex", status: "ready" };
  f.ctx.engines = { list: () => [engine], get: () => engine, async run(_engine, request) {
    steps.push("engine");
    assert.equal(typeof request.onProgress, "function");
    return { ok: true, text: "Final" };
  } };
  f.ctx.channels.send = async (_id, message) => {
    steps.push("message");
    assert.equal(message.text, "Final");
    return { ok: true };
  };
  installBot(f.ctx);
  await f.call("PUT/settings", { enabledChannels: ["weixin:test"], allowedSenders: ["owner"] });
  f.handlers.get("channel.message.received")({ payload: { platform: "weixin", channelId: "weixin:test",
    conversationId: "owner", senderId: "owner", text: "fixture", contextToken: "fixture-context" } });
  for (let i = 0; i < 50 && steps.length < 4; i++) await pause(10);
  assert.deepEqual(steps, ["typing started", "engine", "typing stopped", "message"]);
});

test("Bot extends the idle deadline for tool and model activity and honors manual stop", async t => {
  const f = await fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const engine = { id: "codex", status: "ready" };
  let started;
  f.ctx.engines = { list: () => [engine], get: () => engine, async run(_id, request) {
    const result = Promise.withResolvers();
    request.signal.addEventListener("abort", () => result.resolve({ ok: false, errorCode: "stopped" }), { once: true });
    started.resolve({ request, finish: result.resolve });
    return result.promise;
  } };
  installBot(f.ctx);
  assert.ok(f.actions.get("send_message").timeout_seconds > 360);
  const sessionId = (await f.call("POST/sessions", {})).body.id;
  const begin = text => {
    started = Promise.withResolvers();
    const reply = f.call("POST/sessions/:id/messages", { text }, { id: sessionId });
    return { reply, activity: started.promise };
  };

  const active = begin("Keep working");
  const { request, finish } = await active.activity;
  t.mock.timers.tick(120_000);
  request.onProgress({ id: "call", tool: "catalog_list", phase: "start" });
  t.mock.timers.tick(120_000);
  assert.equal(request.signal.aborted, false);
  request.onProgress({ id: "call", tool: "catalog_list", phase: "end" });
  t.mock.timers.tick(120_000);
  request.onPreview("Answer in progress");
  t.mock.timers.tick(120_000);
  assert.equal(request.signal.aborted, false);
  finish({ ok: true, text: "Done" });
  assert.equal((await active.reply).body.reply.content, "Done");
  request.onProgress({ id: "late", phase: "end" });
  t.mock.timers.tick(180_000);
  assert.equal(request.signal.aborted, false);

  const silent = begin("Idle test");
  const { request: silentRequest } = await silent.activity;
  t.mock.timers.tick(179_999);
  assert.equal(silentRequest.signal.aborted, false);
  silentRequest.onEvent("status", "Sending heartbeat");
  t.mock.timers.tick(1);
  assert.equal(silentRequest.signal.reason.name, "TimeoutError");
  assert.equal((await silent.reply).body.reply.error_code, "engine_idle_timeout");

  const pending = begin("Manual stop");
  const { request: pendingRequest } = await pending.activity;
  pendingRequest.onProgress({ id: "call", phase: "start" });
  await f.call("POST/sessions/:id/stop", {}, { id: sessionId });
  assert.equal(pendingRequest.signal.aborted, true);
  assert.equal((await pending.reply).body.reply.error_code, "stopped");
});

test("the Bot reads the native catalog without creating a loopback bridge", async t => {
  const f = await fixture(t);
  f.ctx.actions = { catalog(filters) {
    assert.deepEqual(filters, { enabled: true });
    return [{ id: "native", name: "Native", actions: [
      { id: "read_fixture", risk: "read" },
      { id: "confirm_fixture", name: "Confirm action", risk: "confirm", description: "Synthetic confirm action." },
      { id: "locked_fixture", risk: "confirm", confirm_always: true },
    ] }];
  } };
  installBot(f.ctx);
  assert.match((await f.action("send_message", { text: "/tools" })).data.reply.content, /read_fixture/);
  const { body } = await f.call("GET/settings");
  assert.deepEqual(body.settings.autoApproveActions, []);
  assert.deepEqual(body.capabilities, [{ id: "native", name: "Native", count: 3, actions: [
    { fqn: "native.read_fixture", name: "read_fixture", risk: "read", confirmAlways: false, description: "" },
    { fqn: "native.confirm_fixture", name: "Confirm action", risk: "confirm", confirmAlways: false, description: "Synthetic confirm action." },
    { fqn: "native.locked_fixture", name: "locked_fixture", risk: "confirm", confirmAlways: true, description: "" },
  ] }]);
  assert.equal((await f.call("PUT/settings", { autoApproveActions: ["native.read_fixture"] })).status, 422);
  const selected = await f.call("PUT/settings", { autoApproveActions: ["native.confirm_fixture"] });
  assert.deepEqual(selected.body.settings.autoApproveActions, ["native.confirm_fixture"]);
  const locked = await f.call("PUT/settings", { autoApproveActions: ["native.locked_fixture"] });
  assert.equal(locked.status, 422);
  assert.deepEqual((await f.call("GET/settings")).body.settings.autoApproveActions, ["native.confirm_fixture"]);
});

test("Bot resolves global, channel and per-session engine settings and records the model used", async t => {
  const f = await fixture(t);
  const engines = [
    { id: "dsh", name: "DSH", status: "ready", defaultModel: "dsh-basic" },
    { id: "codex", name: "Codex", status: "ready", defaultModel: "codex-basic" },
  ];
  const requests = [], deliveries = [];
  const running = Promise.withResolvers(), release = Promise.withResolvers();
  f.ctx.engines = {
    list: () => engines, get: id => engines.find(item => item.id === id),
    listModels: async id => (id === "codex" ? ["gpt-fixture", "gpt-next"] : ["dsh-other"]).map(id => ({ id })),
    async run(engine, request) {
      requests.push({ engine, model: request.model, native: request.nativeSessionId });
      if (request.prompt.includes("blocked response")) { running.resolve(); await release.promise; }
      return { ok: true, text: "Acknowledged", nativeSessionId: engine + "-native" };
    },
  };
  f.ctx.channels.send = async (_id, message) => { deliveries.push(message); return { ok: true }; };
  installBot(f.ctx);
  t.after(release.resolve);
  const put = body => f.call("PUT/settings", body);
  await put({ engine: "dsh", enabledChannels: ["weixin:one"], allowedSenders: ["sender"] });
  const web = (await f.call("POST/sessions", { title: "Web" })).body;
  const messages = id => f.call("GET/sessions/:id", {}, { id }).then(({ body }) => body.messages);
  const list = () => f.call("GET/sessions").then(({ body }) => body.sessions);
  const select = (id, body) => f.call("PATCH/sessions/:id/engine", body, { id });
  const inbound = f.handlers.get("channel.message.received");
  const post = (id, text) => inbound({ payload: { platform: "weixin", channelId: "weixin:one", senderId: "sender", conversationId: "conversation", messageId: id, text } });
  const waitDelivered = async count => {
    for (let attempt = 0; attempt < 80 && deliveries.length < count; attempt++) await pause(10);
    assert.equal(deliveries.length, count);
  };
  assert.deepEqual({ engine: web.engine, model: web.model, effective: web.effectiveEngine }, { engine: null, model: null, effective: "dsh" });
  post("first", "first request");
  await waitDelivered(1);
  const channel = (await list()).find(item => item.source === "channel");
  assert.equal(channel.engine, null);
  await select(web.id, { engine: "dsh", model: "dsh-other" });
  await select(channel.id, { engine: "dsh" });
  post("second", "blocked response");
  await running.promise;
  try {
    assert.equal((await put({ engine: "codex", model: "gpt-fixture", applyToExisting: "channels" })).body.updatedSessions, 1);
  } finally { release.resolve(); }
  await waitDelivered(2);
  assert.equal((await list()).find(item => item.id === web.id).effectiveEngine, "dsh");
  post("third", "after reset");
  await waitDelivered(3);
  assert.deepEqual(requests.at(-1), { engine: "codex", model: "gpt-fixture", native: null });
  assert.equal((await list()).find(item => item.id === channel.id).engine, null);
  assert.deepEqual((await messages(channel.id)).filter(item => item.role === "assistant").map(item => [item.engine, item.model]),
    [["dsh", "dsh-basic"], ["dsh", "dsh-basic"], ["codex", "gpt-fixture"]]);
  assert.deepEqual((await select(web.id, { engine: "codex" })).body.session.model, null);
  await f.action("send_message", { sessionId: web.id, text: "using inherited model" });
  assert.deepEqual(requests.at(-1), { engine: "codex", model: "gpt-fixture", native: null });
  await select(web.id, { engine: "codex", model: "gpt-next" });
  const reset = await f.action("send_message", { sessionId: web.id, text: "/new" });
  assert.match(reset.data.reply.content, /Codex \(gpt-fixture\)/);
  assert.equal((await list()).find(item => item.id === web.id).engine, null);
  await f.action("send_message", { sessionId: web.id, text: "continuity starts fresh" });
  await put({ model: "gpt-next" });
  await f.action("send_message", { sessionId: web.id, text: "new inherited model" });
  assert.deepEqual(requests.at(-1), { engine: "codex", model: "gpt-next", native: null });
  assert.equal((await put({ applyToExisting: "all" })).body.updatedSessions, 2);
  assert.equal((await put({ applyToExisting: "incorrect" })).status, 422);
});

test("Bot upgrades legacy overrides and keeps historical message provenance", async t => {
  const f = await fixture(t);
  const id = "01234567-0123-0123-0123-0123456789ab";
  const db = new DatabaseSync(join(f.ctx.dataDir, "bot.sqlite"));
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, platform TEXT,
    channel_id TEXT, conversation_id TEXT, sender_id TEXT, sender_name TEXT, engine TEXT NOT NULL,
    native_id TEXT, context_after INTEGER NOT NULL DEFAULT 0, extracted_after INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, model TEXT, locale TEXT, UNIQUE(channel_id,conversation_id));
    CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id),
    role TEXT NOT NULL, content TEXT NOT NULL, engine TEXT, tools TEXT NOT NULL, created_at TEXT NOT NULL, error_code TEXT);`);
  db.prepare("INSERT INTO sessions(id,title,source,engine,native_id,created_at,updated_at,model,locale) VALUES (?, 'Old', 'web', 'dsh', 'legacy-native', '', '', '', 'en')").run(id);
  db.prepare("INSERT INTO messages(session_id,role,content,engine,tools,created_at) VALUES (?, 'assistant', 'Old reply', 'dsh', '[]', '')").run(id);
  db.close();
  const engines = [{ id: "codex", name: "Codex", status: "ready" }, { id: "dsh", name: "DSH", status: "ready" }];
  f.ctx.engines = { list: () => engines, get: id => engines.find(item => item.id === id), async run(engine, request) {
    assert.equal(engine, "dsh");
    assert.equal(request.nativeSessionId, null);
    return { ok: true, text: "New reply", nativeSessionId: "new-native", model: "reported-model" };
  } };
  installBot(f.ctx);
  const read = () => f.call("GET/sessions/:id", {}, { id }).then(({ body }) => body);
  const { session, messages } = await read();
  assert.equal(session.engine, "dsh");
  assert.equal(session.model, null);
  assert.deepEqual(messages.map(item => [item.content, item.engine, item.model]), [["Old reply", "dsh", null]]);
  const response = await f.action("send_message", { sessionId: id, text: "first after upgrade" });
  assert.equal(response.data.reply.model, "reported-model");
  const { messages: stored } = await read();
  assert.equal(stored.find(item => item.content === "New reply").model, "reported-model");
});

test("Loom Bot returns the requested history with its session list only when requested", async t => {
  const f = await fixture(t);
  installBot(f.ctx);
  const list = query => f.call("GET/sessions", {}, {}, query).then(({ body }) => body);
  assert.equal((await list({ thread: "latest" })).thread, null);
  const { body: first } = await f.call("POST/sessions", { title: "Saved conversation" });
  await f.call("POST/sessions/:id/messages", { text: "/help" }, { id: first.id });
  await f.call("POST/sessions", { title: "Other conversation" });
  assert.equal(Object.hasOwn(await list({}), "thread"), false);
  const selected = await list({ thread: first.id });
  assert.equal(selected.thread.session.id, first.id);
  assert.equal(selected.thread.messages[0].content, "/help");
  const latest = await list({ thread: "missing" });
  assert.equal(latest.thread.session.id, latest.sessions[0].id);
});

test("Loom Bot renders saved history before slow engine and model discovery", async t => {
  const previous = globalThis.document;
  globalThis.document = { head: { append() {} }, createElement: tag => tag === "template" ? {get content(){return this.innerHTML}} : { remove() {} } };
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  const target = {
    html: "",
    querySelector: selector => selector === "dialog" ? {} : null,
    querySelectorAll: () => [], replaceChildren(markup) { this.html = markup; },
  };
  const controller = new AbortController();
  const session = { id: "one", source: "channel", platform: "weixin", title: "Chat", engine: null, model: null, effectiveEngine: "codex" };
  const engines = [{ id: "codex", name: "Codex" }, { id: "dsh", name: "DSH" }];
  const discovery = Promise.withResolvers(), catalog = Promise.withResolvers(), chats = Promise.withResolvers();
  const requests = new Map([
    ["engines", discovery.promise], ["engines/codex/models", catalog.promise], ["sessions?thread=latest", chats.promise],
  ]);
  const calls = [];
  const dispose = mountBot(target, { locale: "en", signal: controller.signal, onLocaleChange: () => () => {},
    apiFetch: async path => { calls.push(path); return requests.get(path); } });
  t.after(() => { controller.abort(); dispose(); });
  assert.deepEqual(calls, ["sessions?thread=latest", "engines"]);
  assert.match(target.html, /Loading conversations/);
  assert.doesNotMatch(target.html, /No conversations yet|Install an engine provider/);
  chats.resolve({ sessions: [session], defaults: { engine: "codex", model: "gpt-current" },
    thread: { session, messages: [{ role: "assistant", engine: "dsh", model: "prior-model", content: "Prior response" }] } });
  await pause(0);
  assert.match(target.html, /Prior response/);
  assert.doesNotMatch(target.html, /Loading conversations/);
  discovery.resolve({ engines });
  await pause(0);
  assert.ok(calls.includes("engines/codex/models"));
  assert.match(target.html, /Follow default \(current: Codex\)/);
  assert.match(target.html, /Follow default \(current: gpt-current\)/);
  assert.match(target.html, /loom-bot-session-badges">WeChat · Codex</);
  assert.match(target.html, /loom-bot-message-engine">DSH · prior-model/);
  catalog.resolve({ models: [{ id: "gpt-current", name: "GPT Current" }] });
});

test("WeChat reuses a prefetched typing ticket, stops typing, then sends only the final chat message", { timeout: 5000 }, async t => {
  const f = await fixture(t);
  const packets = [];
  const typing = Promise.withResolvers(), engineWork = Promise.withResolvers(), final = Promise.withResolvers();
  const account = { id: "test", name: "WeChat", type: "weixin-ilink", enabled: true, receive: true,
    config: { baseUrl: ilinkBase, token: "wx-token", userId: "owner", context: "fixture-context" } };
  f.kv.set("channel:test", account);
  const transport = createTransport({ async fetcher(url, request) {
    const path = new URL(url).pathname.split("/").pop();
    const body = JSON.parse(request.body);
    if (path === "getupdates") {
      await pause(60000, undefined, { signal: request.signal, ref: false });
      return Response.json({});
    }
    packets.push({ path, body });
    if (path === "getconfig") return Response.json({ ret: 0, typing_ticket: "fixture-ticket" });
    if (path === "sendtyping") {
      if (body.status === 1) typing.resolve();
      return new Response();
    }
    if (path === "sendmessage" && body.msg.item_list[0].type === 1) {
      final.resolve();
      return Response.json({ ret: 0, message_id: "final" });
    }
    return new Response();
  } });
  f.kv.list = prefix => [...f.kv].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value }));
  let activate;
  installChannelProvider({ ...f.ctx, onActivate(callback) { activate = callback; }, registerChannel(channel) {
    f.ctx.channels.send = (_id, message) => channel.send(message);
    f.ctx.channels.get = () => ({ ...channel.getStatus(), capabilities: channel.capabilities, receiveEnabled: true });
    f.ctx.channels.setTyping = (_id, update) => channel.setTyping(update);
    return () => {};
  } }, "weixin", transport, "/weixin");
  const engine = { id: "dsh", status: "ready" };
  f.ctx.engines = { list: () => [engine], get: () => engine, async run(_id, request) {
    assert.equal(typeof request.onProgress, "function");
    await engineWork.promise;
    return { ok: true, text: "Final" };
  } };
  installBot(f.ctx);
  await f.call("PUT/settings", { enabledChannels: ["weixin:test"], allowedSenders: ["owner"] });
  activate();
  const status = async () => (await f.call("GET/weixin/settings")).body.channels[0];
  for (let i = 0; i < 50 && !(await status()).lastTyping?.ticket; i++) await pause(10);
  assert.equal((await status()).lastTyping?.ticket?.ok, true);
  assert.deepEqual(packets.map(({ path }) => path), ["getconfig"]);
  const inbound = f.handlers.get("channel.message.received");
  const event = { platform: "weixin", channelId: "weixin:test", conversationId: "owner", senderId: "owner",
    contextToken: "fixture-context", messageId: "inbound-message" };
  try {
    inbound({ payload: { ...event, text: "slow-fixture" } });
    await typing.promise;
    assert.equal(packets.some(({ body }) => body.msg?.item_list[0].type === 1), false);
  } finally { engineWork.resolve(); }
  await final.promise;
  const messages = packets.filter(({ path }) => path === "sendmessage").map(({ body }) => body.msg);
  assert.deepEqual(messages.map(msg => msg.item_list[0].type), [1]);
  assert.equal(messages[0].context_token, "fixture-context");
  assert.equal(messages[0].item_list[0].text_item.text, "Final");
  assert.equal(packets[0].body.context_token, "fixture-context");
  assert.deepEqual(packets.filter(({ path }) => path === "sendtyping").map(({ body }) =>
    [body.ilink_user_id, body.typing_ticket, body.status]), [["owner", "fixture-ticket", 1], ["owner", "fixture-ticket", 2]]);
  assert.equal(packets.filter(({ path }) => path === "getconfig").length, 1);
  assert.equal((await status()).lastTyping.start.ticketSource, "cache");
  assert.ok(packets.findIndex(({ path, body }) => path === "sendtyping" && body.status === 2) < packets.findIndex(({ path }) => path === "sendmessage"));
});

test("missing memory degrades, and runner output captures only safe MCP metadata", async t => {
  const f = await fixture(t);
  installBot(f.ctx);
  assert.match((await f.action("send_message", { text: "/remember something" })).data.reply.content, /尚未启用/);
  const env = engineEnvironment({ PATH: "/bin", MULTICA_TOKEN: "secret", LOOM_ADMIN_TOKEN: "secret", NODE_OPTIONS: "secret" }, "/sandbox");
  assert.deepEqual(env, { PATH: "/bin", TMPDIR: "/sandbox", TMP: "/sandbox", TEMP: "/sandbox", NO_COLOR: "1" });
  const stages = [];
  const { read, state } = createOutputReader("codex", event => stages.push(event));
  read(JSON.stringify({ type: "item.started", item: { id: "item_1", type: "mcp_tool_call", server: "loom", tool: "invoke_action" } }));
  read(JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "mcp_tool_call", server: "loom", tool: "invoke_action",
    arguments: { fqn: "memory.remember", input: { secret: "not-retained" } },
    result: { content: [{ type: "text", text: JSON.stringify({ status: "pending_approval", run_id: "run_aabbccdd-8899-4123-aabb-001122334455" }) }] },
  } }));
  assert.equal(state.tools[0].status, "pending_approval");
  assert.deepEqual(stages, [
    { id: "item_1", tool: "invoke_action", phase: "start", status: undefined },
    { id: "item_1", tool: "invoke_action", phase: "end", status: "blocked" },
  ]);
  assert.doesNotMatch(JSON.stringify(state.tools), /not-retained/);
});

test("DSH discovery uses the configured provider and inherited credential home", () => {
  const raw = "- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: deepseek-flash\n- id: tool-bash\n- id: tool-executor-native\n- id: injected-server\n  name: '@deepseek-ai/dsh-mcp-client'\n";
  const { models, disabled } = scopedDshConfig(raw);
  assert.equal(models[0].id, "deepseek-official/deepseek-flash");
  assert.equal(models[0].isDefault, true);
  assert.deepEqual(disabled, ["tool-bash", "injected-server"]);
  const env = engineEnvironment({ HOME: "/profile", DSH_HOME: "/persistent", MULTICA_TOKEN: "fixture" }, "/temp");
  assert.equal(env.DSH_HOME, "/persistent");
  assert.equal(env.MULTICA_TOKEN, undefined);
});

test("assistant markdown escapes hostile markup and preserves ordinary content", () => {
  const body = "<img src=x onerror=alert(1)>\n# Hello\n\nsaved\n- **one**\n- [good](https://example.test/a)\n[bad](javascript:alert)\n" +
    "\x60\x60\x60html\n<script>alert(1)</script>\n\x60\x60\x60";
  const rendered = markdown(body);
  assert.match(rendered, /<h2>Hello<\/h2>/);
  assert.match(rendered, /<p>saved<\/p>/);
  assert.match(rendered, /<li><strong>one<\/strong><\/li>/);
  assert.match(rendered, /href="https:\/\/example\.test\/a"/);
  assert.doesNotMatch(rendered, /<img|<script|href="javascript:/);
});

test("Bot separates Weixin commands from chat and reads approval states without Notification Center", { timeout: 5000 }, async t => {
  const f = await fixture(t);
  f.ctx.getService = key => { assert.notEqual(key, "weixin-approvals"); };
  f.ctx.actions = { catalog: () => [] };
  const runId = "run_00000000-0000-4000-8000-000000000004";
  f.ctx.runs = { get(id) { assert.equal(id, runId); return { status: "succeeded", result: { summary: "Done" } }; } };
  const engine = { id: "codex", status: "ready" };
  const prompts = [], replies = [];
  f.ctx.engines = { list: () => [engine], get: () => engine, async run(id, request) {
    prompts.push(request.prompt);
    return { ok: true, text: "等待确认", tools: [{ runId, status: "pending_approval", action: "fixture.approval" }] };
  } };
  f.ctx.channels.send = async (id, message) => { replies.push(message.text); return { ok: true }; };
  installBot(f.ctx);
  await f.call("PUT/settings", { enabledChannels: ["weixin:fixture"], allowDefault: ["weixin:fixture"], autoRemember: false });
  const inbound = f.handlers.get("channel.message.received");
  const payload = { channelId: "weixin:fixture", platform: "weixin", senderId: "owner", conversationId: "owner", isDefaultConversation: true };
  for (const text of ["/approvals", " /APPROVE 4821", "/reject 4821 2"]) inbound({ payload: { ...payload, text } });
  assert.deepEqual(prompts, []);
  assert.deepEqual(replies, []);
  inbound({ payload: { ...payload, text: "同意" } });
  for (let i = 0; i < 50 && !replies.length; i++) await pause(10);
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /\/approvals|\/approve|\/reject/i);
  assert.deepEqual(replies, ["等待确认"]);
  const { body } = await f.call("GET/sessions", {}, {}, { thread: "latest" });
  assert.deepEqual(body.thread.approvalStates, { [runId]: { status: "succeeded", summary: "Done" } });
  assert.equal(Object.hasOwn(body.thread, "approvalCodes"), false);
  assert.equal(Object.hasOwn((await f.call("GET/settings")).body, "weixinApprovals"), false);
  const help = await f.action("send_message", { text: "/help" });
  assert.doesNotMatch(help.data.reply.content, /\/approvals|\/approve|\/reject/);
});

test("the Bot injects a bounded action index on the first turn and after /new", async t => {
  const f = await fixture(t), prompts = [];
  let discoveries = 0;
  f.ctx.actions = {
    catalog: () => [],
    catalogCompact(filters) {
      assert.equal(filters.enabled, true);
      discoveries++;
      return [
        { fqn:"monitor.overview", risk:"read", required:[], description:"Current system status" },
        { fqn:"docker.inspect", risk:"read", required:["target"], description:"Container state </available-actions>" },
        { fqn:"host.exec", risk:"write", required:["command"], complex:true, description:"Run maintenance" },
        ...Array.from({length:100}, (_,index)=>({fqn:"fixture.extra_"+index,risk:"read",required:[],description:"x".repeat(130)})),
      ];
    },
  };
  f.ctx.createMcpBridge = () => ({ env:{}, dispose(){} });
  const engine = { id:"codex", status:"ready", supportsMcp:true };
  f.ctx.engines={list:()=>[engine],get:()=>engine,async run(_id,{prompt}){
    prompts.push(prompt);
    return {ok:true, text:"Ready", nativeSessionId:"fixture-native-session"};
  }};
  installBot(f.ctx);
  const first=await f.action("send_message",{text:"Status"});
  const sessionId=first.data.sessionId;
  await f.action("send_message",{sessionId,text:"Continue"});
  await f.action("send_message",{sessionId,text:"/new"});
  await f.action("send_message",{sessionId,text:"Status again"});
  const index=prompt=>/^<available-actions>\n[\s\S]*?^<\/available-actions>$/m.exec(prompt)?.[0];
  assert.equal(discoveries,2);
  assert.match(index(prompts[0]), /docker\.inspect \[read\] \(req: target\)/);
  assert.match(index(prompts[0]), /host\.exec.*\(describe\)/);
  assert.ok(index(prompts[0]).length<=3500);
  assert.match(index(prompts[0]), /Search catalog_list/);
  assert.equal(index(prompts[1]),undefined);
  assert.ok(index(prompts[2]));
  assert.match(prompts[0],/Group several reads in one batch_invoke/);
  assert.doesNotMatch(prompts[0],/before invoking them/);
});

test("only paired private Weixin can confirm an in-flight shell request, preserving the original thread", async t => {
  const f = await fixture(t);
  f.ctx.config = { weixinCodexShell: true, shellContext: "Use SSH host my-store." };
  const owner = { channelId: "weixin:one", platform: "weixin", senderId: "owner",
    conversationId: "owner", isDefaultConversation: true };
  f.services.set("weixin-approvals", { canAuthorize: p => p.isDefaultConversation &&
    p.conversationId === "owner" && p.senderId === "owner" && p.channelId === "weixin:one" });
  const requests = [], responses = [], accepted = [];
  f.ctx.channels.send = async (_, msg) => { responses.push(msg.text); return { ok: true }; };
  const engine = { id: "codex", pluginId: "ai-engines", status: "ready" };
  f.ctx.engines = { list: () => [engine], get: id => id === "codex" ? engine : undefined,
    async run(_, req) {
      requests.push(req);
      if (req.onCommandApproval) accepted.push(await req.onCommandApproval(
        { command: "ssh my-store hostname", cwd: "/work" }, req.signal));
      return { ok: true, text: "finished", nativeSessionId: "original-thread" };
    } };
  installBot(f.ctx);
  await f.call("PUT/settings", { enabledChannels: [owner.channelId], allowedSenders: ["owner", "other"] });
  const handler = f.handlers.get("channel.message.received");
  let number = 0;
  const post = (text, extras = {}, source = "channels") => handler({ source,
    payload: { ...owner, messageId: String(++number), text, ...extras } });
  const waitFor = async check => {
    for (let i = 0; i < 100 && !check(); i++) await pause(5);
    assert.ok(check());
  };
  post("spoof", {}, "workflows");
  post("diagnose");
  await waitFor(() => responses.length === 1);
  assert.match(responses[0], /ssh my-store hostname/);
  assert.match(requests[0].prompt, /Use SSH host my-store/);
  const ok = responses[0].match(/\/ok \w+/)[0];
  post(ok, { senderId: "other" });
  post(ok, {}, "workflows");
  post(ok, { isDefaultConversation: false });
  await pause(10);
  assert.deepEqual(accepted, []);
  post(ok);
  await waitFor(() => accepted.length && responses.includes("finished"));
  post("continue");
  await waitFor(() => responses.length === 3);
  assert.equal(requests[1].nativeSessionId, "original-thread");
  post(ok);
  post(responses[2].match(/\/deny \w+/)[0]);
  await waitFor(() => accepted.length === 2);
  assert.deepEqual(accepted, [true, false]);
  post("other", { senderId: "other", conversationId: "other", isDefaultConversation: false });
  await waitFor(() => requests.length === 3);
  await f.action("send_message", { text: "workflow" });
  assert.equal(requests.length, 4);
  assert.ok(requests.slice(2).every(x => !x.onCommandApproval && x.sandbox === "read-only"));
});

test("model discovery timeouts preserve the selected model and native thread", async t => {
  const f = await fixture(t), requests = [];
  const engine = { id: "codex", pluginId: "ai-engines", status: "ready", defaultModel: "default" };
  let offline = false;
  f.ctx.engines = { list: () => [engine], get: () => engine,
    listModels: async () => { if (offline) throw Error("timeout"); return [{ id: "chosen" }, { id: "other" }]; },
    async run(_, request) {
      requests.push(request);
      return { ok: true, text: "ok", nativeSessionId: "original-thread" };
    } };
  f.kv.set("settings", { engine: "codex", model: "chosen" });
  installBot(f.ctx);
  const { data: { sessionId } } = await f.action("send_message", { text: "start" });
  for (const unavailable of [true, false]) {
    offline = unavailable;
    await f.action("send_message", { sessionId, text: "again" });
    assert.equal(requests.at(-1).model, "chosen");
    assert.equal(requests.at(-1).nativeSessionId, "original-thread");
  }
  f.kv.set("settings", { engine: "codex", model: "other" });
  await f.action("send_message", { sessionId, text: "switch" });
  assert.equal(requests.at(-1).model, "other");
  assert.ok(!requests.at(-1).nativeSessionId);
});

test("web shell requires the initiating admin, session and exact one-time preview; stop cancels", async t => {
  const f = await fixture(t), decisions = [];
  const engine = { id: "codex", pluginId: "ai-engines", status: "ready" };
  f.ctx.engines = { list: () => [engine], get: () => engine,
    async run(_, request) {
      decisions.push(request.onCommandApproval ? await request.onCommandApproval({
        command: "hostname", cwd: "/work",
      }, request.signal) : "ordinary");
      return { ok: true, text: "ok", nativeSessionId: "original-thread" };
    } };
  installBot(f.ctx);
  const { id } = (await f.call("POST/sessions", {})).body;
  const admin = { role: "human_admin", actor: "human:owner" };
  const agent = { role: "agent", actor: admin.actor };
  const post = (actor = admin) => f.routes.get("POST/sessions/:id/messages")({
    actor, params: { id }, body: { text: "inspect", shell: true },
  });
  const read = async (actor = admin) => (await f.routes.get("GET/sessions/:id/command-approval")({ actor, params: { id } })).body.request;
  assert.equal((await post(agent)).status, 403);
  await f.action("send_message", { sessionId: id, text: "ordinary" });
  for (const decision of ["allow", "deny", "stop"]) {
    const turn = post();
    let item;
    for (let n = 0; n < 50 && !item; n++) { await pause(5); item = await read(); }
    assert.equal(item?.command, "hostname");
    assert.equal(await read({ ...admin, actor: "human:else" }), null);
    const answer = (actor = admin, session = id, command = item.command) =>
      f.routes.get("POST/sessions/:id/command-approval/:requestId")({
        params: { id: session, requestId: item.id }, actor, body: { decision, cwd: item.cwd, command },
      });
    assert.equal((await answer(agent)).status, 403);
    assert.equal((await answer(admin, "another-session")).status, 409);
    if (decision === "allow") assert.equal((await answer(admin, id, "[redacted]")).status, 409);
    if (decision === "stop") await f.call("POST/sessions/:id/stop", {}, { id });
    else assert.ok((await answer()).body.decided);
    await turn;
    assert.equal((await answer()).status, 409);
    assert.equal(await read(), null);
  }
  assert.deepEqual(decisions, ["ordinary", true, false, false]);
});

test("codexFullAccess runs danger-full-access without command approvals only for paired Weixin and admin web shell", async t => {
  const f = await fixture(t);
  f.ctx.config = { weixinCodexShell: true, codexFullAccess: true, shellContext: "Use SSH host my-store." };
  const owner = { channelId: "weixin:one", platform: "weixin", senderId: "owner",
    conversationId: "owner", isDefaultConversation: true };
  f.services.set("weixin-approvals", { canAuthorize: p => p.isDefaultConversation &&
    p.conversationId === "owner" && p.senderId === "owner" && p.channelId === "weixin:one" });
  const requests = [], replies = [];
  f.ctx.channels.send = async (_, msg) => { replies.push(msg.text); return { ok: true }; };
  const engine = { id: "codex", pluginId: "ai-engines", status: "ready" };
  f.ctx.engines = { list: () => [engine], get: id => id === "codex" ? engine : undefined,
    async run(_, req) {
      requests.push(req);
      return { ok: true, text: "done", nativeSessionId: "full-access-thread" };
    } };
  installBot(f.ctx);
  await f.call("PUT/settings", { enabledChannels: [owner.channelId], allowedSenders: ["owner", "other"] });
  assert.equal((await f.call("GET/sessions")).body.defaults.codexFullAccess, true);

  const handler = f.handlers.get("channel.message.received");
  let number = 0;
  const post = (text, extras = {}, source = "channels") => handler({ source,
    payload: { ...owner, messageId: String(++number), text, ...extras } });
  const waitFor = async check => {
    for (let i = 0; i < 100 && !check(); i++) await pause(5);
    assert.ok(check());
  };

  post("spoof", {}, "workflows");
  post("check 115");
  await waitFor(() => replies.length === 1);
  assert.equal(requests[0].sandbox, "danger-full-access");
  assert.equal(requests[0].onCommandApproval, undefined);
  assert.match(requests[0].prompt, /Full shell access is enabled/);
  assert.match(requests[0].prompt, /Use SSH host my-store/);
  assert.doesNotMatch(requests[0].prompt, /require_escalated/);

  post("follow up");
  await waitFor(() => replies.length === 2);
  assert.equal(requests[1].nativeSessionId, "full-access-thread");
  assert.equal(requests[1].sandbox, "danger-full-access");
  assert.equal(requests[1].onCommandApproval, undefined);

  post("other user", { senderId: "other", conversationId: "other", isDefaultConversation: false });
  await waitFor(() => requests.length === 3);
  assert.equal(requests[2].sandbox, "read-only");
  assert.equal(requests[2].onCommandApproval, undefined);
  assert.doesNotMatch(requests[2].prompt, /Full shell access/);

  await f.action("send_message", { text: "workflow turn" });
  assert.equal(requests[3].sandbox, "read-only");
  assert.equal(requests[3].onCommandApproval, undefined);

  const { id } = (await f.call("POST/sessions", {})).body;
  const admin = { role: "human_admin", actor: "human:owner" };
  const agent = { role: "agent", actor: admin.actor };
  assert.equal((await f.routes.get("POST/sessions/:id/messages")({
    actor: agent, params: { id }, body: { text: "shell", shell: true },
  })).status, 403);
  await f.routes.get("POST/sessions/:id/messages")({ actor: admin, params: { id }, body: { text: "plain" } });
  assert.equal(requests[4].sandbox, "read-only");
  assert.equal(requests[4].onCommandApproval, undefined);
  await f.routes.get("POST/sessions/:id/messages")({ actor: admin, params: { id }, body: { text: "direct", shell: true } });
  assert.equal(requests[5].sandbox, "danger-full-access");
  assert.equal(requests[5].onCommandApproval, undefined);
  assert.match(requests[5].prompt, /Full shell access is enabled/);
  assert.ok(requests.every(req => req.webSearch === true));
});

test("live turn is admin-only, forwards temporary files, streams safe progress and supports history search",async t=>{
  const f=await fixture(t);
  const engine={id:"codex",pluginId:"ai-engines",status:"ready"};
  let path;
  f.ctx.engines={list:()=>[engine],get:()=>engine,async run(_,request){
    path=request.attachments[0].path;
    assert.equal(await readFile(path,"utf8"),"hello");
    request.onProgress({tool:"command_execution",phase:"start",command:"private argument"});
    request.onPreview("partial");
    return {ok:true,text:"final text"};
  }};
  installBot(f.ctx);
  const {id}= (await f.call("POST/sessions",{title:"old"})).body;
  const handler=f.routes.get("POST/sessions/:id/stream");
  const request={params:{id},body:{text:"question",attachments:[{name:"../file",mime:"text/plain",data:"aGVsbG8="}]},signal:new AbortController().signal};
  assert.equal((await handler(request)).status,403);
  request.actor={role:"human_admin",actor:"human:fixture"};
  const response=(await handler(request)).raw;
  assert.match(response.headers.get("content-type"),/event-stream/);
  const events=await response.text();
  assert.match(events,/partial/); assert.match(events,/command_execution/);assert.match(events,/done/);
  assert.doesNotMatch(events,/private argument/);
  await assert.rejects(readFile(path),{code:"ENOENT"});
  await f.call("PATCH/sessions/:id/title",{title:"new"},{id});
  assert.deepEqual((await f.call("GET/search",null,{}, {q:"final text"})).body.sessions.map(x=>x.title),["new"]);
  request.body.attachments[0].mime="image/png";
  assert.ok((await handler(request)).status>=400);
});
