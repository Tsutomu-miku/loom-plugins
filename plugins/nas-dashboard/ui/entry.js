import {emptyState} from "./generated-styles.js";
import { usePluginStyles, keepTabPanel } from "./generated-styles.js";
import { bytes, esc, percent, scalar, status, tone, uptime } from "./format.js";
import { connectCharts, heroView, performanceView } from "./charts.js";
import { settingsForm, editService } from "./settings.js";
import { cloudPanel, trafficBanner } from "./cloud.js";
import { dot, localRoute, overviewCards, safeTone, serviceCards } from "./services.js";
import { icon, pluginIcon } from "./icons.js";
import { ioBars, meterElements, moveMeters, ring, thermalScale } from "./visuals.js";
import { raidBadge, storageOverview, storagePage } from "./storage.js";

const pagePath = "/p/nas-dashboard";
const request = (sdk, path, method = "GET", body) => sdk.apiFetch(path, { method, body });
const localeOf = sdk => sdk.locale === "en" ? "en" : "zh";
const title = t => t("主机监控", "Host Monitor");
const button = (label, action, opts = "") =>
  '<button type="button" class="lm-btn" data-' + action + " " + opts + ">" + esc(label) + "</button>";

export function mountWidget(container, sdk) {
  usePluginStyles(container, sdk, "nas-dashboard", import.meta.url);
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
      '<b class="nas-pill-label">' + esc(t("主机", "Host")) + '</b> <span class="nas-pill-prefix">CPU</span> ' + esc(percent(cpu)) +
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
  return () => { off(); clearInterval(timer); pill.remove(); };
}

function pairedValues(firstLabel, first, secondLabel, second) {
  const [firstValue, firstUnit] = first.split(" ");
  const [, secondUnit] = second.split(" ");
  // A shared unit only needs to appear once in the compact summary.
  return firstLabel + (firstUnit && firstUnit === secondUnit ? firstValue : first) + " · " +
    secondLabel + second;
}

function metricCards(t, data) {
  const { metrics, samples, alerts } = data;
  const { cpu, memory, temperature, network, diskIo } = metrics;
  const { userPct, systemPct, iowaitPct } = cpu.breakdown;
  const arrays = metrics.arrays.filter(array => array.role === "data");
  const array = arrays.find(row => row.degraded || row.health === "degraded") ?? arrays[0];
  const loads = cpu.load.map(value => scalar(value, "", 2));
  const read = bytes(diskIo.readBytesPerSec, true), write = bytes(diskIo.writeBytesPerSec, true);
  const [readValue, readUnit] = read.split(" ");
  const iops = diskIo.readIops == null && diskIo.writeIops == null ? null : (diskIo.readIops ?? 0) + (diskIo.writeIops ?? 0);
  const asideText = value => '<span class="nas-metric-aside nas-mono">' + esc(value) + '</span>';
  const cpuDetail = t("负载 ", "Load ") + loads.join(" / ") + " · IOwait " + percent(iowaitPct);
  const networkRates = pairedValues("↓", bytes(network.rxBytesPerSec, true), "↑", bytes(network.txBytesPerSec, true));
  const cells = [
    { label: t("CPU 负载", "CPU load"), value: percent(cpu.pct), aside: asideText(t("负载 ", "Load ") + (loads[0] ?? "—")),
      summary: t("用户 ", "User ") + percent(userPct) + t(" · 系统 ", " · System ") + percent(systemPct),
      details: cpuDetail, kind: "cpu", glyph: "cpu", visual: ring(cpu.pct), state: tone(cpu.pct, alerts.cpu) },
    { label: t("内存占用", "Memory use"), value: percent(memory?.pct), aside: asideText(bytes(memory?.total)),
      summary: pairedValues(t("活跃 ", "Active "), bytes(memory?.activeUsedBytes), t("缓存 ", "Cache "), bytes(memory?.cacheBytes)),
      details: "Swap " + bytes(memory?.swapUsed) + " / " + bytes(memory?.swapTotal),
      kind: "memory", glyph: "memory", visual: ring(memory?.pct), state: tone(memory?.pct, alerts.memory) },
    { label: t("磁盘吞吐", "Disk I/O"), value: readValue, unit: readUnit, aside: array ? raidBadge(t, array, true) : "",
      summary: pairedValues(t("读取 ", "Read "), read, t("写入 ", "Write "), write),
      details: "IOPS " + scalar(iops, "", 1) + " · " + t(metrics.disks.length + " 块物理盘", metrics.disks.length + " physical drives"),
      kind: "disk", glyph: "disk", visual: ioBars(samples.map(row => [row.disk_read_bps, row.disk_write_bps])) },
    { label: t("封装温度", "CPU temperature"), value: scalar(temperature.primaryC, "°C", 1), aside: "",
      summary: t("阈值 ", "Alert at ") + scalar(alerts.temperature, "°C"),
      details: networkRates + " · " + temperature.sensors.filter(sensor => /^Core \d+/.test(sensor.label)).map(sensor =>
        "C" + sensor.label.match(/\d+/)?.[0] + " " + scalar(sensor.celsius, "°C")).join(" · "),
      kind: "temperature", glyph: "temp", below: thermalScale(t, temperature.primaryC, alerts.temperature),
      state: tone(temperature.primaryC, alerts.temperature) },
  ];
  return '<div class="nas-metrics">' + cells.map(({ label, aside, value, unit, summary, details, kind, glyph, visual, below, state }) =>
    '<article class="lm-card nas-kpi nas-metric-' + kind + (state ? ' is-' + state : "") + '" title="' +
    esc([summary, details].filter(Boolean).join(" · ")) + '">' + (visual ?? "") +
    '<div class="nas-kpi-body"><header><h2>' + icon(glyph) + esc(label) + '</h2>' + aside +
    '</header><div class="nas-kpi-reading"><div class="nas-value nas-mono">' + esc(value) +
    (unit ? '<small>' + esc(unit) + '</small>' : '') + '</div><p class="nas-metric-summary">' + esc(summary) +
    '</p></div>' + (below ?? "") + '</div></article>').join("") + "</div>";
}

function summaryRow(card) {
  const route = localRoute(card.route);
  const details = [card.subtitle, ...(card.items ?? []).map(item => [item.label, item.detail].filter(Boolean).join(" · "))].filter(Boolean);
  const stats = card.metrics.map(({ label, value, tone: color }) =>
    '<span>' + esc(label) + ' <strong class="is-' + safeTone(color) + '">' + esc(value) + '</strong></span>').join("");
  const content = '<span class="nas-plugin-name">' + pluginIcon(card.pluginId) + dot(safeTone(card.status)) + '<strong>' + esc(card.title) +
    '</strong></span><span class="nas-plugin-stats">' + stats +
    (route ? '<span class="nas-shortcut-arrow">' + icon('open') + '</span>' : '') + '</span>';
  const info = ' class="nas-summary-row" data-summary="' + esc(card.pluginId) + '"' +
    (details.length ? ' title="' + esc(details.join(" · ")) + '"' : '');
  return route ? '<a' + info + ' href="' + esc(route) + '" data-navigate>' + content + '</a>' : '<div' + info + '>' + content + '</div>';
}

function hostStrip(t, overview, navigation) {
  const m = overview?.metrics;
  const state = m ? m.arrays.some(array => array.role === "data" && (array.degraded || array.health === "degraded")) ?
    "danger" : status(m, overview.alerts) : "neutral";
  const cpu = m?.cpu.model?.replaceAll("(R)", "").replace(/\s+@.*$/, "");
  const cores = m?.cpu.cores;
  const spec = [cpu && cpu + (cores ? " (" + cores + "C)" : ""),
    m?.host?.kernel && "Linux " + m.host.kernel, m && uptime(m.uptimeSeconds, t)].filter(Boolean);
  return '<header class="lm-page-head nas-host-head"><div class="nas-host-title"><h1 class="lm-title">' + title(t) +
    '</h1><span class="nas-badge is-' + state + '">' + dot(state) + esc(overview?.node || "NAS") + '</span>' +
    '<p class="nas-host-spec nas-mono">' + esc(spec.join(" · ")) + '</p></div>' +
    '<div class="nas-host-actions">' + navigation + '<button type="button" class="lm-btn" data-refresh>' + icon("refresh") + t("刷新", "Refresh") + '</button>' + "</div></header>";
}

export function mountPage(container, sdk) {
  usePluginStyles(container, sdk, "nas-dashboard", import.meta.url);
  const root = document.createElement("section");
  root.className = "lm-page nas-page";
  container.append(root);
  const tabs = ["overview", "storage", "history", "settings"];
  let current = "overview", group = "", trendWindow = "live", locale = localeOf(sdk);
  let overview, history, draft, proxyApps, notifyAvailable = false, feedback, checking = false, saving = false;
  let refreshNumber = 0, dialog;
  let heroDimension = "compute", heroWindow = "live", heroData, heroLoading = false, heroError = false;
  let heroRequest = 0, heroUpdatedAt = 0, heroWidth = 0;
  const t = (zh, en) => locale === "en" ? en : zh;
  const tTabs = () => [t("总览", "Overview"), t("存储", "Storage"), t("趋势", "Trends"), t("设置", "Settings")];
  let renderedTab;
  const render = () => {
    if (sdk.signal.aborted) return;
    if (dialog?.open) return; // Avoid replacing controls while editing a modal.
    const enter = renderedTab !== undefined && renderedTab !== current;
    const previousPanel = root.querySelector("#nas-panel");
    const previous = enter ? [] : [...root.querySelectorAll(meterElements)];
    renderedTab = current;
    const standby = '<p class="lm-banner nas-standby" role="status">' + t("正在等待主机采样…", "Waiting for host metrics…") +
      '<span class="lm-skeleton" aria-hidden="true"></span></p>';
    const systemOpen = root.querySelector(".nas-system")?.open;
    const scroll = [...root.querySelectorAll(".nas-table-wrap")].map(table => table.scrollLeft);
    let body, hero;
    switch (current) {
      case "storage": body = overview?.metrics ? storagePage(t, overview.metrics) : standby; break;
      case "history": body = performanceView(t, history, trendWindow, overview?.alerts.temperature ?? 80); break;
      case "settings": body = draft ? settingsForm(t, draft, notifyAvailable, saving) : standby; break;
      default: {
        if (!overview?.metrics) { body = standby; break; }
        const { cards, plugins } = overviewCards(overview);
        hero = heroView(t, { overview, selected: heroDimension, window: heroWindow, history: heroData,
          loading: heroLoading, error: heroError, width: Math.max(250, heroWidth - 32) });
        const tools = '<div class="nas-tools">' +
          button(t("探活", "Check"), "check", checking || !overview.shortcuts.length ? "disabled" : "") +
          button(t("+ 添加服务", "+ Add service"), "add") + '</div>';
        body = metricCards(t, overview) + hero.html + cloudPanel(t, overview.cloudTraffic, overview.appLabels) + '<div class="nas-cockpit">' +
          storageOverview(t, { ...overview.metrics, alerts: overview.alerts }) + '<div class="nas-cockpit-side">' +
          serviceCards(t, cards, group, tools) +
          '<section class="lm-card nas-section nas-panel"><header class="nas-section-head"><h2>' +
          icon("boxes") + t("Loom 插件状态", "Loom plugin status") +
          "</h2></header>" + (plugins.length ? '<div class="nas-plugin-list">' +
          plugins.map(summaryRow).join("") + "</div>" :
          emptyState({title:t("当前没有插件提供摘要。","No summaries available."),action:'<button class="lm-btn" data-refresh>'+t("刷新","Refresh")+'</button>'})) +
          "</section></div></div>";
      }
    }
    const focusedTab = root.contains(document.activeElement) && document.activeElement.getAttribute("role") === "tab";
    const heroControl = root.contains(document.activeElement) && document.activeElement.closest("[data-hero-dimension], [data-hero-window]");
    const heroSelector = heroControl ? (heroControl.hasAttribute("data-hero-dimension") ? "hero-dimension" : "hero-window") : "";
    const navigation = '<div class="lm-segmented nas-view-switch" role="tablist" aria-label="' + title(t) + '">' + tTabs().map((label, i) =>
      '<button type="button" role="tab" id="nas-' + tabs[i] + '" aria-controls="nas-panel" aria-selected="' + (current === tabs[i]) +
      '" tabindex="' + (current === tabs[i] ? "0" : "-1") + '" data-tab value="' + tabs[i] + '">' + label + "</button>").join("") + '</div>';
    root.innerHTML = hostStrip(t, overview, navigation) +
      (current === "overview" ? trafficBanner(t, overview?.cloudTraffic) : "") +
      (feedback ? '<p role="status" class="lm-banner is-' + feedback[0] + '">' + esc(t(...feedback.slice(1))) + "</p>" : "") +
      (overview?.historyFault ? '<p class="lm-banner is-warn">' + t("历史记录暂时无法写入。", "Historical samples could not be saved.") + "</p>" : "") +
      '<div id="nas-panel" role="tabpanel" aria-labelledby="nas-' + current + '">' + body + "</div>";
    keepTabPanel(previousPanel, root.querySelector("#nas-panel"), enter);
    moveMeters(previous, [...root.querySelectorAll(meterElements)]);
    if (focusedTab) root.querySelector("#nas-" + current)?.focus();
    if (heroControl) root.querySelector('[data-' + heroSelector + '="' + CSS.escape(heroControl.getAttribute("data-" + heroSelector)) + '"]')?.focus({ preventScroll: true });
    if (systemOpen) root.querySelector(".nas-system")?.setAttribute("open", "");
    root.querySelectorAll(".nas-table-wrap").forEach((table, i) => { if (scroll[i]) table.scrollLeft = scroll[i]; });
    if (current === "history") connectCharts(root, t, history, overview?.alerts.temperature ?? 80);
    hero?.connect(root);
  };
  async function loadHeroHistory(force = false) {
    if (current !== "overview" || heroWindow === "live" || heroLoading || (!force && Date.now() - heroUpdatedAt < 60_000)) return;
    const seq = ++heroRequest;
    heroLoading = true;
    heroError = false;
    if (!heroData) render();
    try {
      const history = await request(sdk, "/history?window=" + heroWindow);
      if (sdk.signal.aborted || seq !== heroRequest) return;
      heroData = history;
    } catch {
      if (sdk.signal.aborted || seq !== heroRequest) return;
      heroError = true;
    } finally {
      if (!sdk.signal.aborted && seq === heroRequest) {
        heroLoading = false;
        heroUpdatedAt = Date.now();
        if (current === "overview") render();
      }
    }
  }
  async function refresh({ settings = false, forceHero = false } = {}) {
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
      if (tab === "settings" && details) ({ settings: draft, notifyAvailable, proxyApps } = details);
      if (tab !== "settings" || details) render();
      void loadHeroHistory(forceHero);
    } catch {
      if (seq !== refreshNumber) return;
      feedback = ["error", "暂时无法读取 主机监控。", "The host monitor is temporarily unavailable."];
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
    }, () => { dialog = undefined; render(); }, proxyApps);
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
    const summary = event.target.closest("a[data-navigate]");
    if (summary && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      return sdk.navigate(summary.getAttribute("href"));
    }
    const btn = event.target.closest("button");
    if (!btn || btn.closest("dialog")) return;
    if ("proxyApp" in btn.dataset) {
      try { await sdk.openProxyApp(btn.value); }
      catch { sdk.toast(t("无法打开反代应用，请检查登录状态和新标签页权限。", "Check your Loom session and allow opening a new tab.")); }
      return;
    }
    if ("tab" in btn.dataset) return go(btn.value, btn.getAttribute("role") === "tab");
    if ("refresh" in btn.dataset) return refresh({ forceHero: true });
    if ("heroDimension" in btn.dataset) {
      heroDimension = btn.dataset.heroDimension;
      return render();
    }
    if ("heroWindow" in btn.dataset) {
      if (heroWindow === btn.dataset.heroWindow && !heroError) return;
      heroWindow = btn.dataset.heroWindow;
      heroRequest++;
      heroData = undefined;
      heroLoading = false;
      heroError = false;
      if (heroWindow === "live") return render();
      return loadHeroHistory(true);
    }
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
  const observer = new ResizeObserver(() => {
    const width = root.clientWidth;
    if (width === heroWidth) return;
    heroWidth = width;
    if (current === "overview") render();
  });
  observer.observe(root);
  heroWidth = root.clientWidth;
  const off = sdk.onLocaleChange(() => { syncDraft(); locale = localeOf(sdk); render(); void refresh(); });
  render();
  void refresh();
  const timer = setInterval(() => {
    if (!document.hidden && !dialog?.open && !root.querySelector("details[open]") && !root.contains(document.activeElement) && current !== "settings" && !root.querySelector(".nas-chart-surface:hover, .nas-chart-surface:focus")) void refresh();
  }, 10_000);
  return () => { observer.disconnect(); off(); clearInterval(timer); dialog?.close(); root.remove(); };
}
