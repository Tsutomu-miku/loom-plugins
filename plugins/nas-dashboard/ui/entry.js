import { bytes, chart, esc, percent, scalar, status, tone, uptime } from "./format.js";
import { settingsForm, editService } from "./settings.js";

const pagePath = "/p/nas-dashboard";
const request = (sdk, path, method = "GET", body) => sdk.apiFetch(path, { method, body });
const localeOf = sdk => sdk.locale === "en" ? "en" : "zh";
function stylesheet() {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./style.css", import.meta.url).href;
  document.head.append(link);
  return () => link.remove();
}
const dot = state => '<span aria-hidden="true" class="nas-dot is-' + esc(state) + '"></span>';
const title = t => t("NAS 看板", "NAS Dashboard");
const button = (label, action, opts = "") =>
  '<button type="button" class="lm-btn" data-' + action + " " + opts + ">" + esc(label) + "</button>";
const tones = new Set(["ok", "warn", "danger", "info", "neutral"]);
const safeTone = value => tones.has(value) ? value : "neutral";

export function mountWidget(container, sdk) {
  const removeStyle = stylesheet();
  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "lm-btn nas-pill";
  pill.onclick = () => sdk.navigate(pagePath);
  container.append(pill);
  let data;
  function render() {
    const t = sdk.locale === "en" ? (_zh, en) => en : zh => zh;
    const metrics = data?.metrics, cpu = metrics?.cpu.pct, mem = metrics?.memory?.pct, temp = metrics?.temperature.primaryC;
    pill.setAttribute("aria-label", title(t));
    pill.title = title(t);
    pill.innerHTML = dot(safeTone(metrics ? status(metrics, data.alerts) : "neutral")) +
      '<b class="nas-pill-label">' + esc(data?.node || "NAS") + '</b> <span class="nas-pill-prefix">CPU</span> ' + esc(percent(cpu)) +
      ' <span class="nas-pill-extra">MEM ' + esc(percent(mem)) + '</span> <span class="nas-pill-extra">' +
      esc(scalar(temp, "°C")) + "</span>";
  }
  async function refresh() {
    try { data = await request(sdk, "/status"); } catch { data = undefined; }
    if (!sdk.signal.aborted) render();
  }
  const off = sdk.onLocaleChange(render);
  render();
  void refresh();
  const timer = setInterval(refresh, 10_000);
  return () => { off(); clearInterval(timer); pill.remove(); removeStyle(); };
}

function metricCards(t, data) {
  const { metrics: m, samples, alerts } = data;
  const cpu = m.cpu, mem = m.memory, disk = m.volumes[0], temp = m.temperature.primaryC;
  const maxCore = m.temperature.sensors.filter(sensor => /^Core /i.test(sensor.label)).map(sensor => sensor.celsius);
  const card = ({ label, value, details, notes, key, used, threshold }) =>
    '<article class="lm-card nas-kpi"><h2>' + esc(label) + '</h2><div class="nas-value">' + esc(value) +
    "</div><p>" + esc(details) + "</p>" +
    (Number.isFinite(used) ? '<progress class="lm-progress is-' + tone(used, threshold) +
      '" max="100" value="' + used + '" aria-label="' + esc(label) + '"></progress>' : "") +
    '<div class="nas-notes">' + esc(notes) + '</div><div class="nas-spark is-' + tone(used ?? temp, threshold) + '">' +
    chart(samples, key, { mini: true }) + "</div></article>";
  return '<div class="lm-grid-4 nas-metrics">' + [
    { label: "CPU", value: percent(cpu.pct), details: [cpu.model, cpu.cores && t(cpu.cores + " 核", cpu.cores + " cores")].filter(Boolean).join(" · "),
      notes: t("平均负载", "Load averages") + " " + cpu.load.map(v => scalar(v, "", 2)).join(" / "),
      key: "cpu_pct", used: cpu.pct, threshold: alerts.cpu },
    { label: t("内存", "Memory"), value: percent(mem?.pct), details: bytes(mem?.used) + " / " + bytes(mem?.total),
      notes: "Swap " + bytes(mem?.swapUsed) + " / " + bytes(mem?.swapTotal),
      key: "mem_pct", used: mem?.pct, threshold: alerts.memory },
    { label: disk?.label || t("主存储池", "Primary storage"), value: percent(disk?.pct), details: bytes(disk?.used) + " / " + bytes(disk?.total),
      notes: t("可用 ", "Available ") + bytes(disk?.available),
      key: "disk_pct", used: disk?.pct, threshold: alerts.disk },
    { label: t("温度与网络", "Temperature & network"), value: scalar(temp, "°C"), details: maxCore.length ?
      t("核心最高 ", "Hottest core ") + scalar(Math.max(...maxCore), "°C") : t("CPU 温度", "CPU temperature"),
      notes: [m.network.interfaces.join(", "), "↓ " + bytes(m.network.rxBytesPerSec, true),
        "↑ " + bytes(m.network.txBytesPerSec, true)].filter(Boolean).join(" · "),
      key: "temp_c", threshold: alerts.temperature },
  ].map(card).join("") + "</div>" +
    (m.volumes.length > 1 ? '<ul class="nas-volumes">' + m.volumes.slice(1).map(volume =>
      "<li>" + esc(volume.label || volume.path) + " · " + esc(percent(volume.pct)) + " · " +
      esc(bytes(volume.available) + " " + t("可用", "available")) + "</li>").join("") + "</ul>" : "");
}

function summaryCard(t, card) {
  const route = /^\/(?!\/)[a-z0-9_./-]*$/i.test(card.route ?? "") ? card.route : "";
  const metric = ({ label, value, tone: color }) =>
    '<div><dt>' + esc(label) + '</dt><dd class="is-' + safeTone(color) + '">' + esc(value) + "</dd></div>";
  return '<article class="lm-card nas-summary" data-summary="' + esc(card.pluginId) + '">' +
    '<header class="lm-card-head"><h2>' + dot(safeTone(card.status)) + " " + esc(card.title) + "</h2>" +
    (route ? button(t("打开 ↗", "Open ↗"), "navigate", 'value="' + esc(route) + '"') : "") + '</header>' +
    (card.subtitle ? '<p class="lm-subtitle">' + esc(card.subtitle) + "</p>" : "") +
    '<dl class="nas-summary-metrics">' + card.metrics.map(metric).join("") + "</dl>" +
    '<ul class="nas-summary-items">' + (card.items ?? []).slice(0, 3).map(row =>
      "<li><span>" + esc(row.label) + "</span>" + (row.detail ? "<small>" + esc(row.detail) + "</small>" : "") + "</li>").join("") +
    "</ul></article>";
}

function shortcuts(t, data, group, checking) {
  const groups = [...new Set(data.shortcuts.map(item => item.group).filter(Boolean))].sort();
  const all = t("全部", "All");
  const filtered = group ? data.shortcuts.filter(item => item.group === group) : data.shortcuts;
  const flags = new Map(data.services.services.map(row => [row.id, row]));
  const link = item => {
    const state = flags.get(item.id), online = state?.status === "online";
    const url = /^https?:\/\//i.test(item.url) ? item.url : "#";
    const stateText = state?.status === "offline" ? t("离线", "Offline") : state?.status === "disabled" ?
      t("探活已关", "Check off") : online ? state.latencyMs + " ms" : t("待探活", "Pending");
    return '<a class="lm-card nas-shortcut" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' +
      dot(online ? "ok" : state?.status === "offline" ? "danger" : "neutral") + '<strong>' + esc(item.name) +
      '</strong><small>' + esc([item.group, stateText].filter(Boolean).join(" · ")) + '</small><span aria-hidden="true">↗</span></a>';
  };
  return '<section class="nas-section"><header class="nas-section-head"><h2>' + t("快捷服务", "Service shortcuts") +
    '</h2><div class="nas-tools">' + button(t("立即探活", "Check now"), "check", checking || !data.shortcuts.length ? "disabled" : "") +
    button(t("+ 添加服务", "+ Add service"), "add") + "</div></header>" +
    (groups.length ? '<div class="lm-segmented" aria-label="' + t("服务分组", "Service groups") + '">' +
      ["", ...groups].map(value => '<button type="button" data-group value="' + esc(value) + '" aria-pressed="' +
        (group === value) + '">' + esc(value || all) + "</button>").join("") + "</div>" : "") +
    (filtered.length ? '<div class="lm-grid-auto nas-shortcuts">' + filtered.map(link).join("") + "</div>" :
      '<p class="lm-banner">' + t("添加常用服务的地址，在这里打开服务并查看连通状态。", "Add an address to open a service and check whether it is reachable.") + "</p>") +
    "</section>";
}

function historyView(t, data, hours) {
  const keys = [
    ["cpu_pct", t("CPU 使用率", "CPU usage"), percent],
    ["mem_pct", t("内存使用率", "Memory usage"), percent],
    ["temp_c", t("CPU 温度", "CPU temperature"), n => scalar(n, "°C")],
    ["rx_bps", t("网络吞吐 · 接收 / 发送", "Network throughput · RX / TX"), n => bytes(n, true), "tx_bps"],
  ];
  const field = (label, value) => "<div><dt>" + label + "</dt><dd>" + esc(value) + "</dd></div>";
  const counts = data ? t(data.count + " 个分钟采样", data.count + " minute samples") : t("正在加载趋势…", "Loading trends…");
  return '<section class="nas-section"><header class="nas-section-head"><div class="lm-segmented" aria-label="' +
    t("时间范围", "Time range") + '">' + [1, 6, 24].map(value => '<button data-hour value="' + value +
    '" type="button" aria-pressed="' + (value === hours) + '">' + value + t(" 小时", "h") + "</button>").join("") +
    '</div><small class="nas-muted">' + counts + '</small></header><div class="lm-grid-2 nas-history">' +
    keys.map(([key, label, format, second]) => {
      const stat = data?.stats[key], other = second && data?.stats[second];
      const display = name => format(stat?.[name]) + (second ? " / " + format(other?.[name]) : "");
      return '<article class="lm-card"><header class="lm-card-head"><h2>' + label +
        '</h2></header><dl class="nas-chart-stats">' + field(t("最近", "Latest"), display("current")) +
        field(t("平均", "Average"), display("avg")) + field(t("峰值", "Peak"), display("max")) + '</dl>' +
        (stat || other ? chart(data.points, key, { second, start: data.points[0]?.ts ?? data.since,
          end: data.until, label, format, locale: t("zh-CN", "en") }) :
          '<div class="nas-chart-empty">' + t("等待采样数据", "Waiting for samples") + "</div>") + "</article>";
    }).join("") + "</div></section>";
}

export function mountPage(container, sdk) {
  const removeStyle = stylesheet();
  const root = document.createElement("section");
  root.className = "lm-page nas-page";
  container.append(root);
  const tabs = ["overview", "history", "settings"];
  let current = "overview", group = "", hours = 6, locale = localeOf(sdk);
  let overview, history, draft, notifyAvailable = false, feedback, checking = false, saving = false;
  let refreshNumber = 0, dialog;
  const t = (zh, en) => locale === "en" ? en : zh;
  const tTabs = () => [t("总览", "Overview"), t("历史趋势", "History"), t("服务与告警", "Services & alerts")];
  const render = () => {
    if (sdk.signal.aborted) return;
    if (dialog?.open) return; // Avoid replacing controls while editing a modal.
    const standby = '<p class="lm-banner">' + t("正在等待 NAS 采样…", "Waiting for NAS metrics…") + "</p>";
    const uptimeLabel = overview?.metrics ? uptime(overview.metrics.uptimeSeconds, t) : "";
    let body;
    switch (current) {
      case "history": body = historyView(t, history, hours); break;
      case "settings": body = draft ? settingsForm(t, draft, notifyAvailable, saving) : standby; break;
      default:
        body = overview?.metrics ? metricCards(t, overview) + shortcuts(t, overview, group, checking) +
          '<section class="nas-section"><header class="nas-section-head"><h2>' + t("Loom 插件状态", "Loom plugin status") +
          "</h2></header>" + (overview.summaries.length ? '<div class="lm-grid-auto">' +
          overview.summaries.map(card => summaryCard(t, card)).join("") + "</div>" :
          '<p class="lm-banner">' + t("当前没有插件提供摘要。", "No plugin is providing a summary yet.") + "</p>") + "</section>" : standby;
    }
    root.innerHTML = '<header class="lm-page-head"><div><h1 class="lm-title">' + title(t) + '</h1><p class="lm-subtitle">' +
      esc([overview?.node || "NAS", uptimeLabel].filter(Boolean).join(" · ")) + "</p></div>" +
      button(t("立即刷新", "Refresh"), "refresh") + "</header>" +
      '<div class="lm-tabs" role="tablist" aria-label="' + title(t) + '">' + tTabs().map((label, i) =>
        '<button class="lm-tab" type="button" role="tab" id="nas-' + tabs[i] + '" aria-controls="nas-panel" aria-selected="' + (current === tabs[i]) +
        '" tabindex="' + (current === tabs[i] ? "0" : "-1") + '" data-tab value="' + tabs[i] + '">' + label + "</button>").join("") +
      '</div>' + (feedback ? '<p role="status" class="lm-banner is-' + feedback[0] + '">' + esc(t(...feedback.slice(1))) + "</p>" : "") +
      (overview?.historyFault ? '<p class="lm-banner is-warn">' + t("历史记录暂时无法写入。", "Historical samples could not be saved.") + "</p>" : "") +
      '<div id="nas-panel" role="tabpanel" aria-labelledby="nas-' + current + '">' + body + "</div>";
  };
  async function refresh({ settings = false } = {}) {
    const seq = ++refreshNumber, tab = current, selected = hours;
    try {
      const [data, details] = await Promise.all([
        request(sdk, "/overview?locale=" + locale),
        tab === "history" ? request(sdk, "/history?hours=" + selected) :
          tab === "settings" && (settings || !draft) ? request(sdk, "/settings") : null,
      ]);
      if (sdk.signal.aborted || seq !== refreshNumber) return;
      overview = data;
      if (tab === "history") history = details;
      if (tab === "settings" && details) ({ settings: draft, notifyAvailable } = details);
      if (tab !== "settings" || details) render();
    } catch {
      if (seq !== refreshNumber) return;
      feedback = ["error", "暂时无法读取 NAS 看板。", "The NAS dashboard is temporarily unavailable."];
      render();
    }
  }
  function syncDraft() {
    const form = root.querySelector("[data-settings]");
    if (!form || !draft) return;
    const field = name => form.elements.namedItem(name);
    draft.node = field("node").value;
    draft.volumes = draft.volumes.map((_, i) => ({ label: field("volLabel" + i).value, path: field("volPath" + i).value }));
    draft.interval = Number(field("interval").value);
    for (const key of ["cpu", "memory", "disk", "temperature"]) draft.alerts[key] = Number(field(key).value);
    draft.alerts.enabled = field("alerts").checked;
    draft.alerts.services = field("serviceAlerts").checked;
  }
  async function save() {
    syncDraft();
    if (saving) return;
    saving = true; feedback = undefined;
    render();
    try {
      const data = await request(sdk, "/settings", "PUT", draft);
      ({ settings: draft, notifyAvailable } = data);
      feedback = ["ok", "设置已保存。", "Settings saved."];
      return true;
    } catch (error) {
      const known = {
        unreadable_volume: ["存储路径无法读取。", "The storage path is unreadable."],
        invalid_volume: ["请输入不同的绝对存储路径。", "Enter distinct, absolute storage paths."],
        blocked_service_address: ["该地址不允许探活。", "That address is blocked for health checks."],
        invalid_service_url: ["请输入无凭据的 HTTP 或 HTTPS 地址。", "Enter an HTTP or HTTPS URL without credentials."],
      };
      feedback = ["error", ...(known[error.message] ?? ["无法保存，请检查存储路径、服务地址和阈值。", "Could not save. Review storage paths, service URLs and thresholds."])];
    } finally {
      saving = false;
      render();
    }
  }
  async function go(tab, focus = false) {
    syncDraft();
    current = tab;
    feedback = undefined;
    render();
    if (focus) root.querySelector('[data-tab][value="' + tab + '"]')?.focus();
    await refresh();
    if (focus) root.querySelector('[data-tab][value="' + tab + '"]')?.focus();
  }
  async function openEditor(index) {
    syncDraft();
    if (current !== "settings" || !draft) await go("settings");
    if (!draft || sdk.signal.aborted) return;
    if (index === undefined && draft.services.length >= 50) return;
    dialog = editService(t, draft.services[index], service => {
      if (index === undefined) draft.services.push(service);
      else draft.services[index] = service;
    }, () => { dialog = undefined; render(); });
    root.append(dialog);
    dialog.showModal();
  }

  root.addEventListener("submit", event => {
    if (!event.target.matches("[data-settings]")) return;
    event.preventDefault();
    void save();
  });
  root.addEventListener("keydown", event => {
    if (!event.target.matches("[data-tab]")) return;
    const index = tabs.indexOf(current);
    const next = { ArrowLeft: tabs[(index + 2) % 3], ArrowRight: tabs[(index + 1) % 3], Home: tabs[0], End: tabs[2] }[event.key];
    if (next) { event.preventDefault(); void go(next, true); }
  });
  root.addEventListener("click", async event => {
    const btn = event.target.closest("button");
    if (!btn || btn.closest("dialog")) return;
    if ("tab" in btn.dataset) return go(btn.value);
    if ("navigate" in btn.dataset) return sdk.navigate(btn.value);
    if ("refresh" in btn.dataset) return refresh();
    if ("group" in btn.dataset) { group = btn.value; return render(); }
    if ("hour" in btn.dataset) { hours = Number(btn.value); history = undefined; render(); return refresh(); }
    if ("check" in btn.dataset) {
      if (checking) return;
      checking = true; render();
      try { await request(sdk, "/services/check", "POST"); }
      catch { feedback = ["error", "暂时无法探活。", "Service checks are unavailable."]; }
      finally { checking = false; await refresh(); }
      return;
    }
    if ("add" in btn.dataset) return openEditor();
    if ("edit" in btn.dataset) return openEditor(Number(btn.value));
    if (!draft || current !== "settings") return;
    if (!["volAdd", "volRemove", "remove", "move"].some(action => action in btn.dataset)) return;
    syncDraft();
    if ("volAdd" in btn.dataset) draft.volumes.push({ label: "", path: "" });
    if ("volRemove" in btn.dataset) draft.volumes.splice(Number(btn.value), 1);
    if ("remove" in btn.dataset) draft.services.splice(Number(btn.value), 1);
    if ("move" in btn.dataset) {
      const from = Number(btn.value), to = from + Number(btn.dataset.move);
      [draft.services[from], draft.services[to]] = [draft.services[to], draft.services[from]];
    }
    render();
  });
  const off = sdk.onLocaleChange(() => { syncDraft(); locale = localeOf(sdk); render(); void refresh(); });
  render();
  void refresh();
  const timer = setInterval(() => { if (current !== "settings") void refresh(); }, 10_000);
  return () => { off(); clearInterval(timer); dialog?.close(); root.remove(); removeStyle(); };
}
