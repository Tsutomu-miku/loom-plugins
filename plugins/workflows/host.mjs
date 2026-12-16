import { fail, object, outputData, redact, stepPreview, WorkflowError } from "./model.mjs";
import { createWorkflows } from "./runner.mjs";
import { fromTemplate, templates } from "./templates.mjs";
import { matchFields, topics } from "./triggers.mjs";
import { workflowSchedules } from "./schedules.mjs";

const uuid = "^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$";
const id = { type: "string", pattern: uuid };
const str = { type: "string" };
const integer = { type: "integer", minimum: 1, maximum: 50 };
const schema = (properties, required = []) => ({ type: "object", additionalProperties: false, properties, required });
const definitionSchema = schema({
  name: { type: "string", minLength: 1, maxLength: 100 },
  description: { type: "string", maxLength: 1000 }, enabled: { type: "boolean" },
  inputsSchema: { type: "object" }, steps: { type: "array", minItems: 1, maxItems: 24, items: { type: "object" } },
  triggers: { type: "array", maxItems: 8, items: { type: "object" } },
}, ["name", "enabled", "steps"]);
const briefRun = ({ steps, ...run }) => ({ ...run, stepCount: steps.length });
const recentLimit = input => Number.isInteger(Number(input)) && Number(input) >= 1 && Number(input) <= 50 ? Number(input) : 20;

export function apply(ctx) {
  const workflows = createWorkflows(ctx);
  const schedules = workflowSchedules(ctx);
  ctx.provideService("workflow-runs", { summary: workflows.summary, resend: workflows.resend });
  const route = (method, path, handle, status = 200) => ctx.registerRoute({
    method, path, auth: "admin",
    async handler(request) {
      try { return { status, body: await handle(request) }; }
      catch (error) {
        return { status: error instanceof WorkflowError ? error.status : 503,
          body: { error: error instanceof WorkflowError ? error.message : "workflows_unavailable" } };
      }
    },
  });
  route("GET", "/workflows", () => schedules.list(workflows.list()));
  route("GET", "/workflows/:id", ({ params }) => schedules.detail(workflows.get(params.id)));
  route("POST", "/workflows", ({ body }) => schedules.detail(workflows.save(body)), 201);
  route("PUT", "/workflows/:id", ({ params, body }) =>
    schedules.detail(workflows.save(body?.definition, params.id, body?.expectedRevision)));
  route("DELETE", "/workflows/:id", ({ params, body }) => workflows.remove(params.id, body?.revision));
  route("POST", "/workflows/:id/schedules", ({ params, body }) =>
    schedules.mutate(workflows.get(params.id), "create", undefined, body), 201);
  route("PUT", "/workflows/:id/schedules/:jobId", ({ params, body }) =>
    schedules.mutate(workflows.get(params.id), "update", params.jobId, body));
  route("PATCH", "/workflows/:id/schedules/:jobId/toggle", ({ params, body }) =>
    schedules.mutate(workflows.get(params.id), "toggle", params.jobId, body));
  route("DELETE", "/workflows/:id/schedules/:jobId", ({ params }) =>
    schedules.mutate(workflows.get(params.id), "delete", params.jobId));
  route("GET", "/workflows/:id/preview", ({ params }) => workflows.preview(params.id));
  route("POST", "/workflows/:id/run", ({ params, body }) => {
    if (!object(body) || (body.dryRun !== undefined && typeof body.dryRun !== "boolean")) fail("invalid_run_request");
    return workflows.start(params.id, body.inputs ?? {}, { dryRun: body.dryRun === true, confirmation: body.confirmation });
  }, 202);
  route("GET", "/runs", ({ query }) => ({ runs: workflows.recent(query?.workflowId, recentLimit(query?.limit)).map(briefRun) }));
  route("GET", "/runs/:id", ({ params }) => ({ ...workflows.getRun(params.id), failures: workflows.summary(params.id).failures }));
  route("POST", "/runs/:id/resend", ({ params, body }) => workflows.resend(params.id, body?.stepId));
  route("GET", "/actions", () => ({ actions: workflows.catalog() }));
  route("GET", "/trigger-sources", () => ({
    hooks: ctx.getService("webhook-directory")?.list?.() ?? [], matchFields,
  }));
  route("GET", "/action", ({ query }) => workflows.describe(query));
  route("GET", "/templates", () => ({ templates: templates.map(({ id, name, nameEn, description, descriptionEn, steps }) =>
    ({ id, name, nameEn, description, descriptionEn, stepCount: steps.length,
      stepPreviews: steps.map(step => ({ ...stepPreview(step), labelEn: step.labelEn })) })) }));
  route("POST", "/templates/:id/import", ({ params, body }) => {
    const draft = fromTemplate(params.id, body?.locale);
    if (!draft) fail("template_not_found", 404);
    return schedules.detail(workflows.save(draft));
  }, 201);

  const actions = [
    ["list", "列出工作流", "read", schema({}), () => ({ workflows: workflows.list().map(workflow => redact(workflow)) })],
    ["get", "读取工作流定义", "read", schema({ workflowId: id }, ["workflowId"]),
      input => workflows.safeGet(input.workflowId)],
    ["runs", "查询工作流运行", "read", schema({ workflowId: id, runId: id, limit: integer }),
      input => input.runId ? outputData(workflows.getRun(input.runId)) :
        { runs: workflows.recent(input.workflowId, input.limit ?? 20).map(briefRun) }],
    ["run", "启动工作流", "write", schema({ workflowId: id, inputs: { type: "object" } }, ["workflowId"]),
      (input, trigger) => briefRun(workflows.start(input.workflowId, input.inputs ?? {}, {
        trigger: trigger === "schedule" ? "schedule" : "agent",
      }))],
    ["save", "保存工作流草稿", "write",
      schema({ workflowId: id, expectedRevision: str, definition: definitionSchema }, ["definition"]),
      input => {
        const row = workflows.save(input.definition, input.workflowId, input.expectedRevision);
        return { id: row.id, workflowId: row.id, revision: row.revision, enabled: row.enabled };
      }],
  ];
  for (const [id, name, risk, input_schema, handle] of actions) ctx.registerAction({
    id, name, description: id === "run" ? "启动已启用的工作流并返回运行 ID。通过 workflows.runs 查询结果和待审批步骤。" : name,
    risk, input_schema,
    handler({ input, trigger }) {
      try { return { ok: true, summary: "workflows_" + id, data: handle(input, trigger) }; }
      catch (error) { return { ok: false, summary: error instanceof WorkflowError ? error.message : "workflows_unavailable" }; }
    },
  });

  ctx.registerSummary({ id: "workflows", order: 25, collect({ locale }) {
    const en = locale === "en";
    const count = workflows.list().filter(workflow => workflow.enabled).length;
    const last = workflows.recent(undefined, 1)[0];
    const lastStatuses = {
      running: ["运行中", "Running"], pending_approval: ["待审批", "Pending approval"],
      succeeded: ["成功", "Succeeded"], completed_with_errors: ["部分失败", "Completed with errors"],
      failed: ["失败", "Failed"], timed_out: ["超时", "Timed out"],
      rejected: ["已拒绝", "Rejected"], interrupted: ["已中断", "Interrupted"],
    };
    const state = last && lastStatuses[last.status];
    return {
      route: "/p/workflows", title: en ? "Workflows" : "工作流",
      status: !last ? "neutral" : last.status === "succeeded" ? "ok" : last.status === "running" ? "info" : "warn",
      metrics: [{ label: en ? "Enabled" : "已启用", value: String(count) },
        { label: en ? "Last run" : "最近运行", value: state?.[en ? 1 : 0] ?? "—" }],
    };
  } });
  ctx.onActivate(workflows.activate);
  for (const topic of topics) ctx.events?.on(topic, workflows.handleEvent);
  ctx.onDispose(workflows.close);
}
