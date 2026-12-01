import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as wait } from "node:timers/promises";
import { createScheduler, apply } from "../src/scheduler/host.mjs";
import { occurrences } from "../src/scheduler/cron.mjs";

const initial = Date.parse("2026-12-01T00:00:15Z");
const runId = "run_01234567-0123-0123-0123-0123456789ab";
const input = { name: "Service check", action: "nas-dashboard.check_services", nodeId: "local",
  cron: "* * * * *", timezone: "UTC", input: {}, enabled: true };
function setup(t, options = {}) {
  const entries = options.entries ?? new Map();
  const calls = [];
  let time = initial, risk = options.risk ?? "read", status = options.status ?? "queued";
  const ctx = {
    pluginId: "scheduler",
    kv: {
      list: prefix => [...entries].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })),
      set: (key, value) => entries.set(key, structuredClone(value)),
      delete: key => entries.delete(key),
    },
  };
  const scheduler = createScheduler(ctx, { now: () => time, async request(path, request) {
    calls.push({ path, ...request });
    if (path.startsWith("runs/")) return { run_id: runId, status };
    if (path.endsWith("/invoke")) {
      if (options.unconfirmed) throw new Error("timeout");
      return { run_id: runId, status };
    }
    return { status: "loaded", risk, execution_type: "host", tool_id: "nas-dashboard" };
  } });
  scheduler.start();
  t.after(scheduler.stop);
  return { scheduler, entries, calls, ctx, clock: value => { time = value; },
    risk: value => { risk = value; }, status: value => { status = value; },
    submissions: () => calls.filter(({ path }) => path.endsWith("/invoke")) };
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
  f.clock(observed.nextAt + 15_000);
  f.scheduler.tick();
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
  assert.ok(!("confirmed" in f.submissions()[0].body));
  assert.equal(f.scheduler.list()[0].nextAt, null);
  assert.equal(f.scheduler.toggle(job.id, true).nextAt, job.nextAt + 60_000);
});

test("write requires consent and a changed action is blocked before submission", async t => {
  const f = setup(t, { risk: "write", status: "succeeded" });
  await assert.rejects(f.scheduler.create(input), /write_consent_required/);
  const job = await f.scheduler.create({ ...input, allowWrite: true });
  f.scheduler.run(job.id);
  await wait();
  assert.equal(f.submissions()[0].allowWrite, true);
  assert.equal(f.submissions()[0].tool, "nas-dashboard");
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
  const routes = [];
  apply({ registerRoute: route => routes.push(route), onActivate() {}, onDispose() {} });
  assert.equal(routes.length, 8);
  assert.ok(routes.every(route => route.auth === "admin"));
});
