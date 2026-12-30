import { esc } from "./format.js";

const button = (label, action, value, disabled = false) =>
  '<button class="lm-btn" type="button" data-' + action + ' value="' + esc(value) + '"' +
  (disabled ? " disabled" : "") + ">" + esc(label) + "</button>";
const field = (label, name, value, opts = "") =>
  '<label class="lm-field"><span class="lm-label">' + esc(label) + '</span><input class="lm-input" name="' +
  name + '" value="' + esc(value) + '" ' + opts + "></label>";
const check = (label, name, value) =>
  '<label class="lm-switch nas-check"><input type="checkbox" class="lm-toggle" role="switch" name="' + name + '"' + (value ? " checked" : "") +
  "><span>" + esc(label) + "</span></label>";

export function settingsForm(t, draft, notifyAvailable, saving) {
  const { volumes, services, alerts } = draft;
  const heading = (label, action = "") => '<header class="lm-card-head"><h2>' + label + "</h2>" + action + "</header>";
  const section = (head, content) => '<section class="lm-card nas-setting">' + head + content + "</section>";
  const node = section(heading(t("节点与存储", "Node & storage"),
    button(t("+ 添加存储卷", "+ Add volume"), "vol-add", "", volumes.length >= 8)),
  '<div class="lm-grid-2">' + field(t("节点名称", "Node name"), "node", draft.node, "required maxlength=40") +
    field(t("主机名（可选）", "Hostname (optional)"), "hostName", draft.hostName, "maxlength=253") + "</div>" +
    '<div class="nas-config-rows">' + volumes.map((row, index) =>
      '<div class="nas-volume-row">' +
      field(t("显示名称", "Label"), "volLabel" + index, row.label, "maxlength=60") +
      field(t("本机路径", "Local path"), "volPath" + index, row.path, "required maxlength=400 placeholder=/home/node") +
      button(t("移除", "Remove"), "vol-remove", index, volumes.length === 1) + "</div>").join("") + "</div>");
  const list = section(heading(t("快捷服务", "Service shortcuts"),
    button(t("+ 添加服务", "+ Add service"), "add", "", services.length >= 50)),
  field(t("探活间隔（秒）", "Check interval (seconds)"), "interval", draft.interval, "type=number required min=30 max=300") +
    (services.length ? '<ul class="nas-service-editor">' + services.map((service, i) =>
      '<li><div><strong>' + esc(service.name) + "</strong><small>" +
      esc([service.group, service.probeEnabled ? t("探活已开", "Check on") : t("探活已关", "Check off")].filter(Boolean).join(" · ")) +
      '</small></div><div class="nas-tools">' +
      button(t("上移", "Move up"), 'move="-1"', i, i === 0) +
      button(t("下移", "Move down"), 'move="1"', i, i === services.length - 1) +
      button(t("编辑", "Edit"), "edit", i) + button(t("移除", "Remove"), "remove", i) + "</div></li>").join("") + "</ul>" :
      '<p class="nas-muted">' + t("尚未添加快捷服务。", "No service shortcuts yet.") + "</p>"));
  const alarm = section(heading(t("告警规则", "Alert rules")),
    '<p class="lm-banner is-' + (notifyAvailable ? "ok" : "warn") + '">' + (notifyAvailable ?
      t("通知服务已连接，告警按通知中心规则投递。", "Connected to notifications. Alerts follow the notification center rules.") :
      t("通知服务不可用。安装并启用通知中心后即可投递告警。", "Enable Notification Center to deliver alerts.")) + "</p>" +
    check(t("数据 RAID 阵列降级告警（错误级）", "Data RAID degradation alerts (error)"), "raidAlerts", alerts.raid) +
    check(t("启用资源与服务阈值告警", "Enable resource and service threshold alerts"), "alerts", alerts.enabled) +
    '<div class="lm-grid-2">' +
      field("CPU (%)", "cpu", alerts.cpu, "type=number required min=1 max=100") +
      field(t("内存 (%)", "Memory (%)"), "memory", alerts.memory, "type=number required min=1 max=100") +
      field(t("存储 (%)", "Storage (%)"), "disk", alerts.disk, "type=number required min=1 max=100") +
      field(t("CPU 温度 (°C)", "CPU temperature (°C)"), "temperature", alerts.temperature, "type=number required min=20 max=110") + "</div>" +
    check(t("关注的快捷服务离线时告警", "Alert for watched services that go offline"), "serviceAlerts", alerts.services) +
    '<p class="nas-muted">' + t("连续两次检测触发，同一告警冷却 30 分钟。", "Alerts require two consecutive detections and cool down for 30 minutes.") + "</p>");
  return '<form data-settings class="nas-config"><div class="lm-grid-2">' + node + list + "</div>" + alarm +
    '<footer class="nas-settings-footer"><button class="lm-btn lm-btn-primary" type="submit"' +
    (saving ? " disabled" : "") + ">" + t("保存设置", "Save settings") + "</button></footer></form>";
}

export function editService(t, existing, onSave, onClose, proxyApps = []) {
  const item = existing ?? { id: globalThis.crypto?.randomUUID?.() ?? "svc-" + Date.now().toString(36) +
    "-" + Math.random().toString(36).slice(2, 9), probeEnabled: true, alertOnDown: false };
  const dialog = document.createElement("dialog");
  dialog.className = "lm-dialog";
  dialog.setAttribute("aria-labelledby", "nas-service-title");
  dialog.innerHTML = '<form><header class="lm-dialog-head"><h2 id="nas-service-title">' +
    (existing ? t("编辑服务", "Edit service") : t("添加服务", "Add service")) +
    '</h2><button type="button" class="lm-dialog-close" aria-label="' + t("关闭", "Close") +
    '" data-close>×</button></header><div class="lm-dialog-body">' +
    field(t("服务名称", "Service name"), "name", item.name, "required maxlength=70 autofocus") +
    field(t("分组", "Group"), "group", item.group, "maxlength=40") +
    field(t("服务地址", "Service URL"), "url", item.url, "type=url required maxlength=500 placeholder=https://") +
    (proxyApps.length || item.proxySlug ? '<label class="lm-field">' +
      t("关联反代应用（可选）", "Linked proxy app (optional)") + '<select class="lm-select" name="proxySlug"><option value="">' +
      t("不关联", "None") + '</option>' +
      [...proxyApps, ...(item.proxySlug && !proxyApps.some(app => app.slug === item.proxySlug)
        ? [{ slug: item.proxySlug, name: item.proxySlug }] : [])].map(app =>
          '<option value="' + esc(app.slug) + '"' + (item.proxySlug === app.slug ? ' selected' : '') + '>' +
          esc(app.name) + '</option>').join("") + '</select></label>' : "") +
    field(t("探活地址（可选）", "Health URL (optional)"), "healthUrl", item.healthUrl, "type=url maxlength=500 placeholder=https://") +
    check(t("检测连通状态", "Check reachability"), "probeEnabled", item.probeEnabled) +
    check(t("离线时告警", "Alert when offline"), "alertOnDown", item.alertOnDown) +
    '</div><footer class="lm-dialog-foot"><button type="button" class="lm-btn" data-close>' + t("取消", "Cancel") +
    '</button><button class="lm-btn lm-btn-primary" type="submit">' + t("加入设置", "Apply to settings") + "</button></footer></form>";
  dialog.querySelectorAll("[data-close]").forEach(btn => { btn.onclick = () => dialog.close(); });
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const form = new FormData(event.target);
    onSave({ id: item.id, name: form.get("name"), group: form.get("group"), url: form.get("url"),
      healthUrl: form.get("healthUrl"), probeEnabled: form.has("probeEnabled"), alertOnDown: form.has("alertOnDown"),
      ...(form.get("proxySlug") && { proxySlug: form.get("proxySlug") }) });
    dialog.close();
  };
  dialog.addEventListener("close", () => { dialog.remove(); onClose(); }, { once: true });
  return dialog;
}
