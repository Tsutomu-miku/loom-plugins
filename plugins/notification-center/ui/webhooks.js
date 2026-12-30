import {confirmDestructive} from "./generated-styles.js";
const labels = {
  title: ["入站 Webhook", "Inbound webhooks"], add: ["新建 Webhook", "New webhook"],
  help: ["接收外部工具消息，按分类规则投递。新建入口仅允许内网访问。", "Receive messages from external tools and route them by category. New hooks are LAN-only."],
  empty: ["暂无入站 Webhook", "No inbound webhooks"], loading: ["正在读取…", "Loading…"],
  reload: ["刷新", "Refresh"], edit: ["编辑", "Edit"], test: ["测试收件箱", "Test inbox"],
  rotate: ["重置密钥", "Rotate key"], remove: ["删除", "Delete"],
  enabled: ["已启用", "Enabled"], disabled: ["已停用", "Disabled"],
  enable: ["启用", "Enable"], disable: ["停用", "Disable"],
  public: ["允许公网", "Public access"], lan: ["仅内网", "LAN only"],
  name: ["名称", "Name"], category: ["通知分类", "Category"], source: ["来源名称", "Source label"],
  level: ["默认级别", "Default severity"], url: ["默认链接（选填）", "Default link (optional)"],
  event: ["仅接收此事件类型（选填）", "Only accept this event type (optional)"],
  eventHelp: ["例如 notice.message。使用 MoviePilot 钉钉通知渠道时留空。", "For example, notice.message. Leave blank for MoviePilot’s DingTalk channel."],
  useHttps: ["通过公网调用时请使用 HTTPS。", "Use HTTPS for public requests."],
  info: ["信息", "Info"], warn: ["警告", "Warning"], error: ["错误", "Error"],
  count: ["接收次数", "Requests"], never: ["尚未触发", "Never triggered"],
  cancel: ["取消", "Cancel"], save: ["保存", "Save"], close: ["关闭", "Close"],
  oneTime: ["请现在保存密钥。关闭后只能重置。", "Save the key now. After closing, you can only rotate it."],
  copyHeader: ["复制 Header 调用命令", "Copy header command"],
  copyUrl: ["复制内网兼容 URL", "Copy LAN compatibility URL"],
  copyKey: ["复制密钥", "Copy key"],
  logged: ["兼容 URL 包含密钥。请勿分享日志中的完整地址。", "The compatibility URL contains the key. Keep it out of shared logs."],
  copied: ["已复制", "Copied"], copyFailed: ["请复制选中的内容", "Copy the selected value"],
  sent: ["测试消息已进入收件箱", "Test message added to the inbox"],
  failure: ["操作失败，请刷新后重试。", "Request failed. Refresh and try again."],
  invalid_payload: ["消息格式无效", "Invalid message"],
  rate_limited: ["超过接收限额", "Rate limit reached"],
  delivery_failed: ["部分渠道投递失败", "A channel delivery failed"],
  notification_failed: ["通知保存失败", "Could not save notification"],
  confirmRotate: ["重置后旧密钥立即失效。", "The old key stops working immediately."],
  confirmRemove: ["删除后此入口立即失效。", "This webhook stops accepting messages after deletion."],
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;",
}[char]));

export function mountWebhooks(root, sdk, signalChanged) {
  const t = key => labels[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const api = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const action = (key, id = "", style = "lm-btn-sm") => `<button type="button" class="lm-btn ${style}" data-action="${key}" data-id="${escape(id)}">${escape(t(key))}</button>`;
  let rows, failure = false, disposed = false, dialog;
  function render() {
    if (disposed || sdk.signal.aborted) return;
    root.innerHTML = `<section class="lm-card nc-hooks">
      <header class="lm-card-head"><div><h2>${t("title")}</h2><p class="lm-help">${t("help")}</p></div>
      <div class="lm-actions">${action("reload")}${action("add", "", "lm-btn-primary")}</div></header>
      ${failure ? `<p class="lm-banner is-error" role="alert">${t("failure")}</p>` : ""}
      ${rows?.map(hook => `<article class="lm-row nc-hook-row"><div class="lm-row-main">
        <strong>${escape(hook.name)}</strong><div class="lm-actions nc-meta">
          <span class="lm-badge ${hook.enabled ? "is-ok" : ""}">${t(hook.enabled ? "enabled" : "disabled")}</span>
          <span class="lm-badge ${hook.allowPublic ? "is-warn" : ""}">${t(hook.allowPublic ? "public" : "lan")}</span>
          <span class="lm-badge">${escape(hook.category)}</span><span>${escape(hook.sourceLabel)}</span>
        </div><p class="lm-help">${t("count")} ${hook.triggerCount} · ${hook.lastTriggeredAt ? escape(new Date(hook.lastTriggeredAt).toLocaleString(sdk.locale)) : t("never")}
          ${hook.lastError ? ` · <span role="status">${escape(t(hook.lastError))}</span>` : ""}</p>
      </div><div class="lm-actions">${action(hook.enabled ? "disable" : "enable", hook.id)}${action("edit", hook.id)}
        ${action("test", hook.id)}${action("rotate", hook.id)}${action("remove", hook.id, "lm-btn-sm lm-btn-danger")}</div></article>`).join("") ||
      `<p class="lm-empty">${escape(t(rows ? "empty" : "loading"))}</p>`}</section>`;
  }
  async function refresh() {
    try { rows = (await api("hooks")).hooks; failure = false; }
    catch { failure = true; }
    render();
  }
  function modal(title, content) {
    dialog?.close();
    const node = document.createElement("dialog");
    node.className = "lm-dialog nc-hook-dialog";
    node.innerHTML = `<div class="lm-dialog-body"><header class="lm-card-head"><h2 id="nc-hook-heading">${escape(t(title))}</h2></header>${content}</div>`;
    node.setAttribute("aria-labelledby", "nc-hook-heading");
    node.addEventListener("close", () => { node.remove(); if (dialog === node) dialog = undefined; });
    root.after(node);
    dialog = node;
    node.showModal();
    return node;
  }
  function reveal({ hook, secret }) {
    if (disposed) return;
    const path = `/api/v1/p/notification-center/hooks/${hook.id}`;
    const lan = "http://debian-runtime:3090" + path;
    const endpoint = hook.allowPublic && location.protocol === "https:" ? location.origin + path : lan;
    const values = {
      copyHeader: `curl -X POST '${endpoint}' -H 'X-Webhook-Token: ${secret}' -H 'Content-Type: application/json' -d '{"title":"Webhook test"}'`,
      copyUrl: lan + "/" + secret,
      copyKey: secret,
    };
    const node = modal("title", `<p role="status" class="lm-banner">${t("oneTime")}</p>
      <div class="nc-hook-fields">${Object.entries(values).map(([key, value]) => `<label class="lm-field">
        <span class="lm-label">${t(key)}</span><input class="lm-input" type="text" readonly autocomplete="off" value="${escape(value)}"></label>
        ${action(key)}`).join("")}</div><p class="lm-help">${t("logged")}</p><footer class="lm-actions">${action("close")}</footer>`);
    node.onclick = async event => {
      const button = event.target.closest("button");
      const kind = button?.dataset.action;
      if (kind === "close") node.close();
      if (!Object.hasOwn(values, kind)) return;
      const input = button.previousElementSibling.querySelector("input");
      try { await navigator.clipboard.writeText(values[kind]); sdk.toast(t("copied")); }
      catch { input.focus(); input.select(); sdk.toast(t(document.execCommand("copy") ? "copied" : "copyFailed")); }
    };
  }
  function edit(hook = {}) {
    const field = (id, key, max, extra = "") => `<label class="lm-field"><span class="lm-label">${t(key)}</span>
      <input class="lm-input" name="${id}" value="${escape(hook[id] || (id === "category" ? "media" : ""))}" maxlength="${max}" ${extra}></label>`;
    const node = modal(hook.id ? "edit" : "add", `<form class="nc-hook-editor">
      ${field("name", "name", 80, "required autofocus")}${field("sourceLabel", "source", 128)}
      ${field("category", "category", 64, 'required pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]*"')}
      <label class="lm-field"><span class="lm-label">${t("level")}</span><select class="lm-select" name="defaultLevel">
        ${["info", "warn", "error"].map(level => `<option value="${level}" ${level === hook.defaultLevel ? "selected" : ""}>${t(level)}</option>`).join("")}</select></label>
      ${field("defaultUrl", "url", 400, 'placeholder="https://…"')}${field("eventType", "event", 64, 'placeholder="notice.message"')}
      <p class="lm-help">${t("eventHelp")}</p>
      <label class="lm-switch"><input name="allowPublic" type="checkbox" class="lm-toggle" role="switch" ${hook.allowPublic ? "checked" : ""}>${t("public")}</label>
      <p class="lm-help">${t("useHttps")}</p><p data-error class="lm-banner is-error" role="alert" hidden></p>
      <footer class="lm-actions">${action("cancel")}<button class="lm-btn lm-btn-primary" type="submit">${t("save")}</button></footer></form>`);
    node.onclick = event => { if (event.target.closest("[data-action=cancel]")) node.close(); };
    node.onsubmit = async event => {
      event.preventDefault();
      const form = event.target;
      const submit = form.querySelector("[type=submit]");
      const data = Object.fromEntries(new FormData(form));
      data.allowPublic = data.allowPublic === "on";
      submit.disabled = true;
      try {
        const result = await api("hooks" + (hook.id ? "/" + hook.id : ""), hook.id ? "PUT" : "POST", data);
        node.close();
        if (result.secret) reveal(result);
        await refresh();
      } catch {
        const error = node.querySelector("[data-error]");
        error.textContent = t("failure"); error.hidden = false;
      } finally { submit.disabled = false; }
    };
  }
  root.onclick = async event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action: kind, id } = button.dataset;
    const hook = rows?.find(item => item.id === id);
    if (kind === "reload") return refresh();
    if (kind === "add" || kind === "edit") return edit(hook);
    if(!hook)return;
    if(["rotate","remove"].includes(kind)&&!await confirmDestructive(root,{title:t(kind),subject:hook.name,details:t(kind==="remove"?"confirmRemove":"confirmRotate"),cancel:t("cancel"),signal:sdk.signal}))return;
    const path = "hooks/" + id;
    button.disabled = true;
    try {
      if (kind === "rotate") reveal(await api(path + "/rotate", "POST", {}));
      else if (kind === "remove") await api(path, "DELETE");
      else if (kind === "test") { await api(path + "/test", "POST", {}); signalChanged(); sdk.toast(t("sent")); }
      else await api(path, "PUT", { enabled: kind === "enable" });
      await refresh();
    } catch { failure = true; render(); }
    finally { button.disabled = false; }
  };
  render();
  void refresh();
  return () => { disposed = true; dialog?.close(); dialog?.remove(); };
}
