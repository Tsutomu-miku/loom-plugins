import { patch } from "./generated-patch.js";
import { usePluginStyles, confirmDestructive, emptyState, pageHeader } from "./generated-styles.js";
const copy = {
  resend: ["仅补发失败通知", "Resend failed delivery only"], resent: ["已补发", "Resent"],
  resend_unavailable: ["未能补发，请检查投递记录和渠道状态。", "Unable to resend. Check delivery records and channels."],
  launched: ["启动成功", "Launched"], workflow: ["工作流", "Workflow"],
  notification_failed: ["通知发送失败", "Notification failed"],
  completed_with_errors: ["部分失败", "Completed with errors"], interrupted: ["已中断", "Interrupted"],
  title: ["定时任务", "Scheduled jobs"], add: ["新建任务", "New job"], edit: ["编辑", "Edit"], remove: ["删除", "Delete"],
  empty: ["暂无定时任务", "No scheduled jobs"], load: ["正在加载…", "Loading…"], reload: ["刷新", "Refresh"],
  name: ["名称", "Name"], target: ["Loom 动作", "Loom action"], select: ["选择动作", "Select an action"],
  cron: ["Cron 表达式", "Cron expression"], timezone: ["时区", "Timezone"], input: ["动作参数（JSON）", "Action input (JSON)"],
  cronExample: ["例如 0 9 * * * 表示每天 09:00", "For example, 0 9 * * * runs daily at 09:00"],
  preview: ["预览时间", "Preview times"], enabled: ["启用计划", "Enable schedule"], paused: ["已暂停", "Paused"],
  on: ["已启用", "Enabled"], save: ["保存", "Save"], cancel: ["取消", "Cancel"], history: ["运行记录", "Run history"],
  schedule: ["定时", "Scheduled"], manual: ["手动", "Manual"], run: ["立即运行", "Run now"], pause: ["暂停", "Pause"],
  resume: ["启用", "Enable"], next: ["下次运行", "Next run"], noRuns: ["暂无运行记录", "No runs yet"],
  read: ["只读", "Read"], write: ["写入", "Write"], confirm: ["需审批", "Approval required"],
  writeConsent: ["允许按计划执行此写入动作", "Allow this write action to run on this schedule"],
  approval: ["进入 Loom 审批队列", "Opens the Loom approval queue"], details: ["查看运行", "View run"],
  skipped: ["最近跳过", "Last skipped"], deletePrompt: ["删除这个计划任务？", "Delete this scheduled job?"],
  cancelApproval: ["撤回待审批运行", "Withdraw pending run"], approvalQueue: ["打开审批队列", "Open approvals"],
  template: ["应用参数示例", "Use example input"], required: ["必填", "Required"],
  submitting: ["正在提交", "Submitting"], pending_approval: ["待审批", "Pending approval"], queued: ["排队中", "Queued"],
  running: ["运行中", "Running"], succeeded: ["成功", "Succeeded"], failed: ["失败", "Failed"],
  timed_out: ["超时", "Timed out"], rejected: ["已拒绝", "Rejected"], unconfirmed: ["结果未确认", "Unconfirmed"],
  invalid_schedule: ["请输入有效的五段 Cron 和 IANA 时区。", "Enter a valid five-field cron and IANA timezone."],
  invalid_job: ["请填写任务名称、动作和 JSON 对象参数。", "Enter a name, action, and JSON object as input."],
  job_busy: ["已有执行等待结束，请稍后重试。", "A run is still active. Try again later."],
  job_changed: ["任务状态已变更，请刷新后再试。", "The job changed. Refresh and try again."],
  job_not_found: ["任务不存在。", "Job not found."], job_limit: ["已到任务数量上限。", "Job limit reached."],
  scheduler_unavailable: ["暂时无法读取或操作定时任务。", "Scheduled jobs are temporarily unavailable."],
  action_unavailable: ["Loom 动作当前不可用。", "The Loom action is unavailable."],
  action_changed: ["动作的风险或可用状态已变更，请编辑并重新保存。", "The action's risk or availability changed. Edit and save the job again."],
  invalid_action_input: ["Loom 拒绝了动作参数，请编辑任务。", "Loom rejected the action input. Edit the job."],
  write_consent_required: ["请明确允许定时执行写入动作。", "Explicitly allow the scheduled write action."],
  submission_unknown: ["提交中断，Loom 可能已接收该动作。", "Submission was interrupted. Loom may have accepted the action."],
  run_unavailable: ["无法读取该运行。", "The run could not be retrieved."],
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const busy = new Set(["submitting", "pending_approval", "queued", "running"]);

// Only describe common expressions exactly. Preserve all other schedules verbatim.
export function describeSchedule(cron, locale) {
  const parts = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7])$/.exec(cron.trim());
  if (!parts) return cron;
  const en = locale === "en";
  const day = parts[3];
  const week = en ? ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"] : ["周日","周一","周二","周三","周四","周五","周六"];
  const days = day === "*" ? (en ? "Daily" : "每天") :
    day === "1-5" ? (en ? "Weekdays" : "工作日") : week[Number(day) % 7];
  return days + " " + parts[2].padStart(2,"0") + ":" + parts[1].padStart(2,"0");
}

export function canAutoRefresh({ dialogOpen, hidden, pending, editingField }) {
  return !dialogOpen && !hidden && !pending && !editingField;
}

export function mount(container, sdk) {
  usePluginStyles(container, sdk, "scheduler", import.meta.url);
  const root = document.createElement("section");
  root.className = "lm-page scheduler-page";
  container.append(root);

  const t = key => copy[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const label = key => escape(t(key));
  const api = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const format = (value, timezone) => value ? new Intl.DateTimeFormat(sdk.locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: timezone,
  }).format(value) : "—";
  let jobs, actions, dialog, error = "", pending = false;

  function outcome(attempt) {
    const run = attempt?.workflow;
    if (!run) return "";
    const href = "/p/workflows?workflow=" + encodeURIComponent(run.workflowId) + "&run=" + encodeURIComponent(run.id);
    return '<div class="lm-actions"><span>' + label("launched") + ' · ' + label("workflow") + ' ' +
      label(run.status) + '</span>' + (run.id ? '<a class="lm-btn lm-btn-sm" href="' + escape(href) + '">' +
        label("details") + '</a>' : "") + (run.failures ?? []).map(step =>
        '<span>' + escape(step.label || step.id) + ' · ' + label(step.error || "failed") + '</span>' +
        (step.resentAt ? label("resent") : step.retryable ?
          '<button class="lm-btn lm-btn-sm" data-command="resend" data-attempt="' + escape(attempt.id) +
          '" data-run="' + escape(run.id) + '" data-step="' + escape(step.id) + '">' + label("resend") + '</button>' : "")
      ).join("") + '</div>';
  }
  function jobRow(job) {
    const locked = busy.has(job.attempts[0]?.status);
    return `<section class="lm-card scheduler-job" data-job="${job.id}">
      <header class="lm-card-head"><h2>${escape(job.name)}</h2><label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" data-command="toggle" aria-label="${label(job.enabled ? "pause" : "resume")} · ${escape(job.name)}" ${job.enabled ? "checked" : ""}></label></header>
      <div class="lm-actions"><span class="lm-tag">${escape(job.action)}</span><span class="lm-tag">${escape(job.nodeId)}</span><span class="lm-tag">${label(job.risk)}</span></div>
      <div class="scheduler-times"><strong title="${escape(job.cron)}">${escape(describeSchedule(job.cron, sdk.locale))}</strong> · ${escape(job.timezone)}<br>
        ${label("next")} <time>${escape(format(job.nextAt, job.timezone))}</time>
        ${job.skippedAt ? `<br>${label("skipped")} <time>${escape(format(job.skippedAt, job.timezone))}</time>` : ""}</div>
      <div class="lm-actions">
        <button class="lm-btn lm-btn-primary" data-command="run" ${locked ? "disabled" : ""}>${label("run")}</button>
        <button class="lm-btn" data-command="edit" ${locked ? "disabled" : ""}>${label("edit")}</button>
        <button class="lm-btn lm-btn-danger" data-command="remove" ${locked ? "disabled" : ""}>${label("remove")}</button>
        ${job.attempts[0]?.status === "pending_approval" ?
          `<a class="lm-btn" href="/approvals">${label("approvalQueue")}</a><button class="lm-btn" data-command="cancelApproval">${label("cancelApproval")}</button>` : ""}
      </div>
      ${outcome(job.attempts[0])}
      <details><summary>${label("history")}${job.attempts.length ? ' <span class="lm-badge">' + label(job.attempts[0].workflow?.status ?? job.attempts[0].status) + "</span>" : ""}</summary>
        ${job.attempts.map(attempt => `<div class="lm-row">
          <div class="lm-row-main"><time>${escape(format(attempt.scheduledAt ?? attempt.startedAt, job.timezone))}</time> · ${label(attempt.source)}${attempt === job.attempts[0] ? "" : outcome(attempt)}
           ${attempt.error ? `<p class="lm-help">${label(attempt.error)}</p>` : ""}</div>
          <span class="lm-badge">${label(attempt.workflow ? "launched" : attempt.status)}</span>
          ${attempt.runId ? `<a class="lm-btn lm-btn-sm" href="/runs/${attempt.runId}">${label("details")}</a>` : ""}
        </div>`).join("") || `<p class="lm-empty">${label("noRuns")}</p>`}
      </details></section>`;
  }
  function render() {
    if (sdk.signal.aborted || dialog?.open) return;
    const open = new Set([...root.querySelectorAll("details[open]")].map(node => node.closest("[data-job]").dataset.job));
    const add='<button class="lm-btn lm-btn-primary" data-command="add">'+label("add")+'</button>';
    patch(root, pageHeader(label("title"),'<button class="lm-btn" data-command="reload">'+label("reload")+'</button>'+add)+`
      ${error ? `<p class="lm-banner is-error" role="alert">${label(error)}</p>` : ""}
      ${jobs?.length ? `<div class="lm-grid-auto scheduler-jobs">${jobs.map(jobRow).join("")}</div>` :
        emptyState(label(jobs ? "empty" : "load"),jobs?add:"")}`);
    for (const element of root.querySelectorAll("details")) element.open = open.has(element.closest("[data-job]").dataset.job);
  }
  async function refresh(background = false) {
    const next = (await api("jobs")).jobs;
    if (background) {
      if (pending || dialog?.open || sdk.signal.aborted || root.contains(document.activeElement) || root.querySelector("details[open]")) return;
      if (JSON.stringify(next) === JSON.stringify(jobs)) return;
      const list = root.querySelector(".scheduler-jobs");
      if (list && next.length && !error) {
        const previous = new Map(jobs.map(job => [job.id, JSON.stringify(job)]));
        const nodes = new Map([...list.children].map(node => [node.dataset.job, node]));
        const template = document.createElement("template");
        const rows = next.map(job => {
          const node = nodes.get(String(job.id));
          if (node && previous.get(job.id) === JSON.stringify(job)) return node;
          template.innerHTML = jobRow(job);
          return template.content.firstElementChild;
        });
        list.replaceChildren(...rows);
        jobs = next;
        return;
      }
    }
    jobs = next;
    render();
  }
  const failure = err => Object.hasOwn(copy, err?.message) ? err.message : "scheduler_unavailable";

  async function edit(job) {
    actions = (await api("actions")).actions;
    if (sdk.signal.aborted) return;
    const index = actions.findIndex(option => option.fqn === job?.action && option.nodeId === job?.nodeId);
    if (job && index < 0) actions.push({ fqn: job.action, nodeId: job.nodeId, risk: job.risk, name: job.action });
    dialog = document.createElement("dialog");
    dialog.className = "lm-dialog scheduler-dialog";
    dialog.setAttribute("aria-label", t(job ? "edit" : "add"));
    dialog.innerHTML = `<form>
      <div class="lm-dialog-head"><h2>${label(job ? "edit" : "add")}</h2></div>
      <div class="lm-dialog-body scheduler-fields">
        <label class="lm-field"><span class="lm-label">${label("name")}</span><input class="lm-input" name="name" maxlength="100" required value="${escape(job?.name)}"></label>
        <label class="lm-field"><span class="lm-label">${label("target")}</span><select name="action" class="lm-select" required>
          <option value="">${label("select")}</option>${actions.map((option, i) => `<option value="${i}">${escape(option.name)} · ${escape(option.nodeName || option.nodeId)} · ${label(option.risk)}</option>`).join("")}
        </select></label>
        <p class="lm-help" data-approval hidden>${label("approval")}</p>
        <label class="lm-check" data-write hidden><input type="checkbox" name="allowWrite"${job?.allowWrite ? " checked" : ""}>${label("writeConsent")}</label>
        <div class="lm-grid-2">
          <label class="lm-field"><span class="lm-label">${label("cron")}</span><input class="lm-input" name="cron" maxlength="120" required value="${escape(job?.cron ?? "0 9 * * *")}"><small class="lm-help">${label("cronExample")}</small></label>
          <label class="lm-field"><span class="lm-label">${label("timezone")}</span><input class="lm-input" name="timezone" maxlength="80" required value="${escape(job?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC")}"></label>
        </div>
        <div class="lm-actions"><button class="lm-btn lm-btn-sm" type="button" data-preview>${label("preview")}</button><output aria-live="polite"></output></div>
        <label class="lm-field"><span class="lm-label">${label("input")}</span><textarea class="lm-textarea" name="input" rows="5" required>${escape(JSON.stringify(job?.input ?? {}, null, 2))}</textarea></label>
        <ul class="lm-help" data-parameters hidden></ul><div><button class="lm-btn lm-btn-sm" type="button" data-template hidden>${label("template")}</button></div>
        <label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="enabled"${job?.enabled === false ? "" : " checked"}>${label("enabled")}</label>
        <p class="lm-banner is-error" role="alert" hidden></p>
      </div><div class="lm-dialog-foot"><button class="lm-btn" type="button" data-cancel>${label("cancel")}</button><button class="lm-btn lm-btn-primary" type="submit">${label("save")}</button></div>
    </form>`;
    const activeDialog = dialog;
    root.append(activeDialog);
    const form = activeDialog.querySelector("form");
    const alert = form.querySelector("[role=alert]");
    const choice = form.elements.namedItem("action");
    const value = key => form.elements.namedItem(key).value;
    const current = () => choice.value === "" ? undefined : actions[Number(choice.value)];
    const setError = value => { alert.hidden = !value; alert.textContent = value ? t(value) : ""; };
    const parameters = form.querySelector("[data-parameters]");
    const template = form.querySelector("[data-template]");
    let request = 0;
    async function describe(option) {
      const id = ++request;
      template.hidden = parameters.hidden = true;
      if (!option) return;
      try {
        const query = new URLSearchParams({ action: option.fqn, nodeId: option.nodeId });
        const { input_schema: schema, examples } = await api("action?" + query);
        if (id !== request || !activeDialog.open) return;
        parameters.replaceChildren();
        for (const [name, data] of Object.entries(schema?.properties ?? {})) {
          const item = document.createElement("li");
          item.textContent = [name, data.type, schema.required?.includes(name) ? t("required") : null, data.description].filter(Boolean).join(" · ");
          parameters.append(item);
        }
        parameters.hidden = !parameters.childElementCount;
        const example = examples?.find(item => item.input && !JSON.stringify(item.input).includes("[REDACTED]"))?.input;
        const defaults = Object.fromEntries(Object.entries(schema?.properties ?? {}).filter(([, item]) => Object.hasOwn(item, "default")).map(([key, item]) => [key, item.default]));
        if (example || Object.keys(defaults).length) {
          template.hidden = false;
          template.onclick = () => { form.elements.namedItem("input").value = JSON.stringify(example ?? defaults, null, 2); };
        }
      } catch { /* The raw JSON field stays editable when a contract cannot be loaded. */ }
    }
    function sync() {
      form.querySelector("[data-approval]").hidden = current()?.risk !== "confirm";
      const consent = form.elements.namedItem("allowWrite");
      const writable = current()?.risk === "write";
      consent.closest("label").hidden = !writable;
      consent.required = writable;
    }
    if (job) choice.value = String(index >= 0 ? index : actions.length - 1);
    sync();
    choice.onchange = () => { form.elements.namedItem("allowWrite").checked = false; sync(); void describe(current()); };
    form.querySelector("[data-cancel]").onclick = () => activeDialog.close();
    form.querySelector("[data-preview]").onclick = async () => {
      setError("");
      const output = form.querySelector("output");
      const cron = value("cron"), timezone = value("timezone");
      output.textContent = "";
      try {
        const { next } = await api("preview", "POST", { cron, timezone });
        output.textContent = next.map(at => format(at, timezone)).join(" · ");
      } catch (err) { setError(failure(err)); }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      setError("");
      try {
        let input;
        try { input = JSON.parse(value("input")); } catch { setError("invalid_job"); return; }
        await api(job ? "jobs/" + job.id : "jobs", job ? "PUT" : "POST", {
          name: value("name"), action: current()?.fqn, nodeId: current()?.nodeId, cron: value("cron"), timezone: value("timezone"),
          input, enabled: form.elements.namedItem("enabled").checked, allowWrite: form.elements.namedItem("allowWrite").checked,
        });
        activeDialog.close();
        await refresh();
      } catch (err) { setError(failure(err)); }
      finally { button.disabled = false; }
    };
    activeDialog.onclose = () => { activeDialog.remove(); dialog = undefined; };
    activeDialog.showModal();
    void describe(current());
  }
  root.onclick = async event => {
    const button = event.target.closest("[data-command]");
    if (!button) return;
    if (pending) { event.preventDefault(); return; }
    const action = button.dataset.command;
    const job = jobs?.find(row => row.id === button.closest("[data-job]")?.dataset.job);
    if(action==="remove"){
      if(!job)return;
      pending=true;
      const confirmed=await confirmDestructive(root,{title:t("remove"),subject:job.name,details:t("deletePrompt"),cancel:t("cancel"),signal:sdk.signal});
      pending=false;
      if(!confirmed||!button.isConnected)return;
    }
    pending = true;
    button.disabled = true;
    error = "";
    try {
      if (action === "add" || action === "edit") await edit(job);
      else {
        if (action === "resend") await api("jobs/" + job.id + "/attempts/" + encodeURIComponent(button.dataset.attempt) +
          "/resend", "POST", { runId: button.dataset.run, stepId: button.dataset.step });
        if (action === "run") await api("jobs/" + job.id + "/run", "POST");
        if (action === "toggle") await api("jobs/" + job.id, "PATCH", { enabled: !job.enabled });
        if (action === "remove") await api("jobs/" + job.id, "DELETE");
        if (action === "cancelApproval") await api("jobs/" + job.id + "/cancel-approval", "POST");
        await refresh();
      }
    } catch (err) { if (action === "toggle") button.checked = job.enabled; error = failure(err); render(); }
    finally { pending = false; button.disabled = false; }
  };
  const unlisten = sdk.onLocaleChange(render);
  const timer = setInterval(() => {
    const active = document.activeElement;
    if (canAutoRefresh({
      dialogOpen: dialog?.open, hidden: document.hidden, pending,
      editingField: root.contains(active) && active.matches("input, textarea, select, [contenteditable=true]"),
    })) void refresh(true).catch(() => {});
  }, 5000);
  render();
  void refresh().catch(err => { error = failure(err); render(); });
  return () => { clearInterval(timer); unlisten(); dialog?.close(); root.remove(); };
}
