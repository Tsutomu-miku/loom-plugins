const replacements = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = value => String(value ?? "").replace(/[&<>"']/g, char => replacements[char]);
export const scalar = (value, suffix = "", digits = 0) =>
  Number.isFinite(value) ? (Math.round(value * 10 ** digits) / 10 ** digits) + suffix : "—";
export const percent = value => scalar(value, "%");
export function bytes(value, rate = false) {
  if (!Number.isFinite(value)) return "—";
  const index = Math.max(0, Math.min(4, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024))));
  const unit = ["B", "KiB", "MiB", "GiB", "TiB"][index];
  return scalar(value / 1024 ** index, " " + unit + (rate ? "/s" : ""), index ? 1 : 0);
}
export function uptime(value, t) {
  if (!Number.isFinite(value)) return "";
  const days = Math.floor(value / 86400), hours = Math.floor(value / 3600) % 24;
  return t("已运行 " + days + " 天 " + hours + " 小时", "Uptime " + days + "d " + hours + "h");
}
export const tone = (value, limit) => !Number.isFinite(value) ? "neutral" :
  value >= limit ? "danger" : value >= limit * 0.85 ? "warn" : "ok";
export function status(metrics, alerts) {
  const states = [tone(metrics.cpu.pct, alerts.cpu), tone(metrics.memory?.pct, alerts.memory),
    tone(metrics.temperature.primaryC, alerts.temperature),
    ...metrics.volumes.map(disk => tone(disk.pct, alerts.disk))];
  return ["danger", "warn", "ok", "neutral"].find(state => states.includes(state));
}

export function chart(rows, key, { second, mini = false, start, end, label, locale, format = scalar } = {}) {
  const keys = second ? [key, second] : [key];
  const values = rows.flatMap(row => keys.map(name => row[name])).filter(Number.isFinite);
  if (!values.length) return "";
  const width = mini ? 240 : 600, height = mini ? 28 : 142, left = mini ? 0 : 68, right = width - (mini ? 0 : 10);
  const top = mini ? 2 : 8, bottom = height - (mini ? 2 : 24);
  const lo = key === "temp_c" ? Math.floor(Math.min(...values) / 5) * 5 : 0;
  const hi = Math.max(lo + 1, key.endsWith("_pct") && !mini ? 100 : Math.max(...values));
  const from = start ?? rows[0].ts, to = Math.max(from + 1, end ?? rows.at(-1).ts);
  const x = ts => left + (right - left) * Math.min(1, Math.max(0, (ts - from) / (to - from)));
  const y = value => bottom - (bottom - top) * (value - lo) / (hi - lo);
  function series(name, i) {
    let path = "", connect = false, count = 0, last;
    for (const row of rows) {
      if (!Number.isFinite(row[name])) { connect = false; continue; }
      const at = x(row.ts).toFixed(1), high = y(row[name]).toFixed(1);
      path += (connect ? " L " : " M ") + at + " " + high;
      last = [at, high]; count++; connect = true;
    }
    const className = i ? "nas-series nas-series-alt" : "nas-series";
    return count === 1 ?
      '<circle class="' + className + '" cx="' + last[0] + '" cy="' + last[1] + '" r="2.4"/>' :
      '<path class="' + className + '" d="' + path.trim() + '" vector-effect="non-scaling-stroke"/>';
  }
  const time = ts => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(ts);
  const grid = mini ? "" : [0, 0.5, 1].map(ratio => {
    const value = lo + (hi - lo) * ratio, position = y(value);
    return '<line class="nas-chart-rule" x1="' + left + '" x2="' + right + '" y1="' + position + '" y2="' + position + '"/>' +
      '<text text-anchor="end" x="' + (left - 8) + '" y="' + (position + 4) + '">' + esc(format(value)) + "</text>";
  }).join("") + [from, (from + to) / 2, to].map((ts, i) =>
    '<text x="' + x(ts) + '" y="' + (height - 4) + '" text-anchor="' + ["start", "middle", "end"][i] +
    '">' + esc(time(ts)) + "</text>").join("");
  return '<svg viewBox="0 0 ' + width + " " + height + '" ' +
    (mini ? 'aria-hidden="true" preserveAspectRatio="none"' : 'role="img" aria-label="' + esc(label) + '"') +
    ">" + grid + keys.map(series).join("") + "</svg>";
}
