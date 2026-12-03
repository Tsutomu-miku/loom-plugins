import { fail, inputsFor, object } from "./model.mjs";

const action = "workflows.run";
const methods = ["list", "create", "update", "toggle", "delete"];
const owns = (job, workflow) => job?.action === action && job.input?.workflowId === workflow.id;
const summary = ({ id, name, cron, timezone, enabled, nextAt }) => ({ id, name, cron, timezone, enabled, nextAt });

export function workflowSchedules(ctx) {
  function source() {
    try {
      const service = ctx.getService("scheduler");
      if (!methods.every(method => typeof service?.[method] === "function")) return;
      const jobs = service.list();
      if (Array.isArray(jobs)) return { service, jobs };
    } catch { /* The workflow editor can run while Scheduler is unavailable. */ }
  }
  function decorate(workflow, state) {
    return { ...workflow, schedulerAvailable: Boolean(state),
      schedules: state?.jobs.filter(job => owns(job, workflow)).map(summary) ?? [] };
  }
  async function mutate(workflow, operation, jobId, body) {
    const state = source();
    if (!state) fail("scheduler_unavailable", 503);
    const { service, jobs } = state;
    const job = jobId === undefined ? undefined : jobs.find(item => item.id === jobId && owns(item, workflow));
    if (jobId !== undefined && !job) fail("workflow_schedule_not_found", 404);
    try {
      if (operation === "delete") return await service.delete(job.id);
      if (!object(body)) fail("invalid_job");
      if (operation === "toggle") {
        if (typeof body.enabled !== "boolean") fail("invalid_job");
        return summary(await service.toggle(job.id, body.enabled));
      }
      const hasInputs = Object.hasOwn(body, "inputs");
      if (hasInputs || !job) inputsFor(workflow.inputsSchema, hasInputs ? body.inputs : {});
      const draft = {
        name: body.name ?? job?.name, cron: body.cron ?? job?.cron,
        timezone: body.timezone ?? job?.timezone, enabled: body.enabled ?? job?.enabled,
        action, nodeId: job?.nodeId ?? "local", allowWrite: true,
        ...(job && !hasInputs ? {} : { input: { workflowId: workflow.id, inputs: hasInputs ? body.inputs : {} } }),
      };
      return summary(await (job ? service.update(job.id, draft) : service.create(draft)));
    } catch (error) {
      if (/^(?:invalid_[a-z_]+|action_unavailable|write_consent_required|job_[a-z_]+)$/.test(error?.message) &&
        [404, 409, 422].includes(error.status)) fail(error.message, error.status);
      throw error;
    }
  }
  return {
    list: workflows => {
      const state = source();
      return { schedulerAvailable: Boolean(state), workflows: workflows.map(workflow => decorate(workflow, state)) };
    },
    detail: workflow => decorate(workflow, source()),
    mutate,
  };
}
