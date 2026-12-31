import { patch } from "./generated-patch.js";
import { usePluginStyles } from "./generated-styles.js";
const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const gb = value => Number.isFinite(value) ? (value / 1e9).toFixed(2) + " GB" : "—";
const percent = value => Number.isFinite(value) ? value.toFixed(1) + "%" : "—";
const route = slug => "/proxy/" + slug + "/";
const entry = app => app.ingressMode === "port" ? app.entryUrl ?? "" : route(app.slug);
const icons = {
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18Z"/>',
  chart: '<path d="M3 3v18h18M8 17v-4m5 4V9m5 8V5"/>',
  shield: '<path d="M12 22c-4-2-8-5-8-10V5l8-3 8 3v7c0 5-4 8-8 10Z"/><path d="m9 12 2 2 4-4"/>',
  link: '<path d="M13 5h6v6m0-6-9 9m7-1v5H6V7h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const svg = name => '<svg class="rp-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (icons[name] ?? "") + '</svg>';
const btn = (label, action, value = "", opts = "") => '<button type="button" class="lm-btn lm-btn-sm" data-action="' +
  action + '" value="' + esc(value) + '" ' + opts + '>' + label + '</button>';
const checkbox = (label, name, value) => '<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="' +
  name + '"' + (value ? ' checked' : '') + '><span>' + label + '</span></label>';
const field = (label, name, value, attrs = "") => '<label class="lm-field">' + label + '<input class="lm-input" name="' +
  name + '" value="' + esc(value) + '" ' + attrs + '></label>';
const select = (label, name, value, options) => '<label class="lm-field">' + label + '<select class="lm-select" name="' + name + '">' +
  options.map(([key, text]) => '<option value="' + key + '"' + (key === value ? ' selected' : '') + '>' + text + '</option>').join("") + '</select></label>';
const defaultApp = { slug: "", name: "", targetUrl: "", enabled: true, allowPublic: false,
  stripPrefix: true, insecureTls: false, preserveHost: false, highBandwidth: false, notes: "" };

function barChart(rows, t) {
  const width = 650, top = 14, baseline = 138, left = 56, drawable = 580, height = baseline - top;
  const high = Math.max(1e9, ...rows.map(row => row.bytes));
  const step = drawable / Math.max(1, rows.length);
  const guides = [0, .5, 1].map(value => {
    const y = baseline - height * value;
    return '<line x1="' + left + '" x2="' + (left + drawable) + '" y1="' + y + '" y2="' + y +
      '" class="rp-chart-guide"/><text x="' + (left - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + gb(high * value) + '</text>';
  }).join("");
  const bars = rows.map((row, i) => {
    const x = left + (i + .5) * step, h = height * row.bytes / high;
    const w = Math.min(step * .62, 24);
    return '<rect class="rp-chart-bar" x="' + (x - w / 2).toFixed(1) + '" y="' + (baseline - Math.max(h, 1)).toFixed(1) +
      '" width="' + w.toFixed(1) + '" height="' + Math.max(h, 1).toFixed(1) + '" rx="2"><title>' +
      esc(row.date) + ' · ' + gb(row.bytes) + '</title></rect>' +
      (i === 0 || i === rows.length - 1 || i % Math.ceil(rows.length / 6) === 0 ?
        '<text text-anchor="middle" x="' + x.toFixed(1) + '" y="153">' + esc(row.date.slice(5)) + '</text>' : "");
  }).join("");
  return '<svg class="rp-chart" viewBox="0 0 ' + width + ' 163" role="img" aria-label="' +
    t("公网日用量图", "Daily public traffic") + '">' + guides + bars + '</svg>';
}

export function mountPage(container, sdk) {
  usePluginStyles(container, sdk, "reverse-proxy", import.meta.url);
  const root = document.createElement("section");
  root.className = "rp-page lm-page";
  const dialog = document.createElement("dialog");
  dialog.className = "lm-dialog rp-dialog";
  container.append(root, dialog);
  let locale = sdk.locale, tab = "apps", days = 7, data, status, busy = false, serial = 0, disposed = false;
  const tests = new Map();
  const t = (zh, en) => locale === "en" ? en : zh;
  const label = key => key === "loom:web" ? t("Loom 控制台", "Loom console") : key === "loom:terminal" ?
    t("Loom 终端", "Loom terminal") : data.apps.find(app => "proxy:" + app.slug === key)?.name ?? key.slice(6);
  const api = (path, method = "GET", body) => sdk.apiFetch(path, { method,
    ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });

  async function read() {
    const token = ++serial;
    try {
      const next = await api("/overview?days=" + days);
      if (!disposed && token === serial) data = next;
    } catch { if (token === serial) status = ["error", t("无法读取反代网关。", "Could not read the proxy gateway.")]; }
    if (!disposed && token === serial) render();
  }
  async function change(run, message) {
    if (busy) return false;
    busy = true;
    try {
      await run();
      status = ["ok", message];
      await read();
      return true;
    } catch {
      status = ["error", t("操作失败，请检查地址、配额及阈值。", "Change failed. Check the target, allowance and thresholds.")];
      return false;
    } finally {
      busy = false;
      if (!disposed) render();
    }
  }
  function open(title, content, action, destructive=false) {
    dialog.innerHTML = '<form class="rp-form"><header class="lm-dialog-head"><h2>' + esc(title) +
      '</h2><button type="button" class="lm-dialog-close" data-close aria-label="' + t("关闭", "Close") +
      '">×</button></header><div class="lm-dialog-body">' + content + '<p class="field-error" role="alert" data-dialog-error hidden></p>' +
      '</div><footer class="lm-dialog-foot"><button type="button" class="lm-btn" data-close>' + t("取消", "Cancel") +
      '</button><button type="submit" class="lm-btn lm-btn-primary">' + t("确认", "Confirm") + '</button></footer></form>';
    dialog.setAttribute("aria-label", title);
    dialog.querySelectorAll("[data-close]").forEach(button => button.onclick = () => dialog.close());
    dialog.querySelector("form").onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget, submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      if (await action(new FormData(form))) dialog.close();
      else {
        const error = form.querySelector("[data-dialog-error]");
        error.textContent = status?.[1] ?? t("操作失败。", "Operation failed.");
        error.hidden = false;
      }
      submit.disabled = false;
    };
    if(destructive){
      dialog.querySelector("footer [data-close]").autofocus=true;
      const submit=dialog.querySelector('[type="submit"]');
      submit.classList.replace("lm-btn-primary","lm-btn-destructive");
      submit.textContent=t("删除","Delete");
    }
    dialog.showModal();
  }

  function editor(app) {
    const existing = Boolean(app), value = app ?? defaultApp;
    const text = [
      field(t("应用名称", "App name"), "name", value.name, "required maxlength=100 autofocus"),
      field(t("路径名", "Path slug"), "slug", value.slug, 'required pattern="[a-z0-9][a-z0-9\\-]{1,31}"' +
        (existing ? " readonly" : "")),
      field(t("内网目标地址", "Private target URL"), "targetUrl", value.targetUrl, "required type=url maxlength=512 placeholder=http://"),
      select(t("入口模式", "Ingress mode"), "ingressMode", value.ingressMode ?? "path",
        [["path", t("路径模式", "Path")], ["port", t("独立端口", "Dedicated port")]]),
      '<div data-port-options>' +
        field(t("公网端口", "Public port"), "publicPort", value.publicPort, "type=number min=1024 max=65535 step=1 placeholder=8443") +
        select(t("鉴权方式", "Authentication"), "authMode", value.ingressMode === "port" ? value.authMode : "native",
          [["native", t("应用原生登录", "Native app login")], ["loom", t("Loom 前置登录", "Loom sign-in")]]) +
        '<p class="secondary">' + t("请先在公网网关接入对应端口。原生登录会公开应用的登录页及无需登录的接口，适用于自带鉴权的服务。",
          "Configure the port on the public edge first. Native mode exposes the app’s sign-in page and public endpoints.") + '</p></div>',
      '<div class="rp-checks">' +
        checkbox(t("启用应用", "Enable app"), "enabled", value.enabled) +
        checkbox(t("允许外网访问", "Allow public access"), "allowPublic", value.allowPublic) +
        checkbox(t("移除转发路径前缀", "Strip proxy prefix"), "stripPrefix", value.stripPrefix) +
        checkbox(t("允许自签 TLS", "Allow self-signed TLS"), "insecureTls", value.insecureTls) +
        checkbox(t("保留请求 Host", "Preserve incoming Host"), "preserveHost", value.preserveHost) +
        checkbox(t("标记大流量应用", "Mark high-bandwidth app"), "highBandwidth", value.highBandwidth) + '</div>',
      field(t("备注", "Notes"), "notes", value.notes, "maxlength=1000"),
      '<p class="secondary">' + t("对外访问会计入云端套餐。支持 Base URL 的应用可配置为 /proxy/&lt;路径名&gt;/。路径模式使用浏览器沙箱，依赖同源存储、认证 API 或 WebSocket 的页面可能受限。",
        "Public access uses the cloud allowance. Apps with a Base URL can use /proxy/&lt;slug&gt;/. Path mode uses a browser sandbox. Pages relying on same-origin storage, authenticated APIs or WebSocket may be limited.") + '</p>',
    ].join("");
    open(existing ? t("编辑反代应用", "Edit proxy app") : t("新增反代应用", "Add proxy app"), text, form => {
      const input = Object.fromEntries(form.entries());
      for (const key of ["enabled", "allowPublic", "stripPrefix", "insecureTls", "preserveHost", "highBandwidth"])
        input[key] = form.has(key);
      if (input.ingressMode === "port") input.publicPort = Number(input.publicPort);
      else { delete input.publicPort; input.authMode = "loom"; }
      return change(() => api("/apps/" + encodeURIComponent(input.slug), "PUT", input), t("应用已保存。", "App saved."));
    });
    const form = dialog.querySelector("form");
    const ports = form.querySelector("[data-port-options]");
    const showPort = () => {
      const enabled = form.elements.ingressMode.value === "port";
      ports.hidden = !enabled;
      form.elements.publicPort.required = enabled;
      form.elements.stripPrefix.disabled = enabled;
    };
    form.elements.ingressMode.onchange = showPort;
    showPort();
  }

  function appsView() {
    const { publicEnabled, accessScope, activeSessions, traffic, apps } = data;
    const top = '<div class="lm-card rp-card rp-controls"><div><span>' + svg("shield") + t("外网反代", "Public proxy") +
      '</span>' + btn(publicEnabled ? t("已开启", "On") : t("已关闭", "Off"), "public", "", 'aria-pressed="' + publicEnabled + '"') +
      '</div><div><span>' + t("活跃会话", "Active sessions") + ' <strong>' + activeSessions + '</strong></span>' +
      btn(t("注销全部", "Revoke all"), "sessions") + '</div><div><span>' + t("本月用量", "Monthly usage") +
      ' <strong>' + gb(traffic.usedBytes) + ' / ' + (traffic.quotaBytes ? gb(traffic.quotaBytes) : "—") + '</strong></span></div></div>';
    const content = apps.map(app => {
      const amount = traffic.apps.find(item => item.appKey === "proxy:" + app.slug)?.bytes ?? 0;
      const tested = tests.get(app.slug);
      const portMode = app.ingressMode === "port";
      const destination = entry(app);
      const canOpen = app.enabled && destination && ((!portMode && accessScope !== "public") || (app.allowPublic && publicEnabled && !traffic.blocked));
      return '<article class="rp-app" data-key="' + esc(app.slug) + '"><div><span class="rp-mark">' + svg("globe") + '</span><strong>' + esc(app.name) + '</strong><code>' + esc(destination || ":" + app.publicPort) +
        '</code><small title="' + esc(app.targetUrl) + '">' + esc(app.targetUrl) + '</small></div><div class="rp-app-meta">' +
        '<span class="lm-badge">' + (portMode ? t("独立端口", "Dedicated port") : t("路径", "Path")) + '</span>' +
        '<span class="lm-badge">' + (app.authMode === "native" ? t("原生登录", "Native login") : t("Loom 登录", "Loom sign-in")) + '</span>' +
        '<span class="lm-badge ' + (app.allowPublic ? "is-ok" : "") + '">' +
        (app.allowPublic ? t("外网可用", "Public enabled") : t("仅局域网", "LAN only")) + '</span>' +
        (app.highBandwidth ? '<span class="lm-badge is-warn">' + t("大流量", "High bandwidth") + '</span>' : "") +
        '<small>' + gb(amount) + (tested ? ' · ' + (tested.reachable ? t("可连接", "Reachable") + " " +
          (tested.httpStatus ?? "") + " · " + (tested.latencyMs ?? "—") + " ms" : t("无法连接", "Unreachable")) : "") +
        '</small><progress aria-label="' + esc(app.name) + '" max="' + Math.max(traffic.quotaBytes || traffic.usedBytes || 0,amount,1) + '" value="' + amount + '"></progress></div><div class="rp-actions">' +
        btn(app.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled"), "toggle", app.slug, 'aria-pressed="' + app.enabled + '"') +
        (canOpen ? portMode && app.authMode === "loom" ? btn(svg("link") + t("打开", "Open"), "gated", app.slug) :
          '<a class="lm-btn lm-btn-sm" href="' + esc(destination) + '" target="_blank" rel="noopener noreferrer">' +
          svg("link") + t("打开", "Open") + '</a>' : "") +
        btn(t("测试", "Test"), "test", app.slug) + btn(t("编辑", "Edit"), "edit", app.slug) +
        btn(t("删除", "Delete"), "remove", app.slug) + '</div></article>';
    }).join("");
    return top + '<section class="lm-card rp-card"><header><h2>' + svg("globe") + t("应用", "Apps") + '</h2>' +
      btn(svg("plus") + t("添加应用", "Add app"), "add") + '</header>' +
      (content || '<p class="secondary">' + t("还没有应用。添加第一个内网服务。", "Add your first private service.") + '</p>') + '</section>';
  }

  function trafficView() {
    const { traffic, notifyAvailable } = data, s = traffic.settings;
    const rank = traffic.apps.map(item => '<div class="rp-rank-row"><span>' + esc(label(item.appKey)) + '</span>' +
      '<progress max="' + Math.max(traffic.estimatedCloudEgressBytes, 1) + '" value="' + item.bytes + '"></progress><strong>' +
      gb(item.bytes) + '</strong><small>' + percent(traffic.estimatedCloudEgressBytes ? item.bytes / traffic.estimatedCloudEgressBytes * 100 : 0) +
      ' · ↑ ' + gb(item.ingressBytes) + ' · ↓ ' + gb(item.egressBytes) + '</small></div>').join("");
    const limits = [
      ["monthlyQuotaGb", t("月度配额（GB）", "Monthly allowance (GB)"), "min=0 step=0.01"],
      ["resetDay", t("每月重置日（UTC+8）", "Monthly reset day (UTC+8)"), "min=1 max=28 step=1"],
      ["calibrationOffsetGb", t("本周期校准偏移（GB）", "Current cycle adjustment (GB)"), "step=0.001"],
      ["warnPct", t("预警（%）", "Warning (%)"), "min=1 max=99"],
      ["criticalPct", t("高危（%）", "Critical (%)"), "min=1 max=99"],
      ["dailySpikeGb", t("单日激增（GB，0 关闭）", "Daily spike (GB, 0 disables)"), "min=0 step=0.01"],
    ];
    const level = traffic.level === "warning" ? "is-warn" : ["critical", "exceeded"].includes(traffic.level) ? "is-danger" : "";
    return '<section class="lm-card rp-card rp-usage"><header><h2>' + svg("chart") + t("当月套餐", "Monthly allowance") +
      '</h2><span class="lm-badge">' + esc(traffic.period.id) + '</span></header><div class="rp-number"><strong>' +
      gb(traffic.usedBytes) + '</strong><span> / ' + (traffic.quotaBytes ? gb(traffic.quotaBytes) : t("未配置", "Unset")) +
      '</span><strong>' + percent(traffic.usedPct) + '</strong></div><progress aria-label="' + t("套餐使用率", "Allowance usage") +
      '" class="' + level + '" max="100" value="' + Math.min(100, traffic.usedPct ?? 0) + '"></progress><div class="rp-kpi">' +
      '<span>' + t("剩余", "Remaining") + ' <strong>' + gb(traffic.remainingBytes) + '</strong></span><span>' +
      t("距重置", "Reset in") + ' <strong>' + traffic.period.daysRemaining + ' ' + t("天", "days") +
      '</strong></span><span>' + t("预计周期用量", "Projected usage") + ' <strong>' + gb(traffic.projectedBytes) +
      '</strong></span></div><p class="secondary">' + t("用量按上传与下载字节相加估算腾讯云的双向中转出向流量。协议开销及其他云端流量以账单为准。",
        "Cloud egress is estimated as uploads plus downloads because both are relayed. Your bill includes protocol overhead and other cloud traffic.") + '</p></section>' +
      '<div class="rp-bento"><section class="lm-card rp-card"><header><h2>' + svg("chart") + t("日用量", "Daily usage") + '</h2><div class="lm-segmented">' +
      [7, 30].map(value => btn(value + t(" 天", " days"), "days", value, 'aria-pressed="' + (days === value) + '"')).join("") +
      '</div></header>' + barChart(traffic.daily, t) + '</section><section class="lm-card rp-card"><header><h2>' +
      t("分应用用量", "Usage by app") + '</h2></header>' +
      (rank || '<p class="secondary">' + t("暂无公网流量。", "No public traffic yet.") + '</p>') + '</section></div>' +
      '<form class="lm-card rp-card rp-form" data-traffic-settings><header><h2>' + svg("shield") + t("套餐与提醒", "Allowance and alerts") +
      '</h2><span class="lm-badge ' + (notifyAvailable ? "is-ok" : "") + '">' +
      (notifyAvailable ? t("通知中心已连接", "Notifications connected") : t("通知中心未连接", "Notifications unavailable")) +
      '</span></header><div class="rp-fields">' + limits.map(([key, label, attrs]) =>
        field(label, key, s[key], "type=number required " + attrs)).join("") + '</div>' +
      checkbox(t("达到套餐上限时暂停公网反代", "Pause public proxying at the allowance"), "autoBlockOnQuota", s.autoBlockOnQuota) +
      '<footer><button class="lm-btn lm-btn-primary" type="submit">' + t("保存设置", "Save settings") + '</button></footer></form>';
  }

  function render() {
    if (disposed) return;
    const tabLabel = t("反代应用", "Proxy Apps"), trafficLabel = t("云端流量与提醒", "Cloud traffic and alerts");
    patch(root, '<header class="lm-page-head"><h1 class="lm-title">' + tabLabel + '</h1>' +
      btn(t("刷新", "Refresh"), "refresh") + '</header><div class="lm-segmented rp-tabs" role="tablist" aria-label="' + tabLabel + '">' +
      btn(svg("globe") + tabLabel, "tab", "apps", 'role="tab" aria-selected="' + (tab === "apps") + '" aria-pressed="' + (tab === "apps") + '"') +
      btn(svg("chart") + trafficLabel, "tab", "traffic", 'role="tab" aria-selected="' + (tab === "traffic") + '" aria-pressed="' + (tab === "traffic") + '"') +
      '</div>' + (status ? '<p class="lm-banner is-' + status[0] + '" role="status">' + esc(status[1]) + '</p>' : "") +
      (data ? '<div class="rp-panel" role="tabpanel">' + (tab === "apps" ? appsView() : trafficView()) + '</div>' :
        (!status ? '<p class="secondary">' + t("正在读取反代网关…", "Loading the proxy gateway…") + '</p>' : "")));
  }

  root.addEventListener("submit", event => {
    if (!event.target.matches("[data-traffic-settings]")) return;
    event.preventDefault();
    const raw = new FormData(event.target), input = {};
    for (const [key, value] of raw) input[key] = key === "autoBlockOnQuota" ? true : Number(value);
    if (!raw.has("autoBlockOnQuota")) input.autoBlockOnQuota = false;
    void change(() => api("/settings", "PUT", input), t("套餐与提醒已保存。", "Allowance and alerts saved."));
  });
  root.addEventListener("click", async event => {
    const button = event.target.closest("button[data-action]");
    if (!button || busy) return;
    const { value, dataset: { action } } = button;
    if (action === "tab") { tab = value; render(); return; }
    if (action === "refresh") { status = undefined; await read(); return; }
    if (action === "days") { days = Number(value); await read(); return; }
    if (action === "add") { editor(); return; }
    const app = data.apps.find(app => app.slug === value);
    if (action === "gated" && app) {
      try {
        await sdk.openProxyApp(app.slug);
      } catch {
        status = ["error", t("无法打开反代应用，请检查登录状态和新标签页权限。", "Check your Loom session and allow opening a new tab.")];
        render();
      }
      return;
    }
    if (action === "edit" && app) { editor(app); return; }
    if (action === "public") {
      const put = () => change(() => api("/settings", "PUT", { publicEnabled: !data.publicEnabled }),
        t("外网反代设置已更新。", "Public proxy setting updated."));
      if (data.publicEnabled) await put();
      else open(t("开启外网反代", "Enable public proxying"), '<p>' +
        t("开启后，明确允许外网访问的应用可通过当前公网入口打开。", "Apps explicitly allowed for public access can use the current public gateway.") + '</p>', put);
    } else if (action === "sessions") {
      open(t("注销全部反代会话", "Revoke all proxy sessions"), '<p>' +
        t("所有反代连接将断开。重新登录工作台可签发新的会话。", "Open proxy connections will close. Sign in again to get a new proxy session.") + '</p>',
        () => change(() => api("/sessions", "DELETE"), t("反代会话已注销。", "Proxy sessions revoked.")));
    } else if (action === "toggle" && app) {
      const { entryUrl: _, ...input } = app;
      await change(() => api("/apps/" + app.slug, "PUT", { ...input, enabled: !app.enabled }),
        t("应用状态已更新。", "App state updated."));
    } else if (action === "remove" && app) {
      open(t("删除反代应用", "Delete proxy app"), '<p>' + esc(app.name) + ' · ' + esc(entry(app)) + '</p>',
        () => change(() => api("/apps/" + app.slug, "DELETE"), t("应用已删除。", "App deleted.")),true);
    } else if (action === "test" && app) {
      await change(async () => tests.set(app.slug, await api("/apps/" + app.slug + "/test", "POST")),
        t("测试完成。", "Reachability check finished."));
    }
  });
  const unsubscribe = sdk.onLocaleChange(next => { locale = next; render(); });
  render();
  void read();
  return () => { disposed = true; unsubscribe?.(); dialog.close(); dialog.remove(); root.remove(); };
}
