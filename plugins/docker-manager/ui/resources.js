import { icon } from "./icons.js";

export const stopped = row => ["created", "exited", "dead"].includes(row.state);
export const needsAttention = row => row.healthStatus === "unhealthy" || row.oomKilled ||
  ["dead", "restarting"].includes(row.state) || (row.state === "exited" && Number.isInteger(row.exitCode) && row.exitCode !== 0);
export const mb = value => {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < 1024 ** 2) return (value / 1024).toFixed(0) + " KiB";
  if (value < 1024 ** 3) return (value / 1024 ** 2).toFixed(0) + " MiB";
  return (value / 1024 ** 3).toFixed(1) + " GiB";
};
export const short = id => id?.replace(/^sha256:/, "").slice(0, 10) || "—";
export const percent = value => Number.isFinite(value) ? value.toFixed(1) + "%" : "—";

export function metrics({ t, node, rows, images, prefs, actionable, protectedTarget }) {
  const running = rows.filter(row => row.state === "running").length;
  const stoppedCount = rows.filter(stopped).length;
  const attention = rows.filter(needsAttention).length;
  const bytes = images?.reduce((total, image) => total + (image.sizeBytes ?? 0), 0);
  const open = rows.filter(actionable).length;
  const proxy = !prefs ? "unavailableShort" : !prefs.useProxy ? "direct" :
    prefs.capabilities?.proxyReachable ? "proxyReady" : "proxy_unreachable";
  const data = [
    ["activity", "containers", running + " / " + rows.length, t("running") + " / " + t("total"), running > 0 ? "ok" : ""],
    ["alert", "attention", attention + " / " + stoppedCount, t("attention") + " / " + t("exited"), attention ? "danger" : ""],
    ["layers", "localImages", images?.length ?? "—", images ? mb(bytes) + " · " + t("dangling") + " " + images.filter(image => image.dangling).length : t("loadingShort"), ""],
    ["shield", "maintenance", open + " / " + rows.filter(protectedTarget).length, t(proxy), proxy === "proxy_unreachable" ? "warn" : ""],
  ];
  const strip = node("section", undefined, "dm-kpis");
  strip.setAttribute("aria-label", t("overview"));
  for (const [symbol, label, value, caption, tone] of data) {
    const card = node("article", undefined, "lm-card dm-kpi");
    const heading = node("h2");
    heading.append(icon(symbol), node("span", t(label)));
    const text = node("small", caption, "dm-kpi-caption");
    if (tone) {
      const point = node("i", undefined, "dm-dot is-" + tone);
      point.setAttribute("aria-hidden", "true");
      text.prepend(point);
    }
    card.append(heading, node("strong", String(value), "dm-kpi-value"), text);
    strip.append(card);
  }
  return strip;
}

export function resourcePanel(tab, values, error, { t, node, button, badge, confirm: ask, reload, busy, management }) {
  const root = node("section", undefined, "lm-card dm-resource");
  const head = node("header", undefined, "dm-group-head");
  const title = node("h2");
  title.append(icon(tab === "images" ? "layers" : tab === "volumes" ? "disk" : "network"), node("span", t(tab)));
  head.append(title, button("reload", reload));
  if (tab === "images") {
    const dangling = values?.filter(row => row.dangling && !row.inUse && !row.isPrevTag).length ?? 0;
    head.append(button("prune", () => ask("prune_dangling_images", {}, t("prune"), t("pruneNote")),
      { disabled: busy || !dangling }));
  }
  root.append(head);
  if (!management || error || !values?.length) {
    const state = !management ? "agentUpgrade" : error ? "resourceUnavailable" : values ? "resourceEmpty" : "loadingShort";
    root.append(node("p", t(state), "dm-empty"));
    return root;
  }
  for (const item of values) {
    const row = node("article", undefined, "dm-resource-row");
    const summary = node("div");
    const metadata = node("div", undefined, "dm-line");
    const links = node("div", undefined, "dm-resource-meta");
    const actions = node("div", undefined, "dm-resource-actions");
    let title, detail;
    if (tab === "images") {
      title = item.repoTags.join(" · ") || short(item.id);
      const created = Number.isFinite(item.created) ? new Date(item.created * 1000).toLocaleDateString() : "—";
      detail = short(item.id) + " · " + mb(item.sizeBytes) + " · " + created;
      metadata.append(badge(item.inUse ? "inUse" : item.dangling ? "dangling" : "unused"));
      if (item.isPrevTag) metadata.append(badge("previous"));
      if (!item.inUse && !item.isPrevTag) actions.append(button("delete", () =>
        ask("remove_image", { id: item.id }, title, t("removeImageNote")), { disabled: busy }));
    } else if (tab === "volumes") {
      title = item.name;
      detail = [item.driver, item.mountpoint].filter(Boolean).join(" · ");
      metadata.append(badge(item.inUse ? "inUse" : "unused"));
      for (const name of item.usedBy) links.append(node("span", name, "dm-tag"));
      if (!item.inUse) actions.append(button("delete", () =>
        ask("remove_volume", { name: title }, title, t("removeVolumeNote")), { disabled: busy }));
    } else {
      title = item.name;
      detail = [item.driver, item.scope].filter(Boolean).join(" · ");
      for (const { subnet, gateway } of item.subnets)
        if (subnet) metadata.append(node("span", subnet + (gateway ? " → " + gateway : ""), "dm-tag"));
      for (const endpoint of item.containers) links.append(node("span",
        [endpoint.name, endpoint.ip, endpoint.ip6].filter(Boolean).join(" · "), "dm-tag"));
    }
    summary.append(node("strong", title), node("small", detail, "dm-muted"));
    row.append(summary, metadata, links, actions);
    root.append(row);
  }
  return root;
}
