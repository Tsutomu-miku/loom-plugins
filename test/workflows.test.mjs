import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { apply } from "../plugins/workflows/host.mjs";
import { compare, interpolate, outputData } from "../plugins/workflows/model.mjs";
import { createWorkflows } from "../plugins/workflows/runner.mjs";
import { fromTemplate } from "../plugins/workflows/templates.mjs";
import { canvas, formatValue, replaySteps } from "../plugins/workflows/ui/canvas.js";
import { operandText, parseOperand, variablePaths } from "../plugins/workflows/ui/inspector.js";
import { schemaForm, setSchemaValue } from "../plugins/workflows/ui/schema-form.js";
import { view } from "../plugins/workflows/ui/view.js";

const nonce = () => "run_" + randomUUID();
const action = (id, name, input, onError) => ({ id, type: "action", fqn: name,
  ...(input && { input }), ...(onError && { onError }) });
const notify = { id: "notice", type: "notify", title: "Review", body: "{{steps.first.data.count}}" };
const workflow = (steps, extras) => ({ name: "Fixture", enabled: true, steps, ...extras });

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), "loom-workflow-"));
  const kv = new Map(), runs = new Map(), calls = [], notices = [];
  const actionMap = new Map(), routes = new Map(), lifecycle = {};
  const ctx = {
    dataDir, kv: { get: key => kv.get(key), set: (key, value) => kv.set(key, structuredClone(value)),
      delete: key => kv.delete(key), list: prefix => [...kv].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) },
    actions: {
      catalog: () => [],
      describe: name => {
        const risk = name === "sample.confirm" ? "confirm" : name === "sample.write" ? "write" : "read";
        return { risk, status: "loaded", input_schema: { type: "object" } };
      },
      validate(_, input) { assert.equal(typeof input, "object"); },
      invoke(request) {
        calls.push(request);
        const run_id = nonce();
        const run = request.fqn === "sample.confirm" ? { status: "pending_approval" }
          : request.fqn === "sample.fail" ? { status: "failed", result: { ok: false } }
          : { status: "succeeded", result: { ok: true, data: { count: 7, token: "private-value", ...request.input } } };
        runs.set(run_id, { ...run, run_id });
        return runs.get(run_id);
      },
    },
    runs: { get: id => runs.get(id) },
    getService: () => ({ send: async payload => { notices.push(payload); return { ok: true }; } }),
    registerAction: action => actionMap.set(action.id, action),
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    provideService: () => {}, registerSummary: () => {}, onActivate: fn => { lifecycle.start = fn; }, onDispose: fn => { lifecycle.stop = fn; },
  };
  let runner;
  t.after(async () => {
    if (runner) await runner.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const open = options => { runner = createWorkflows(ctx, { pollMs: 8, ...options }); runner.activate(); return runner; };
  const close = async () => { const old = runner; runner = undefined; await old.close(); };
  return { ctx, calls, notices, kv, runs, open, close, actionMap, routes, lifecycle };
}

async function waitFor(runner, id, expected) {
  for (let i = 0; i < 100; i++) {
    const current = runner.getRun(id);
    if (current.status === expected) return current;
    await delay(10);
  }
  assert.equal(runner.getRun(id).status, expected);
}

test("workflows manage Scheduler jobs without exposing inputs or modifying unrelated jobs", async t => {
  const { ctx, routes, lifecycle } = await fixture(t);
  const jobs = [];
  let state;
  ctx.getService = () => state;
  apply(ctx);
  lifecycle.start();
  t.after(() => lifecycle.stop());
  const call = (key, params = {}, body) => routes.get(key).handler({ params, body });
  const make = () => call("POST /workflows", {}, workflow([action("read", "sample.read")]));
  async function request(method, id, tail = "", fields, jobId) {
    return call(method + " /workflows/:id" + tail, { id, jobId }, fields);
  }
  const { body: first } = await make(), { body: other } = await make();
  assert.deepEqual(first.schedules, []);
  assert.equal(first.schedulerAvailable, false);
  assert.equal((await request("POST", first.id, "/schedules", {})).status, 503);
  state = {
    list: () => jobs, create: async draft => {
      const job = { id: "job-first", ...draft };
      jobs.push(job);
      return job;
    },
    update: async (id, draft) => Object.assign(jobs.find(job => job.id === id), draft),
    toggle: (id, enabled) => Object.assign(jobs.find(job => job.id === id), { enabled }),
    delete: id => { jobs.splice(jobs.findIndex(job => job.id === id), 1); return { removed: true }; },
  };
  const fields = { name: "Morning", cron: "30 8 * * *", timezone: "Asia/Shanghai", enabled: true, inputs: {} };
  const { body: job, status } = await request("POST", first.id, "/schedules", fields);
  assert.equal(status, 201);
  assert.equal(job.id, "job-first");
  assert.ok(!Object.hasOwn(job, "input"));
  assert.equal(jobs[0].nodeId, "local");
  assert.equal(jobs[0].allowWrite, true);
  const { body: list } = await call("GET /workflows");
  assert.equal(list.workflows.find(workflow => workflow.id === first.id).schedules.length, 1);
  for (const [method, tail] of [["PUT", ""], ["PATCH", "/toggle"], ["DELETE", ""]]) {
    assert.equal((await request(method, other.id, "/schedules/:jobId" + tail, fields, job.id)).status, 404);
  }
  assert.equal(jobs[0].input.workflowId, first.id);
  const edit = await request("PUT", first.id, "/schedules/:jobId", { cron: "0 9 * * *", action: "sample.read" }, job.id);
  assert.equal(edit.body.cron, "0 9 * * *");
  assert.equal(jobs[0].action, "workflows.run");
  assert.deepEqual(jobs[0].input, { workflowId: first.id, inputs: {} });
  const toggled = await request("PATCH", first.id, "/schedules/:jobId/toggle", { enabled: false }, job.id);
  assert.equal(toggled.body.enabled, false);
  assert.equal((await request("DELETE", first.id, "/schedules/:jobId", undefined, job.id)).status, 200);
  assert.deepEqual(jobs, []);
});

test("webhook events are scoped, redacted, persisted and gated by child action approval", async t => {
  const { calls, open, close } = await fixture(t);
  let at = 10_000;
  let runner = open({ now: () => at });
  const flow = runner.save(workflow([action("read", "sample.read", { item: "{{inputs.body}}" }),
    action("confirm", "sample.confirm")], {
    triggers: [{ type: "webhook", hookId: "hook-1", cooldownSeconds: 10,
      match: { field: "title", mode: "contains", value: "download" } }],
  }));
  assert.throws(() => runner.save(workflow([action("read", "sample.read")],
    { triggers: [{ type: "event", event: "workflows.started" }] })), /invalid_triggers/);
  const event = { source: "fixture", type: "notification.webhook.received",
    payload: { hookId: "hook-2", title: "Download", body: "password=abc", secret: "never copied" } };
  runner.handleEvent(event);
  assert.equal(runner.recent(flow.id, 1).length, 0);
  event.payload.hookId = "hook-1";
  runner.handleEvent(event);
  runner.handleEvent(event);
  const [run] = runner.recent(flow.id, 10);
  assert.equal(run.trigger, "webhook");
  await waitFor(runner, run.id, "pending_approval");
  assert.deepEqual(calls[0].input, { item: "[redacted]" });
  assert.equal(runner.recent(flow.id, 10).length, 1);
  await close();
  runner = open({ now: () => at });
  assert.equal(runner.get(flow.id).triggers[0].hookId, "hook-1");
  at += 20_000;
  runner.handleEvent(event);
  assert.equal(runner.recent(flow.id, 10).length, 1);
});

test("typed templates, projections, conditions, and bounded redaction", () => {
  const scope = { inputs: { port: 8443 }, steps: { x: { data: { rows: [{ state: "ok" }, { state: "warn" }] } } } };
  const value = interpolate({ port: "{{inputs.port}}", title: "States: {{steps.x.data.rows.state | join: /}}; {{inputs.missing | default:none}}" }, scope);
  assert.deepEqual(value, { port: 8443, title: "States: ok/warn; none" });
  assert.equal(compare("contains", interpolate("{{steps.x.data.rows.state}}", scope), "warn"), true);
  assert.equal(compare("gt", "2", 1), false);
  assert.equal(compare("exists", interpolate("{{inputs.not_here}}", scope, { allowMissing: true })), false);
  assert.throws(() => interpolate("{{inputs.constructor.name}}", scope), /unsafe_path/);
  assert.throws(() => interpolate(JSON.parse('{"__proto__":"polluted"}'), scope), /unsafe_path/);
  assert.deepEqual(outputData({ token: "some value", text: "Bearer hidden" }), { token: "[redacted]", text: "[redacted]" });
  assert.deepEqual(outputData(Array(14).fill("x".repeat(4000))), { truncated: true });
  const page = outputData({ items: Array.from({length:398}, (_, index)=>index), truncated: false });
  assert.equal(interpolate("{{steps.lookup.data.items | len}}",{steps:{lookup:{data:page}}}),398);
});

test("optional display names appear in lightweight previews and stay with the original run", async t => {
  const { open } = await fixture(t);
  const engine = open(), old = engine.save(workflow([action("old", "sample.read")]));
  assert.equal(Object.hasOwn(engine.get(old.id).steps[0], "label"), false);
  const steps = [
    { ...action("first", "sample.read", { internal: "do not expose" }), label: "  Read source  " },
    { id: "check", type: "condition", label: "{{steps.first.data.count}}", op: "gt", left: 0, right: 1, onFalse: "stop_ok" },
    { ...notify, label: "   " },
  ];
  const saved = engine.save(workflow(steps));
  assert.deepEqual(engine.list().find(item => item.id === saved.id).stepPreviews, [
    { id: "first", type: "action", label: "Read source", fqn: "sample.read", risk: "read" },
    { id: "check", type: "condition", label: "{{steps.first.data.count}}", onFalse: "stop_ok" },
    { id: "notice", type: "notify", notifyTitle: "Review" },
  ]);
  assert.throws(() => engine.save(workflow([{ ...steps[0], label: "a".repeat(81) }])), /invalid_step/);
  assert.throws(() => engine.save(workflow([{ ...steps[0], label: 123 }])), /invalid_step/);
  const run = engine.start(saved.id, {}, { dryRun: true });
  await waitFor(engine, run.id, "succeeded");
  engine.save(workflow([{ ...steps[0], label: "Renamed later" }]), saved.id, saved.revision);
  assert.equal(engine.getRun(run.id).steps[0].label, "Read source");
  assert.equal(engine.getRun(run.id).steps[1].onFalse, "stop_ok");
  for (const id of ["nas-morning", "docker-weekly", "media-overview"]) {
    const zh = fromTemplate(id, "zh-CN"), en = fromTemplate(id, "en");
    assert.ok(zh.steps.every((step, index) => step.label && en.steps[index].label && step.label !== en.steps[index].label));
    assert.ok(en.steps.every(step => !Object.hasOwn(step, "labelEn")));
  }
});

test("canvas derives historical branches, escapes names, and preserves typed and templated fields", () => {
  const ui = view("zh-CN");
  const run = { trigger: "manual", steps: [{ id: "gate", type: "condition", status: "succeeded", data: { matched: false } },
    { id: "skip", type: "action", label: "<script>", status: "skipped", reason: "condition" }] };
  const steps = replaySteps(run, []);
  const markup = canvas(steps, [], ui, { replay: true, run });
  assert.match(markup, /wf-branch unmatched.*skip_next/);
  assert.match(markup, /wf-merge unmatched/);
  assert.match(markup, /data-state="skipped"/);
  assert.match(markup, /&lt;script&gt;/);
  assert.doesNotMatch(markup, /data-plus/);
  assert.match(formatValue("{{steps.skip.data.count}}", steps, [], ui), /wf-var.*&lt;script&gt; · count/);
  assert.deepEqual(variablePaths(steps, 1, {}, run).map(item => item.path), ["steps.gate.data", "steps.gate.data.matched"]);
  const schema = { properties: { flag: { type: "boolean" }, count: { type: "integer" }, state: { enum: [1, false] } } };
  const input = { count: "{{inputs.count}}", detail: { kept: true } };
  assert.match(schemaForm(schema, input, ui), /data-schema-field="count" data-schema-kind="string" value="\{\{inputs.count\}\}"/);
  assert.deepEqual(setSchemaValue(input, schema, "state", "enum", "1"), { ...input, state: false });
  for (const value of ["true", "6", "{{inputs.n}}", 9, false, { equals: 1 }]) assert.deepEqual(parseOperand(operandText(value)), value);
});

test("executes steps in order, signs manual writes, and strips secrets from persisted results and notifications", async t => {
  const { open, calls, notices } = await fixture(t);
  const engine = open();
  const row = engine.save(workflow([
    action("first", "sample.read", { passed: "{{inputs.amount}}" }),
    action("write", "sample.write", { count: "{{steps.first.data.count}}", fromFirst: "{{steps.first.data.passed}}" }),
    { ...notify, body: "Count {{steps.first.data.count}} / {{inputs.token}}" },
  ], { inputsSchema: { type: "object", properties: { amount: { type: "integer", minimum: 1, default: 3 },
    token: { type: "string" } }, required: ["token"], additionalProperties: false } }));
  assert.throws(() => engine.start(row.id, { token: "private-value" }), /confirmation_required/);
  assert.throws(() => engine.start(row.id, { amount: 0, token: "private-value" }, { confirmation: row.revision }), /invalid_workflow_inputs/);
  const started = engine.start(row.id, { token: "private-value" }, { confirmation: row.revision });
  const finished = await waitFor(engine, started.id, "succeeded");
  assert.deepEqual(calls.map(call => [call.fqn, call.input, call.allowWrite]), [
    ["sample.read", { passed: 3 }, false], ["sample.write", { count: 7, fromFirst: 3 }, true],
  ]);
  assert.equal(finished.steps[0].data.token, "[redacted]");
  assert.equal(notices[0].body, "Count 7 / [redacted]");
  assert.equal(engine.list()[0].lastRun.status, "succeeded");
});

test("handles false conditions, optional failures, and unavailable notifications", async t => {
  const { open, calls, notices, ctx } = await fixture(t);
  const engine = open();
  const first = action("first", "sample.read");
  const stop = engine.save(workflow([
    first, { id: "guard", type: "condition", op: "lt", left: "{{steps.first.data.count}}", right: 1, onFalse: "stop_ok" }, notify,
  ]));
  const dry = engine.start(stop.id, {}, { confirmation: stop.revision });
  assert.deepEqual((await waitFor(engine, dry.id, "succeeded")).steps.map(step => step.status), ["succeeded", "succeeded", "skipped"]);
  assert.equal(notices.length, 0);
  ctx.getService = () => undefined;
  const continued = engine.save(workflow([first, action("bad", "sample.fail", {}, "continue"), notify]));
  const row = await waitFor(engine, engine.start(continued.id, {}, { trigger: "schedule" }).id, "completed_with_errors");
  assert.equal(row.trigger, "schedule");
  assert.deepEqual(row.steps.map(step => step.status), ["succeeded", "failed", "degraded"]);
  assert.equal(calls.at(-1).trigger, "schedule");
  const failed = engine.save(workflow([action("bad", "sample.fail"), first]));
  const bad = await waitFor(engine, engine.start(failed.id).id, "failed");
  assert.equal(bad.steps[1].status, "waiting");
  const skip = engine.save(workflow([
    { id: "check", type: "condition", op: "eq", left: 2, right: 3, onFalse: "skip_next" },
    action("skip", "sample.fail"), first,
  ]));
  const skipped = await waitFor(engine, engine.start(skip.id).id, "succeeded");
  assert.deepEqual(skipped.steps.map(step => step.status), ["succeeded", "skipped", "succeeded"]);
});

test("leaves confirm queued in Loom, resumes the original child after a restart, and never replays", async t => {
  const { open, close, ctx, calls, runs, kv } = await fixture(t);
  let engine = open();
  const definition = engine.save(workflow([action("approve", "sample.confirm"), action("next", "sample.read")]));
  const active = engine.start(definition.id, {}, { trigger: "schedule" });
  const pending = await waitFor(engine, active.id, "pending_approval");
  assert.equal(pending.steps[0].status, "pending_approval");
  assert.equal(calls[0].confirmed, undefined);
  assert.equal(calls[0].allowWrite, false);
  assert.throws(() => engine.start(definition.id, {}, { trigger: "agent" }), /workflow_busy/);
  await close();
  engine = open();
  const child = pending.steps[0].childRunId;
  assert.equal(engine.getRun(active.id).steps[0].childRunId, child);
  runs.set(child, { run_id: child, status: "succeeded", result: { ok: true, data: { approved: true } } });
  const finished = await waitFor(engine, active.id, "succeeded");
  assert.equal(finished.steps[0].data.approved, true);
  assert.deepEqual(calls.map(call => call.fqn), ["sample.confirm", "sample.read"]);
  assert.equal(kv.size, 0);

  const db = new DatabaseSync(join(ctx.dataDir, "workflows.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT status FROM workflow_runs WHERE run_id=?").get(active.id).status, "succeeded");
  assert.equal(db.prepare("SELECT name FROM workflows WHERE id=?").get(definition.id).name, "Fixture");
  db.close();
});

test("an ambiguous child submission is never retried or continued", async t => {
  const { open, ctx } = await fixture(t);
  const engine = open();
  let submissions = 0;
  ctx.actions.invoke = () => { submissions++; throw new Error("unknown state"); };
  const row = engine.save(workflow([action("first", "sample.read", {}, "continue"), action("next", "sample.read")]));
  const run = await waitFor(engine, engine.start(row.id).id, "interrupted");
  assert.equal(run.steps[0].error, "submission_unknown");
  assert.equal(run.steps[1].status, "waiting");
  assert.equal(submissions, 1);
});

test("registers the MCP contract and launches scheduled runs from it", async t => {
  const { ctx, actionMap, routes, lifecycle, calls } = await fixture(t);
  apply(ctx);
  lifecycle.start();
  t.after(lifecycle.stop);
  assert.deepEqual(Object.fromEntries([...actionMap].map(([k, v]) => [k, v.risk])),
    { list: "read", get: "read", runs: "read", run: "write", save: "write" });
  const [save, run] = ["save", "run"].map(id => actionMap.get(id));
  assert.deepEqual(run.input_schema.required, ["workflowId"]);
  const created = save.handler({ input: { definition: workflow([action("read", "sample.read")]) } });
  assert.equal(created.ok, true);
  const started = run.handler({ input: { workflowId: created.data.id, inputs: {} }, trigger: "schedule" });
  assert.equal(started.data.trigger, "schedule");
  assert.equal(routes.get("POST /workflows/:id/run").auth, "admin");
  assert.equal(await routes.get("POST /templates/:id/import").handler({ params: { id: "nas-morning" }, body: {} })
    .then(response => response.body.enabled), false);
  await delay(25);
  assert.equal(calls[0].trigger, "schedule");
  assert.equal(fromTemplate("docker-weekly", "en").enabled, false);
});

test("approval waits release slots, keep per-flow exclusion and reacquire slots before advancing", async t => {
  const { open, runs, calls, ctx } = await fixture(t);
  const engine = open(), waits = [];
  for (let i = 0; i < 8; i++) {
    const flow = engine.save(workflow([action("hold", "sample.confirm"), action("next", "sample.read")]));
    const run = engine.start(flow.id, {}, { trigger: "schedule" });
    waits.push(await waitFor(engine, run.id, "pending_approval"));
    assert.throws(() => engine.start(flow.id, {}, { trigger: "schedule" }), /workflow_busy/);
  }
  const release = Promise.withResolvers();
  ctx.getService = () => ({ send: () => release.promise });
  const busy = Array.from({ length: 8 }, () => {
    const flow = engine.save(workflow([{ ...notify, body: "busy" }]));
    return engine.start(flow.id, {}, { trigger: "schedule" });
  });
  const child = runs.get(waits[0].steps[0].childRunId);
  Object.assign(child, { status: "succeeded", result: { ok: true } });
  try {
    await delay(35);
    assert.equal(calls.length, 8);
  } finally { release.resolve({ ok: true }); }
  await waitFor(engine, busy[7].id, "succeeded");
  await waitFor(engine, waits[0].id, "succeeded");
  assert.equal(calls.length, 9);
  runs.get(waits[1].steps[0].childRunId).status = "rejected";
  await waitFor(engine, waits[1].id, "rejected");
  assert.equal(calls.length, 9);
});

test("resending a failed notification never executes an earlier or later action", async t => {
  const { ctx, open, calls } = await fixture(t);
  const retries = [];
  ctx.getService = () => ({ send: async () => ({ ok: false }), retryFailed: async (...args) => { retries.push(args); return true; } });
  const engine = open();
  const flow = engine.save(workflow([action("first", "sample.read"), { ...notify, body: "Done" }, action("next", "sample.write")]));
  const run = engine.start(flow.id, {}, { trigger: "schedule" });
  await waitFor(engine, run.id, "failed");
  const [step] = engine.list()[0].lastRun.failures;
  assert.equal(step.id, "notice");
  assert.equal(step.retryable, true);
  await assert.rejects(engine.resend(run.id, "first"), /resend_unavailable/);
  const results = await Promise.allSettled([engine.resend(run.id, "notice"), engine.resend(run.id, "notice")]);
  assert.deepEqual(results.map(row => row.status), ["fulfilled", "rejected"]);
  assert.equal(engine.summary(run.id).status, "failed");
  assert.ok(engine.summary(run.id).failures[0].resentAt);
  await assert.rejects(engine.resend(run.id, "notice"), /resend_unavailable/);
  assert.deepEqual(retries, [[run.id + ":notice", "workflows:" + flow.id]]);
  assert.deepEqual(calls.map(row => row.fqn), ["sample.read"]);
});
