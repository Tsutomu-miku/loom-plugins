import { randomUUID } from "node:crypto";
import { occurrences, ScheduleError } from "./cron.mjs";

const prefix = "job:";
const maxJobs = 100;
const maxConcurrent = 4;
const lateWindow = 120_000;
const pollInterval = 15_000;
const running = new Set(["submitting", "pending_approval", "queued", "running"]);
const statuses = new Set(["pending_approval", "queued", "running", "succeeded", "failed", "timed_out", "rejected"]);
const risks = new Set(["read", "write", "confirm"]);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validRun = value => typeof value === "string" && /^run_[a-f0-9-]{36}$/.test(value);
const bounded = (value, max) => typeof value === "string" && value.length <= max ? value.trim() : "";
const inputBytes = value => Buffer.byteLength(JSON.stringify(value));
const key = id => prefix + id;

class RequestError extends Error {
  constructor(status) {
    super("loom_request_failed");
    this.status = status;
  }
}

async function loomRequest(ctx, path, { tool, allowWrite = false, body, signal } = {}) {
  const bridge = ctx.createMcpBridge({ allowWrite, ...(tool && { tools: [tool] }) });
  try {
    const response = await fetch(new URL("/api/v1/" + path, bridge.env.LOOM_API_URL), {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: "Bearer " + bridge.env.LOOM_TOKEN, ...(body !== undefined && { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      redirect: "error",
    });
    if (!response.ok) throw new RequestError(response.status);
    return await response.json();
  } finally {
    bridge.dispose();
  }
}

export function createScheduler(ctx, { now = Date.now, request = (path, options) => loomRequest(ctx, path, options) } = {}) {
  const jobs = new Map(), inFlight = new Map(), pollAt = new Map();
  const lifecycle = new AbortController();
  const api = (path, options = {}) => request(path, { ...options, signal: lifecycle.signal });
  let timer;

  function get(id) {
    const job = jobs.get(id);
    if (!job) throw new ScheduleError("job_not_found", 404);
    return job;
  }
  function save(job) {
    ctx.kv.set(key(job.id), job);
    jobs.set(job.id, job);
    return job;
  }
  function last(job) { return job.attempts[0]; }
  function locked(job) { return inFlight.has(job.id) || running.has(last(job)?.status); }
  function next(job, at) { return occurrences(job.cron, job.timezone, at)[0]; }
  function describe(job) {
    return api("actions/" + encodeURIComponent(job.action) + "?node_id=" + encodeURIComponent(job.nodeId),
      { tool: job.action.split(".", 1)[0], allowWrite: job.allowWrite });
  }
  function replaceAttempt(id, attemptId, fields) {
    const job = jobs.get(id);
    if (job && last(job)?.id === attemptId) {
      save({ ...job, attempts: [{ ...last(job), ...fields }, ...job.attempts.slice(1)] });
    }
  }
  function launch(id, work) {
    const pending = Promise.resolve().then(work).catch(() => {}).finally(() => inFlight.delete(id));
    inFlight.set(id, pending);
  }
  function begin(job, source, scheduledAt) {
    const at = now();
    const entry = { id: randomUUID(), source, scheduledAt, startedAt: at, status: "submitting" };
    const claimed = save({
      ...job,
      ...(source === "schedule" && { nextAt: next(job, at) }),
      attempts: [entry, ...job.attempts].slice(0, 12),
    });
    launch(job.id, async () => {
      let submitted = false;
      try {
        const action = await describe(claimed);
        if (action.risk !== claimed.risk || action.status !== "loaded" || action.execution_type === "http") {
          replaceAttempt(job.id, entry.id, { status: "failed", error: "action_changed" });
          return;
        }
        submitted = true;
        const run = await api("actions/" + encodeURIComponent(claimed.action) + "/invoke", {
          tool: action.tool_id, allowWrite: claimed.allowWrite,
          body: { node_id: claimed.nodeId, input: claimed.input, reason: "scheduler:" + job.id + ":" + entry.id },
        });
        if (!validRun(run.run_id) || !statuses.has(run.status)) throw new Error("unexpected_run_response");
        replaceAttempt(job.id, entry.id, { status: run.status, runId: run.run_id });
      } catch (error) {
        if (lifecycle.signal.aborted) return;
        const definitive = !submitted || error instanceof RequestError && error.status < 500;
        replaceAttempt(job.id, entry.id, {
          status: definitive ? "failed" : "unconfirmed",
          error: error instanceof RequestError && error.status === 422 ? "invalid_action_input" :
            definitive ? "action_unavailable" : "submission_unknown",
        });
      }
    });
    return claimed;
  }
  function poll(job, at) {
    const attempt = last(job);
    if (!validRun(attempt?.runId) || (pollAt.get(job.id) ?? 0) > at) return;
    pollAt.set(job.id, at + pollInterval);
    launch(job.id, async () => {
      try {
        const run = await api("runs/" + attempt.runId);
        if (statuses.has(run.status) && run.status !== attempt.status)
          replaceAttempt(job.id, attempt.id, { status: run.status });
      } catch (error) {
        if (error instanceof RequestError && error.status === 404)
          replaceAttempt(job.id, attempt.id, { status: "unconfirmed", error: "run_unavailable" });
      }
    });
  }
  function tick() {
    const at = now();
    const ordered = [...jobs.values()].sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
    for (let job of ordered) {
      const due = job.enabled && job.nextAt <= at;
      const current = last(job);
      if (due && (locked(job) || at - job.nextAt >= lateWindow)) {
        job = save({ ...job, skippedAt: job.nextAt, nextAt: next(job, at) });
      } else if (due && inFlight.size < maxConcurrent) {
        begin(job, "schedule", job.nextAt);
        continue;
      }
      if (inFlight.size < maxConcurrent && !inFlight.has(job.id) && running.has(current?.status)) poll(job, at);
    }
  }
  async function validate(body) {
    if (!isObject(body)) throw new ScheduleError("invalid_job");
    const name = bounded(body.name, 100), cron = bounded(body.cron, 120), timezone = bounded(body.timezone, 80);
    const action = bounded(body.action, 100), nodeId = bounded(body.nodeId, 80);
    if (!name || !/^[\w-]+\.[\w.-]+$/.test(action) || action.startsWith(ctx.pluginId + ".") ||
        !/^[a-z][a-z0-9-]{1,48}$/.test(nodeId) || !isObject(body.input) || inputBytes(body.input) > 8192 ||
        typeof body.enabled !== "boolean") throw new ScheduleError("invalid_job");
    const nextAt = occurrences(cron, timezone, now())[0];
    let contract;
    try { contract = await describe({ action, nodeId }); }
    catch { throw new ScheduleError("action_unavailable"); }
    if (contract.status !== "loaded" || contract.execution_type === "http")
      throw new ScheduleError("action_unavailable");
    if (!risks.has(contract.risk) || (contract.risk === "write" && body.allowWrite !== true))
      throw new ScheduleError("write_consent_required");
    return {
      name, cron, timezone, action, nodeId, input: body.input, enabled: body.enabled, risk: contract.risk,
      allowWrite: contract.risk === "write", nextAt: body.enabled ? nextAt : null,
    };
  }
  return {
    start() {
      for (const { value } of ctx.kv.list(prefix)) {
        if (last(value)?.status === "submitting") {
          save({ ...value, attempts: [{ ...last(value), status: "unconfirmed", error: "submission_unknown" }, ...value.attempts.slice(1)] });
        } else jobs.set(value.id, value);
      }
      const wake = () => { try { tick(); } catch { /* Retry persistence on the next tick. */ } };
      // The contribution can activate before the HTTP listener has bound its port.
      timer = setInterval(wake, 3000).unref();
    },
    async stop() {
      lifecycle.abort();
      clearInterval(timer);
      await Promise.allSettled(inFlight.values());
    },
    tick,
    list: () => [...jobs.values()].sort((a, b) => a.name.localeCompare(b.name)),
    preview(body) { return { next: occurrences(body?.cron, body?.timezone, now(), 3) }; },
    async actions() {
      const catalog = await api("catalog?enabled=true");
      return catalog.filter(tool => tool.id !== ctx.pluginId).flatMap(tool => tool.actions.map(action => ({
        fqn: action.fqn, name: tool.name + " · " + action.name, risk: action.risk,
        nodeId: tool.node_id, nodeName: tool.node_name,
      }))).filter(action => risks.has(action.risk));
    },
    async create(body) {
      const draft = await validate(body);
      if (jobs.size >= maxJobs) throw new ScheduleError("job_limit", 409);
      return save({ ...draft, id: randomUUID(), attempts: [] });
    },
    async edit(id, body) {
      const job = get(id);
      if (locked(job)) throw new ScheduleError("job_busy", 409);
      const draft = await validate(body);
      if (get(id) !== job) throw new ScheduleError("job_changed", 409);
      return save({ ...job, ...draft });
    },
    toggle(id, enabled) {
      if (typeof enabled !== "boolean") throw new ScheduleError("invalid_job");
      const job = get(id);
      if (enabled === job.enabled) return job;
      return save({ ...job, enabled, nextAt: enabled ? next(job, now()) : null });
    },
    remove(id) {
      if (locked(get(id))) throw new ScheduleError("job_busy", 409);
      ctx.kv.delete(key(id));
      jobs.delete(id);
      pollAt.delete(id);
      return { removed: true };
    },
    run(id) {
      const job = get(id);
      if (locked(job) || inFlight.size >= maxConcurrent) throw new ScheduleError("job_busy", 409);
      return begin(job, "manual");
    },
  };
}

export function apply(ctx) {
  const scheduler = createScheduler(ctx);
  ctx.onActivate(scheduler.start);
  ctx.onDispose(scheduler.stop);
  const route = (method, path, handle, status = 200) => ctx.registerRoute({
    method, path, auth: "admin",
    async handler(request) {
      try { return { body: await handle(request), status }; }
      catch (error) {
        if (error instanceof ScheduleError) return { status: error.status, body: { error: error.message } };
        return { status: 503, body: { error: "scheduler_unavailable" } };
      }
    },
  });
  route("GET", "/jobs", () => ({ jobs: scheduler.list() }));
  route("GET", "/actions", async () => ({ actions: await scheduler.actions() }));
  route("POST", "/preview", ({ body }) => scheduler.preview(body));
  route("POST", "/jobs", ({ body }) => scheduler.create(body), 201);
  route("PUT", "/jobs/:id", ({ params, body }) => scheduler.edit(params.id, body));
  route("PATCH", "/jobs/:id", ({ params, body }) => scheduler.toggle(params.id, body?.enabled));
  route("DELETE", "/jobs/:id", ({ params }) => scheduler.remove(params.id));
  route("POST", "/jobs/:id/run", ({ params }) => scheduler.run(params.id), 202);
}
