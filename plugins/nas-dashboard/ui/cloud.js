import { esc } from "./format.js";
import { icon } from "./icons.js";

const gb = bytes => Number.isFinite(bytes) ? (bytes / 1e9).toFixed(2) + " GB" : "—";
const tone = level => level === "critical" || level === "exceeded" ? "danger" : level === "warning" ? "warn" : "ok";
const link = label => '<a class="lm-btn lm-btn-sm" href="/p/proxy" data-navigate>' + esc(label) + '</a>';

export function trafficBanner(t, traffic) {
  if (!traffic || traffic.level === "unconfigured" || traffic.level === "normal") return "";
  const messages = {
    warning: t("本月公网流量已达到预警线。", "Monthly public traffic reached its warning threshold."),
    critical: t("本月公网流量已达到高危线。", "Monthly public traffic reached its critical threshold."),
    exceeded: traffic.blocked ? t("本月套餐已用完，公网反代已熔断。", "Allowance exhausted. Public proxying is paused.") :
      t("本月公网流量已达到套餐上限。", "Monthly public traffic reached its allowance."),
  };
  return '<div class="lm-banner nas-cloud-banner is-' + (tone(traffic.level) === "danger" ? "error" : "warn") +
    '" role="status"><strong>' + messages[traffic.level] + '</strong>' + link(t("查看流量", "View traffic")) + '</div>';
}

export function cloudPanel(t, traffic, labels = {}) {
  if (!traffic) return "";
  const header = '<header class="nas-section-head"><h2>' + icon("network") +
    t("云端流量与配额", "Cloud traffic and allowance") + '</h2>' + link(t("查看明细 / 调整配额", "Details / Edit allowance")) + '</header>';
  const start = '<section class="lm-card nas-panel nas-cloud">' + header;
  if (!traffic.quotaBytes) return start + '<p class="nas-muted">' +
    t("配置腾讯云月度流量套餐以开启配额监控与提醒。", "Set your Tencent Cloud monthly allowance to enable monitoring and alerts.") + '</p></section>';
  const progress = Math.min(100, Math.max(0, traffic.usedPct));
  const apps = traffic.apps.slice(0, 3).map(({ appKey, bytes }) => {
    const name = labels[appKey] ?? (appKey === "loom:web" ? t("Loom 控制台", "Loom console") :
      appKey === "loom:terminal" ? t("Loom 终端", "Loom terminal") : appKey.replace(/^proxy:/, ""));
    return '<span class="nas-cloud-chip">' + esc(name) + ' <strong>' + gb(bytes) + '</strong></span>';
  }).join("");
  return start + '<div class="nas-cloud-usage"><strong class="nas-mono">' + gb(traffic.usedBytes) +
    '</strong><span> / ' + gb(traffic.quotaBytes) + '</span><strong>' + esc(traffic.usedPct.toFixed(1)) + '%</strong></div>' +
    '<progress class="nas-cloud-progress is-' + tone(traffic.level) + '" max="100" value="' + progress + '" aria-label="' +
    t("公网流量占比", "Public traffic usage") + '"></progress><div class="nas-cloud-foot"><span>' +
    t("剩余", "Remaining") + ' ' + gb(traffic.remainingBytes) + ' · ' +
    t(traffic.period.daysRemaining + " 天后重置", "Resets in " + traffic.period.daysRemaining + " days") + ' · ' +
    t("预计周期用量", "Projected cycle usage") + ' ' + gb(traffic.projectedBytes) + '</span><div>' + apps +
    '</div></div></section>';
}
