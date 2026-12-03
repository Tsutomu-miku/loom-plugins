export const digestAction = "notification-center.send_digest";
const key = "digest-schedule";
const defaults = { enabled: false, time: "08:30", timezone: "Asia/Shanghai" };

export function digestSchedule(ctx) {
  let saving = false;
  function read() {
    const settings = { ...defaults, ...ctx.kv.get(key) };
    try {
      const service = ctx.getService?.("scheduler");
      if (!["list", "create", "update", "toggle"].every(method => typeof service?.[method] === "function"))
        return { settings };
      const job = service.list().find(item => item.id === settings.jobId && item.action === digestAction && item.nodeId === "local");
      return { settings, service, job };
    } catch { return { settings }; }
  }
  function status() {
    const { service, settings, job } = read();
    return { available: Boolean(service), enabled: job?.enabled ?? false, time: settings.time, timezone: settings.timezone,
      nextAt: job?.nextAt ?? null };
  }
  async function save(input) {
    const { service, job } = read();
    if (!service) throw new Error("scheduler_unavailable");
    if (saving) throw new Error("schedule_busy");
    if (typeof input?.enabled !== "boolean" || typeof input.time !== "string" ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time) || typeof input.timezone !== "string" || input.timezone.length > 80)
      throw new Error("invalid_schedule");
    const [hours, minutes] = input.time.split(":").map(Number);
    let timezone;
    try { timezone = new Intl.DateTimeFormat("en", { timeZone: input.timezone }).resolvedOptions().timeZone; }
    catch { throw new Error("invalid_schedule"); }
    const draft = { name: "Notification digest", cron: `${minutes} ${hours} * * *`, timezone,
      action: digestAction, nodeId: "local", input: {}, allowWrite: true, enabled: input.enabled };
    saving = true;
    try {
      let jobId = job?.id;
      if (job && job.cron === draft.cron && job.timezone === timezone) {
        if (job.enabled !== draft.enabled) await service.toggle(jobId, draft.enabled);
      } else if (job) await service.update(jobId, draft);
      else if (draft.enabled) jobId = (await service.create(draft)).id;
      ctx.kv.set(key, { jobId, time: input.time, timezone });
      return status();
    } finally { saving = false; }
  }
  return { status, save };
}
