const words = {
  title: ["工作流", "Workflows"], add: ["新建工作流", "New workflow"], templates: ["从模板导入", "Import template"],
  reload: ["刷新", "Refresh"], run: ["立即运行", "Run now"], trial: ["只读试跑", "Read-only trial"],
  schedule: ["设为定时", "Schedule"], history: ["运行记录", "Run history"], edit: ["编辑", "Edit"], delete: ["删除", "Delete"],
  save: ["保存", "Save"], close: ["关闭", "Close"], cancel: ["取消", "Cancel"], import: ["导入为草稿", "Import as draft"],
  empty: ["还没有工作流。", "No workflows yet."], loading: ["正在读取工作流…", "Loading workflows…"],
  name: ["名称", "Name"], description: ["说明", "Description"], enabled: ["启用", "Enabled"], disabled: ["未启用", "Disabled"],
  steps: ["步骤", "Steps"], action: ["动作", "Action"], condition: ["条件", "Condition"], notify: ["通知", "Notification"],
  stepId: ["步骤 ID", "Step ID"], target: ["Loom 动作", "Loom action"], pick: ["选择动作", "Select an action"],
  addStep: ["添加步骤", "Add step"], up: ["上移", "Move up"], down: ["下移", "Move down"],
  inputsSchema: ["运行参数定义（JSON Schema）", "Run input schema (JSON Schema)"], input: ["运行参数（JSON）", "Run inputs (JSON)"],
  actionInput: ["动作参数（JSON）", "Action input (JSON)"], timeout: ["等待超时（秒）", "Timeout (seconds)"],
  onError: ["遇到错误时", "On error"], stop: ["停止流程", "Stop workflow"], continue: ["继续下一步", "Continue"],
  op: ["比较运算", "Operator"], left: ["左值（JSON）", "Left value (JSON)"], right: ["右值（JSON）", "Right value (JSON)"],
  onFalse: ["条件不满足时", "On false"], stopOk: ["正常结束", "Finish successfully"], skipNext: ["跳过下一步", "Skip next step"],
  noticeTitle: ["通知标题", "Notification title"], noticeBody: ["通知正文", "Notification body"],
  level: ["通知级别", "Level"], category: ["通知类别", "Category"],
  json: ["切换到 JSON", "Switch to JSON"], form: ["切换到表单", "Switch to form"], draft: ["工作流定义（JSON）", "Workflow definition (JSON)"],
  templateSyntax: ["变量支持 {{inputs.xxx}} 和 {{steps.id.data.xxx}}。可用管道 gb、pct、len、join、default。",
    "Use {{inputs.xxx}} and {{steps.id.data.xxx}}. Available pipes are gb, pct, len, join, and default."],
  inputFields: ["参数契约与示例", "Input contract and examples"], applyExample: ["填入参数示例", "Use example"],
  removePrompt: ["确认删除此工作流？运行记录会保留。", "Delete this workflow? Run history is kept."],
  confirm: ["确认并运行", "Confirm and run"], confirmCheck: ["我确认执行以下写入或需审批的步骤", "I confirm the listed write and approval steps"],
  previewLabel: ["执行影响", "Execution impact"], needsApproval: ["需 Loom 审批", "Loom approval required"], writes: ["写入", "Write"],
  trialHelp: ["只读试跑会跳过写入和通知。", "A read-only trial skips writes and notifications."],
  noRuns: ["暂无运行记录。", "No runs yet."], timeline: ["运行时间轴", "Run timeline"], duration: ["耗时", "Duration"],
  manual: ["手动", "Manual"], scheduleTrigger: ["定时", "Scheduled"], agent: ["AI / API", "AI / API"],
  workflowLink: ["打开定时任务", "Open Scheduler"], scheduleHelp: ["在定时任务里选择“工作流 · 启动工作流”，填入以下参数。", "In Scheduler, select “Workflows · Start workflow” and use these inputs."],
  approvalQueue: ["查看审批", "Review approval"], childRun: ["查看 Loom 运行", "View Loom run"],
  matched: ["条件满足", "Condition matched"], unmatched: ["条件不满足", "Condition did not match"],
  waiting: ["等待", "Waiting"], submitting: ["提交中", "Submitting"], running: ["运行中", "Running"],
  pending_approval: ["待审批", "Pending approval"], succeeded: ["成功", "Succeeded"], rejected: ["已拒绝", "Rejected"],
  failed: ["失败", "Failed"], timed_out: ["超时", "Timed out"], interrupted: ["已中断", "Interrupted"],
  skipped: ["已跳过", "Skipped"], degraded: ["通知未发送", "Notification unavailable"], completed_with_errors: ["部分失败", "Completed with errors"],
  invalid_json: ["请检查 JSON 格式。", "Check the JSON syntax."],
  invalid_template: ["模板只支持已定义的输入和前序步骤。", "Templates can only use workflow inputs and earlier steps."],
  unsafe_path: ["模板包含禁止的字段名。", "The template contains a forbidden property."],
  invalid_inputs_schema: ["请检查运行参数定义。", "Check the run input schema."], invalid_workflow_inputs: ["输入不符合参数定义。", "Inputs do not match the workflow schema."],
  invalid_workflow: ["请检查工作流名称和步骤。", "Check the workflow name and steps."],
  invalid_step: ["步骤 ID 必须唯一，并以小写字母开头。", "Each step needs a unique ID beginning with a lowercase letter."],
  invalid_action: ["请选择一个有效动作并检查参数。", "Select an action and check its input."],
  invalid_condition: ["请填写条件及比较值。", "Complete the condition and comparison values."],
  invalid_notification: ["请检查通知标题、正文和级别。", "Check the notification title, body and level."],
  invalid_action_input: ["动作参数与契约不符。", "The action input does not match its contract."],
  action_unavailable: ["动作当前不可用。", "The action is unavailable."], recursive_workflow: ["工作流不能递归调用工作流动作。", "Workflow actions cannot be used recursively."],
  action_changed: ["动作风险已变化，请重新检查并保存工作流。", "The action risk changed. Review and save the workflow again."],
  workflow_changed: ["工作流有新版本，请重新打开。", "Reopen the workflow to load the latest version."],
  workflow_busy: ["已有运行正在执行或等待审批。", "A run is active or awaiting approval."],
  workflow_disabled: ["请先启用工作流，或选择只读试跑。", "Enable the workflow, or run a read-only trial."],
  confirmation_required: ["请重新确认执行影响。", "Confirm the execution impact again."],
  failure: ["操作未完成，请刷新后重试。", "The operation failed. Refresh and try again."],
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const json = value => JSON.stringify(value, null, 2) ?? "";
const readJson = (value, fallback) => {
  if (!value.trim()) return fallback;
  try { return JSON.parse(value); } catch { throw new Error("invalid_json"); }
};
const active = new Set(["running", "pending_approval", "submitting"]);
const operators = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists", "truthy", "falsy"];
const unary = new Set(["exists", "truthy", "falsy"]);
const fields = ["name", "description", "enabled", "inputsSchema", "steps"];
const blank = { name: "", description: "", enabled: false, inputsSchema: { type: "object", additionalProperties: false }, steps: [] };
const typeDefaults = {
  action: { fqn: "", nodeId: "local", input: {}, timeoutSeconds: 90 },
  condition: { op: "exists", left: "", onFalse: "stop_ok" },
  notify: { title: "", body: "", level: "info", category: "ops" },
};

export function mount(container, sdk) {
  const root = document.createElement("section");
  root.className = "lm-page wf-page";
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("./style.css", import.meta.url).href;
  document.head.append(style);
  container.append(root);
  const t = key => words[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const api = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const msg = error => t(Object.hasOwn(words, error?.message) ? error.message : "failure");
  const button = (key, attributes = "", priority = "") =>
    '<button type="button" class="lm-btn lm-btn-sm ' + priority + '" ' + attributes + ">" + escape(t(key)) + "</button>";
  const option = (value, label, selected) =>
    '<option value="' + escape(value) + '"' + (selected ? " selected" : "") + ">" + escape(label) + "</option>";
  const label = (key, html) => '<label class="lm-field"><span class="lm-label">' + escape(t(key)) + "</span>" + html + "</label>";
  const input = (key, name, value, attrs = "") => label(key,
    '<input class="lm-input" name="' + name + '" value="' + escape(value) + '" ' + attrs + ">");
  const area = (key, name, value, rows = 3) => label(key,
    '<textarea class="lm-input" name="' + name + '" rows="' + rows + '">' + escape(value) + "</textarea>");
  const select = (key, name, options, current, attrs = "") => label(key,
    '<select class="lm-select" name="' + name + '" ' + attrs + ">" +
    options.map(([value, title]) => option(value, title, value === current)).join("") + "</select>");
  const badge = status => '<span class="lm-badge ' +
    ({ succeeded: "is-ok", failed: "is-danger", pending_approval: "is-warn", timed_out: "is-danger" }[status] ?? "") +
    '">' + escape(t(status)) + "</span>";
  const elapsed = ({ startedAt, finishedAt }) => Number.isFinite(startedAt) && Number.isFinite(finishedAt)
    ? ((finishedAt - startedAt) / 1000).toFixed(1) + " s" : "—";
  const timestamp = value => value ? new Intl.DateTimeFormat(sdk.locale, { dateStyle: "short", timeStyle: "short" }).format(value) : "—";
  let rows, modal, modalTimer, busy = false, error = "", readRevision = 0;

  function render() {
    if (sdk.signal.aborted) return;
    root.innerHTML = '<header class="lm-page-head"><h1 class="lm-title">' + t("title") + '</h1><div class="lm-actions">' +
      button("reload", 'data-command="reload"') + button("templates", 'data-command="templates"') +
      button("add", 'data-command="add"', "lm-btn-primary") + '</div></header>' +
      (error ? '<p class="lm-banner is-error" role="alert">' + escape(error) + "</p>" : "") +
      (rows?.length ? '<div class="wf-list">' + rows.map(workflow => {
        const last = workflow.lastRun;
        const id = ' data-workflow="' + escape(workflow.id) + '" ';
        return '<article class="lm-card wf-card"' + id + '><div class="wf-name"><h2>' + escape(workflow.name) +
          '</h2><div class="wf-tags">' + badge(workflow.enabled ? "enabled" : "disabled") +
          '<span class="lm-tag">' + workflow.stepCount + " " + t("steps") + "</span></div>" +
          (workflow.description ? '<p>' + escape(workflow.description) + "</p>" : "") +
          '</div><div class="wf-last">' + (last ? badge(last.status) + '<time>' + escape(timestamp(last.startedAt)) + "</time><span>" +
            escape(elapsed(last)) + "</span>" : '<span class="secondary">' + t("noRuns") + "</span>") +
          '</div><div class="lm-actions">' + button("run", 'data-command="run"', "lm-btn-primary") +
          button("schedule", 'data-command="schedule"') + button("edit", 'data-command="edit"') +
          button("history", 'data-command="history"') + button("delete", 'data-command="delete"') + '</div></article>';
      }).join("") + '</div>' : '<p class="lm-empty">' + t(rows ? "empty" : "loading") + "</p>");
  }
  async function refresh() {
    const revision = ++readRevision;
    const response = await api("/workflows");
    if (revision !== readRevision) return;
    rows = response.workflows;
    render();
  }
  function dialog(title, body, footer = "", drawer = false) {
    modal?.close();
    const element = document.createElement("dialog");
    element.className = "lm-dialog wf-dialog" + (drawer ? " wf-drawer" : "");
    element.setAttribute("aria-label", t(title));
    element.innerHTML = '<form><header class="lm-dialog-head"><h2>' + t(title) +
      '</h2><button type="button" class="lm-dialog-close" aria-label="' + t("close") + '" data-close>×</button></header>' +
      '<div class="lm-dialog-body wf-body">' + body + '<p hidden data-error class="lm-banner is-error" role="alert"></p></div>' +
      (footer ? '<footer class="lm-dialog-foot">' + footer + "</footer>" : "") + "</form>";
    element.querySelector("[data-close]").onclick = () => element.close();
    element.addEventListener("close", () => {
      if (modal === element) { modal = undefined; clearInterval(modalTimer); }
      element.remove();
    });
    container.append(element);
    modal = element;
    clearInterval(modalTimer);
    element.showModal();
    return element;
  }
  const showError = (element, failure) => {
    const mark = element.querySelector("[data-error]");
    mark.hidden = false;
    mark.textContent = msg(failure);
  };
  const submit = (key = "save") => '<button type="submit" class="lm-btn lm-btn-primary">' + t(key) + "</button>";
  function perform(element, operation) {
    if (busy) return;
    busy = true;
    void Promise.resolve().then(operation).catch(failure => showError(element, failure)).finally(() => { busy = false; });
  }
  function editDraft(workflow, actions) {
    let draft = workflow ? Object.fromEntries(fields.map(key => [key, structuredClone(workflow[key])])) : structuredClone(blank);
    let raw = false;
    const contracts = new Map();
    const element = dialog(workflow ? "edit" : "add", '<div data-editor></div>', button("cancel", "data-cancel") + submit());
    const editor = element.querySelector("[data-editor]");
    const form = element.querySelector("form");
    element.querySelector("[data-cancel]").onclick = () => element.close();
    const indexFor = step => actions.findIndex(action => action.fqn === step.fqn && action.nodeId === step.nodeId);
    const readCard = (card, previous) => {
      const get = name => card.querySelector('[name="' + name + '"]')?.value;
      const result = { id: get("id"), type: previous.type, onError: get("onError") };
      if (result.type === "action") {
        const action = get("fqn");
        const target = action === "" ? { fqn: previous.fqn, nodeId: previous.nodeId } : actions[Number(action)];
        return { ...result, fqn: target.fqn, nodeId: target.nodeId, timeoutSeconds: Number(get("timeoutSeconds")),
          input: readJson(get("input"), {}) };
      }
      if (result.type === "condition") {
        const op = get("op");
        return { ...result, op, left: readJson(get("left")), right: unary.has(op) ? undefined : readJson(get("right")), onFalse: get("onFalse") };
      }
      return { ...result, title: get("title"), body: get("body"), level: get("level"), category: get("category") };
    };
    const readForm = () => {
      if (raw) return readJson(form.elements.namedItem("definition").value);
      const info = name => form.elements.namedItem(name);
      return {
        name: info("name").value, description: info("description").value, enabled: info("enabled").checked,
        inputsSchema: readJson(info("schema").value, blank.inputsSchema),
        steps: [...editor.querySelectorAll("[data-step]")].map((card, index) => readCard(card, draft.steps[index])),
      };
    };
    const contractMarkup = selected => {
      const contract = contracts.get(selected);
      if (!contract) return "";
      const example = contract.examples?.[0]?.input;
      return '<details class="wf-contract"><summary>' + t("inputFields") + '</summary>' +
        (contract.description ? '<p>' + escape(contract.description) + '</p>' : "") +
        '<pre>' + escape(json(contract.schema)) + '</pre>' +
        (example ? button("applyExample", 'data-step-command="example"') : "") + "</details>";
    };
    function card(step, index) {
      const shared = input("stepId", "id", step.id, 'required pattern="[a-z][a-z0-9_\\-]{0,39}"') +
        select("onError", "onError", [["stop", t("stop")], ["continue", t("continue")]], step.onError ?? "stop");
      let controls;
      if (step.type === "action") {
        const selected = indexFor(step);
        controls = select("target", "fqn", [["", selected < 0 && step.fqn ? step.fqn : t("pick")],
          ...actions.map((action, i) => [String(i), action.name + " · " + (action.nodeName ?? action.nodeId)])],
        selected < 0 ? "" : String(selected), "data-contract") +
          input("timeout", "timeoutSeconds", step.timeoutSeconds ?? 90, 'type="number" min="1" max="3600" required') +
          '<div class="wf-wide">' + area("actionInput", "input", json(step.input ?? {})) +
          '<div data-contract-preview>' + contractMarkup(selected) + "</div></div>";
      } else if (step.type === "condition") {
        controls = select("op", "op", operators.map(op => [op, op]), step.op, "data-operator") +
          select("onFalse", "onFalse", [["stop_ok", t("stopOk")], ["skip_next", t("skipNext")]], step.onFalse ?? "stop_ok") +
          area("left", "left", json(step.left), 2) + '<div data-right' + (unary.has(step.op) ? " hidden" : "") + ">" +
          area("right", "right", json(step.right), 2) + "</div>";
      } else {
        controls = input("noticeTitle", "title", step.title, "required") + select("level", "level",
          ["info", "warn", "error"].map(level => [level, level]), step.level ?? "info") +
          input("category", "category", step.category ?? "ops") + '<div class="wf-wide">' + area("noticeBody", "body", step.body) + "</div>";
      }
      return '<article class="lm-card wf-step" data-step="' + index + '"><header><h3>' + (index + 1) + " · " +
        t(step.type) + '</h3><div class="lm-actions">' + button("up", 'data-step-command="up"' + (!index ? " disabled" : "")) +
        button("down", 'data-step-command="down"' + (index === draft.steps.length - 1 ? " disabled" : "")) +
        button("delete", 'data-step-command="remove"') + '</div></header><div class="wf-fields">' +
        shared + controls + "</div></article>";
    }
    async function loadContract(card) {
      const field = card.querySelector("[data-contract]");
      const selected = field?.value;
      if (!field || selected === "") return;
      const index = Number(selected), action = actions[index];
      if (!contracts.has(index)) {
        const query = new URLSearchParams({ fqn: action.fqn, nodeId: action.nodeId });
        try { contracts.set(index, await api("/action?" + query)); } catch { return; }
      }
      if (card.isConnected && field.value === selected) card.querySelector("[data-contract-preview]").innerHTML = contractMarkup(index);
    }
    function draw() {
      editor.innerHTML = '<div class="wf-editor-top">' + button(raw ? "form" : "json", 'data-toggle-json') +
        '</div>' + (raw ? area("draft", "definition", json(draft), 18) :
        '<div class="wf-fields">' + input("name", "name", draft.name, "required maxlength=100") +
        '<label class="lm-check"><input type="checkbox" name="enabled"' + (draft.enabled ? " checked" : "") +
        '><span>' + t("enabled") + '</span></label><div class="wf-wide">' + area("description", "description", draft.description, 2) +
        area("inputsSchema", "schema", json(draft.inputsSchema), 3) + '</div></div><p class="lm-help">' +
        escape(t("templateSyntax")) + "</p>" +
        '<div class="wf-steps">' + draft.steps.map(card).join("") + '</div><div class="wf-add-step"><select class="lm-select" name="newType" aria-label="' +
        escape(t("addStep")) + '">' + Object.keys(typeDefaults).map(type => option(type, t(type), false)).join("") +
        "</select>" + button("addStep", 'data-add-step') + "</div>");
      for (const step of editor.querySelectorAll("[data-step]")) void loadContract(step);
    }
    editor.onclick = event => {
      const control = event.target.closest("button");
      if (!control) return;
      try {
        const step = control.closest("[data-step]");
        const command = control.dataset.stepCommand;
        if ("toggleJson" in control.dataset) {
          const value = readForm();
          if (!value || typeof value !== "object" || !Array.isArray(value.steps)) throw new Error("invalid_workflow");
          draft = value;
          raw = !raw;
          draw();
        } else if ("addStep" in control.dataset) {
          draft = readForm();
          if (draft.steps.length >= 24) return;
          const type = form.elements.namedItem("newType").value;
          let n = draft.steps.length + 1;
          while (draft.steps.some(step => step.id === "step-" + n)) n++;
          draft.steps.push({ id: "step-" + n, type, onError: "stop", ...structuredClone(typeDefaults[type]) });
          draw();
        } else if (command === "example") {
          const example = contracts.get(Number(step.querySelector("[data-contract]").value))?.examples?.[0]?.input;
          if (example) step.querySelector('[name="input"]').value = json(example);
        } else if (command) {
          draft = readForm();
          const i = Number(step.dataset.step);
          if (command === "remove") draft.steps.splice(i, 1);
          else {
            const j = i + (command === "up" ? -1 : 1);
            [draft.steps[i], draft.steps[j]] = [draft.steps[j], draft.steps[i]];
          }
          draw();
        }
      } catch (failure) { showError(element, failure); }
    };
    editor.onchange = event => {
      const step = event.target.closest("[data-step]");
      if (step && "contract" in event.target.dataset) {
        step.querySelector("[data-contract-preview]").innerHTML = "";
        void loadContract(step);
      }
      if (step && "operator" in event.target.dataset)
        step.querySelector("[data-right]").hidden = unary.has(event.target.value);
    };
    form.onsubmit = event => {
      event.preventDefault();
      perform(element, async () => {
        const definition = readForm();
        if (workflow) await api("/workflows/" + workflow.id, "PUT", { definition, expectedRevision: workflow.revision });
        else await api("/workflows", "POST", definition);
        element.close();
        await refresh();
      });
    };
    draw();
  }

  async function showTemplates() {
    const { templates } = await api("/templates");
    const en = sdk.locale === "en";
    const element = dialog("templates", templates.map(row => '<article class="lm-card wf-template"><div><h3>' +
      escape(en ? row.nameEn : row.name) + '</h3><p>' + escape(en ? row.descriptionEn : row.description) + "</p></div>" +
      button("import", 'data-import="' + escape(row.id) + '"') + "</article>").join(""));
    element.onclick = event => {
      const id = event.target.closest("[data-import]")?.dataset.import;
      if (!id) return;
      perform(element, async () => {
        await api("/templates/" + id + "/import", "POST", { locale: sdk.locale });
        element.close();
        await refresh();
      });
    };
  }

  function showRun(workflow, review) {
    const risky = review.risks.length > 0;
    const element = dialog("run", "<h3>" + escape(workflow.name) + "</h3>" +
      area("input", "inputs", json(Object.fromEntries(Object.entries(workflow.inputsSchema.properties ?? {})
        .filter(([, property]) => property.default !== undefined).map(([key, property]) => [key, property.default]))), 4) +
      (Object.keys(workflow.inputsSchema.properties ?? {}).length ? '<details><summary>' + t("inputFields") +
        '</summary><pre>' + escape(json(workflow.inputsSchema)) + "</pre></details>" : "") +
      (risky ? '<section class="lm-banner is-warn"><strong>' + t("previewLabel") + '</strong><ul>' +
        review.risks.map(row => "<li>" + escape(row.action) + " · " + t(row.risk === "confirm" ? "needsApproval" : "writes") + "</li>").join("") +
        '</ul><label class="lm-check"><input type="checkbox" name="confirmed"><span>' + t("confirmCheck") + "</span></label></section>" : "") +
      '<p class="lm-help">' + t("trialHelp") + "</p>",
      button("trial", "data-trial") + (workflow.enabled ? submit(risky ? "confirm" : "run") : ""));
    const form = element.querySelector("form");
    const send = dryRun => perform(element, async () => {
      if (!dryRun && risky && !form.elements.namedItem("confirmed").checked) throw new Error("confirmation_required");
      const run = await api("/workflows/" + workflow.id + "/run", "POST", {
        inputs: readJson(form.elements.namedItem("inputs").value, {}), dryRun, confirmation: review.revision,
      });
      element.close();
      await showHistory(workflow.id, run.id);
      await refresh();
    });
    form.onsubmit = event => { event.preventDefault(); send(false); };
    element.querySelector("[data-trial]").onclick = () => send(true);
  }

  async function showHistory(id, selected) {
    const element = dialog("history", '<div data-runs></div><section data-timeline></section>', "", true);
    const runs = element.querySelector("[data-runs]"), target = element.querySelector("[data-timeline]");
    let generation = 0, loading = false;
    async function update() {
      if (loading || modal !== element) return;
      loading = true;
      const cycle = ++generation;
      try {
        const response = await api("/runs?workflowId=" + encodeURIComponent(id));
        if (modal !== element || cycle !== generation) return;
        selected ??= response.runs[0]?.id;
        runs.innerHTML = response.runs.map(run =>
          '<button class="lm-row wf-run-row" type="button" data-run="' + escape(run.id) + '" aria-pressed="' + (selected === run.id) + '">' +
          '<span>' + escape(timestamp(run.startedAt)) + ' · ' + t(run.trigger === "schedule" ? "scheduleTrigger" : run.trigger) +
          (run.dryRun ? " · " + t("trial") : "") + '</span>' + badge(run.status) + "</button>").join("") ||
          '<p class="lm-empty">' + t("noRuns") + "</p>";
        if (!selected) return;
        const run = await api("/runs/" + selected);
        if (modal !== element || cycle !== generation) return;
        const detailsOpen = new Set([...target.querySelectorAll("details[open]")].map(row => row.dataset.details));
        target.innerHTML = '<h3>' + t("timeline") + '</h3><p class="wf-tags">' + badge(run.status) +
          escape(t("duration") + " " + elapsed(run)) + '</p><ol class="wf-timeline">' + run.steps.map(step =>
          '<li><div class="wf-step-title"><strong>' + escape(step.id) + '</strong><span>' +
          escape(step.fqn ?? t(step.type)) + '</span>' + badge(step.status) + '<small>' + escape(elapsed(step)) + '</small></div>' +
          (typeof step.data?.matched === "boolean" && step.type === "condition" ? '<p>' + t(step.data.matched ? "matched" : "unmatched") + '</p>' : "") +
          (step.error || step.reason ? '<p class="lm-help">' + escape(t(step.error ?? step.reason)) + "</p>" : "") +
          (step.childRunId ? '<a href="' + (step.status === "pending_approval" ? "/approvals" : "/runs/" + escape(step.childRunId)) +
            '">' + t(step.status === "pending_approval" ? "approvalQueue" : "childRun") + "</a>" : "") +
          (step.data !== undefined && step.type !== "condition" ? '<details data-details="' + escape(step.id) + '"' +
            (detailsOpen.has(step.id) ? " open" : "") + '><summary>' + escape(step.summary ?? t("inputFields")) +
            '</summary><pre>' + escape(json(step.data)) + "</pre></details>" : "") + "</li>").join("") + "</ol>";
      } catch (failure) { if (modal === element) showError(element, failure); }
      finally { loading = false; }
    }
    runs.onclick = event => {
      const runId = event.target.closest("[data-run]")?.dataset.run;
      if (runId) { selected = runId; void update(); }
    };
    await update();
    if (modal === element) modalTimer = setInterval(() => {
      if ([...runs.querySelectorAll(".lm-badge")].some(mark => [...active].some(status => mark.textContent === t(status)))) void update();
    }, 1500);
  }

  root.onclick = async event => {
    const target = event.target.closest("[data-command]");
    if (!target || busy) return;
    const id = target.closest("[data-workflow]")?.dataset.workflow;
    const command = target.dataset.command;
    try {
      if (command === "reload") { error = ""; await refresh(); }
      if (command === "templates") await showTemplates();
      if (command === "add" || command === "edit") {
        const [workflow, { actions }] = await Promise.all([id ? api("/workflows/" + id) : null, api("/actions")]);
        editDraft(workflow, actions);
      }
      if (command === "run") {
        const [workflow, review] = await Promise.all([api("/workflows/" + id), api("/workflows/" + id + "/preview")]);
        showRun(workflow, review);
      }
      if (command === "history") await showHistory(id);
      if (command === "schedule") dialog("schedule", '<p>' + t("scheduleHelp") + "</p><pre>" +
        escape(json({ workflowId: id })) + "</pre>", '<a class="lm-btn lm-btn-primary" href="/p/scheduler">' + t("workflowLink") + "</a>");
      if (command === "delete") {
        const row = rows.find(workflow => workflow.id === id);
        const element = dialog("delete", '<p>' + escape(row.name) + "</p><p>" + t("removePrompt") + "</p>", submit("delete"));
        element.querySelector("form").onsubmit = event => {
          event.preventDefault();
          perform(element, async () => {
            await api("/workflows/" + id, "DELETE", { revision: row.revision });
            element.close();
            await refresh();
          });
        };
      }
    } catch (failure) { error = msg(failure); render(); }
  };
  const unsubscribe = sdk.onLocaleChange(render);
  const ticker = setInterval(() => {
    if (!document.hidden && !modal && rows?.some(row => active.has(row.lastRun?.status)))
      void refresh().catch(() => {});
  }, 3000);
  render();
  void refresh().catch(failure => { error = msg(failure); render(); });
  return () => { clearInterval(ticker); clearInterval(modalTimer); unsubscribe?.(); modal?.close(); style.remove(); root.remove(); };
}
