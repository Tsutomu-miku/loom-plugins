import { randomUUID } from "node:crypto";
import { compare, contract, definition, fail, inputsFor, interpolate, object, outputData, redact, risksFor, stepPreview, WorkflowError } from "./model.mjs";
import { openStore } from "./store.mjs";
import { eventInputs, matching, parseTriggers } from "./triggers.mjs";

const maxActive = 8;
const terminal = new Set(["succeeded", "failed", "rejected", "timed_out"]);
const stepDone = new Set([...terminal, "skipped", "degraded"]);
const notificationLevels = new Set(["info", "warn", "error"]);
const validChild = id => typeof id === "string" && /^run_[a-f0-9-]{36}$/.test(id);
const key = id => "active:" + id;
const code = error => error instanceof WorkflowError ? error.message : "step_failed";

export function createWorkflows(ctx, { now = Date.now, pollMs = 500 } = {}) {
  const store = openStore(ctx.dataDir);
  const processing = new Map();
  let timer, started = false, closing = false;

  const get = id => store.get(id) ?? fail("workflow_not_found", 404);
  const getRun = id => store.run(id) ?? fail("run_not_found", 404);
  function summary(run) {
    if (!run) return;
    const { id, workflowId, status, trigger, startedAt, finishedAt, dryRun } = run;
    const failures = run.steps.filter(step => ["failed", "timed_out", "rejected", "interrupted"].includes(step.status))
      .map(({ id, label, error, type, resentAt }) => ({ id, label, error, resentAt,
        retryable: Boolean(finishedAt != null && !dryRun && type === "notify" && error === "notification_failed" && !resentAt) }));
    return { id, workflowId, status, trigger, startedAt, finishedAt, dryRun, failures };
  }
  const resending = new Set();
  async function resend(id, stepId) {
    const run = getRun(id);
    if (resending.has(id) || !summary(run).failures.some(step => step.id === stepId && step.retryable))
      fail("resend_unavailable", 409);
    resending.add(id);
    try {
      const ok = await ctx.getService("notify")?.retryFailed?.(id + ":" + stepId, "workflows:" + run.workflowId);
      if (!ok) fail("resend_unavailable", 409);
      // Preserve the original outcome and never resume skipped downstream writes.
      const current = getRun(id);
      current.steps.find(step => step.id === stepId).resentAt = now();
      store.write(current);
      return summary(current);
    } finally { resending.delete(id); }
  }
  const list = () => store.list().map(({ steps, inputsSchema, ...workflow }) => ({
    ...workflow, stepCount: steps.length, stepPreviews: steps.map(stepPreview), hasInputs: Object.keys(inputsSchema.properties ?? {}).length > 0,
    lastRun: summary(store.last(workflow.id)),
  }));
  const safeGet = id => redact(editable(get(id)));
  function editable(workflow) {
    return { ...workflow, steps: workflow.steps.map(step => {
      const { risk, ...draft } = step;
      return draft;
    }) };
  }
  function save(draft, id, expectedRevision) {
    const change = definition(ctx, draft);
    const previous = id === undefined ? undefined : get(id);
    if (previous && expectedRevision !== previous.revision) fail("workflow_changed", 409);
    const at = now();
    const triggers = parseTriggers(draft.triggers ?? previous?.triggers ?? []);
    const workflow = { ...change, triggers, id: previous?.id ?? randomUUID(), createdAt: previous?.createdAt ?? at,
      updatedAt: at, revision: randomUUID() };
    store.save(workflow);
    return editable(workflow);
  }
  function remove(id, revision) {
    if (get(id).revision !== revision) fail("workflow_changed", 409);
    if (store.hasActive(id)) fail("workflow_busy", 409);
    store.remove(id);
    return { removed: true };
  }
  function preview(id) {
    const workflow = get(id);
    return { revision: workflow.revision, risks: risksFor(ctx, workflow) };
  }

  function finish(run, status, error = null) {
    run.status = status;
    run.error = error;
    run.finishedAt = now();
    store.write(run);
    ctx.kv.delete(key(run.id));
  }
  function result(run, step, fields) {
    Object.assign(step, fields, { finishedAt: now() });
    run.status = "running";
    store.write(run);
  }
  function rejected(run, step, spec, status, error) {
    if (spec.onError === "continue") result(run, step, { status, error });
    else stopAt(run, step, status, error);
  }
  function stopAt(run, step, status, error) {
    Object.assign(step, { status, error, finishedAt: now() });
    finish(run, status, error);
  }
  function successful(run) {
    finish(run, run.steps.some(step => ["failed", "rejected", "timed_out"].includes(step.status))
      ? "completed_with_errors" : "succeeded");
  }
  function start(id, input, { trigger = "manual", dryRun = false, confirmation, fromEvent = false } = {}) {
    const workflow = get(id);
    const risks = risksFor(ctx, workflow);
    if (!workflow.enabled && !dryRun) fail("workflow_disabled", 409);
    if (trigger === "manual" && !dryRun && risks.length && confirmation !== workflow.revision)
      fail("confirmation_required", 409);
    if (store.hasActive(id) || store.activeCount() >= maxActive) fail("workflow_busy", 409);
    const properties = Object.keys(workflow.inputsSchema.properties ?? {});
    const defaultEventSchema = fromEvent && properties.length === 0 && !workflow.inputsSchema.required?.length;
    const inputs = defaultEventSchema ? input : inputsFor(workflow.inputsSchema, fromEvent
      ? Object.fromEntries(properties.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]))
      : input);
    const run = { id: randomUUID(), workflowId: id, workflowName: redact(workflow.name), trigger,
      status: "running", dryRun, startedAt: now(), finishedAt: null, error: null,
      steps: workflow.steps.map(step => ({ ...stepPreview(step), status: "waiting" })),
    };
    ctx.kv.set(key(run.id), { workflow, inputs });
    try { store.write(run, true); }
    catch (error) { ctx.kv.delete(key(run.id)); throw error; }
    launch(run);
    return run;
  }

  function handleEvent(event) {
    if (!started || closing) return;
    const input = eventInputs(event, ctx.pluginId ?? "workflows");
    if (!input) return;
    for (const workflow of store.list()) {
      if (!workflow.enabled) continue;
      const rules = workflow.triggers.filter(rule => matching(rule, event.type, input));
      if (!rules.length) continue;
      const at = now();
      const state = store.triggerState(workflow.id);
      const cooldown = Math.max(...rules.map(rule => rule.cooldownSeconds)) * 1000;
      if (at - (state?.started_at ?? -Infinity) < cooldown) {
        store.skipTrigger(workflow.id, at, "cooldown");
        continue;
      }
      try {
        start(workflow.id, input, { trigger: rules.some(rule => rule.type === "webhook") ? "webhook" : "event", fromEvent: true });
      } catch (error) {
        store.skipTrigger(workflow.id, at, code(error));
      }
    }
  }

  async function runNotify({ spec, run, inputScope }) {
    const provider = ctx.getService("notify");
    if (typeof provider?.send !== "function") return "degraded";
    const { title, body, level, category } = interpolate(
      { title: spec.title, body: spec.body, level: spec.level, category: spec.category }, inputScope,
    );
    if (typeof title !== "string" || !title.trim() || typeof body !== "string" ||
      typeof category !== "string" || !notificationLevels.has(level)) fail("invalid_notification");
    const delivery = await provider.send({
      title: redact(title).slice(0, 120), body: redact(body).slice(0, 4000),
      level, category: redact(category).slice(0, 64), source: "Workflows",
      dedupKey: run.id + ":" + spec.id, groupKey: "workflows:" + run.workflowId,
      url: "/p/workflows?workflow=" + run.workflowId + "&run=" + run.id,
    });
    if (delivery?.ok === false) fail("notification_failed");
    return "succeeded";
  }

  function reconcile(run, step, spec) {
    let child;
    try { child = ctx.runs.get(step.childRunId); } catch {
      // Loom no longer knows whether this submission can safely be observed.
      stopAt(run, step, "interrupted", "action_run_unavailable");
      return false;
    }
    if (child.status === "pending_approval") {
      if (step.status !== child.status) {
        step.status = run.status = "pending_approval";
        store.write(run);
      }
      return false;
    }
    // Waiting still holds the per-workflow lock. Reacquire capacity before
    // advancing into the next step, even if the child already completed.
    if (run.status === "pending_approval" && store.activeCount() >= maxActive) return false;
    if (terminal.has(child.status)) {
      if (child.status === "succeeded" && child.result?.ok === true) {
        const original = child.result.data ?? {};
        let dataTruncated = false;
        const data = outputData(original, () => { dataTruncated = true; });
        result(run, step, { status: "succeeded", data,
          ...(dataTruncated && { dataTruncated: true }),
          summary: typeof child.result.summary === "string" ? redact(child.result.summary).slice(0, 256) : undefined });
      } else {
        const status = child.status === "succeeded" ? "failed" : child.status;
        rejected(run, step, spec, status, "action_" + status);
      }
      return run.finishedAt === null;
    }
    if (!step.deadline) {
      step.deadline = now() + spec.timeoutSeconds * 1000;
      step.status = run.status = "running";
      store.write(run);
    }
    if (now() >= step.deadline) {
      stopAt(run, step, "timed_out", "action_may_still_be_running");
    }
    return false;
  }

  async function advance(run) {
    const state = ctx.kv.get(key(run.id));
    if (!state) return finish(run, "interrupted", "run_state_missing");
    const { workflow, inputs } = state;
    for (let index = 0; index < run.steps.length && !closing; index++) {
      const step = run.steps[index], spec = workflow.steps[index];
      if (stepDone.has(step.status)) continue;
      if (step.status === "submitting" && !step.childRunId) {
        return stopAt(run, step, "interrupted", "submission_unknown");
      }
      if (step.childRunId) {
        if (!reconcile(run, step, spec)) return;
        continue;
      }
      const steps = Object.fromEntries(run.steps.slice(0, index).filter(row => row.data !== undefined)
        .map(row => {
          if (!row.dataTruncated) return [row.id, { data: row.data }];
          // The kernel already redacts authoritative child results. Keep the
          // on-disk history bounded without dropping fields needed by a guard.
          try { return [row.id, { data: redact(ctx.runs.get(row.childRunId).result?.data ?? row.data) }]; }
          catch { return [row.id, { data: row.data }]; }
        }));
      const scope = { inputs, steps };
      step.startedAt = now();
      if (run.dryRun && (spec.type === "notify" || spec.risk && spec.risk !== "read")) {
        result(run, step, { status: "skipped", reason: "dry_run" });
        continue;
      }
      try {
        if (spec.type === "condition") {
          const value = item => item === undefined ? undefined : interpolate(item, scope, { allowMissing: true });
          const matched = compare(spec.op, value(spec.left), value(spec.right));
          if (!matched && spec.onFalse === "stop_ok") {
            Object.assign(step, { status: "succeeded", data: { matched }, finishedAt: now() });
            for (const rest of run.steps.slice(index + 1))
              Object.assign(rest, { status: "skipped", reason: "stop_ok", finishedAt: now() });
            return successful(run);
          }
          if (!matched && run.steps[index + 1])
            Object.assign(run.steps[index + 1], { status: "skipped", reason: "condition", finishedAt: now() });
          result(run, step, { status: "succeeded", data: { matched } });
        } else if (spec.type === "notify") {
          step.status = "submitting";
          store.write(run);
          const status = await runNotify({ spec, run, inputScope: { inputs: redact(inputs), steps } });
          result(run, step, { status, ...(status === "degraded" && { reason: "notify_unavailable" }) });
        } else {
          const current = contract(ctx, spec);
          if (current.risk !== spec.risk) fail("action_changed", 409);
          const input = interpolate(spec.input, scope);
          try { ctx.actions.validate(spec.fqn, input, spec.nodeId); }
          catch { fail("invalid_action_input"); }
          step.status = "submitting";
          store.write(run);
          let child;
          try {
            child = ctx.actions.invoke({ fqn: spec.fqn, node_id: spec.nodeId, input,
              allowWrite: spec.risk === "write", trigger: run.trigger === "schedule" ? "schedule" : "agent",
              reason: "workflows:" + run.id + ":" + spec.id,
            });
          } catch (error) {
            if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500)
              fail("action_submission_rejected");
            return stopAt(run, step, "interrupted", "submission_unknown");
          }
          if (!validChild(child?.run_id)) {
            return stopAt(run, step, "interrupted", "submission_unknown");
          }
          step.childRunId = child.run_id;
          step.status = "running";
          store.write(run);
          if (!reconcile(run, step, spec)) return;
        }
      } catch (error) {
        rejected(run, step, spec, "failed", code(error));
        if (run.finishedAt !== null) return;
      }
    }
    if (!closing) successful(run);
  }

  function launch(run) {
    if (!started || closing || processing.has(run.id)) return;
    const work = Promise.resolve().then(() => advance(run))
      .catch(() => {
        const current = store.run(run.id);
        if (current?.finishedAt === null) finish(current, "interrupted", "runner_interrupted");
      }).finally(() => processing.delete(run.id));
    processing.set(run.id, work);
  }
  function activate() {
    started = true;
    for (const item of ctx.kv.list("active:")) {
      if (store.run(item.key.slice(7))?.finishedAt !== null) ctx.kv.delete(item.key);
    }
    const tick = () => { for (const run of store.active()) launch(run); };
    tick();
    timer = setInterval(tick, pollMs);
    timer.unref();
  }
  async function close() {
    closing = true;
    clearInterval(timer);
    await Promise.allSettled(processing.values());
    store.close();
  }
  function catalog() {
    return ctx.actions.catalog({ enabled: true }).filter(tool => tool.id !== "workflows")
      .flatMap(tool => tool.actions.map(action => ({ fqn: action.fqn, name: tool.name + " · " + action.name,
        risk: action.risk, nodeId: tool.node_id ?? "local", nodeName: tool.node_name })));
  }
  function describe(query) {
    if (!object(query) || typeof query.fqn !== "string" || typeof query.nodeId !== "string") fail("invalid_action");
    const target = contract(ctx, query);
    return { schema: redact(target.input_schema), examples: redact(target.examples ?? []),
      description: redact(target.description), risk: target.risk };
  }
  return { get: id => editable(get(id)), getRun, summary: id => summary(getRun(id)), resend, list, safeGet, save, remove, start, preview, activate, close, handleEvent,
    recent: (id, limit) => store.recent(id, limit), catalog, describe };
}
