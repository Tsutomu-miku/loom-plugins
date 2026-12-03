import { elapsed, escape, icon, pickAction, stepName, unary } from "./view.js";

const variablePattern = /\{\{\s*([^{}]+?)\s*\}\}/g;
export function formatValue(value, steps, actions, ui) {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  let result = "", index = 0;
  for (const item of text.matchAll(variablePattern)) {
    result += escape(text.slice(index, item.index));
    const [path, ...pipes] = item[1].split("|").map(part => part.trim());
    const [root, stepId, , ...keys] = path.split(".");
    const origin = root === "steps" ? steps.find(step => step.id === stepId) : undefined;
    const label = origin ? [stepName(origin, actions, ui), keys.join(".")].filter(Boolean).join(" · ") : path;
    result += '<span class="wf-var" title="' + escape(item[0]) + '">' + escape(label + (pipes.length ? " | " + pipes.join(" | ") : "")) + "</span>";
    index = item.index + item[0].length;
  }
  return result + escape(text.slice(index));
}

export function miniFlow(steps, actions, ui, triggers = "") {
  const badge = (type, title) => '<span class="wf-mini-node" data-kind="' + escape(type) + '">' +
    icon(type) + '<span>' + escape(title) + "</span></span>";
  return '<div class="wf-mini">' + [badge("trigger", triggers || ui.t("trigger")),
    ...steps.slice(0, 4).map(step => badge(step.type, stepName(step, actions, ui))),
    ...(steps.length > 4 ? ['<span class="wf-mini-extra">+' + (steps.length - 4) + " " + ui.t("steps") + "</span>"] : []),
  ].join('<span class="wf-mini-arrow" aria-hidden="true">→</span>') + "</div>";
}

export function replaySteps(run, definition) {
  return run.steps.map((step, index) => {
    const current = definition.find(row => row.id === step.id && row.type === step.type);
    const next = run.steps[index + 1];
    const inferred = next?.reason === "stop_ok" ? "stop_ok" : next?.reason === "condition" ? "skip_next" : undefined;
    return {
      ...step,
      ...(step.type === "condition" && { onFalse: step.onFalse ?? inferred ?? current?.onFalse }),
      ...(step.type === "notify" && { notifyTitle: step.notifyTitle ?? current?.title }),
    };
  });
}

function nextBranch(step, run) {
  if (!run) return "";
  if (typeof step.data?.matched === "boolean") return step.data.matched ? "matched" : "unmatched";
  return "muted";
}

function node(step, index, steps, actions, ui, options) {
  const { selected, replay } = options;
  const name = stepName(step, actions, ui);
  const show = value => formatValue(value, steps, actions, ui);
  let subtitle;
  if (step.type === "condition" && step.op) {
    subtitle = [ui.t("when"), show(step.left), ui.t(step.op), ...(unary.has(step.op) ? [] : [show(step.right)])].join(" ");
  } else if (step.type === "condition" && typeof step.data?.matched === "boolean") {
    subtitle = ui.t(step.data.matched ? "matched" : "unmatched");
  } else if (step.type === "notify") {
    subtitle = show(step.body || (name !== step.notifyTitle ? step.notifyTitle : "") || step.reason && ui.reason(step.reason) || "");
  } else {
    const pairs = Object.entries(step.input ?? {}).slice(0, 2);
    subtitle = pairs.length
      ? pairs.map(([key, value]) => escape(key) + " · " + show(value)).join("　")
      : escape(step.reason ? ui.reason(step.reason) : step.fqn ?? "");
  }
  const risk = step.risk ?? (step.type === "notify" ? "write" : pickAction(step, actions)?.risk);
  const status = replay ? step.status : "";
  const meta = replay && step.startedAt && step.finishedAt ? '<small>' + elapsed(step) + "</small>" : "";
  const conditionBadge = replay && step.type === "condition" && typeof step.data?.matched === "boolean"
    ? '<span class="wf-condition-result">' + (step.data.matched ? "✓ " : "✕ ") + ui.t(step.data.matched ? "matched" : "unmatched") + "</span>" : "";
  return '<button type="button" class="wf-node" data-kind="' + escape(step.type) + '" data-state="' + escape(status) +
    '" data-node="' + index + '" aria-pressed="' + (selected === index) + '">' +
    '<span class="wf-node-icon">' + icon(step.type) + '</span><span class="wf-node-copy"><span class="wf-node-type">' +
    ui.t(step.type) + '</span><strong>' + escape(name) + "</strong>" +
    (subtitle ? '<span class="wf-node-summary">' + subtitle + "</span>" : "") + '</span><span class="wf-node-meta">' +
    (status ? ui.badge(status) : risk ? ui.risk(risk) : "") + conditionBadge + meta + "</span></button>";
}

export function canvas(steps, actions, ui, { selected = -1, replay = false, insertion, run, triggers } = {}) {
  const next = (index, dim = false) => {
    const menu = insertion === index ? '<div class="wf-insert-menu" role="group" aria-label="' + ui.t("addStep") + '">' +
      [["action", "action"], ["condition", "guard"], ["notify", "sendNotice"]].map(([type, title]) =>
        '<button class="lm-btn lm-btn-sm" type="button" data-insert="' + type + '" data-index="' + index + '">' +
        icon(type) + " " + ui.t(title) + "</button>").join("") + "</div>" : "";
    return '<div class="wf-connection' + (dim ? " is-dim" : "") + '">' +
      (!replay && steps.length < 24 ? '<button class="wf-plus" type="button" data-plus="' + index + '" aria-expanded="' +
        (insertion === index) + '" aria-label="' + ui.t("addStep") + " " + (index + 1) + '">+</button>' : "") + menu + "</div>";
  };
  const endDim = replay && steps.some(step => step.type === "condition" && step.onFalse === "stop_ok" && step.data?.matched === false);
  const contents = steps.map((step, index) => {
    const previous = steps[index - 1];
    const bypass = previous?.type === "condition" && previous.onFalse === "skip_next";
    const rail = bypass ? '<span class="wf-bypass ' + nextBranch(previous, run) + '" aria-hidden="true"></span>' : "";
    const branch = step.type === "condition" && step.onFalse;
    const merge = bypass ? '<div class="wf-merge ' + nextBranch(previous, run) + '"><span>' + ui.t("merge") + "</span></div>" : "";
    const tracks = branch ? '<div class="wf-branch ' + nextBranch(step, run) + '" data-branch="' + escape(branch) +
      '"><span class="wf-true">✓ ' + ui.t("truePath") + '</span><span class="wf-false">✕ ' + ui.t("falsePath") + ' → ' +
      ui.t(branch === "skip_next" ? "falseSkip" : "falseStop") + "</span></div>" : "";
    return '<div class="wf-node-wrap">' + node(step, index, steps, actions, ui, { selected, replay }) + rail + "</div>" + merge + tracks +
      next(index + 1, replay && (step.status === "skipped" || steps[index + 1]?.status === "skipped" || step.data?.matched === false && branch === "stop_ok"));
  }).join("");
  return '<div class="wf-chain' + (steps.some(step => step.type === "condition" && step.onFalse) ? " has-branches" : "") +
    '"><div class="wf-node-wrap"><button type="button" class="wf-node wf-bookend" data-kind="trigger" data-node="-1" aria-pressed="' +
    (selected === -1) + '"><span class="wf-node-icon">' + icon("trigger") + '</span><span class="wf-node-copy"><strong>' + ui.t("trigger") +
    '</strong><span class="wf-node-summary">' + escape(replay && run ? ui.triggerName(run) : triggers || ui.t("triggerHelp")) + "</span></span></button></div>" +
    next(0) + contents + '<div class="wf-node-wrap"><div class="wf-node wf-bookend' + (endDim ? " is-dim" : "") +
    '" data-kind="end"><span class="wf-node-icon">' + icon("end") + "</span><strong>" + ui.t("end") + "</strong></div></div></div>";
}
