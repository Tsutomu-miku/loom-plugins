import { esc } from "./format.js";
import { icon } from "./icons.js";
import { serviceIcon } from "./service-icons.js";

const connectorGroup = "connectors";
const titleKey = title => String(title ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export const localRoute = value => /^\/(?!\/)[a-z0-9_./-]*$/i.test(value ?? "") ? value : "";
export const dot = state => '<span aria-hidden="true" class="nas-dot is-' + state + '"></span>';
const tones = new Set(["ok", "warn", "danger", "info", "neutral"]);
export const safeTone = value => tones.has(value) ? value : "neutral";
const states = new Map([
  ["ok", ["在线", "Online"]], ["danger", ["离线", "Offline"]], ["warn", ["异常", "Warning"]],
  ["disabled", ["探活已关闭", "Checks disabled"]], ["pending", ["待探活", "First check pending"]],
]);

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function overviewCards(overview) {
  const cards = [], connectors = new Map(), claimed = new Set();
  const services = overview.summaries.filter(row => row.pluginId === connectorGroup);
  const plugins = overview.summaries.filter(row => row.pluginId !== connectorGroup);
  for (const row of services) {
    const key = titleKey(row.title);
    connectors.set(key, [...(connectors.get(key) ?? []), row]);
  }
  const probes = new Map(overview.services.services.map(result => [result.id, result]));
  for (const bookmark of overview.shortcuts) {
    const matches = connectors.get(titleKey(bookmark.name));
    const summary = matches?.length === 1 && !claimed.has(matches[0]) ? matches[0] : undefined;
    if (summary) claimed.add(summary);
    cards.push({ ...bookmark, accessScope: overview.accessScope, summary, probe: probes.get(bookmark.id), url: httpUrl(bookmark.url) });
  }
  for (const summary of services) {
    if (!claimed.has(summary)) {
      cards.push({ name: summary.title, connector: true, summary });
    }
  }
  return { cards, plugins };
}

function card(t, item) {
  const { summary, probe, name, group, url } = item;
  const isPublic = item.accessScope === "public";
  const linked = isPublic && item.proxyAvailable && /^[a-z0-9][a-z0-9-]{1,31}$/.test(item.proxySlug ?? "");
  const portUrl = linked && item.proxyPort && httpUrl(item.proxyUrl);
  const proxy = linked
    ? item.proxyPort ? (portUrl?.protocol === "https:" && Number(portUrl.port) === item.proxyPort ? portUrl.href : "")
      : "/proxy/" + item.proxySlug + "/" : "";
  const reachable = !isPublic || Boolean(proxy);
  const scope = isPublic ? (proxy ? t("外网可用", "Public") + (portUrl ? " :" + item.proxyPort : "") : t("仅局域网", "LAN only")) : "";
  const bandwidth = proxy && item.highBandwidth ? t("可能消耗较多云端流量", "May use significant cloud traffic") : "";
  const online = probe?.status === "online";
  const state = summary ? safeTone(summary.status) :
    online ? "ok" : probe?.status === "offline" ? "danger" : "neutral";
  const label = t(...(states.get(state) ?? states.get(summary ? undefined : probe?.status) ?? ["状态未知", "Status unknown"]));
  const meta = group ? group + (url?.port ? " · :" + url.port : "") : url?.host || "";
  const detail = summary?.subtitle ?? meta;
  const latency = Number.isFinite(probe?.latencyMs) ? t("延迟 ", "Latency ") + probe.latencyMs + " ms" : "";
  const tooltip = [name, label, detail, scope, bandwidth, latency].filter(Boolean).join(" · ");
  const visibleStatus = state === "danger" || state === "warn";
  const metrics = summary?.metrics.slice(0, 2) ?? [];
  const rows = metrics.length ? '<dl class="nas-service-metrics">' + metrics.map(({ label, value, tone }) =>
    '<div><dt>' + esc(label) + '</dt><dd class="is-' + safeTone(tone) + '" title="' + esc(value) + '">' +
    esc(value) + "</dd></div>").join("") + "</dl>" :
    detail ? '<small class="nas-service-meta">' + esc(detail) + '</small>' : "";
  const content = '<div class="nas-service-heading">' + serviceIcon({ name, url: url?.hostname, group }) +
    '<strong>' + esc(name) + '</strong><span class="nas-service-state is-' + state + '" aria-label="' + esc(label) +
    '" role="img">' + dot(state) + (visibleStatus ? esc(label) : "") + '</span>' +
    (reachable && (url || proxy || localRoute(summary?.route)) ? '<span class="nas-shortcut-arrow">' + icon("open") + '</span>' : "") +
    '</div>' + rows + (scope ? '<small class="nas-service-scope">' + esc(scope) + (bandwidth ? ' · ' + esc(bandwidth) : "") + '</small>' : "");
  const attrs = ' class="nas-shortcut' + (reachable ? "" : " is-lan-only") + '" title="' + esc(tooltip) + '"';
  if (proxy && item.proxyGated) return '<button type="button"' + attrs + ' data-proxy-app value="' + esc(item.proxySlug) + '">' + content + "</button>";
  if (proxy || (url && reachable)) return '<a' + attrs + ' href="' + esc(proxy || url.href) + '" target="_blank" rel="noopener noreferrer">' + content + "</a>";
  if (!reachable) return '<div' + attrs + ' aria-disabled="true">' + content + '</div>';
  const route = localRoute(summary?.route);
  if (route) return '<a' + attrs + ' href="' + esc(route) + '" data-navigate>' + content + "</a>";
  return "<div" + attrs + ">" + content + "</div>";
}

export function serviceCards(t, cards, group, tools) {
  const groups = [...new Set(cards.flatMap(item => item.connector ? [] : item.group ? [item.group] : []))].sort();
  // A saved bookmark group must not collide with the connector filter.
  const filters = groups.map(value => ({ value: "group:" + value, title: value }));
  if (cards.some(item => item.connector)) filters.push({ value: connectorGroup, title: t("连接器", "Connectors") });
  const selected = filters.length > 1 && filters.some(item => item.value === group) ? group : "";
  const matches = cards.filter(item => !selected || selected === (item.connector ? connectorGroup : "group:" + item.group));
  return '<section class="lm-card nas-section nas-panel"><header class="nas-section-head"><h2>' +
    icon("link") + t("快捷服务", "Service shortcuts") + '</h2>' + tools + '</header>' +
    (filters.length > 1 ? '<div class="lm-segmented" aria-label="' + t("服务分组", "Service groups") + '">' +
      [{ value: "", title: t("全部", "All") }, ...filters].map(({ value, title }) =>
        '<button type="button" data-group value="' + esc(value) + '" aria-pressed="' +
        (selected === value) + '">' + esc(title) + "</button>").join("") + "</div>" : "") +
    (matches.length ? '<div class="nas-shortcuts">' + matches.map(item => card(t, item)).join("") + "</div>" :
      '<p class="lm-banner">' + t("添加常用服务或在连接器中开启「展示在看板」。",
        "Add a shortcut or enable Show in Dashboard on a connector.") + "</p>") +
    "</section>";
}
