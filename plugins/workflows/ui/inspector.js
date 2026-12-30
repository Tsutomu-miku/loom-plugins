import { elapsed, escape, icon, json, operators, stepName, unary } from "./view.js";
import { schemaForm } from "./schema-form.js";
import { scheduleList } from "./schedules.js";

const STEP_PATH = /^[a-z][a-z0-9_-]*$/i;
const reserved = new Set(["__proto__", "prototype", "constructor"]);
const commonOutputs = {
  "nas-dashboard.overview": ["metrics.cpu.pct", "metrics.memory.pct", "metrics.volumes.0.pct"],
  "reverse-proxy.cloud_traffic": ["usedBytes", "quotaBytes"],
  "docker-manager.check_updates": ["items.status"],
  "connectors.list": ["connectors.name", "connectors.lastCheck.ok"],
};

export function operandText(value) {
  if (typeof value !== "string") return json(value);
  if (!value || value.trim() !== value) return json(value);
  try { JSON.parse(value); return json(value); } catch { return value; }
}
export function parseOperand(text) {
  try { return JSON.parse(text); } catch { return text; }
}

function paths(data, prefix = "", depth = 0) {
  if (!data || typeof data !== "object" || depth >= 3) return prefix ? [prefix] : [];
  if (Array.isArray(data)) return data.length ? [prefix, ...paths(data[0], prefix ? prefix + ".0" : "0", depth + 1)] : [prefix];
  return Object.entries(data).slice(0, 12).flatMap(([key, value]) =>
    STEP_PATH.test(key) && !reserved.has(key) ? paths(value, prefix ? prefix + "." + key : key, depth + 1) : []);
}
export function variablePaths(steps, index, schema, recent) {
  const result = Object.keys(schema?.properties ?? {}).filter(key => STEP_PATH.test(key) && !reserved.has(key))
    .map(key => ({ path: "inputs." + key }));
  for (const step of steps.slice(0, index)) {
    if (!STEP_PATH.test(step.id) || reserved.has(step.id)) continue;
    const data = recent?.steps.find(item => item.id === step.id)?.data;
    const prefix = "steps." + step.id + ".data";
    const defaults = step.type === "condition" ? ["matched"] :
      Object.hasOwn(commonOutputs, step.fqn) ? commonOutputs[step.fqn] : [];
    const keys = data === undefined ? defaults : [...new Set([...paths(data), ...defaults])].slice(0, 8);
    result.push({ path: prefix, step });
    for (const key of new Set(keys.filter(Boolean))) result.push({ path: prefix + "." + key, step });
  }
  return result;
}

function variables(draft, index, actions, recent, ui) {
  const items = variablePaths(draft.steps, index, draft.inputsSchema, recent);
  if (!items.length) return "";
  return '<details class="wf-variables"><summary>' + ui.t("variables") + "</summary><div>" + items.map(item =>
    '<button type="button" class="wf-var" data-variable="' + escape(item.path) + '" title="{{' + escape(item.path) + '}}">' +
    escape(item.step ? stepName(item.step, actions, ui) + " · " + (item.path.split(".").slice(3).join(".") || "data") : item.path) +
    "</button>").join("") + '</div><p class="lm-help">' + ui.t("pipes") + '</p><div>' +
    ["pct", "gb", "len", "join", "default"].map(pipe => '<button type="button" class="wf-var" data-pipe="' + pipe + '">| ' + pipe + "</button>").join("") +
    '</div><p class="lm-help">' + escape(ui.t("templateSyntax")) + "</p></details>";
}

function triggerEditor(rules = [], { hooks = [], matchFields = {} }, ui) {
  const { t, input, select, button, options } = ui;
  const hookTopic = "notification.webhook.received";
  return '<section class="wf-trigger-editor"><h3>' + t("triggerSources") + '</h3>' +
    '<datalist id="wf-webhook-options">' + options(hooks.map(hook => [hook.id, hook.name])) + '</datalist>' +
    rules.map((rule, index) => {
      const topic = rule.type === "webhook" ? hookTopic : rule.event;
      const attr = 'data-trigger-index="' + index + '" ';
      return '<div class="wf-trigger-rule"><div class="wf-trigger-row"><label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="enabled" ' +
        attr + (rule.enabled !== false ? " checked" : "") + '>' + t("enabled") + '</label>' +
        button("delete", 'data-remove-trigger="' + index + '"', "lm-btn-ghost") + "</div>" +
        select("trigger", "type", [["event", t("event")], ["webhook", t("webhook")]], rule.type, attr) +
        (rule.type === "webhook" ? input("hookId", "hookId", rule.hookId, attr + ' list="wf-webhook-options" maxlength="80"')
          : select("eventName", "event", Object.keys(matchFields).map(event => [event, t(event)]), rule.event, attr)) +
        input("cooldown", "cooldownSeconds", rule.cooldownSeconds ?? 60, attr + 'type="number" min="10" max="86400"') +
        '<div class="wf-trigger-row">' +
        select("filterField", "matchField", (matchFields[topic] ?? ["text"]).map(field => [field, t(field)]),
          rule.match?.field ?? "text", attr) +
        select("filterMode", "matchMode", [["contains", t("contains")], ["equals", t("eq")]], rule.match?.mode ?? "contains", attr) +
        "</div>" + input("filterValue", "matchValue", rule.match?.value, attr + 'maxlength="160"') + "</div>";
    }).join("") + button("addTrigger", "data-add-trigger" + (rules.length >= 8 ? " disabled" : "")) + "</section>";
}

export function editInspector(draft, index, actions, contract, recent, ui, buffered, workflow, triggerSources = {}) {
  const { t, input, area, select, button } = ui;
  const group = markup => '<details class="wf-advanced"><summary>' + t("advanced") + "</summary><div>" + markup + "</div></details>";
  if (index === -1) {
    return '<div class="wf-inspector-fields">' + input("name", "name", draft.name, "maxlength=100") +
      area("description", "description", draft.description, 3, "maxlength=1000") +
      '<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="enabled"' + (draft.enabled ? " checked" : "") + '>' + t("enabled") + "</label>" +
      scheduleList(workflow, ui) +
      triggerEditor(draft.triggers, triggerSources, ui) +
      group(area("inputsSchema", "inputsSchema", buffered("inputsSchema", draft.inputsSchema), 6)) + "</div>";
  }
  const step = draft.steps[index];
  if (!step) return '<p class="lm-help">' + t("chooseStep") + "</p>";
  const position = '<div class="wf-inspector-order lm-actions">' +
    button("up", 'data-order="-1"' + (!index ? " disabled" : "")) +
    button("down", 'data-order="1"' + (index === draft.steps.length - 1 ? " disabled" : "")) +
    button("delete", 'data-order="remove"', "lm-btn-danger") + "</div>";
  const shared = input("displayName", "label", step.label, "maxlength=80");
  let specific, extra = "";
  if (step.type === "action") {
    const target = actions.findIndex(item => item.fqn === step.fqn && item.nodeId === (step.nodeId ?? "local"));
    specific = select("target", "target", [["", target < 0 && step.fqn ? step.fqn : t("pick")],
      ...actions.map((item, index) => [String(index), item.name + (item.nodeName ? " · " + item.nodeName : "")])],
      target < 0 ? "" : String(target));
    if (contract?.schema) {
      specific += (contract.description ? '<p class="lm-help">' + escape(contract.description) + "</p>" : "") +
        schemaForm(contract.schema, step.input, ui) + (contract.examples?.[0]?.input
          ? button("applyExample", "data-example") : "");
    }
    specific += '<details class="wf-advanced" data-input-json><summary>' + t("actionJson") + '</summary><div>' +
      area("actionInput", "input", buffered("input", step.input), 6) + "</div></details>";
    extra = input("timeout", "timeoutSeconds", step.timeoutSeconds ?? 90, 'type="number" min="1" max="3600"');
  } else if (step.type === "condition") {
    specific = select("op", "op", operators.map(value => [value, t(value)]), step.op) +
      area("left", "left", operandText(step.left), 2, "data-variable-field") +
      (unary.has(step.op) ? "" : area("right", "right", operandText(step.right), 2, "data-variable-field")) +
      variables(draft, index, actions, recent, ui) + select("onFalse", "onFalse",
        [["stop_ok", t("explainStop")], ["skip_next", t("explainSkip")]], step.onFalse ?? "stop_ok");
  } else {
    specific = input("noticeTitle", "title", step.title, "data-variable-field") +
      area("noticeBody", "body", step.body, 4, "data-variable-field") + variables(draft, index, actions, recent, ui) +
      select("level", "level", ["info", "warn", "error"].map(level => [level, t(level)]), step.level ?? "info") +
      input("category", "category", step.category ?? "ops");
  }
  return position + '<div class="wf-inspector-fields">' + shared + specific +
    group(input("stepId", "id", step.id, "maxlength=40") +
      select("onError", "onError", [["stop", t("stop")], ["continue", t("continue")]], step.onError ?? "stop") + extra) + "</div>";
}

export function runInspector(run, step, actions, ui, canEdit) {
  if (!run) return '<p class="lm-help">' + ui.t("noRuns") + "</p>";
  const result = step ?? run;
  const id = step?.childRunId;
  const link = id && /^run_[a-f0-9-]{36}$/.test(id) ? '<a class="lm-btn lm-btn-sm" href="' +
    (step.status === "pending_approval" ? "/approvals" : "/runs/" + id) + '">' +
    ui.t(step.status === "pending_approval" ? "approvalQueue" : "childRun") + "</a>" : "";
  const condition = typeof step?.data?.matched === "boolean" && step.type === "condition" ?
    '<p>' + ui.t(step.data.matched ? "matched" : "unmatched") + "</p>" : "";
  return '<div class="wf-inspector-fields"><h3>' + (step ? icon(step.type) + " " + escape(stepName(step, actions, ui)) : ui.t("trigger")) + "</h3>" +
    '<div class="wf-run-details">' + ui.badge(result.status) + '<span>' + ui.t("duration") + ' · ' + elapsed(result) + "</span></div>" +
    condition + (step?.summary ? '<p>' + escape(step.summary) + "</p>" : "") +
    (result.reason || result.error ? '<p class="lm-help">' + escape(ui.reason(result.reason ?? result.error)) + "</p>" : "") +
    (step?.dataTruncated ? '<p class="lm-help">' + ui.t("dataTruncated") + "</p>" : "") +
    (step?.data !== undefined ? '<details class="wf-advanced" data-result-details><summary>' + ui.t("resultData") +
      '</summary><pre>' + escape(json(step.data)) + "</pre></details>" : "") +
    '<div class="lm-actions">' + link + (canEdit ? ui.button("editNode", "data-edit-node") : "") + "</div></div>";
}
