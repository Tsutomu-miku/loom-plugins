import { connectorEditor, display, esc, writeModeLabel } from "./editor.js";
import { canMutate, capabilityPanel, previewDraft, queryDraft, writeDraft } from "./workbench.js";

const kinds = ["qbittorrent", "jellyfin", "mihomo", "moviepilot", "custom-http"];
const dot = tone => '<span aria-hidden="true" class="con-dot is-' + tone + '"></span>';
const badge = text => '<span class="con-badge">' + esc(text) + "</span>";
const button = (label, data, className = "", attrs = "") =>
  '<button type="button" class="lm-btn ' + className + '" data-' + data + " " + attrs + ">" + esc(label) + "</button>";
const words = {
  invalid_url: ["请填写无内嵌凭据的 HTTP 或 HTTPS 地址。", "Use an HTTP or HTTPS URL without embedded credentials."],
  invalid_path: ["请求路径无效。请填写站内绝对路径。", "Enter an absolute path on the configured service."],
  blocked_address: ["该目标地址受限制。请使用服务的局域网或容器地址。", "The address is restricted. Use the service's LAN or container address."],
  dns_failed: ["无法解析服务地址。请检查主机名和容器 DNS。", "The service name did not resolve. Check the hostname and container DNS."],
  connection_timeout: ["连接超时。请检查 Loom 与服务的网段、网桥和端口。", "Connection timed out. Check network, bridge and port reachability from Loom."],
  connection_failed: ["服务不可达。请检查 API 地址和端口。", "Service unreachable. Check the API address and port."],
  authentication_failed: ["认证失败。请核对该工具的凭据。", "Authentication failed. Check this service's credentials."],
  credentials_required: ["该认证方式需要有效凭据。", "This authentication method requires credentials."],
  invalid_credentials: ["凭据格式无效。", "Invalid credentials."],
  invalid_header: ["请求头名称无效或受限制。", "The header name is invalid or restricted."],
  invalid_endpoints: ["请为每个端点填写唯一 ID 和名称。", "Give each endpoint a unique ID and name."],
  invalid_endpoint_risk: ["GET 用于查询，POST 或 PUT 用于写入。", "Use GET for reads and POST or PUT for writes."],
  endpoint_not_allowed: ["该端点超出了连接器允许的范围。", "That endpoint is outside the connector's allowed scope."],
  endpoint_unavailable: ["目标缺少所需的 API，请核对驱动和 API 地址。", "The service does not expose the expected API. Check the driver and API URL."],
  unexpected_response: ["响应与所选驱动不匹配。请检查 API 地址。", "The response does not match the driver. Check the API URL."],
  redirect_blocked: ["请填写重定向后的最终 API 地址。", "Use the final API URL returned by the redirect."],
  response_too_large: ["上游响应超过大小上限。", "The service response exceeded the size limit."],
  proxy_unconfigured: ["Loom 环境未配置该协议的代理。", "Loom has no environment proxy for this protocol."],
  tls_error: ["TLS 验证失败。请核对服务证书和主机名。", "TLS verification failed. Check the service certificate and hostname."],
  connector_limit: ["最多可保存 30 个连接器。", "Up to 30 connectors can be saved."],
  invalid_query: ["请检查查询 JSON 和分页参数。", "Check the query JSON and pagination parameters."],
  invalid_filter: ["筛选须包含 field 和 equals 或 contains。", "A filter needs field and equals or contains."],
  filter_requires_collection: ["这个端点未返回可筛选列表。", "This endpoint did not return a filterable collection."],
  connector_not_available: ["请先启用此连接器。", "Enable this connector first."],
  operation_rejected: ["上游拒绝了查询。", "The upstream service rejected the query."],
  managed_writes_required: ["需要启用连接器并选择「受控完整写」。", "Enable this connector and select Managed writes."],
  invalid_write_mode: ["请选择有效的写入权限。", "Select a valid write mode."],
  invalid_method: ["写操作只支持 POST 或 PUT。", "Write requests support POST or PUT."],
  invalid_mutate_payload: ["请检查请求 JSON 和字段。凭据由连接器附加。", "Check the request JSON and fields. The connector supplies credentials."],
  request_too_large: ["请求内容超过大小上限。", "The request exceeds the size limit."],
};

const newWorkbench = () => ({ draft: queryDraft(), write: { draft: writeDraft() } });

export function mountPage(container, sdk) {
  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("./style.css", import.meta.url).href;
  document.head.append(stylesheet);
  const root = document.createElement("section");
  root.className = "lm-page con-page";
  container.append(root);
  let rows = [], tab = 0, filter = "", loaded = false, feedback, modal, running;
  let media, mediaSaving = false;
  let selected = "";
  let workbench = newWorkbench();
  const current = () => rows.find(row => row.id === selected) ?? rows.find(row => row.enabled) ?? rows[0];
  const t = (zh, en) => sdk.locale === "en" ? en : zh;
  const err = code => t(...(words[code] ?? ["连接器请求失败。请稍后重试。", "The connector request failed. Try again."]));
  const request = (path, method, body) => sdk.apiFetch(path, { method, body });

  function card(row) {
    const state = row.needsCredentials ? ["warn", t("待填写凭据", "Credentials needed")] :
      !row.enabled ? ["neutral", t("已停用", "Disabled")] :
      row.lastCheck === null ? ["neutral", t("待测试", "Untested")] :
      row.lastCheck.ok ? ["ok", t("在线", "Online")] : ["danger", t("连接失败", "Offline")];
    const detail = row.needsCredentials ? t("编辑连接器，填写凭据后启用。", "Edit the connector, enter credentials, and enable it.") :
      row.lastCheck?.ok ? [row.lastCheck.version ? "v" + row.lastCheck.version.replace(/^v/, "") : "",
      row.lastCheck.latencyMs ? row.lastCheck.latencyMs + " ms" : ""].filter(Boolean).join(" · ") :
      row.lastCheck && err(row.lastCheck.error);
    const url = row.webUrl || row.baseUrl;
    return '<article class="lm-card con-card" data-connection="' + esc(row.id) + '"><header class="lm-card-head">' +
      '<div class="con-card-heading">' + dot(state[0]) + '<h2>' + esc(row.name) + "</h2></div>" +
      badge(display(t, row.driver)) + '</header><div class="con-status"><strong class="is-' + state[0] + '">' +
      esc(state[1]) + '</strong><span class="lm-subtitle">' + esc(detail) + '</span></div><div class="con-tags">' +
      (row.enabled && row.showInDashboard ? badge(t("显示到看板", "On dashboard")) : "") +
      badge(writeModeLabel(t, row.writeMode)) +
      badge(row.useProxy ? t("环境代理", "Environment proxy") : t("直连", "Direct")) + "</div>" +
      '<footer class="con-card-actions">' + (/^https?:\/\//i.test(url) ?
        '<a class="lm-btn" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + t("打开原版 ↗", "Open original ↗") + "</a>" : "") +
      button(running === row.id ? t("测试中…", "Testing…") : t("测试连接", "Test connection"), "test", "", running ? "disabled" : "") +
      button(t("能力面板", "Capability workbench"), "workbench", "lm-btn-sm") +
      button(t("编辑", "Edit"), "edit") + button(t("删除", "Delete"), "remove", "con-remove") + "</footer></article>";
  }
  function connected() {
    const shown = rows.filter(row => !filter || row.driver === filter);
    return (media ? '<section class="lm-card"><header class="lm-card-head"><h2>' + t("影音通知", "Media notifications") +
      '</h2>' + button(media.enabled ? t("停用", "Disable") : t("启用", "Enable"), "media-toggle", "lm-btn-sm",
        'aria-pressed="' + media.enabled + '"' + (mediaSaving ? " disabled" : "")) +
      '</header><p class="lm-help">' + t("检测下载完成及新片入库。微信投递取决于通知中心的影音路由。",
        "Detect completed downloads and new library items. Weixin delivery follows the Media rule in Notification Center.") +
      ' <a href="/p/notification-center">' + t("打开通知中心", "Open Notification Center") + '</a></p></section>' : "") +
      '<div class="lm-segmented con-filters" aria-label="' + t("驱动筛选", "Filter by driver") + '">' +
      ["", ...kinds].map(key => '<button type="button" data-filter value="' + key + '" aria-pressed="' + (key === filter) +
        '">' + esc(key ? display(t, key) : t("全部", "All")) + "</button>").join("") + "</div>" +
      (shown.length ? '<div class="lm-grid-2 con-connections">' + shown.map(card).join("") + "</div>" :
        '<div class="lm-card con-empty"><strong>' + (loaded ? t("暂无连接器", "No connectors yet") : t("正在读取连接器…", "Loading connectors…")) +
        '</strong><p class="lm-subtitle">' + (loaded ? t("添加工具的 API 地址后，即可测试并选择显示到 NAS 看板。", "Add a service API URL, test it, and choose whether to show it on the NAS dashboard.") : "") + "</p></div>");
  }
  function openWorkbench(row) {
    if (row && selected !== row.id) {
      selected = row.id;
      workbench = newWorkbench();
    }
    tab = 1;
    render();
  }

  function render() {
    if (sdk.signal.aborted || modal?.open) return;
    root.innerHTML = '<header class="lm-page-head"><div><h1 class="lm-title">' + t("外部连接器", "Connectors") +
      '</h1><p class="lm-subtitle">' + t("在 Loom 查看工具状态、调用常用能力，或打开原版界面。", "Check service status, run common actions, or open the original UI.") +
      "</p></div>" + button(t("+ 添加连接器", "+ Add connector"), "add", "lm-btn-primary") + "</header>" +
      '<div class="lm-tabs" role="tablist" aria-label="' + t("外部连接器", "Connectors") + '">' +
      [t("已接入工具", "Connected tools"), t("能力面板", "Capability workbench")].map((label, i) =>
        '<button type="button" class="lm-tab" role="tab" data-tab value="' + i + '" id="con-tab-' + i +
        '" aria-controls="con-panel" aria-selected="' + (tab === i) + '" tabindex="' + (tab === i ? 0 : -1) + '">' + esc(label) + "</button>").join("") +
      "</div>" + (feedback ? '<p class="lm-banner is-' + feedback[0] + '" role="status">' + esc(feedback[1]) + "</p>" : "") +
      '<div class="con-panel" role="tabpanel" id="con-panel" aria-labelledby="con-tab-' + tab + '">' +
      (tab === 0 ? connected() : capabilityPanel(t, rows, selected, workbench, err)) + "</div>";
  }
  async function refresh() {
    try {
      const [data, settings] = await Promise.all([request("/connections"), request("/media-notifications").catch(() => undefined)]);
      rows = data.connections; loaded = true; media = settings;
    }
    catch (error) { feedback = ["error", err(error.message)]; }
    render();
  }
  const finish = () => { modal = undefined; render(); };
  function edit(row, focusEndpoints) {
    const dialog = connectorEditor(t, row, async (id, body) => {
      await request("/connections" + (id ? "/" + id : ""), id ? "PUT" : "POST", body);
      feedback = ["ok", t("连接器已保存。", "Connector saved.")];
      await refresh();
    }, finish, err);
    modal = dialog.modal;
    root.append(modal); modal.showModal(); dialog.autofocus(focusEndpoints);
  }
  function remove(row) {
    modal = document.createElement("dialog");
    modal.className = "lm-dialog";
    modal.setAttribute("aria-labelledby", "con-remove-title");
    modal.innerHTML = '<header class="lm-dialog-head"><h2 id="con-remove-title">' + t("删除连接器", "Delete connector") +
      '</h2></header><div class="lm-dialog-body"><p>' + esc(t("从 Loom 移除连接记录「", "Remove the Loom connection “") + row.name + t("」？", "”?")) +
      '</p></div><footer class="lm-dialog-foot">' + button(t("取消", "Cancel"), "cancel") +
      button(t("删除连接器", "Delete connector"), "confirm", "lm-btn-primary") + "</footer>";
    const dialog = modal;
    dialog.addEventListener("close", () => { dialog.remove(); finish(); }, { once: true });
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    dialog.querySelector("[data-confirm]").onclick = async event => {
      event.target.disabled = true;
      try {
        await request("/connections/" + row.id, "DELETE");
        feedback = ["ok", t("连接器已移除。", "Connector removed.")];
        await refresh();
      } catch (error) { feedback = ["error", err(error.message)]; }
      dialog.close();
    };
    root.append(dialog); dialog.showModal();
  }
  function confirmWrite(row, state) {
    const { method, path, query, format, payload } = state.draft;
    let input;
    try {
      input = { method, path: path.trim(), query: query.trim() ? JSON.parse(query) : undefined };
      if (payload.trim()) input[format] = JSON.parse(payload);
    } catch {
      state.error = "invalid_mutate_payload";
      state.result = undefined;
      render();
      return;
    }
    const dialog = document.createElement("dialog");
    modal = dialog;
    dialog.className = "lm-dialog";
    dialog.setAttribute("aria-labelledby", "con-write-title");
    dialog.innerHTML = '<header class="lm-dialog-head"><h2 id="con-write-title">' + t("确认写操作", "Confirm write") +
      '</h2></header><div class="lm-dialog-body"><p>' + esc(t("向「" + row.name + "」发送以下请求？", "Send the following request to “" + row.name + "”?")) +
      '</p><p class="mono">' + esc(method + " " + input.path) + '</p></div><footer class="lm-dialog-foot">' +
      button(t("取消", "Cancel"), "cancel", "", "autofocus") + button(t("发送请求", "Send request"), "confirm", "lm-btn-primary") + "</footer>";
    dialog.addEventListener("close", () => { dialog.remove(); finish(); }, { once: true });
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    dialog.querySelector("[data-confirm]").onclick = async event => {
      event.target.disabled = true;
      state.busy = true; state.error = undefined; state.result = undefined;
      dialog.close();
      try {
        state.result = await request("/connections/" + row.id + "/mutate", "POST", input);
      } catch (error) {
        state.error = error.message;
      } finally {
        state.busy = false;
        if (workbench.write === state) render();
      }
    };
    root.append(dialog); dialog.showModal();
  }
  root.addEventListener("click", async event => {
    const link = event.target.closest("a[data-capability-link]");
    if (link && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      event.preventDefault(); sdk.navigate(link.getAttribute("href")); return;
    }
    const target = event.target.closest("button");
    if (!target || target.closest("dialog")) return;
    if ("tab" in target.dataset) { tab = Number(target.value); render(); return; }
    if ("filter" in target.dataset) { filter = target.value; render(); return; }
    if ("mediaToggle" in target.dataset && media && !mediaSaving) {
      mediaSaving = true; render();
      try { media = await request("/media-notifications", "PUT", { enabled: !media.enabled, proxySlug: media.proxySlug }); }
      catch (failure) { feedback = ["error", err(failure.message)]; }
      finally { mediaSaving = false; render(); }
      return;
    }
    if ("add" in target.dataset) return edit();
    if ("editCurrent" in target.dataset) return edit(current(), true);
    if (target.dataset.requestMode) { workbench.mode = target.dataset.requestMode; render(); return; }
    if ("previewTemplate" in target.dataset) {
      if (workbench.write.busy) return;
      workbench.write = { draft: previewDraft() };
      render();
      root.querySelector("[data-write-form] [name=payload]")?.focus();
      return;
    }
    if (target.dataset.template) {
      const id = target.dataset.template, row = current();
      const template = row?.apiCatalog?.find(item => item.id === id) ??
        row?.endpoints?.find(item => "declared:" + item.id === id && item.risk === "read");
      if (template) {
        workbench = { ...workbench, draft: queryDraft(template), error: undefined, result: undefined, busy: false };
        render();
        root.querySelector("[data-query-form] [name=path]")?.focus();
      }
      return;
    }
    const id = target.closest("[data-connection]")?.dataset.connection;
    const row = rows.find(entry => entry.id === id);
    if (!row) return;
    if ("workbench" in target.dataset) return openWorkbench(row);
    if ("edit" in target.dataset) return edit(row);
    if ("remove" in target.dataset) return remove(row);
    if ("test" in target.dataset && !running) {
      running = id; feedback = undefined; render();
      try {
        const data = await request("/connections/" + id + "/test", "POST");
        feedback = data.ok ? ["ok", t("连接成功", "Connected") + (data.latencyMs ? " · " + data.latencyMs + " ms" : "")] :
          ["error", err(data.error)];
      } catch (error) { feedback = ["error", err(error.message)]; }
      finally { running = undefined; await refresh(); }
    }
  });
  root.addEventListener("change", event => {
    if (event.target.matches("[data-connection-picker]"))
      openWorkbench(rows.find(row => row.id === event.target.value));
  });
  root.addEventListener("input", event => {
    if (event.target.closest("[data-query-form]") && Object.hasOwn(workbench.draft, event.target.name))
      workbench.draft[event.target.name] = event.target.value;
    if (event.target.closest("[data-write-form]") && Object.hasOwn(workbench.write.draft, event.target.name))
      workbench.write.draft[event.target.name] = event.target.value;
  });
  root.addEventListener("submit", async event => {
    if (event.target.matches("[data-write-form]")) {
      event.preventDefault();
      const row = current();
      if (canMutate(row) && !workbench.write.busy) confirmWrite(row, workbench.write);
      return;
    }
    if (!event.target.matches("[data-query-form]")) return;
    event.preventDefault();
    const row = current(), state = workbench;
    if (!row?.enabled || state.busy) return;
    state.busy = true; state.error = undefined; state.result = undefined;
    render();
    try {
      const { path, query, filter, limit } = state.draft;
      let filters, params;
      try {
        params = query.trim() ? JSON.parse(query) : undefined;
        filters = filter.trim() ? JSON.parse(filter) : undefined;
      } catch {
        throw Error("invalid_query");
      }
      state.result = await request("/connections/" + row.id + "/query", "POST", {
        path: path.trim(), query: params, filter: filters, limit: Number(limit || 30),
      });
    } catch (error) { state.error = error.message; }
    finally {
      state.busy = false;
      if (workbench === state) render();
    }
  });
  root.addEventListener("keydown", event => {
    if (!event.target.matches('[role="tab"]') || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    tab = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - tab;
    render(); root.querySelector("#con-tab-" + tab)?.focus();
  });
  const unsubscribe = sdk.onLocaleChange(render);
  render(); void refresh();
  const timer = setInterval(() => { if (tab === 0 && !modal?.open && !running) void refresh(); }, 20_000);
  return () => { clearInterval(timer); unsubscribe(); modal?.close(); root.remove(); stylesheet.remove(); };
}
