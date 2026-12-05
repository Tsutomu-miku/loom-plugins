import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installNotificationCenter } from "../plugins/notification-center/host.mjs";
import { triageNotice } from "../plugins/notification-center/triage.mjs";

const channelIds = ["weixin:owner", "webhook:test"];
const channels = channelIds.map((id, i) => ({ id, name: id, platform: i ? "webhook" : "weixin",
  capabilities: { send: true } }));
const info = { title: "Daily report", body: "Untrusted body", category: "ops", source: "NAS" };
const rule = (mode, ...channels) => ({ category: "ops", minimum: "info", channels, ...(mode && { mode }) });

function fixture({ engines, dataDir, aiTimeoutMs, scheduler, send } = {}) {
  const storage = new Map(), messages = [];
  let at = 1_800_000_000_000;
  const kv = {
    get: key => structuredClone(storage.get(key)),
    set: (key, value) => storage.set(key, structuredClone(value)),
    delete: key => storage.delete(key),
    list: prefix => [...storage.keys()].sort().filter(key => key.startsWith(prefix)).map(key => ({ key, value: kv.get(key) })),
  };
  function boot() {
    const routes = new Map(), actions = new Map(), activate = [], dispose = [], services = {};
    installNotificationCenter({
      kv, engines, dataDir, getService: name => name === "scheduler" ? scheduler : undefined,
      channels: { list: () => channels, send: (id, message) => {
        messages.push({ id, ...message });
        return send?.(id, message) ?? { ok: true };
      } },
      events: { on() {} }, registerSecret() {}, onActivate: fn => activate.push(fn), onDispose: fn => dispose.push(fn),
      provideService: (id, value) => services[id] = value,
      registerAction: action => actions.set(action.id, action),
      registerRoute: route => routes.set(route.method + " " + route.path, route.handler),
    }, () => at, { aiTimeoutMs });
    activate.forEach(fn => fn());
    async function call(route, body, params = {}, query = {}) {
      return routes.get(route)({ body, params, query });
    }
    return { call, notify: services.notify.send, actions, close: () => dispose.forEach(fn => fn()) };
  }
  return { boot, kv, at: () => at, advance: ms => at += ms, messages };
}

test("notification triage infers legacy states and keeps mute, badge, and FYI read state consistent", async () => {
  const world = fixture(), { call, notify } = world.boot();
  const { kv, messages } = world;
  assert.equal(triageNotice({ level: "info", category: "approval" }).triage, "action");
  assert.equal(triageNotice({ level: "info", topic: "core.run.failed" }).triage, "action");
  assert.equal(triageNotice({ level: "info", category: "media" }).triage, "fyi");
  kv.set("notice:0001", { id: "legacy", status: "unread", title: "Old error", level: "error", createdAt: 1, deliveries: [] });
  const { body: { settings } } = await call("GET /preferences");
  await call("PUT /preferences", { ...settings, rules: [rule(undefined, channelIds[0])] });
  const { id } = await notify(info);
  assert.equal(messages.length, 1);
  await call("POST /inbox/:id/mute", {}, { id });
  await call("POST /inbox/:id/mute", {}, { id });
  await notify({ ...info, title: "Other warning", level: "warn", channels: channelIds });
  assert.equal(messages.length, 1);
  const unread = (await call("GET /unread")).body;
  assert.equal(unread.count, 1);
  assert.equal(unread.needsAction, 1);
  assert.equal(unread.critical, true);
  assert.equal(unread.items[0].id, "legacy");
  const { groups } = (await call("GET /inbox")).body;
  assert.equal(groups.filter(group => group.newest.triage === "noise").length, 2);
  const { mutes } = (await call("GET /preferences")).body.settings;
  assert.equal(mutes.length, 1);
  assert.equal((await call("POST /mutes", { titleContains: "" })).status, 422);
  await call("DELETE /mutes/:id", undefined, { id: mutes[0].id });
  await call("POST /read-all", { triage: "fyi" });
  assert.equal((await call("GET /unread")).body.count, 2);
  await notify({ ...info, title: "Restored" });
  assert.equal(messages.length, 2);
  await call("POST /mutes", { source: "nas", category: "ops", titleContains: "old" });
  await notify({ ...info, title: "An OLD report" });
  await notify({ ...info, title: "A new report" });
  assert.equal(messages.length, 3);
});

test("each channel applies instant precedence, error bypass and persisted digest delivery receipts", async () => {
  let fail = true;
  const world = fixture({ send: id => ({ ok: id !== channelIds[0] || !fail }) });
  let app = world.boot();
  const prefs = (await app.call("GET /preferences")).body.settings;
  await app.call("PUT /preferences", { ...prefs, rules: [rule("digest", ...channelIds), rule("instant", channelIds[1])] });
  assert.equal((await app.notify(info)).deferred[0], channelIds[0]);
  assert.deepEqual(world.messages.map(item => item.id), [channelIds[1]]);
  fail = false;
  await app.notify({ ...info, level: "error", title: "Disk failure" });
  assert.equal(world.messages.length, 3);
  await app.notify({ ...info, title: "Next report", level: "warn" });
  assert.equal(world.messages.length, 4);
  let result = await app.actions.get("send_digest").handler({ input: {}, dry_run: true });
  assert.equal(result.data.dryRun, true);
  assert.match(result.data.deliveries[0].text, /需处理 1 条 · 仅知会 1 条/);
  assert.match(result.data.deliveries[0].text, /Next report/);
  assert.doesNotMatch(result.data.deliveries[0].text, /Disk failure|Untrusted body/);
  assert.equal(world.messages.length, 4);
  assert.equal((await app.call("POST /digest", { hours: 169 })).status, 422);
  fail = true;
  assert.equal((await app.call("POST /digest", {})).body.ok, false);
  app.close();
  app = world.boot();
  fail = false;
  assert.equal((await app.call("POST /digest", { channels: [channelIds[1]] })).body.deliveries.length, 0);
  const pending = world.kv.list("digest-queue:");
  assert.equal(pending.length, 2);
  assert.equal((await app.call("POST /digest", {})).body.deliveries[0].count, 2);
  assert.equal(world.messages.length, 6);
  // Simulate interruption after recording channel success, before clearing its pending rows.
  for (const row of pending) world.kv.set(row.key, row.value);
  app.close();
  app = world.boot();
  result = (await app.call("POST /digest", {})).body;
  assert.deepEqual(result.deliveries, []);
  assert.equal(world.messages.length, 6);
  assert.equal(world.kv.list("digest-queue:").length, 0);
  app.close();
});

test("a concurrent reload cannot deliver the same queued notices with a different batch", async () => {
  let finish;
  const world = fixture({ send: () => new Promise(resolve => { finish = resolve; }) });
  const first = world.boot(), settings = (await first.call("GET /preferences")).body.settings;
  await first.call("PUT /preferences", { ...settings, rules: [rule("digest", channelIds[0])] });
  await first.notify(info);
  const pending = first.call("POST /digest", {});
  assert.equal(world.messages.length, 1);
  first.close();
  const second = world.boot();
  await second.notify({ ...info, title: "New report" });
  assert.equal((await second.call("POST /digest", {})).body.deliveries[0].error, "digest_in_progress");
  finish({ ok: true });
  await pending;
  const next = second.call("POST /digest", {});
  finish({ ok: true });
  assert.equal((await next).body.deliveries[0].count, 1);
  assert.doesNotMatch(world.messages[1].text, /Daily report/);
});

test("opt-in AI receives redacted titles and categories, accepts punctuation and falls back", async t => {
  const dataDir = await mkdtemp(join(tmpdir(), "notification-digest-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let invocation, ready = true, timeout = false;
  const engines = { list: () => ready ? [{ id: "mock", status: "ready" }] : [], run: (id, request) => {
    invocation = { id, ...request };
    return timeout ? delay(30).then(() => ({ ok: true, text: "迟到的模型摘要" })) : { ok: true, text: "今日汇总：检查备份/更新。" };
  } };
  const app = fixture({ engines, dataDir, aiTimeoutMs: 5 }).boot();
  const settings = (await app.call("GET /preferences")).body.settings;
  await app.call("PUT /preferences", { ...settings, rules: [rule("digest", channelIds[0])] });
  await app.notify({ ...info, title:"Daily report token=hidden-fixture" });
  const preview = async useAi => (await app.call("POST /digest", { dryRun: true, useAi })).body.deliveries[0].text;
  const original = await preview(false);
  assert.equal(invocation, undefined);
  assert.match(await preview(true), /今日汇总：检查备份\/更新/);
  assert.equal(invocation.sandbox, "read-only");
  assert.equal(invocation.mcpServers, undefined);
  assert.match(invocation.prompt, /Daily report \[已隐藏\]/);
  assert.match(invocation.prompt, /"categories"/);
  assert.doesNotMatch(invocation.prompt, /Untrusted body|hidden-fixture/);
  timeout = true;
  assert.equal(await preview(true), original);
  assert.equal(invocation.signal.aborted, true);
  ready = false;
  assert.equal(await preview(true), original);
});

test("a daily digest manages only its own scheduler job and degrades without the service", async () => {
  const absent = fixture().boot();
  const draft = { time: "08:30", timezone: "Asia/Shanghai", enabled: true };
  assert.equal((await absent.call("GET /digest/schedule")).body.available, false);
  assert.equal((await absent.call("PUT /digest/schedule", draft)).status, 503);
  let jobs = [{ id: "manual", name: "Independent digest", action: "notification-center.send_digest", nodeId: "local", enabled: true }];
  const scheduler = { list: () => jobs, create: fields => {
    const job = { id: "managed", ...fields }; jobs.push(job); return job;
  }, update: (id, fields) => {
    jobs = jobs.map(job => job.id === id ? { ...job, ...fields } : job);
  }, toggle: (id, enabled) => { jobs.find(job => job.id === id).enabled = enabled; } };
  const world = fixture({ scheduler }), app = world.boot();
  assert.equal((await app.call("PUT /digest/schedule", draft)).body.enabled, true);
  assert.equal(jobs[1].cron, "30 8 * * *");
  assert.equal(jobs[1].allowWrite, true);
  assert.equal((await app.call("PUT /digest/schedule", { ...draft, time: "21:00", timezone: "Europe/London" })).body.timezone, "Europe/London");
  assert.equal(jobs[1].cron, "0 21 * * *");
  app.close();
  const reload = world.boot();
  await reload.call("PUT /digest/schedule", { ...draft, time: "21:00", timezone: "Europe/London", enabled: false });
  assert.equal(jobs[1].enabled, false);
  assert.equal(jobs[0].enabled, true);
  assert.equal(jobs.length, 2);
});
