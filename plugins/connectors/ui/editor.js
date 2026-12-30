const kinds = ["qbittorrent", "jellyfin", "mihomo", "moviepilot", "custom-http"];
const names = { qbittorrent: "qBittorrent", jellyfin: "Jellyfin", mihomo: "Mihomo", moviepilot: "MoviePilot" };
export const display = (t, driver) => names[driver] ?? t("通用 HTTP", "Custom HTTP");
export const writeModeLabel = (t, mode) => ({
  read_only: t("只读", "Read only"),
  safe_writes: t("白名单写", "Safe writes"),
  managed_writes: t("受控完整写", "Managed writes"),
})[mode];
const masks = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => masks[ch]);
const input = (label, name, value, attrs = "") => '<label class="lm-field"><span class="lm-label">' + esc(label) +
  '</span><input class="lm-input" name="' + name + '" value="' + esc(value) + '" ' + attrs + "></label>";
const box = (label, name, checked) => '<label class="lm-switch con-check"><input type="checkbox" class="lm-toggle" role="switch" name="' + name +
  '"' + (checked ? " checked" : "") + "><span>" + esc(label) + "</span></label>";
const select = (label, name, options, actual) => '<label class="lm-field"><span class="lm-label">' + esc(label) +
  '</span><select class="lm-select" name="' + name + '">' + options.map(([id, text]) =>
    '<option value="' + esc(id) + '"' + (id === actual ? " selected" : "") + ">" + esc(text) + "</option>").join("") + "</select></label>";
const action = (label, attr, cls = "") => '<button type="button" class="lm-btn ' + cls + '" data-' + attr + ">" + esc(label) + "</button>";

export function connectorEditor(t, record, submit, onClose, errorText) {
  const previous = record?.id;
  const data = record ? structuredClone(record) : { name: "", driver: "mihomo", baseUrl: "", webUrl: "",
    enabled: true, showInDashboard: true, alertOnOffline: false, useProxy: false, config: {} };
  data.writeMode ??= data.allowWrites === false ? "read_only" : "safe_writes";
  let secrets = {}, clear = [], busy = false, error = "";
  const modal = document.createElement("dialog");
  modal.className = "lm-dialog lm-dialog--lg con-dialog";
  modal.setAttribute("aria-labelledby", "con-editor-title");
  const autofocus = endpoints => modal.querySelector(endpoints ? "[data-endpoint-add]" : '[name="name"]')?.focus();
  const onCancel = () => { if (!busy) modal.close(); };
  modal.addEventListener("cancel", event => { event.preventDefault(); onCancel(); });
  modal.addEventListener("close", () => { modal.remove(); onClose(); }, { once: true });
  const config = () => data.config;
  const password = (key, label) => input(label, "secret-" + key, "", 'type="password" autocomplete="new-password" maxlength="4096" placeholder="' +
    esc(data.stored?.includes(key) && !clear.includes(key) ? t("已保存，留空保留", "Stored · leave blank to keep") : "") + '"');
  function authFields() {
    const c = config();
    const username = () => input(t("用户名", "Username"), "username", c.username, 'maxlength="120" autocomplete="off"');
    const secret = () => password("password", t("密码", "Password"));
    switch (data.driver) {
      case "qbittorrent": return username() + secret() + '<p class="lm-subtitle con-wide">' +
        t("若已在 qBittorrent 配置局域网免密，用户名可留空。", "Leave the username empty if qBittorrent allows passwordless LAN access.") + "</p>";
      case "jellyfin": return password("apiKey", "API Key");
      case "mihomo": return input(t("默认代理组（可选）", "Default proxy group (optional)"), "defaultGroup", c.defaultGroup, 'maxlength="150"') +
        password("secret", t("控制器 Secret（可选）", "Controller secret (optional)")) +
        (data.stored?.includes("secret") ? box(t("清除已保存的 Secret", "Clear saved secret"), "clear-secret", clear.includes("secret")) : "");
      case "moviepilot": return select(t("认证方式", "Authentication"), "authentication", [
        ["token", "API Token"], ["login", t("用户名密码登录（JWT）", "Username and password (JWT)")],
      ], c.authentication ?? "token") + (c.authentication === "login" ? username() + secret() : password("apiToken", "API Token")) +
        '<p class="lm-subtitle con-wide">' + t(
          "TMDB 搜索与管理接口请使用 MoviePilot 管理员 JWT。重新整理还需开启「受控完整写」。",
          "Use a MoviePilot administrator JWT for TMDB search and management APIs. Retrying a transfer also requires Managed writes.") + "</p>";
      default: {
        const auth = c.authentication ?? "none";
        return select(t("认证方式", "Authentication"), "authentication", [
          ["none", t("无需认证", "None")], ["bearer", "Bearer"], ["header", t("自定义请求头", "Custom header")], ["basic", "Basic"],
        ], auth) + (auth === "basic" ? username() + secret() :
          (auth === "header" ? input(t("请求头名称", "Header name"), "headerName", c.headerName, 'required maxlength="80" placeholder="X-API-Key"') : "") +
          (auth === "header" || auth === "bearer" ? password("token", t("令牌", "Token")) : "")) +
          input(t("健康检查路径（可选）", "Health path (optional)"), "healthPath", c.healthPath, 'maxlength="500" placeholder="/health"');
      }
    }
  }
  function endpoints() {
    const rows = config().endpoints ?? [];
    return '<section class="con-endpoints"><header class="lm-card-head"><h3>' +
      t("声明式端点", "Declared endpoints") + "</h3>" +
      (rows.length < 20 ? action(t("+ 添加端点", "+ Add endpoint"), "endpoint-add") : "") + "</header>" +
      (rows.length ? rows.map((row, i) => '<div class="lm-card con-endpoint" data-row="' + i + '"><div class="con-endpoint-head">' +
        '<span class="con-risk is-' + row.risk + '">' + row.risk + "</span>" +
        action(t("移除端点", "Remove endpoint"), 'endpoint-remove="' + i + '"') + '</div><div class="lm-grid-2">' +
        input(t("端点 ID", "Endpoint ID"), "endpointId", row.id, 'required maxlength="40" pattern="[a-z][a-z0-9_\\-]*"') +
        input(t("名称", "Name"), "endpointName", row.name, 'required maxlength="80"') +
        select(t("HTTP 方法", "HTTP method"), "endpointMethod", ["GET", "POST", "PUT"].map(method => [method, method]), row.method) +
        input(t("请求路径", "Request path"), "endpointPath", row.path, 'required maxlength="500" placeholder="/api/status"') +
        '</div>' + input(t("说明（可选）", "Description (optional)"), "endpointDescription", row.description, 'maxlength="320"') + "</div>").join("") :
        '<p class="lm-subtitle">' + t("添加 GET 查询，或声明经过授权的 POST / PUT 操作。", "Add GET reads or declare authorized POST / PUT operations.") + "</p>") + "</section>";
  }
  function render() {
    modal.innerHTML = '<form><header class="lm-dialog-head"><h2 id="con-editor-title">' +
      (previous ? t("编辑连接器", "Edit connector") : t("添加连接器", "Add connector")) +
      '</h2><button type="button" class="lm-dialog-close" data-dismiss aria-label="' + t("关闭", "Close") +
      '">×</button></header><div class="lm-dialog-body">' +
      (error ? '<p class="lm-banner is-error" role="alert">' + esc(errorText(error)) + "</p>" : "") +
      '<div class="lm-grid-2 con-fields">' + input(t("显示名称", "Display name"), "name", data.name, 'required maxlength="80"') +
      select(t("驱动", "Driver"), "driver", kinds.map(key => [key, display(t, key)]), data.driver) +
      input(t("API 地址", "API URL"), "baseUrl", data.baseUrl, 'type="url" required maxlength="2048" placeholder="http://service:port"') +
      input(t("原版界面地址（选填）", "Original web UI (optional)"), "webUrl", data.webUrl, 'type="url" maxlength="2048" placeholder="https://"') +
      authFields() + select(t("写入权限", "Write permissions"), "writeMode",
        ["read_only", "safe_writes", "managed_writes"].map(mode => [mode, writeModeLabel(t, mode)]), data.writeMode) +
      '<p class="lm-subtitle con-wide">' + t(
        "白名单写允许内置及已声明的写操作。受控完整写额外允许 Agent 直接发起合规的 POST / PUT 请求。",
        "Safe writes enables built-in and declared writes. Managed writes also lets agents send permitted POST and PUT requests directly.") +
      '</p></div><div class="con-flags">' +
      box(t("启用", "Enabled"), "enabled", data.enabled) + box(t("显示到 主机监控", "Show on host monitor"), "showInDashboard", data.showInDashboard) +
      box(t("离线通知", "Offline alerts"), "alertOnOffline", data.alertOnOffline) +
      box(t("经环境代理访问", "Use environment proxy"), "useProxy", data.useProxy) + "</div>" +
      endpoints() + '</div><footer class="lm-dialog-foot">' +
      action(t("取消", "Cancel"), "dismiss") + '<button class="lm-btn lm-btn-primary" type="submit">' + t("保存连接器", "Save connector") +
      "</button></footer></form>";
    for (const field of modal.querySelectorAll('[name^="secret-"]')) field.value = secrets[field.name.slice(7)] ?? "";
  }
  function sync() {
    const form = modal.querySelector("form"), value = key => form.elements.namedItem(key)?.value;
    for (const key of ["name", "baseUrl", "webUrl", "writeMode"]) data[key] = value(key);
    for (const key of ["enabled", "showInDashboard", "alertOnOffline", "useProxy"]) data[key] = form.elements.namedItem(key).checked;
    for (const key of ["username", "defaultGroup", "authentication", "headerName", "healthPath"])
      if (value(key) !== undefined) config()[key] = value(key);
    for (const field of form.querySelectorAll('[name^="secret-"]')) secrets[field.name.slice(7)] = field.value;
    clear = form.elements.namedItem("clear-secret")?.checked ? ["secret"] : [];
    for (const row of form.querySelectorAll("[data-row]")) {
      const get = key => row.querySelector('[name="' + key + '"]').value;
      const method = get("endpointMethod");
      config().endpoints[Number(row.dataset.row)] = { id: get("endpointId"), name: get("endpointName"),
        method, risk: method === "GET" ? "read" : "write", path: get("endpointPath"), description: get("endpointDescription") };
    }
  }
  modal.addEventListener("change", event => {
    const field = event.target;
    if (!["driver", "authentication", "endpointMethod"].includes(field.name)) return;
    sync();
    if (field.name === "driver") { data.driver = field.value; data.config = {}; data.stored = []; secrets = {}; clear = []; }
    if (field.name === "authentication") secrets = {};
    render();
    modal.querySelector('[name="' + field.name + '"]')?.focus();
  });
  modal.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if ("dismiss" in button.dataset) return onCancel();
    if (!("endpointAdd" in button.dataset || "endpointRemove" in button.dataset)) return;
    sync();
    config().endpoints ??= [];
    if ("endpointAdd" in button.dataset && config().endpoints.length < 20)
      config().endpoints.push({ id: "", name: "", method: "GET", path: "", risk: "read" });
    if ("endpointRemove" in button.dataset) config().endpoints.splice(Number(button.dataset.endpointRemove), 1);
    render();
    if ("endpointAdd" in button.dataset) [...modal.querySelectorAll('[name="endpointId"]')].at(-1)?.focus();
  });
  modal.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    sync();
    busy = true;
    modal.querySelector('button[type="submit"]').disabled = true;
    try { await submit(previous, { ...data, secrets, clearSecrets: clear }); modal.close(); }
    catch (failure) { error = failure.message; render(); }
    finally { busy = false; }
  });
  render();
  return { modal, autofocus };
}
