const gb = 1_000_000_000;
export const formatGb = bytes => (bytes / gb).toFixed(2) + " GB";
export function appLabel(key, apps, locale = "zh") {
  if (key === "loom:web") return locale === "en" ? "Loom console" : "Loom 控制台";
  if (key === "loom:terminal") return locale === "en" ? "Loom terminal" : "Loom 终端";
  const slug = key.replace(/^proxy:/, "");
  return apps.find(app => app.slug === slug)?.name ?? slug;
}

export function alerts(traffic, apps) {
  const { settings, period, usedPct, usedBytes, quotaBytes, today } = traffic;
  const rows = [];
  if (usedPct !== null) {
    for (const [key, threshold, title, level] of [
      ["warning", settings.warnPct, "公网流量预警", "warn"],
      ["critical", settings.criticalPct, "公网流量高危提醒", "error"],
      ["quota", 100, "公网流量已到套餐上限", "error"],
    ]) {
      if (usedPct < threshold) continue;
      rows.push({
        id: "month:" + period.id + ":" + key, title, level,
        body: formatGb(usedBytes) + " / " + formatGb(quotaBytes) + "（" + usedPct.toFixed(1) + "%）。" +
          (key === "quota" ? (traffic.blocked ? "公网反代已熔断。" : "公网反代自动熔断已关闭。") : ""),
      });
    }
  }
  if (settings.dailySpikeGb > 0 && today.bytes > settings.dailySpikeGb * gb) {
    const names = today.apps.slice(0, 3).map(app => appLabel(app.appKey, apps) + " " + formatGb(app.bytes));
    rows.push({ id: "day:" + today.date, title: "公网流量单日异常增长", level: "warn",
      body: today.date + " 已使用 " + formatGb(today.bytes) + (names.length ? "。用量最高：" + names.join("、") : "") });
  }
  return rows;
}

export function notifier(ctx, gateway) {
  let busy = false, disposed = false;
  return {
    async check() {
      const notify = ctx.getService("notify");
      if (disposed || busy || !notify || !gateway) return;
      busy = true;
      try {
        const report = gateway.traffic(), { period, today } = report;
        const current = (ctx.kv.get("traffic-alerts") ?? []).filter(key =>
          key.startsWith("month:" + period.id + ":") || key === "day:" + today.date);
        for (const { id, title, body, level } of alerts(report, gateway.list())) {
          if (disposed || current.includes(id)) continue;
          try {
            await notify.send({ title, body, level, category: "ops", url: "/p/proxy",
              groupKey: "reverse-proxy:traffic", dedupKey: "reverse-proxy:" + id });
            current.push(id);
            if (!disposed) ctx.kv.set("traffic-alerts", current);
          } catch { /* A failed delivery is retried in the next interval. */ }
        }
      } finally { busy = false; }
    },
    close() { disposed = true; },
  };
}
