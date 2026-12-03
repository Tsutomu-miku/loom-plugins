import { words } from "./copy.js";

export const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
export const json = value => JSON.stringify(value, null, 2) ?? "";
export const active = new Set(["running", "pending_approval", "submitting"]);
export const operators = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists", "truthy", "falsy"];
export const unary = new Set(["exists", "truthy", "falsy"]);
export const fields = ["name", "description", "enabled", "inputsSchema", "steps", "triggers"];
export const blank = { name: "", description: "", enabled: false, inputsSchema: { type: "object", additionalProperties: false }, steps: [], triggers: [] };
export const triggerSummary = (rules, ui, schedules) => [...new Set([
  ...(schedules?.length ? [ui.t("scheduleTitle")] : []),
  ...(rules ?? []).filter(rule => rule.enabled !== false)
    .map(rule => ui.t(rule.type === "webhook" ? "webhook" : rule.event)),
])].join(" · ");
export const typeDefaults = {
  action: { fqn: "", nodeId: "local", input: {}, timeoutSeconds: 90 },
  condition: { op: "exists", left: "", onFalse: "stop_ok" },
  notify: { title: "", body: "", level: "info", category: "ops" },
};
export function readJson(value, fallback) {
  if (!value.trim()) return fallback;
  try { return JSON.parse(value); } catch { throw new Error("invalid_json"); }
}
export const elapsed = ({ startedAt, finishedAt }) => Number.isFinite(startedAt) && Number.isFinite(finishedAt)
  ? ((finishedAt - startedAt) / 1000).toFixed(1) + " s" : "—";
const icons = {
  trigger: '<path d="m13 2-9 12h7l-1 8 9-12h-7z"/>',
  action: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="m8 10 2 2-2 2m5 0h3"/>',
  condition: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10m0-3c0-5 4-8 10-8"/>',
  notify: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>',
  end: '<path d="M5 21V4m0 1h14l-3 4 3 4H5"/>',
};
export const icon = type => '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + (icons[type] ?? "") + "</svg>";

export function view(locale) {
  const en = locale === "en";
  const t = key => words[key]?.[en ? 1 : 0] ?? String(key ?? "");
  const message = error => t(Object.hasOwn(words, error?.message) ? error.message : "failure");
  const button = (key, attrs = "", variant = "") =>
    '<button type="button" class="lm-btn lm-btn-sm ' + variant + '" ' + attrs + ">" + escape(t(key)) + "</button>";
  const options = (rows, selected) => rows.map(([value, title]) => '<option value="' + escape(value) + '"' +
    (value === selected ? " selected" : "") + ">" + escape(title) + "</option>").join("");
  const label = (key, html) => '<label class="lm-field"><span class="lm-label">' + escape(t(key)) + "</span>" + html + "</label>";
  const input = (key, name, value, attrs = "") => label(key,
    '<input class="lm-input" name="' + escape(name) + '" value="' + escape(value) + '" ' + attrs + ">");
  const area = (key, name, value, rows = 3, attrs = "") => label(key,
    '<textarea class="lm-input" name="' + escape(name) + '" rows="' + rows + '" ' + attrs + ">" + escape(value) + "</textarea>");
  const select = (key, name, rows, selected, attrs = "") => label(key,
    '<select class="lm-select" name="' + escape(name) + '" ' + attrs + ">" + options(rows, selected) + "</select>");
  const tone = { succeeded: "is-ok", enabled: "is-ok", pending_approval: "is-warn", confirmRisk: "is-warn",
    failed: "is-danger", timed_out: "is-danger", rejected: "is-danger", interrupted: "is-danger",
    degraded: "is-warn", completed_with_errors: "is-warn", running: "wf-brand", submitting: "wf-brand",
    write: "wf-brand", read: "is-info" };
  const badge = status => '<span class="lm-badge ' + (tone[status] ?? "") + '">' + escape(t(status)) + "</span>";
  const risk = value => badge(value === "confirm" ? "confirmRisk" : value);
  const stamp = value => Number.isFinite(value)
    ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(value) : "—";
  const triggerName = run => t(run.trigger === "schedule" ? "scheduleTrigger" : run.trigger);
  const reason = code => t(code === "condition" ? "conditionSkipped" : code);
  return { t, en, message, button, options, input, area, select, label, badge, risk, stamp, triggerName, reason };
}

export function pickAction(step, actions) {
  return actions.find(action => action.fqn === step.fqn && action.nodeId === (step.nodeId ?? "local")) ??
    actions.find(action => action.fqn === step.fqn);
}
export function stepName(step, actions, ui) {
  return step.label || (step.type === "action" ? pickAction(step, actions)?.name?.split(" · ").at(-1) || step.fqn :
    step.type === "notify" ? step.notifyTitle || step.title : "") || ui.t(step.fqn ? step.id : step.type);
}
