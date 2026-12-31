import { patch } from "./generated-patch.js";
import {usePluginStyles, pageHead, confirmDialog, emptyState} from "./generated-styles.js";
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
export function mount(container, sdk) {
  usePluginStyles(container, sdk, "ai-engines", import.meta.url);
  const words = (zh, en) => sdk.locale === "en" ? en : zh;
  let engines = [], catalog = new Map(), failure = new Set(), loading = true;
  let tools = [], toolBusy = false, toolMessage, toolError = false, pendingApproval = false, readingTools = false;
  const query = path => sdk.apiFetch(path, { method: "GET" });
  const update = (path, body) => sdk.apiFetch(path, { method: "POST", body });
  async function readTools() {
    if (readingTools || toolBusy || sdk.signal.aborted || document.hidden) return;
    readingTools = true;
    try {
      const next = (await query("toolchain")).tools;
      if (!toolBusy && JSON.stringify(tools) !== JSON.stringify(next)) {
        tools = next;
        const panel = container.querySelector("[data-tools]");
        if (!panel || sdk.signal.aborted) return;
        patch(panel, toolchain());
        bindTools();
      }
    } catch { /* Retry when the page is next refreshed. */ }
    finally { readingTools = false; }
  }
  async function toolOperation(operation, row) {
    if (toolBusy) return;
    const version = operation === "upgrade" ? row?.latest : row?.previous;
    if (row && !await confirmDialog({
      root: container, signal: sdk.signal, destructive: true,
      title: operation === "upgrade" ? words("升级工具", "Upgrade tool") : words("回滚工具", "Roll back tool"),
      target: row.name + " → " + version,
      description: words("这会更改本机默认安装，其他使用该工具的服务也会受影响。", "Changing the default installation affects other services on this host."),
      cancel: words("取消", "Cancel"), confirmLabel: words("提交审批", "Request approval"),
    })) return;
    toolBusy = true; toolError = false; toolMessage = undefined; pendingApproval = false; render();
    try {
      if (row) {
        const run = await sdk.invokeAction("ai-engines.toolchain_" + operation, { tool: row.id, version });
        if (run.status !== "pending_approval") throw new Error("toolchain_confirmation_required");
        pendingApproval = true;
        toolMessage = words("工具链变更已提交审批。", "Toolchain change submitted for approval.");
      } else tools = (await update("toolchain/check", {})).tools;
    } catch (error) {
      toolError = true;
      toolMessage = error?.message === "update_proxy_required" ? words("运行环境未配置更新代理。", "The runtime update proxy is not configured.") :
        words("操作未完成。", "The operation could not be completed.");
    } finally { toolBusy = false; render(); }
  }
  function toolchain() {
    return '<section class="lm-card"><header class="lm-card-head"><h2>' + words("本机工具链", "Local toolchain") +
      '</h2><button type="button" class="lm-btn" data-check-tools' + (toolBusy ? " disabled" : "") + '>' +
      words("检查新版本", "Check for updates") + '</button></header>' +
      '<p class="lm-help">' + words("直接管理本机 PATH 上的默认 CLI 安装。使用同一路径的 Loom、Multica 和终端共享版本。已运行的常驻进程需重启后生效。",
        "Manage the default CLI installations on PATH. Loom, Multica, and terminal sessions using the same paths share these versions. Running services pick up changes after a restart.") + '</p>' +
      (toolBusy ? '<p class="lm-banner is-info" role="status">' + words("正在处理工具版本…", "Processing tool versions…") + '</p>' : "") +
      (toolMessage ? '<p class="lm-banner is-' + (toolError ? "error" : "info") + '" role="status">' + escape(toolMessage) +
        (pendingApproval ? ' <a href="/approvals">' + words("打开审批队列", "Open approvals") + '</a>' : "") + '</p>' : "") +
      '<div class="lm-list">' + tools.map(row => '<div class="lm-row lm-setting-row"><div class="lm-row-main"><strong>' +
        escape(row.name) + '</strong><p class="lm-help">' + words("当前 ", "Installed ") +
        escape(row.installed ?? "—") + ' · ' + words("最新 ", "Latest ") + escape(row.latest ?? "—") +
        (row.canRollback ? ' <span class="lm-badge">' + words("可回滚", "Rollback available") + "</span>" : "") +
        (row.error ? ' · ' + words("检查失败", "Check failed") : "") + '</p>' +
        (row.command ? '<code title="' + escape(row.resolvedPath ?? row.command) + '">' + escape(row.command).replaceAll("/", "/<wbr>") + '</code>' : '') + '</div><div class="lm-actions">' +
        (row.updateAvailable ? '<button class="lm-btn lm-btn-sm lm-btn-primary" data-tool="' + escape(row.id) +
          '" data-operation="upgrade"' + (toolBusy ? " disabled" : "") + '>' + words("升级", "Upgrade") + '</button>' : "") +
        (row.canRollback ? '<button class="lm-btn lm-btn-sm" data-tool="' + escape(row.id) + '" data-operation="rollback"' +
          (toolBusy ? " disabled" : "") + '>' + words("回滚至 ", "Restore ") + escape(row.previous) + '</button>' : "") +
        '</div></div>').join("") + '</div></section>';
  }
  async function refresh(force = false) {
    loading = true; render();
    try {
      engines = (await query("engines")).engines;
      await Promise.all(engines.filter(engine => engine.status !== "unavailable").map(async engine => {
        try {
          const { models } = await query("engines/" + encodeURIComponent(engine.id) + "/models" + (force ? "?refresh=true" : ""));
          catalog.set(engine.id, models); failure.delete(engine.id);
        } catch { failure.add(engine.id); }
      }));
    } catch { failure.add(""); }
    finally { loading = false; render(); }
  }
  function render() {
    if (sdk.signal.aborted) return;
    patch(container, '<section class="lm-page">' +
      pageHead({ title: words("AI 引擎", "AI Engines"), embedded: sdk.embedded,
        subtitle: words("从本机引擎读取模型和推理档位。", "Models and reasoning options from local engines."),
        actions: '<button class="lm-btn" data-refresh' + (loading ? " disabled" : "") + '>' + words("刷新模型目录", "Refresh model catalog") + '</button>' }) +
      (loading ? '<p class="lm-banner is-info">' + words("正在读取模型目录…", "Reading model catalog…") + '</p>' : "") +
      (failure.has("") ? '<p class="lm-banner is-error">' + words("无法读取引擎。", "Could not read engines.") + '</p>' : "") +
      '<div data-tools>' + toolchain() + '</div>' +
      (!loading && !failure.has("") && !engines.length ? emptyState({
        title: words("暂无引擎", "No engines"), description: words("配置本机引擎后刷新目录。", "Configure a local engine, then refresh."),
        action: '<button class="lm-btn" data-refresh>'+words("重试", "Retry")+'</button>',
      }) : "") + '<div class="lm-grid-2">' + engines.map(engine => {
        const status = engine.status === "ready" && !failure.has(engine.id);
        const version = tools.find(row => row.id === engine.id)?.installed ?? engine.version;
        return '<section class="lm-card ae-engine" data-key="' + escape(engine.id) + '"><header class="lm-card-head"><h2><span aria-hidden="true">' + escape(engine.name.slice(0,1)) + '</span>' + escape(engine.name) + '</h2><div class="lm-actions">' +
          (version ? '<span class="lm-tag">' + escape(version) + '</span>' : "") +
          '<span class="lm-badge ' + (status ? "is-ok" : "is-warn") + '">' + (status ? words("已就绪", "Ready") : engine.status === "unconfigured" ? words("缺少凭据", "Credentials required") : words("不可用", "Unavailable")) + '</span></div></header>' +
          (failure.has(engine.id) ? '<p class="lm-banner is-error">' + words("无法读取模型。", "Could not read models.") + '</p>' : "") +
          '<div class="lm-list">' + (catalog.get(engine.id) ?? []).map(model => '<div class="lm-row lm-setting-row"><div class="lm-row-main"><strong>' + escape(model.name) + '</strong><p class="lm-help">' +
            escape(model.id) + '</p></div><div class="lm-actions">' +
            (model.isDefault ? '<span class="lm-badge is-info">' + words("默认", "Default") + '</span>' : "") +
            (model.efforts ?? []).map(effort => '<span class="lm-badge">' + escape(effort.name) + '</span>').join("") + '</div></div>').join("") +
          '</div></section>';
      }).join("") + '</div></section>');
    for (const button of container.querySelectorAll("[data-refresh]")) button.onclick = () => { void readTools(); void refresh(true); };
    bindTools();
  }
  function bindTools() {
    container.querySelector("[data-check-tools]").onclick = () => toolOperation("check");
    for (const button of container.querySelectorAll("[data-tool]"))
      button.onclick = () => toolOperation(button.dataset.operation, tools.find(row => row.id === button.dataset.tool));
  }
  const stop = sdk.onLocaleChange(render);
  const timer = window.setInterval(readTools, 15000);
  window.addEventListener("focus", readTools);
  void refresh();
  void readTools();
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", readTools);
    stop();
    container.replaceChildren();
  };
}
