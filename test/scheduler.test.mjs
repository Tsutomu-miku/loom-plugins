import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as wait } from "node:timers/promises";
import { createScheduler, apply } from "../src/scheduler/host.mjs";
import { occurrences } from "../src/scheduler/cron.mjs";
import { canAutoRefresh, describeSchedule } from "../plugins/scheduler/src/schedule.ts";

const initial = Date.parse("2026-12-01T00:00:15Z");
const runId = "run_01234567-0123-0123-0123-0123456789ab";
const input = { name: "Service check", action: "nas-dashboard.check_services", nodeId: "local",
  cron: "* * * * *", timezone: "UTC", input: {}, enabled: true };
function setup(t, options = {}) {
  const entries = options.entries ?? new Map();
  const calls = [], notices = [];
  let time = initial, risk = options.risk ?? "read", status = options.status ?? "queued";
  const ctx = {
    pluginId: "scheduler",
    getService: () => ({ send: notice => notices.push(notice) }),
    actions: {
      describe: () => ({ status: "loaded", risk, execution_type: "host", tool_id: "nas-dashboard" }),
      validate(_fqn, body) { if (body.invalid) throw Object.assign(new Error("schema"), { statusCode: 422 }); },
      invoke(request) {
        calls.push(request);
        if (options.unconfirmed) throw new Error("timeout");
        return { run_id: runId, status };
      },
    },
    runs: {
      get: () => ({ run_id: runId, status }),
      reject() { status = "rejected"; return { run_id: runId, status }; },
    },
    kv: {
      list: prefix => [...entries].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })),
      set: (key, value) => entries.set(key, structuredClone(value)),
      delete: key => entries.delete(key),
    },
  };
  const scheduler = createScheduler(ctx, { now: () => time });
  scheduler.start();
  t.after(scheduler.stop);
  return { scheduler, entries, notices, ctx, clock: value => { time = value; },
    risk: value => { risk = value; }, status: value => { status = value; },
    submissions: () => calls };
}

test("Cron evaluates times in the selected timezone and rejects invalid schedules", () => {
  assert.deepEqual(occurrences("0 9 * * *", "Asia/Shanghai", initial, 2).map(x => new Date(x).toISOString()),
    ["2026-12-01T01:00:00.000Z", "2026-12-02T01:00:00.000Z"]);
  assert.equal(new Date(occurrences("0 8 * * *", "America/New_York", Date.parse("2026-03-08T00:00:00Z"))[0]).toISOString(),
    "2026-03-08T12:00:00.000Z");
  for (const [cron, zone] of [["soon", "UTC"], ["* * * * * *", "UTC"], ["65 * * * *", "UTC"], ["* * * * *", "No/Such_Region"]]) {
    assert.throws(() => occurrences(cron, zone, initial), /invalid_schedule/);
  }
});

test("a due occurrence is claimed once, linked to its run and does not overlap", async t => {
  const f = setup(t);
  const job = await f.scheduler.create(input);
  assert.equal(job.nextAt, Date.parse("2026-12-01T00:01:00Z"));
  f.clock(job.nextAt);
  f.scheduler.tick();
  f.scheduler.tick();
  await wait();
  assert.equal(f.submissions().length, 1);
  assert.equal(f.submissions()[0].trigger, "schedule");
  const observed = f.scheduler.list()[0];
  assert.equal(observed.attempts[0].runId, runId);
  assert.equal(observed.nextAt, job.nextAt + 60_000);
  assert.throws(() => f.scheduler.run(job.id), /job_busy/);
  f.clock(observed.nextAt);
  f.scheduler.tick();
  await wait();
  assert.equal(f.submissions().length, 1);
  assert.equal(f.scheduler.list()[0].skippedAt, observed.nextAt);
  f.status("succeeded");
  f.scheduler.runUpdated(runId);
  await wait();
  assert.equal(f.scheduler.list()[0].attempts[0].status, "succeeded");
});

test("pause resets the next cursor, manual runs preserve it, and explicit approval is left to Loom", async t => {
  const f = setup(t, { risk: "confirm", status: "pending_approval" });
  const job = await f.scheduler.create(input);
  f.scheduler.toggle(job.id, false);
  f.clock(job.nextAt);
  f.scheduler.tick();
  assert.equal(f.scheduler.list()[0].nextAt, null);
  f.scheduler.run(job.id);
  await wait();
  assert.equal(f.scheduler.list()[0].attempts[0].status, "pending_approval");
  assert.equal(f.submissions()[0].allowWrite, false);
  assert.ok(!("confirmed" in f.submissions()[0]));
  assert.equal(f.scheduler.list()[0].nextAt, null);
  assert.equal(f.scheduler.toggle(job.id, true).nextAt, job.nextAt + 60_000);
  assert.equal(f.scheduler.cancelApproval(job.id).attempts[0].status, "rejected");
  await wait();
  assert.deepEqual(f.notices.map(notice => notice.url), ["/runs/" + runId, "/runs/" + runId]);
  assert.deepEqual(f.scheduler.remove(job.id), { removed: true });
});

test("write requires consent and a changed action is blocked before submission", async t => {
  const f = setup(t, { risk: "write", status: "succeeded" });
  await assert.rejects(f.scheduler.create(input), /write_consent_required/);
  const job = await f.scheduler.create({ ...input, allowWrite: true });
  f.scheduler.run(job.id);
  await wait();
  assert.equal(f.submissions()[0].allowWrite, true);
  assert.equal(f.submissions()[0].fqn, "nas-dashboard.check_services");
  f.risk("read");
  f.scheduler.run(job.id);
  await wait();
  assert.equal(f.submissions().length, 1);
  assert.equal(f.scheduler.list()[0].attempts[0].error, "action_changed");
});

test("persisted cursors skip old missed runs and uncertain submissions are never replayed", async t => {
  const f = setup(t);
  const job = await f.scheduler.create(input);
  await f.scheduler.stop();
  f.entries.set("job:" + job.id, { ...job, attempts: [{ id: "attempt", status: "submitting" }] });
  const restored = setup(t, { entries: f.entries });
  restored.clock(job.nextAt + 10 * 60_000);
  restored.scheduler.tick();
  await wait();
  assert.equal(restored.submissions().length, 0);
  assert.equal(restored.scheduler.list()[0].attempts[0].status, "unconfirmed");
  const next = restored.scheduler.list()[0].nextAt;
  assert.ok(next > job.nextAt + 10 * 60_000);
  restored.clock(next);
  restored.scheduler.tick();
  await wait();
  assert.equal(restored.submissions().length, 1);
});

test("mutating and listing routes require a Loom administrator", () => {
  const routes = [], actions = [];
  apply({ registerRoute: route => routes.push(route), registerAction: action => actions.push(action),
    onActivate() {}, onDispose() {}, events: { on() {} }, provideService() {} });
  assert.equal(routes.length, 11);
  assert.ok(routes.some(route => route.path === "/jobs/:id/attempts/:attempt/resend" && route.method === "POST"));
  assert.ok(routes.every(route => route.auth === "admin"));
  assert.ok(actions.filter(action => action.id !== "list").every(action => action.risk === "confirm"));
});

test("validates the target schema at save time and refreshes while buttons retain focus", async t => {
  const f = setup(t);
  await assert.rejects(f.scheduler.create({ ...input, input: { invalid: true } }), { status: 422 });
  assert.equal(canAutoRefresh({ editingField: false }), true);
  for (const key of ["dialogOpen", "hidden", "pending", "editingField"])
    assert.equal(canAutoRefresh({ [key]: true }), false);
});

test("the redacted scheduler list can drive an update without overwriting action input", async t => {
  const { ctx, entries } = setup(t);
  const actions = new Map();
  apply({ ...ctx, registerRoute() {}, registerAction: action => actions.set(action.id, action),
    onActivate(start) { start(); }, onDispose: stop => t.after(stop), events: { on() {} }, provideService() {} });
  const call = (id, body) => actions.get(id).handler({ input: body });
  const original = await call("create", { ...input, input: { folder: "private" } });
  const { jobs: [listed] } = (await call("list", {})).data;
  assert.equal(Object.hasOwn(listed, "input"), false);
  assert.equal(actions.get("update").input_schema.required.includes("input"), false);
  const { id, name, action, nodeId, timezone, enabled } = listed;
  const update = { id, name, action, nodeId, timezone, enabled, cron: "0 * * * *" };
  assert.equal(original.ok, true);
  assert.equal((await call("update", update)).ok, true);
  assert.deepEqual(entries.get("job:" + id).input, { folder: "private" });
  assert.equal((await call("update", { ...update, input: { invalid: true } })).ok, false);
  assert.deepEqual(entries.get("job:" + id).input, { folder: "private" });
  assert.equal((await call("update", { ...update, input: { folder: "different" } })).ok, true);
  assert.deepEqual(entries.get("job:" + id).input, { folder: "different" });
});

test("workflow launch and eventual outcome remain distinct and retries bind to the exact attempt", async t => {
  const f = setup(t, { status: "succeeded", risk: "write" });
  const job = await f.scheduler.create({ ...input, action: "workflows.run", allowWrite: true, input: { workflowId: "demo" } });
  const launched = { id: "workflow-run", workflowId: "demo" };
  const workflow = { ...launched, status: "running", failures: [] };
  f.ctx.runs.get = () => ({ action: job.action, status: "succeeded", result: { data: launched } });
  f.ctx.getService = () => ({ summary: id => id === launched.id && workflow, resend: (...args) => args });
  f.scheduler.run(job.id);
  await wait();
  const read = () => f.scheduler.list({ results: true })[0].attempts[0];
  assert.equal(read().workflow.status, "running");
  workflow.status = "failed";
  workflow.failures.push({ id: "notice", retryable: true });
  assert.equal(read().status, "succeeded");
  assert.equal(read().workflow.status, "failed");
  const retry = runId => f.scheduler.resend(job.id, read().id, { runId, stepId: "notice" });
  await assert.rejects(retry("wrong"), /resend_unavailable/);
  assert.deepEqual(await retry(launched.id), [launched.id, "notice"]);
  f.ctx.getService = () => undefined;
  assert.equal(read().workflow.status, "unconfirmed");
});

test("schedule labels keep wall time, both Sunday aliases and complex expressions", () => {
  assert.equal(describeSchedule("5 8 * * *", "zh-CN"), "每天 08:05");
  assert.equal(describeSchedule("0 9 * * 1-5", "en"), "Weekdays 09:00");
  for (const day of [0, 7]) assert.equal(describeSchedule("0 0 * * " + day, "zh-CN"), "周日 00:00");
  assert.equal(describeSchedule("*/15 * * * *", "zh-CN"), "*/15 * * * *");
});
