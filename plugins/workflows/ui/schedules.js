import { escape } from "./view.js";

const presets = [
  ["daily0830", "30 8 * * *"], ["daily0900", "0 9 * * *"],
  ["sunday0900", "0 9 * * 0"], ["hourly", "0 * * * *"],
];
export function scheduleList(workflow, ui) {
  const { t, button } = ui;
  let content;
  if (!workflow || !workflow.schedulerAvailable)
    content = '<p class="lm-help">' + t(workflow ? "scheduler_unavailable" : "scheduleSaveFirst") + "</p>";
  else {
    content = workflow.schedules.map(job => {
      const attr = '="' + escape(job.id) + '"';
      return '<div class="wf-schedule-row"><div><strong>' + escape(job.name) + '</strong><code>' +
        escape(job.cron) + '</code><small>' + escape(job.timezone) + '</small></div><div class="lm-actions">' +
        button("edit", "data-schedule-edit" + attr) +
        button(job.enabled ? "pauseSchedule" : "enableSchedule", "data-schedule-toggle" + attr) +
        button("delete", "data-schedule-delete" + attr, "lm-btn-ghost") + "</div></div>";
    }).join("") + button("addSchedule", "data-schedule-add");
  }
  return '<section class="wf-trigger-editor" data-schedules><h3 tabindex="-1">' + t("scheduleTitle") + "</h3>" + content + "</section>";
}

export function scheduleForm(workflow, job, ui) {
  const { t, input, select, area } = ui;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const cron = job?.cron ?? presets[0][1];
  return input("name", "name", job?.name ?? workflow.name, "required maxlength=100") +
    select("schedulePreset", "preset", [[ "", t("customCron") ], ...presets.map(([label, value]) => [value, t(label)])],
      presets.some(([, value]) => value === cron) ? cron : "") +
    input("cron", "cron", cron, "required maxlength=120") +
    input("timezone", "timezone", job?.timezone ?? timezone, "required maxlength=80") +
    '<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="enabled"' + (job?.enabled !== false ? " checked" : "") + '>' + t("enabled") + '</label>' +
    '<details class="wf-advanced"><summary>' + t("advanced") + '</summary><div>' +
    area(job ? "replaceScheduleInputs" : "scheduleInputs", "scheduleInputs", "", 4) + '</div></details>';
}
