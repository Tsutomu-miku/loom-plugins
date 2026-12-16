import { randomUUID } from "node:crypto";
import { occurrences, ScheduleError } from "./cron.mjs";

const prefix = "job:";
const maxConcurrent = 4;
const lateWindow = 120_000;
const running = new Set(["submitting", "pending_approval", "queued", "running"]);
const statuses = new Set(["pending_approval", "queued", "running", "succeeded", "failed", "timed_out", "rejected"]);
const risks = new Set(["read", "write", "confirm"]);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validRun = value => typeof value === "string" && /^run_[a-f0-9-]{36}$/.test(value);
const bounded = (value, max) => typeof value === "string" && value.length <= max ? value.trim() : "";
const inputBytes = value => Buffer.byteLength(JSON.stringify(value));
const key = id => prefix + id;

export function createScheduler(ctx, { now = Date.now } = {}) {
  const jobs = new Map(), inFlight = new Map();
  const lifecycle = new AbortController();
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
  function workflowResult(attempt) {
    if (attempt.status !== "succeeded" || !validRun(attempt.runId)) return;
    try {
      const run = ctx.runs.get(attempt.runId);
      if (run.action !== "workflows.run") return;
      // A remote run belongs to a different store, even if IDs happen to match.
      if (!run.node_id || run.node_id === "local") {
        const id = run.result?.data?.id;
        const summary = id && ctx.getService("workflow-runs")?.summary?.(id);
        if (summary?.id === id && summary.workflowId === run.result.data.workflowId) return summary;
      }
    } catch { /* The launch record can outlive workflow history or its plugin. */ }
    return { status: "unconfirmed" };
  }
  function locked(job) { return inFlight.has(job.id) || running.has(last(job)?.status); }
  function next(job, at) { return occurrences(job.cron, job.timezone, at)[0]; }
  function describe(job) {
    return ctx.actions.describe(job.action, job.nodeId);
  }
  function notify(job, attempt) {
    if (!["pending_approval", "failed", "timed_out", "rejected"].includes(attempt.status)) return;
    void Promise.resolve().then(() => ctx.getService("notify")?.send({
      title: "定时任务：" + job.name,
      body: ({ pending_approval: "等待审批", failed: "执行失败", timed_out: "执行超时", rejected: "审批已拒绝" })[attempt.status],
      level: attempt.status === "failed" || attempt.status === "timed_out" ? "error" : "warn",
      category: attempt.status === "pending_approval" ? "approval" : "ops",
      groupKey: "scheduler:" + job.id, dedupKey: attempt.id + ":" + attempt.status,
      url: attempt.runId ? "/runs/" + attempt.runId : "/p/scheduler",
    })).catch(() => {});
  }
  function replaceAttempt(id, attemptId, fields) {
    const job = jobs.get(id);
    if (job && last(job)?.id === attemptId) {
      const previous = last(job);
      const updated = { ...previous, ...fields };
      save({ ...job, attempts: [updated, ...job.attempts.slice(1)] });
      if (previous.status !== updated.status) notify(job, updated);
    }
  }
  function reconcile(job) {
    const attempt = last(job);
    if (!validRun(attempt?.runId) || !running.has(attempt.status)) return;
    try {
      const run = ctx.runs.get(attempt.runId);
      if (statuses.has(run.status) && run.status !== attempt.status)
        replaceAttempt(job.id, attempt.id, { status: run.status });
    } catch (error) {
      if (error?.statusCode === 404)
        replaceAttempt(job.id, attempt.id, { status: "unconfirmed", error: "run_unavailable" });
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
        const action = describe(claimed);
        if (action.risk !== claimed.risk || action.status !== "loaded" || action.execution_type === "http") {
          replaceAttempt(job.id, entry.id, { status: "failed", error: "action_changed" });
          return;
        }
        submitted = true;
        const run = ctx.actions.invoke({
          fqn: claimed.action, node_id: claimed.nodeId, input: claimed.input, allowWrite: claimed.allowWrite,
          trigger: source === "schedule" ? "schedule" : "agent",
          reason: "scheduler:" + job.id + ":" + entry.id,
        });
        if (!validRun(run.run_id) || !statuses.has(run.status)) throw new Error("unexpected_run_response");
        replaceAttempt(job.id, entry.id, { status: run.status, runId: run.run_id });
        reconcile(jobs.get(job.id));
      } catch (error) {
        if (lifecycle.signal.aborted) return;
        const definitive = !submitted || error?.statusCode < 500;
        replaceAttempt(job.id, entry.id, {
          status: definitive ? "failed" : "unconfirmed",
          error: error?.statusCode === 422 ? "invalid_action_input" :
            definitive ? "action_unavailable" : "submission_unknown",
        });
      }
    });
    return claimed;
  }
  function tick() {
    const at = now();
    const ordered = [...jobs.values()].sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
    for (let job of ordered) {
      const due = job.enabled && job.nextAt <= at;
      if (due && (locked(job) || at - job.nextAt >= lateWindow)) {
        job = save({ ...job, skippedAt: job.nextAt, nextAt: next(job, at) });
      } else if (due && inFlight.size < maxConcurrent) {
        begin(job, "schedule", job.nextAt);
        continue;
      }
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
    try { contract = describe({ action, nodeId }); }
    catch { throw new ScheduleError("action_unavailable"); }
    if (contract.status !== "loaded" || contract.execution_type === "http")
      throw new ScheduleError("action_unavailable");
    if (!risks.has(contract.risk) || (contract.risk === "write" && body.allowWrite !== true))
      throw new ScheduleError("write_consent_required");
    try { ctx.actions.validate(action, body.input, nodeId); }
    catch (error) {
      throw new ScheduleError(error?.statusCode === 422 ? "invalid_action_input" : "action_unavailable", 422);
    }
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
      for (const job of jobs.values()) reconcile(job);
      const wake = () => { try { tick(); } catch { /* Retry persistence on the next tick. */ } };
      timer = setInterval(wake, 3000).unref();
    },
    async stop() {
      lifecycle.abort();
      clearInterval(timer);
      await Promise.allSettled(inFlight.values());
    },
    tick,
    runUpdated(runId) {
      if (!validRun(runId) || lifecycle.signal.aborted) return;
      for (const job of jobs.values())
        if (last(job)?.runId === runId) reconcile(job);
    },
    list: ({ results = false } = {}) => [...jobs.values()].sort((a, b) => a.name.localeCompare(b.name))
      .map(job => !results || job.action !== "workflows.run" ? job : { ...job, attempts: job.attempts.map(attempt =>
        ({ ...attempt, workflow: workflowResult(attempt) })) }),
    async resend(jobId, attemptId, body) {
      const job = get(jobId);
      const attempt = job.attempts.find(row => row.id === attemptId);
      const result = attempt && workflowResult(attempt);
      if (!result?.id || result.id !== body?.runId || !result.failures.some(step => step.retryable && step.id === body.stepId))
        throw new ScheduleError("resend_unavailable", 409);
      try { return await ctx.getService("workflow-runs").resend(result.id, body.stepId); }
      catch { throw new ScheduleError("resend_unavailable", 409); }
    },
    preview(body) { return { next: occurrences(body?.cron, body?.timezone, now(), 3) }; },
    async actions() {
      const catalog = ctx.actions.catalog({ enabled: true });
      return catalog.filter(tool => tool.id !== ctx.pluginId).flatMap(tool => tool.actions.map(action => ({
        fqn: action.fqn, name: tool.name + " · " + action.name, risk: action.risk,
        nodeId: tool.node_id, nodeName: tool.node_name,
      }))).filter(action => risks.has(action.risk));
    },
    contract: ({ action, nodeId }) => describe({ action, nodeId }),
    async create(body) {
      const draft = await validate(body);
      return save({ ...draft, id: randomUUID(), attempts: [] });
    },
    async edit(id, body) {
      const job = get(id);
      if (locked(job)) throw new ScheduleError("job_busy", 409);
      const draft = await validate(isObject(body) ? { input: job.input, ...body } : body);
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
      return { removed: true };
    },
    cancelApproval(id) {
      const job = get(id);
      const attempt = last(job);
      if (attempt?.status !== "pending_approval" || !validRun(attempt.runId))
        throw new ScheduleError("job_changed", 409);
      try { ctx.runs.reject(attempt.runId); }
      catch (error) { if (error?.statusCode !== 409) throw error; }
      reconcile(job);
      return get(id);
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
  ctx.provideService("scheduler", {
    list: scheduler.list, create: scheduler.create, update: scheduler.edit,
    toggle: scheduler.toggle, delete: scheduler.remove, runNow: scheduler.run,
  });
  ctx.events.on("core.run.updated", ({ payload }) => scheduler.runUpdated(payload.run_id));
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
  route("GET", "/jobs", () => ({ jobs: scheduler.list({ results: true }) }));
  route("POST", "/jobs/:id/attempts/:attempt/resend", ({ params, body }) =>
    scheduler.resend(params.id, params.attempt, body));
  route("GET", "/actions", async () => ({ actions: await scheduler.actions() }));
  route("GET", "/action", ({ query }) => scheduler.contract(query));
  route("POST", "/preview", ({ body }) => scheduler.preview(body));
  route("POST", "/jobs", ({ body }) => scheduler.create(body), 201);
  route("PUT", "/jobs/:id", ({ params, body }) => scheduler.edit(params.id, body));
  route("PATCH", "/jobs/:id", ({ params, body }) => scheduler.toggle(params.id, body?.enabled));
  route("DELETE", "/jobs/:id", ({ params }) => scheduler.remove(params.id));
  route("POST", "/jobs/:id/run", ({ params }) => scheduler.run(params.id), 202);
  route("POST", "/jobs/:id/cancel-approval", ({ params }) => scheduler.cancelApproval(params.id));

  const str = { type: "string" };
  const bool = { type: "boolean" };
  const fields = { name: str, action: str, nodeId: str, cron: str, timezone: str, input: { type: "object" }, enabled: bool, allowWrite: bool };
  const required = ["name", "action", "nodeId", "cron", "timezone", "enabled"];
  const publicJob = ({ input: _input, ...job }) => job;
  for (const [id, name, properties, needs, handle] of [
    ["list", "列出定时任务", {}, [], () => ({ jobs: scheduler.list().map(publicJob) })],
    ["create", "创建定时任务", fields, [...required, "input"], scheduler.create],
    ["update", "更新定时任务", { ...fields, id: str }, [...required, "id"], ({ id, ...body }) => scheduler.edit(id, body)],
    ["toggle", "启用或暂停定时任务", { id: str, enabled: bool }, ["id", "enabled"], ({ id, enabled }) => scheduler.toggle(id, enabled)],
    ["delete", "删除定时任务", { id: str }, ["id"], ({ id }) => scheduler.remove(id)],
    ["run_now", "立即运行定时任务", { id: str }, ["id"], ({ id }) => scheduler.run(id)],
  ]) ctx.registerAction({
    id, name, description: name, risk: id === "list" ? "read" : "confirm",
    input_schema: { type: "object", additionalProperties: false, properties, required: needs },
    async handler({ input }) {
      try {
        const result = await handle(input);
        return { ok: true, summary: id, data: publicJob(result) };
      }
      catch (error) { return { ok: false, summary: error instanceof ScheduleError ? error.message : "scheduler_unavailable" }; }
    },
  });
}
