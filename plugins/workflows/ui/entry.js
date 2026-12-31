import {patch} from "./generated-patch.js";
import { emptyState,confirmDialog } from "./generated-styles.js";
import { usePluginStyles, popoverMenu } from "./generated-styles.js";
import { canvas, miniFlow, replaySteps } from "./canvas.js";
import { editInspector, parseOperand, runInspector } from "./inspector.js";
import { setSchemaValue } from "./schema-form.js";
import { scheduleForm } from "./schedules.js";
import { active, blank, elapsed, escape, fields, json, readJson, triggerSummary, typeDefaults, view } from "./view.js";

export function mount(container, sdk) {
  const root = document.createElement("section");
  root.className = "lm-page wf-page";
  usePluginStyles(container, sdk, "workflows", import.meta.url);
  container.append(root);

  const api = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const editable = workflow => Object.fromEntries(fields.map(key => [key, structuredClone(workflow[key] ?? blank[key])]));
  const attributes = command => 'data-command="' + command + '"';
  const saved = () => workspace?.original?.id;
  const dirty = () => workspace && (!workspace.original || workspace.invalid.size ||
    JSON.stringify(workspace.draft) !== workspace.baseline);
  const selectedSteps = () => workspace?.mode === "replay" && workspace.run
    ? replaySteps(workspace.run, workspace.draft.steps) : workspace?.draft.steps ?? [];
  let ui = view(sdk.locale), workflows, actions = [], workspace, modal, busy = false;
  let triggerSources = {};
  let error = "", listLoading = false, navigation = 0, disposed = false, lastVariableField;
  const contracts = new Map();

  function failures(run) {
    return (run.failures ?? []).map(step => '<div class="lm-actions"><span>' +
      escape(step.label || step.id) + ' · ' + escape(ui.t(step.error || "failed")) + '</span>' +
      (step.resentAt ? ui.t("resent") : step.retryable ? ui.button("resend", attributes("resend") +
        ' data-run="' + escape(run.id) + '" data-step="' + escape(step.id) + '"', "lm-btn-sm") : "") + '</div>').join("");
  }
  function lastRun(run) {
    return run ? ui.badge(run.status) + '<time>' + escape(ui.stamp(run.startedAt)) + "</time><small>" +
      elapsed(run) + "</small>" + failures(run) : '<small>' + ui.t("noRuns") + "</small>";
  }
  let menus=[];
  function listMarkup() {
    const header = '<header class="lm-page-head wf-list-head"><h1 class="lm-title">' + ui.t("title") +
      '</h1><div class="lm-actions">' + ui.button("reload", attributes("reload")) +
      ui.button("templates", attributes("templates")) + ui.button("add", attributes("add"), "lm-btn-primary") + "</div></header>";
    const list = workflows?.map(workflow => {
      const title = escape(workflow.name);
      return '<article class="lm-card wf-card" data-workflow="' + escape(workflow.id) + '"><label class="lm-switch wf-enabled"><input type="checkbox" class="lm-toggle" role="switch" aria-label="' + escape(ui.t("enabled")) + ' · ' + title + '" data-toggle-flow' + (workflow.enabled?' checked':'') + '></label><button type="button" class="wf-card-body" ' +
        attributes("open") + '><span class="wf-card-title"><strong>' + title + '</strong><span class="wf-tags">' +
        '<span class="lm-tag">' + workflow.stepCount + " " + ui.t("steps") +
        "</span></span></span>" + (workflow.description ? '<span class="wf-card-description">' + escape(workflow.description) + "</span>" : "") +
        '</button><div class="wf-card-flow">' + miniFlow(workflow.stepPreviews ?? [], actions, ui, triggerSummary(workflow.triggers, ui, workflow.schedules)) +
        '<div class="wf-last"><span>' + ui.t("previous") + "</span>" + lastRun(workflow.lastRun) + "</div></div>" +
        '<footer class="lm-actions">' + ui.button("open", attributes("open"), "lm-btn-primary") +
        ui.button("run", attributes("run") + (workflow.enabled ? "" : " disabled")) +
        '<div class="wf-more"><button type="button" class="lm-btn" aria-label="' + (sdk.locale==="en"?"More":"更多操作") + '" aria-expanded="false" aria-haspopup="menu" data-menu>•••</button><div class="lm-popover" role="menu" hidden>' +
        ui.button("replay", attributes("history")) + ui.button("trial", attributes("trial")) +
        ui.button("schedule", attributes("schedule")) + ui.button("delete", attributes("delete"), "lm-btn-ghost") + "</div></div></footer></article>";
    }).join("");
    return header + errorMarkup() + (list ? '<div class="wf-list">' + list + "</div>" :
      emptyState(escape(ui.t(workflows?"empty":"loading")),workflows?ui.button("add",attributes("add"),"lm-btn-primary"):""));
  }
  const errorMarkup = () => error ? '<p class="lm-banner is-error" role="alert">' + escape(error) + "</p>" : "";
  function toolbar() {
    const editing = workspace.mode === "edit";
    const changed = dirty();
    const hasId = Boolean(saved());
    const disabled = flag => flag ? " disabled" : "";
    return '<div class="wf-toolbar-top">' + ui.button("back", attributes("back"), "lm-btn-ghost wf-back") +
      '<div class="wf-studio-title"><h1 class="lm-title">' + escape(workspace.draft.name || ui.t("untitled")) + '</h1>' +
      (changed ? ui.badge("unsaved") : "") +
      '<label class="lm-switch"><input type="checkbox" role="switch" class="lm-toggle" data-enabled' + (workspace.draft.enabled ? " checked" : "") + disabled(!editing) +
      "><span>" + ui.t("enabled") + "</span></label></div></div>" +
      '<div class="wf-toolbar-bottom"><div class="lm-segmented" role="group" aria-label="' + ui.t("title") + '">' +
      ui.button("canvas", attributes("edit") + ' aria-pressed="' + editing + '"') +
      ui.button("replay", attributes("replay") + ' aria-pressed="' + !editing + '"' + disabled(!hasId)) +
      '</div><div class="lm-actions">' + ui.button("schedule", attributes("schedule") + disabled(!hasId)) +
      ui.button("source", attributes("source")) + ui.button("trial", attributes("trial") + disabled(!hasId || changed)) +
      (changed ? ui.button("save", attributes("save"), "lm-btn-primary") :
        ui.button("run", attributes("run") + disabled(!workspace.draft.enabled), "lm-btn-primary")) + "</div></div>";
  }
  function histories() {
    if (workspace.mode !== "replay") return "";
    const runs = workspace.runs ?? [];
    if (!runs.length) return '<div class="wf-history"><span>' + ui.t(workspace.loading ? "loading" : "noRuns") + "</span></div>";
    const run = workspace.run ?? runs.find(item => item.id === workspace.runId);
    const options = runs.map(item => [item.id, [ui.stamp(item.startedAt), ui.triggerName(item),
      item.dryRun ? ui.t("trial") : "", ui.t(item.status), elapsed(item)].filter(Boolean).join(" · ")]);
    return '<div class="wf-history">' + ui.select("chooseRun", "run", options, workspace.runId, "data-run-choice") +
      (run ? '<div class="wf-history-meta">' + ui.badge(run.status) + (run.dryRun ? ui.badge("trial") : "") +
        '<span>' + escape(ui.triggerName(run)) + ' · ' + elapsed(run) + "</span>" + failures(run) + "</div>" : "") + "</div>";
  }
  function drawCanvas() {
    const panel = root.querySelector("[data-canvas]");
    const scroll = panel.scrollTop;
    panel.innerHTML = canvas(selectedSteps(), actions, ui, {
      selected: workspace.selected, replay: workspace.mode === "replay", insertion: workspace.insertion, run: workspace.run,
      triggers: triggerSummary(workspace.draft.triggers, ui, workspace.original?.schedules),
    });
    panel.scrollTop = scroll;
  }
  function draftNode() {
    return workspace.draft.steps[workspace.selected] ?? workspace.draft;
  }
  function actionKey(step) {
    return step?.type === "action" && step.fqn ? JSON.stringify([step.fqn, step.nodeId ?? "local"]) : "";
  }
  function drawInspector(keepOpen = true) {
    const panel = root.querySelector("[data-inspector]");
    const details = new Set(keepOpen ? [...panel.querySelectorAll("details[open] > summary")].map(item => item.textContent) : []);
    panel.toggleAttribute("data-open", workspace.mobileOpen);
    panel.innerHTML = '<header class="wf-inspector-head"><h2>' + ui.t("properties") + "</h2>" +
      ui.button("close", "data-close-inspector", "lm-btn-ghost wf-inspector-close") + '</header><div class="wf-inspector-body">';
    const node = draftNode(), selected = selectedSteps()[workspace.selected];
    const body = panel.querySelector(".wf-inspector-body");
    body.innerHTML = workspace.mode === "replay"
      ? runInspector(workspace.run, selected, actions, ui, selected && workspace.draft.steps.some(step => step.id === selected.id))
      : editInspector(workspace.draft, workspace.selected, actions, contracts.get(actionKey(node)), workspace.recent, ui,
        (name, value) => workspace.invalid.get(node)?.get(name) ?? json(value), workspace.original, triggerSources);
    for (const detail of panel.querySelectorAll("details"))
      if (details.has(detail.querySelector("summary")?.textContent)) detail.open = true;
  }
  function drawChrome() {
    root.querySelector("[data-toolbar]").innerHTML = toolbar();
    root.querySelector("[data-banner]").innerHTML = errorMarkup();
  }
  function draw({ inspector = true, history = true } = {}) {
    if (disposed || sdk.signal.aborted) return;
    for(const close of menus)close();
    menus=[];
    if (!workspace) {
      patch(root,listMarkup());
      menus=[...root.querySelectorAll(".wf-more")].map(popoverMenu);
      return;
    }
    if (!root.querySelector("[data-toolbar]"))
      patch(root,'<header class="wf-toolbar" data-toolbar></header><div data-banner></div><div data-history></div>' +
        '<div class="wf-studio-grid"><div class="wf-canvas" data-canvas></div><aside class="wf-inspector" data-inspector></aside></div>');
    drawChrome();
    if (history) root.querySelector("[data-history]").innerHTML = histories();
    drawCanvas();
    if (inspector) drawInspector();
  }
  async function refresh() {
    if (listLoading) return;
    listLoading = true;
    try {
      workflows = (await api("/workflows")).workflows;
      if (!workspace) draw();
    } finally { listLoading = false; }
  }
  async function readContract() {
    const session = workspace, node = draftNode();
    const key = actionKey(node);
    if (!key || contracts.has(key)) return;
    try {
      const query = new URLSearchParams({ fqn: node.fqn, nodeId: node.nodeId ?? "local" });
      const contract = await api("/action?" + query);
      contracts.set(key, contract);
      if (workspace === session && session.mode === "edit" && actionKey(draftNode()) === key &&
        !root.querySelector("[data-inspector]").contains(document.activeElement)) drawInspector();
    } catch { /* Raw JSON remains available if the action contract can't be loaded. */ }
  }
  async function readRuns(session, runId) {
    if (!session.original) return;
    const revision = ++session.historyRevision;
    session.loading = true;
    try {
      const { runs } = await api("/runs?workflowId=" + encodeURIComponent(session.original.id));
      const current = () => !disposed && workspace === session && revision === session.historyRevision;
      if (!current()) return;
      session.runs = runs;
      const chosen = runId ?? session.runId ?? runs[0]?.id;
      if (!chosen) { if (session.mode === "replay") draw(); return; }
      const result = await api("/runs/" + encodeURIComponent(chosen));
      if (!current()) return;
      if (result.workflowId !== session.original.id) throw new Error("run_not_found");
      if (chosen === runs[0]?.id) session.recent = result;
      if (session.mode === "replay") {
        const prior = selectedSteps()[session.selected]?.id;
        session.runId = chosen;
        session.run = result;
        if (prior) session.selected = result.steps.findIndex(step => step.id === prior);
        draw();
      } else if (!root.querySelector("[data-inspector]").contains(document.activeElement)) drawInspector();
    } catch (failure) {
      if (!disposed && workspace === session && revision === session.historyRevision && session.mode === "replay") {
        error = ui.message(failure);
        draw();
      }
    } finally {
      if (revision === session.historyRevision) session.loading = false;
    }
  }
  function stage(original, mode = "edit", runId) {
    const draft = original ? editable(original) : structuredClone(blank);
    workspace = { original, draft, mode, runId, baseline: JSON.stringify(draft), invalid: new Map(),
      selected: -1, mobileOpen: false, historyRevision: 0 };
    error = "";
    lastVariableField = undefined;
    draw();
    void readRuns(workspace, runId);
  }
  function switchMode(mode, editSelected = false) {
    if (workspace.mode === mode) return;
    const id = editSelected ? selectedSteps()[workspace.selected]?.id : undefined;
    workspace.mode = mode;
    workspace.selected = id ? workspace.draft.steps.findIndex(step => step.id === id) : -1;
    workspace.insertion = undefined;
    workspace.mobileOpen = Boolean(id);
    draw();
    if (mode === "replay") void readRuns(workspace);
    else void readContract();
  }

  const submit = key => '<button type="submit" class="lm-btn lm-btn-primary">' + ui.t(key) + "</button>";
  function dialog(title, body, footer) {
    modal?.close();
    const element = document.createElement("dialog");
    element.className = "lm-dialog wf-dialog";
    element.setAttribute("aria-label", ui.t(title));
    element.innerHTML = '<form><header class="lm-dialog-head"><h2>' + ui.t(title) +
      '</h2><button type="button" class="lm-dialog-close" aria-label="' + ui.t("close") +
      '" data-close>×</button></header><div class="lm-dialog-body wf-body">' + body +
      '<p hidden data-dialog-error class="lm-banner is-error" role="alert"></p></div>' +
      (footer ? '<footer class="lm-dialog-foot">' + footer + "</footer>" : "") + "</form>";
    element.querySelector("[data-close]").onclick = () => element.close();
    element.addEventListener("close", () => {
      if (modal === element) modal = undefined;
      element.remove();
    });
    container.append(element);
    modal = element;
    if(title==="delete"){
      const submit=element.querySelector('button[type="submit"]');
      submit.classList.replace("lm-btn-primary","lm-btn-destructive");
      const cancel=document.createElement("button");
      cancel.type="button";cancel.autofocus=true;cancel.className="lm-btn";
      cancel.textContent=sdk.locale==="en"?"Cancel":"取消";cancel.onclick=()=>element.close();
      submit.before(cancel);
    }
    element.showModal();
    return element;
  }
  async function handle(operation, element) {
    if (busy || disposed) return;
    busy = true;
    try { await operation(); }
    catch (failure) {
      if (disposed) return;
      if (element?.open) {
        const mark = element.querySelector("[data-dialog-error]");
        mark.hidden = false;
        mark.textContent = ui.message(failure);
      } else { error = ui.message(failure); draw({ inspector: false }); }
    } finally { busy = false; }
  }
  function onSubmit(element, operation) {
    const form = element.querySelector("form");
    form.onsubmit = event => { event.preventDefault(); void handle(() => operation(form), element); };
  }
  async function openSchedules(id) {
    if (!id) return;
    if (id !== saved()) stage(await api("/workflows/" + encodeURIComponent(id)));
    else if (workspace.mode !== "edit") switchMode("edit");
    selectNode(-1);
    root.querySelector("[data-schedules] h3")?.focus();
  }
  const schedulePath = (session, job) => "/workflows/" + encodeURIComponent(session.original.id) +
    "/schedules" + (job ? "/" + encodeURIComponent(job.id) : "");
  async function refreshSchedules(session) {
    const { schedules, schedulerAvailable } = await api("/workflows/" + encodeURIComponent(session.original.id));
    if (workspace === session) {
      Object.assign(session.original, { schedules, schedulerAvailable });
      draw({ history: false });
    }
    await refresh();
  }
  function editSchedule(job) {
    const session = workspace;
    const element = dialog(job ? "edit" : "addSchedule", scheduleForm(session.original, job, ui), submit("save"));
    const form = element.querySelector("form");
    const preset = form.elements.namedItem("preset"), cron = form.elements.namedItem("cron");
    preset.onchange = () => { if (preset.value) cron.value = preset.value; else cron.focus(); };
    cron.oninput = () => { preset.value = ""; };
    onSubmit(element, async form => {
      const fields = new FormData(form);
      const body = { name: fields.get("name"), cron: fields.get("cron"), timezone: fields.get("timezone"), enabled: fields.has("enabled") };
      const source = fields.get("scheduleInputs");
      if (source.trim()) body.inputs = readJson(source);
      await api(schedulePath(session, job), job ? "PUT" : "POST", body);
      await refreshSchedules(session);
      element.close();
    });
  }
  function deleteSchedule(job) {
    const session = workspace;
    const element = dialog("delete", '<p>' + escape(ui.t("removeSchedule")) + '</p><strong>' +
      escape(job.name) + '</strong>', submit("delete"));
    onSubmit(element, async () => {
      await api(schedulePath(session, job), "DELETE");
      await refreshSchedules(session);
      element.close();
    });
  }
  async function showTemplates() {
    const { templates } = await api("/templates");
    const element = dialog("templates", templates.map(template =>
      '<article class="wf-template"><div><h3>' + escape(ui.en ? template.nameEn : template.name) + '</h3><p>' +
      escape(ui.en ? template.descriptionEn : template.description) + '</p>' +
      miniFlow((template.stepPreviews ?? []).map(step => ui.en ? { ...step, label: step.labelEn } : step), actions, ui) + "</div>" +
      ui.button("import", 'data-import="' + escape(template.id) + '"') + "</article>").join(""));
    element.onclick = event => {
      const id = event.target.closest("[data-import]")?.dataset.import;
      if (id) void handle(async () => {
        const original = await api("/templates/" + encodeURIComponent(id) + "/import", "POST", { locale: sdk.locale });
        element.close();
        stage(original);
        await refresh();
      }, element);
    };
  }
  function showSource() {
    const element = dialog("source", ui.area("draft", "definition", json(workspace.draft), 18), submit("form"));
    onSubmit(element, async form => {
      const draft = readJson(form.elements.namedItem("definition").value);
      if (!draft || typeof draft.name !== "string" || !Array.isArray(draft.steps) ||
        (draft.triggers !== undefined && (!Array.isArray(draft.triggers) || draft.triggers.some(rule => !rule || typeof rule !== "object"))) ||
        draft.steps.some(step => !Object.hasOwn(typeDefaults, step?.type))) throw new Error("invalid_workflow");
      workspace.draft = { triggers: [], ...draft };
      workspace.invalid.clear();
      workspace.selected = -1;
      workspace.mode = "edit";
      workspace.insertion = undefined;
      element.close();
      draw();
    });
  }
  async function showRun(id, trial) {
    const base = "/workflows/" + id;
    const [definition, review] = await Promise.all([api(base), api(base + "/preview")]);
    const risky = !trial && review.risks.length > 0;
    const schema = definition.inputsSchema;
    const properties = Object.entries(schema.properties ?? {});
    const defaults = Object.fromEntries(properties.filter(([, field]) => field.default !== undefined)
      .map(([key, field]) => [key, field.default]));
    const element = dialog(trial ? "trial" : "run", '<h3>' + escape(definition.name) + '</h3>' +
      (properties.length ? ui.area("input", "inputs", json(defaults), 4) +
        '<details><summary>' + ui.t("inputFields") + '</summary><pre>' + escape(json(schema)) + "</pre></details>" : "") +
      (risky ? '<section class="lm-banner is-warn"><strong>' + ui.t("previewLabel") + '</strong><ul>' +
        review.risks.map(item => {
          const step = definition.steps.find(row => row.id === item.id);
          return "<li>" + escape(step?.label || item.action) + " · " + ui.t(item.risk === "confirm" ? "needsApproval" : "writes") + "</li>";
        }).join("") + '</ul><label class="lm-check"><input type="checkbox" name="confirmed">' + ui.t("confirmCheck") + "</label></section>" : "") +
      (trial ? '<p class="lm-help">' + ui.t("trialHelp") + "</p>" : ""),
      submit(trial ? "trial" : risky ? "confirm" : "run"));
    onSubmit(element, async form => {
      if (risky && !form.elements.namedItem("confirmed").checked) throw new Error("confirmation_required");
      const inputs = readJson(form.elements.namedItem("inputs")?.value ?? "", {});
      const run = await api(base + "/run", "POST", { inputs, dryRun: trial, confirmation: review.revision });
      element.close();
      if (saved() !== id) stage(definition, "replay", run.id);
      else {
        workspace.mode = "replay";
        workspace.runId = run.id;
        workspace.run = run;
        workspace.selected = -1;
        workspace.mobileOpen = false;
        draw();
        void readRuns(workspace, run.id);
      }
      await refresh();
    });
  }
  async function saveDraft() {
    if (workspace.invalid.size) throw new Error("invalid_json");
    const id = saved();
    const body = id ? { definition: workspace.draft, expectedRevision: workspace.original.revision } : workspace.draft;
    const original = await api("/workflows" + (id ? "/" + id : ""), id ? "PUT" : "POST", body);
    workspace.original = original;
    workspace.draft = editable(original);
    workspace.baseline = JSON.stringify(workspace.draft);
    error = "";
    draw();
    await refresh();
  }
  function showDelete(id) {
    const original = workflows.find(item => item.id === id);
    if (!original) return;
    const element = dialog("delete", '<p><strong>' + escape(original.name) + "</strong></p><p>" +
      ui.t("removePrompt") + "</p>", submit("delete"));
    onSubmit(element, async () => {
      await api("/workflows/" + id, "DELETE", { revision: original.revision });
      element.close();
      await refresh();
    });
  }

  function editField(input) {
    if (!workspace || workspace.mode !== "edit" || input.matches("[data-run-choice]")) return;
    const node = draftNode();
    if (input.hasAttribute("data-trigger-index")) {
      const rules = workspace.draft.triggers, index = Number(input.dataset.triggerIndex), rule = rules[index];
      const name = input.name;
      if (name === "type") {
        delete rule.match;
        delete rule.hookId;
        delete rule.event;
        rule.type = input.value;
        if (rule.type === "webhook") rule.hookId = triggerSources.hooks?.[0]?.id ?? "";
        else rule.event = "core.run.failed";
      } else if (name === "event") {
        rule.event = input.value;
        delete rule.match;
      } else if (name.startsWith("match")) {
        const card = input.closest(".wf-trigger-rule");
        const value = card.querySelector('[name="matchValue"]').value;
        rule.match = value.trim() ? { value, field: card.querySelector('[name="matchField"]').value,
          mode: card.querySelector('[name="matchMode"]').value } : undefined;
      } else rule[name] = name === "cooldownSeconds" ? Number(input.value)
        : input.type === "checkbox" ? input.checked : input.value;
    } else if (input.hasAttribute("data-enabled")) workspace.draft.enabled = input.checked;
    else if (input.hasAttribute("data-schema-field")) {
      const schema = contracts.get(actionKey(node))?.schema;
      if (schema) {
        node.input = setSchemaValue(node.input, schema, input.dataset.schemaField, input.dataset.schemaKind,
          input.type === "checkbox" ? input.checked : input.value);
        const source = root.querySelector('[name="input"]');
        if (source && !workspace.invalid.get(node)?.has("input")) source.value = json(node.input);
      }
    } else if (input.name === "target") {
      const target = input.value === "" ? undefined : actions[Number(input.value)];
      node.fqn = target?.fqn ?? "";
      node.nodeId = target?.nodeId ?? "local";
    } else if (input.name === "input" || input.name === "inputsSchema") {
      const values = workspace.invalid.get(node) ?? new Map();
      try {
        node[input.name] = readJson(input.value, input.name === "input" ? {} : structuredClone(blank.inputsSchema));
        values.delete(input.name);
        input.removeAttribute("aria-invalid");
      } catch {
        values.set(input.name, input.value);
        input.setAttribute("aria-invalid", "true");
      }
      if (values.size) workspace.invalid.set(node, values);
      else workspace.invalid.delete(node);
    } else if (input.name === "timeoutSeconds") {
      node.timeoutSeconds = Number(input.value);
    } else if (input.name === "left" || input.name === "right") {
      node[input.name] = parseOperand(input.value);
    } else if (input.name) node[input.name] = input.type === "checkbox" ? input.checked : input.value;
    error = "";
    drawChrome();
    drawCanvas();
  }
  function insertVariable(button) {
    const target = lastVariableField?.isConnected ? lastVariableField : root.querySelector("[data-variable-field]");
    if (!target) return;
    let start = target.selectionStart, end = target.selectionEnd, value;
    if (button.dataset.variable) value = "{{" + button.dataset.variable + "}}";
    else {
      const tokens = [...target.value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)];
      const token = tokens.find(item => item.index <= start && item.index + item[0].length >= start) ??
        tokens.filter(item => item.index < start).at(-1);
      if (!token) return;
      start = token.index;
      end = start + token[0].length;
      value = "{{" + token[1].trim() + " | " + button.dataset.pipe + "}}";
    }
    target.setRangeText(value, start, end, "end");
    target.focus();
    editField(target);
  }
  function selectNode(index) {
    workspace.selected = index;
    workspace.insertion = undefined;
    workspace.mobileOpen = true;
    lastVariableField = undefined;
    draw({ inspector: false, history: false });
    drawInspector(false);
    void readContract();
  }
  function insertStep(index, type) {
    let number = workspace.draft.steps.length + 1;
    while (workspace.draft.steps.some(step => step.id === "step-" + number)) number++;
    workspace.draft.steps.splice(index, 0, { id: "step-" + number, type, onError: "stop", ...structuredClone(typeDefaults[type]) });
    selectNode(index);
  }
  function orderStep(change) {
    const steps = workspace.draft.steps, index = workspace.selected;
    if (change === "remove") {
      workspace.invalid.delete(steps[index]);
      steps.splice(index, 1);
      selectNode(Math.min(index, steps.length - 1));
    } else {
      const next = index + Number(change);
      if (!steps[next]) return;
      [steps[index], steps[next]] = [steps[next], steps[index]];
      selectNode(next);
    }
  }

  root.addEventListener("focusin", event => {
    if (event.target.matches("[data-variable-field]")) lastVariableField = event.target;
  });
  root.oninput = event => {
    if (event.target.matches("[data-inspector] input, [data-inspector] textarea, [data-enabled]")) editField(event.target);
  };
  root.onchange = event => {
    const input = event.target;
    if(input.hasAttribute("data-toggle-flow")){
      if(busy){input.checked=!input.checked;return;}
      const id=input.closest("[data-workflow]").dataset.workflow;
      const enabled=input.checked;
      input.disabled=true;
      void handle(async()=>{
        const path="/workflows/"+encodeURIComponent(id);
        const original=await api(path);
        await api(path,"PUT",{definition:{...editable(original),enabled},expectedRevision:original.revision});
        await refresh();
      }).finally(()=>{ input.disabled=false;input.checked=!!workflows?.find(w=>w.id===id)?.enabled; });
      return;
    }
    if (input.matches("[data-run-choice]")) void readRuns(workspace, input.value);
    else if (input.matches("[data-inspector] select")) {
      editField(input);
      if (["target", "op", "type", "event"].includes(input.name)) drawInspector();
      if (input.name === "target") void readContract();
    } else if (input.name === "input" && !input.hasAttribute("aria-invalid")) drawInspector();
  };
  root.onclick = event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    const { command, node, plus, index, insert, order } = button.dataset;
    const id = button.closest("[data-workflow]")?.dataset.workflow ?? saved();
    if (workspace) {
      const scheduleId = button.dataset.scheduleEdit ?? button.dataset.scheduleDelete ?? button.dataset.scheduleToggle;
      if (workspace.mode === "edit" && (scheduleId || button.hasAttribute("data-schedule-add"))) {
        const session = workspace;
        const job = session.original?.schedules?.find(item => item.id === scheduleId);
        if (scheduleId && !job) return;
        if (button.dataset.scheduleToggle) return void handle(async () => {
          await api(schedulePath(session, job) + "/toggle", "PATCH", { enabled: !job.enabled });
          await refreshSchedules(session);
        });
        if (button.dataset.scheduleDelete) return deleteSchedule(job);
        return editSchedule(job);
      }
      if (workspace.mode === "edit" && button.hasAttribute("data-add-trigger")) {
        workspace.draft.triggers.push({ type: "event", event: "core.run.failed", enabled: true, cooldownSeconds: 60 });
        return draw();
      }
      if (workspace.mode === "edit" && button.hasAttribute("data-remove-trigger")) {
        workspace.draft.triggers.splice(Number(button.dataset.removeTrigger), 1);
        return draw();
      }
      if (node !== undefined) return selectNode(Number(node));
      if (plus !== undefined) {
        workspace.insertion = workspace.insertion === Number(plus) ? undefined : Number(plus);
        return drawCanvas();
      }
      if (insert) return insertStep(Number(index), insert);
      if (order) return orderStep(order);
      if (button.hasAttribute("data-close-inspector")) {
        workspace.mobileOpen = false;
        return drawInspector();
      }
      if (button.hasAttribute("data-edit-node")) return switchMode("edit", true);
      if (button.dataset.variable || button.dataset.pipe) return insertVariable(button);
      if (button.hasAttribute("data-example")) {
        const step = draftNode();
        step.input = structuredClone(contracts.get(actionKey(step)).examples[0].input);
        workspace.invalid.get(step)?.delete("input");
        if (!workspace.invalid.get(step)?.size) workspace.invalid.delete(step);
        return draw();
      }
    }
    void handle(async () => {
      if (command === "resend") {
        error = "";
        await api("/runs/" + encodeURIComponent(button.dataset.run) + "/resend", "POST", { stepId: button.dataset.step });
        if (workspace) await readRuns(workspace);
        await refresh();
      }
      if (command === "reload") { error = ""; await refresh(); }
      if (command === "templates") await showTemplates();
      if (command === "add") stage();
      if (command === "open" || command === "history") {
        const token = ++navigation;
        const definition = await api("/workflows/" + id);
        if (!disposed && token === navigation) stage(definition, command === "history" ? "replay" : "edit");
      }
      if (command === "back" && (!dirty() || await confirmDialog({root,title:ui.t("discard"),target:workspace.draft.name||ui.t("title"),destructive:true,confirmLabel:sdk.locale==="en"?"Discard":"放弃更改",cancel:sdk.locale==="en"?"Cancel":"取消",signal:sdk.signal}))) {
        navigation++;
        workspace = undefined;
        error = "";
        draw();
        await refresh();
      }
      if (command === "edit" || command === "replay") switchMode(command);
      if (command === "source") showSource();
      if (command === "save") await saveDraft();
      if (command === "schedule") await openSchedules(id);
      if (command === "delete") showDelete(id);
      if (command === "run" || command === "trial") await showRun(id, command === "trial");
    });
  };

  const unsubscribe = sdk.onLocaleChange(() => { ui = view(sdk.locale); draw(); });
  const ticker = setInterval(() => {
    if (document.hidden || modal) return;
    if (workspace?.mode === "replay" && !workspace.loading && workspace.runs?.some(run => active.has(run.status))) void readRuns(workspace);
    if (!workspace && !busy && !root.contains(document.activeElement) && !root.querySelector("details[open]") && workflows?.some(workflow => active.has(workflow.lastRun?.status))) void refresh().catch(() => {});
  }, 1500);
  draw();
  const params = new URLSearchParams(globalThis.location?.search), deepLink = params.get("workflow");
  const token = navigation;
  const openReplay = /^[a-f0-9-]{36}$/.test(deepLink ?? "") ? api("/workflows/" + deepLink).then(definition => {
    if (!disposed && token === navigation && !workspace) stage(definition, "replay", params.get("run") || undefined);
  }) : undefined;
  void Promise.all([refresh(), openReplay, api("/actions").then(result => { actions = result.actions; draw(); }).catch(() => {}),
    api("/trigger-sources").then(result => { triggerSources = result; if (workspace && !root.contains(document.activeElement)) drawInspector(); }).catch(() => {})])
    .catch(failure => { error = ui.message(failure); draw(); });
  return () => {
    disposed = true;
    for(const close of menus)close();clearInterval(ticker);
    unsubscribe?.();
    modal?.close();

    root.remove();
  };
}
