import { bytes, esc, percent, scalar, status, tone, uptime } from "./format.js";
import { connectCharts, performanceView, ringGauge, sparkline } from "./charts.js";
import { settingsForm, editService } from "./settings.js";
import { raidBadge, storageOverview, storagePage, tabButton } from "./storage.js";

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
    const label = title(t) + (data?.raidDegraded ? " · " + t("数据 RAID 降级", "Data RAID degraded") : "");
    pill.setAttribute("aria-label", label);
    pill.title = label;
    pill.innerHTML = dot(safeTone(data?.raidDegraded ? "danger" : metrics ? status(metrics, data.alerts) : "neutral")) +
      '<b class="nas-pill-label">' + esc(data?.node || "NAS") + '</b> <span class="nas-pill-prefix">CPU</span> ' + esc(percent(cpu)) +
      ' <span class="nas-pill-extra">MEM ' + esc(percent(mem)) + '</span> <span class="nas-pill-extra">' +
      esc(scalar(temp, "°C")) + "</span>" + (data?.raidDegraded ? ' <strong class="nas-raid-warning">RAID!</strong>' : "");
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
  const { cpu, temperature, network, diskIo } = m;
  const mem = m.memory;
  const { userPct, systemPct, iowaitPct } = cpu.breakdown;
  const arrays = m.arrays.filter(array => array.role === "data");
  const array = arrays.find(row => row.degraded || row.health === "degraded") ?? arrays[0];
  const coreTemps = temperature.sensors.filter(sensor => /^Core \d+/.test(sensor.label));
  const memoryParts = mem ? [
    [t("进程与系统", "Active"), mem.activeUsedBytes],
    [t("缓存", "Cache"), mem.cacheBytes],
    [t("空闲", "Free"), mem.freeBytes],
  ] : [];
  const memoryTitle = memoryParts.map(([label, n]) => label + " " + bytes(n)).join(" · ");
  const memoryBar = mem?.total > 0 ? '<svg class="nas-memory-bar" role="img" aria-label="' + esc(memoryTitle) +
    '" viewBox="0 0 100 5" preserveAspectRatio="none">' + memoryParts.reduce(({ start, shapes }, [, value], i) => {
      const width = 100 * value / mem.total;
      return { start: start + width, shapes: shapes + '<rect class="nas-memory-' + i + '" x="' +
        start + '" y="0" width="' + width + '" height="5"/>' };
    }, { start: 0, shapes: "" }).shapes + '</svg><div class="nas-memory-legend">' +
    memoryParts.map(([label], i) => '<span class="nas-memory-legend-' + i + '">' + esc(label) + "</span>").join("") + "</div>" : "";
  const rates = (rx, tx) => '<span class="nas-rate-read">↓ ' + esc(bytes(rx, true)) +
    '</span><span class="nas-rate-write">↑ ' + esc(bytes(tx, true)) + "</span>";
  const small = value => '<small class="nas-muted">' + esc(value) + "</small>";
  const card = ({ label, value, details, key, second, kind, state, meter, caption, action, valueClass = "" }) =>
    '<article class="lm-card nas-kpi nas-metric-' + kind + (state ? ' is-' + state : "") + '"><header><h2>' +
    esc(label) + "</h2>" + (action ?? "") + '</header><div class="nas-kpi-hero">' + ringGauge(meter) +
    '<div class="nas-kpi-reading"><div class="nas-value ' + valueClass + '">' + value +
    '</div>' + (caption ? small(caption) : "") + '</div></div><div class="nas-kpi-detail">' + details +
    '</div><div class="nas-spark">' + sparkline(samples, key, second) + "</div></article>";
  const iops = diskIo.readIops === null && diskIo.writeIops === null ? null : (diskIo.readIops ?? 0) + (diskIo.writeIops ?? 0);
  return '<div class="lm-grid-4 nas-metrics">' + [
    { label: t("CPU 与负载", "CPU & load"), value: esc(percent(cpu.pct)), meter: cpu.pct,
      caption: t("负载 ", "Load ") + cpu.load.map(v => scalar(v, "", 2)).join(" / "),
      details: small(t("用户 ", "User ") + percent(userPct) + t(" · 系统 ", " · Sys ") + percent(systemPct) +
        " · IOwait " + percent(iowaitPct)),
      key: "cpu_pct", second: "cpu_iowait_pct", kind: "cpu", state: tone(cpu.pct, alerts.cpu) },
    { label: t("内存构成", "Memory composition"), value: esc(percent(mem?.pct)), meter: mem?.pct,
      caption: bytes(mem?.used) + " / " + bytes(mem?.total),
      details: memoryBar +
        small(t("缓存 ", "Cache ") + bytes(mem?.cacheBytes) + " · Swap " + bytes(mem?.swapUsed) + " / " + bytes(mem?.swapTotal)),
      key: "mem_pct", kind: "memory", state: tone(mem?.pct, alerts.memory) },
    { label: t("磁盘 I/O 与 RAID", "Disk I/O & RAID"), value: rates(diskIo.readBytesPerSec, diskIo.writeBytesPerSec),
      valueClass: "nas-io-rates", action: tabButton(t("查看磁盘", "Disks"), "storage"),
      details: small("IOPS " + scalar(iops, "", 1) + " · " +
        t(m.disks.length + " 块物理盘", m.disks.length + " physical drives")) + (array ? raidBadge(t, array) : ""),
      key: "disk_read_bps", second: "disk_write_bps", kind: "disk" },
    { label: t("温度与网络", "Temperature & network"), value: esc(scalar(temperature.primaryC, "°C", 1)),
      details: (coreTemps.length ? '<div class="nas-core-temps">' + coreTemps.slice(0, 8).map(sensor =>
        '<span class="nas-tag">C' + esc(sensor.label.match(/\d+/)?.[0]) + " " + esc(scalar(sensor.celsius, "°")) + "</span>").join("") +
          "</div>" : "") + '<div class="nas-network">' + small(network.interfaces.join(", ")) + rates(network.rxBytesPerSec, network.txBytesPerSec) + "</div>",
      key: "temp_c", kind: "temperature", state: tone(temperature.primaryC, alerts.temperature) },
  ].map(card).join("") + "</div>";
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
    const initial = Array.from(item.name.trim())[0]?.toUpperCase() ?? "";
    return '<a class="lm-card nas-shortcut" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' +
      '<span class="nas-shortcut-icon" aria-hidden="true">' + esc(initial) + '</span><div class="nas-shortcut-info"><strong>' +
      esc(item.name) + '</strong><small>' + dot(online ? "ok" : state?.status === "offline" ? "danger" : "neutral") +
      esc(stateText) + '</small></div><span class="nas-shortcut-arrow" aria-hidden="true">↗</span></a>';
  };
  return '<section class="nas-section"><header class="nas-section-head"><h2>' + t("快捷服务", "Service shortcuts") +
    '</h2><div class="nas-tools">' + button(t("立即探活", "Check now"), "check", checking || !data.shortcuts.length ? "disabled" : "") +
    button(t("+ 添加服务", "+ Add service"), "add") + "</div></header>" +
    (groups.length ? '<div class="lm-segmented" aria-label="' + t("服务分组", "Service groups") + '">' +
      ["", ...groups].map(value => '<button type="button" data-group value="' + esc(value) + '" aria-pressed="' +
        (group === value) + '">' + esc(value || all) + "</button>").join("") + "</div>" : "") +
    (filtered.length ? '<div class="nas-shortcuts">' + filtered.map(link).join("") + "</div>" :
      '<p class="lm-banner">' + t("添加常用服务的地址，在这里打开服务并查看连通状态。", "Add an address to open a service and check whether it is reachable.") + "</p>") +
    "</section>";
}

function hostStrip(t, overview) {
  const m = overview?.metrics;
  const state = m ? m.arrays.some(array => array.role === "data" && (array.degraded || array.health === "degraded")) ?
    "danger" : status(m, overview.alerts) : "neutral";
  const cpu = m?.cpu.model?.replaceAll("(R)", "").replace(/\s+@.*$/, "");
  const cores = m?.cpu.cores;
  const spec = [m?.host?.hostname, cpu && cpu + (cores ? " (" + cores + "C)" : ""),
    m?.host?.kernel && "Linux " + m.host.kernel, m && uptime(m.uptimeSeconds, t)].filter(Boolean);
  return '<header class="lm-page-head nas-host-head"><div><div class="nas-host-title"><h1 class="lm-title">' + title(t) +
    '</h1><span class="nas-badge is-' + state + '">' + dot(state) + esc(overview?.node || "NAS") + "</span></div>" +
    '<p class="lm-subtitle nas-host-spec">' + spec.map(item => "<span>" + esc(item) + "</span>").join("") + "</p></div>" +
    '<div class="nas-host-actions">' + (m ? '<span class="nas-live">' + dot("ok") +
      t("实时 · 10 秒", "Live · 10s") + "</span>" : "") + button(t("立即刷新", "Refresh"), "refresh") + "</div></header>";
}

export function mountPage(container, sdk) {
  const removeStyle = stylesheet();
  const root = document.createElement("section");
  root.className = "lm-page nas-page";
  container.append(root);
  const tabs = ["overview", "storage", "history", "settings"];
  let current = "overview", group = "", trendWindow = "live", locale = localeOf(sdk);
  let overview, history, draft, notifyAvailable = false, feedback, checking = false, saving = false;
  let refreshNumber = 0, dialog;
  const t = (zh, en) => locale === "en" ? en : zh;
  const tTabs = () => [t("总览", "Overview"), t("磁盘与存储", "Disks & storage"),
    t("性能趋势", "Performance"), t("服务与告警", "Services & alerts")];
  const render = () => {
    if (sdk.signal.aborted) return;
    if (dialog?.open) return; // Avoid replacing controls while editing a modal.
    const standby = '<p class="lm-banner">' + t("正在等待 NAS 采样…", "Waiting for NAS metrics…") + "</p>";
    const systemOpen = root.querySelector(".nas-system")?.open;
    const scroll = [...root.querySelectorAll(".nas-table-wrap")].map(table => table.scrollLeft);
    let body;
    switch (current) {
      case "storage": body = overview?.metrics ? storagePage(t, overview.metrics) : standby; break;
      case "history": body = performanceView(t, history, trendWindow, overview?.alerts.temperature ?? 80); break;
      case "settings": body = draft ? settingsForm(t, draft, notifyAvailable, saving) : standby; break;
      default:
        body = overview?.metrics ? metricCards(t, overview) + '<div class="nas-cockpit">' +
          storageOverview(t, { ...overview.metrics, alerts: overview.alerts }) + '<div class="nas-cockpit-side">' +
          '<section class="nas-section"><header class="nas-section-head"><h2>' + t("Loom 插件状态", "Loom plugin status") +
          "</h2></header>" + (overview.summaries.length ? '<div class="nas-summary-grid">' +
          overview.summaries.map(card => summaryCard(t, card)).join("") + "</div>" :
          '<p class="lm-banner">' + t("当前没有插件提供摘要。", "No plugin is providing a summary yet.") + "</p>") + "</section>" +
          shortcuts(t, overview, group, checking) + "</div></div>" : standby;
    }
    root.innerHTML = hostStrip(t, overview) +
      '<div class="lm-tabs" role="tablist" aria-label="' + title(t) + '">' + tTabs().map((label, i) =>
        '<button class="lm-tab" type="button" role="tab" id="nas-' + tabs[i] + '" aria-controls="nas-panel" aria-selected="' + (current === tabs[i]) +
        '" tabindex="' + (current === tabs[i] ? "0" : "-1") + '" data-tab value="' + tabs[i] + '">' + label + "</button>").join("") +
      '</div>' + (feedback ? '<p role="status" class="lm-banner is-' + feedback[0] + '">' + esc(t(...feedback.slice(1))) + "</p>" : "") +
      (overview?.historyFault ? '<p class="lm-banner is-warn">' + t("历史记录暂时无法写入。", "Historical samples could not be saved.") + "</p>" : "") +
      '<div id="nas-panel" role="tabpanel" aria-labelledby="nas-' + current + '">' + body + "</div>";
    if (systemOpen) root.querySelector(".nas-system")?.setAttribute("open", "");
    root.querySelectorAll(".nas-table-wrap").forEach((table, i) => { if (scroll[i]) table.scrollLeft = scroll[i]; });
    if (current === "history") connectCharts(root, t, history, overview?.alerts.temperature ?? 80);
  };
  async function refresh({ settings = false } = {}) {
    const seq = ++refreshNumber, tab = current, selected = trendWindow;
    try {
      const [data, details] = await Promise.all([
        request(sdk, "/overview?locale=" + locale),
        tab === "history" ? request(sdk, "/history?window=" + selected) :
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
    draft.hostName = field("hostName").value;
    draft.volumes = draft.volumes.map((_, i) => ({ label: field("volLabel" + i).value, path: field("volPath" + i).value }));
    draft.interval = Number(field("interval").value);
    for (const key of ["cpu", "memory", "disk", "temperature"]) draft.alerts[key] = Number(field(key).value);
    draft.alerts.enabled = field("alerts").checked;
    draft.alerts.services = field("serviceAlerts").checked;
    draft.alerts.raid = field("raidAlerts").checked;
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
    if (!event.target.matches('[role="tab"]')) return;
    const index = tabs.indexOf(current);
    const next = { ArrowLeft: tabs[(index + tabs.length - 1) % tabs.length], ArrowRight: tabs[(index + 1) % tabs.length],
      Home: tabs[0], End: tabs.at(-1) }[event.key];
    if (next) { event.preventDefault(); void go(next, true); }
  });
  root.addEventListener("click", async event => {
    const btn = event.target.closest("button");
    if (!btn || btn.closest("dialog")) return;
    if ("tab" in btn.dataset) return go(btn.value);
    if ("navigate" in btn.dataset) return sdk.navigate(btn.value);
    if ("refresh" in btn.dataset) return refresh();
    if ("group" in btn.dataset) { group = btn.value; return render(); }
    if ("window" in btn.dataset) { trendWindow = btn.value; history = undefined; render(); return refresh(); }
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
  const timer = setInterval(() => {
    if (current !== "settings" && !root.querySelector(".nas-chart-surface:hover, .nas-chart-surface:focus")) void refresh();
  }, 10_000);
  return () => { off(); clearInterval(timer); dialog?.close(); root.remove(); removeStyle(); };
}
