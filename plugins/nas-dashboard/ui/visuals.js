import { esc, scalar } from "./format.js";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const decimal = value => value.toFixed(1);

export function ring(value) {
  const amount = Number.isFinite(value) ? clamp(value, 0, 100) : 0;
  return '<svg class="nas-ring" viewBox="0 0 48 48" aria-hidden="true">' +
    '<circle class="nas-ring-track" cx="24" cy="24" r="20"/>' +
    '<circle class="nas-ring-value" cx="24" cy="24" r="20" pathLength="100" stroke-dasharray="100 100" ' +
    'stroke-dashoffset="' + decimal(100 - amount) + '" transform="rotate(-90 24 24)"/></svg>';
}

export const meterElements = ".nas-ring-value, .lm-progress-bar";

export function moveMeters(previous, next, root) {
  for (const bar of next) {
    if (bar.dataset.meterFill !== undefined) bar.style.width = bar.dataset.meterFill + "%";
  }
  if (!previous.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const css = getComputedStyle(root);
  const duration = parseFloat(css.getPropertyValue("--dur-slow"));
  const easing = css.getPropertyValue("--ease-out").trim();
  if (!(duration > 0) || !easing) return;
  for (const [index, element] of next.entries()) {
    const prior = previous[index];
    const ring = element.matches(".nas-ring-value");
    if (!prior || prior.tagName !== element.tagName) continue;
    const property = ring ? "strokeDashoffset" : "width";
    const values = ring ? [prior.getAttribute("stroke-dashoffset"), element.getAttribute("stroke-dashoffset")]
      .map(value => value + "px") : [prior.style.width, element.style.width];
    if (values[0] !== values[1])
      element.animate(values.map(value => ({ [property]: value })), { duration, easing });
  }
}

export function ioBars(samples, maximum) {
  const values = samples.slice(-5);
  const peak = Math.max(1, maximum ?? 0, ...values.flat().filter(Number.isFinite));
  const spacing = 46 / Math.max(1, values.length);
  return '<svg class="nas-io-bars" viewBox="0 0 46 38" aria-hidden="true" preserveAspectRatio="none">' +
    '<path d="M0 36h46" class="nas-io-axis"/>' + values.map(([read, write], i) =>
      [read, write].map((value, index) => {
        if (!Number.isFinite(value)) return "";
        const height = Math.max(1, Math.min(32, 32 * value / peak));
        return '<rect class="nas-io-' + (index ? "write" : "read") + '" x="' +
          decimal((i + .12 + .38 * index) * spacing) + '" y="' + decimal(36 - height) +
          '" width="' + decimal(spacing * .29) + '" height="' + decimal(height) + '" rx="1"/>';
      }).join("")).join("") + "</svg>";
}

export function thermalScale(t, value, threshold) {
  const known = [value, threshold].filter(Number.isFinite);
  const min = Math.min(20, Math.floor(Math.min(...known) / 10) * 10);
  const max = Math.max(100, Math.ceil(Math.max(...known) / 10) * 10);
  const x = number => 3 + 194 * clamp((number - min) / (max - min), 0, 1);
  const label = t("封装温度 ", "Package temperature ") + scalar(value, "°C", 1) +
    " · " + t("告警阈值 ", "Alert threshold ") + scalar(threshold, "°C");
  return '<div class="nas-thermal" title="' + esc(label) + '"><svg viewBox="0 0 200 15" preserveAspectRatio="none" aria-hidden="true">' +
    '<defs><linearGradient id="nas-thermal-gradient"><stop class="nas-thermal-cool" offset="0"/><stop class="nas-thermal-normal" offset=".48"/>' +
    '<stop class="nas-thermal-warn" offset=".75"/><stop class="nas-thermal-danger" offset="1"/></linearGradient></defs>' +
    '<rect x="3" y="5" width="194" height="5" rx="2" fill="url(#nas-thermal-gradient)"/>' +
    (Number.isFinite(threshold) ? '<path class="nas-thermal-limit" d="M' + decimal(x(threshold)) + ' 1v13"/>' : "") +
    (Number.isFinite(value) ? '<rect class="nas-thermal-marker" x="' + decimal(x(value) - 1.5) + '" y="1" width="3" height="13" rx="1.5"/>' : "") +
    '</svg><div class="nas-thermal-ticks">' + [min, (min + max) / 2, max].map(tick => '<span>' + tick + '°</span>').join("") + "</div></div>";
}
