import { bytes, esc, percent, scalar } from "./format.js";
import { icon } from "./icons.js";

function bounds(wide) {
  const width = wide ? 1180 : 600;
  return { width, height: 121, left: 68, right: width - 12, top: 11, bottom: 96 };
}
const precision = n => n.toFixed(1);
const line = (left, right, y, css) => '<line x1="' + left + '" x2="' + right + '" y1="' + precision(y) +
  '" y2="' + precision(y) + '" class="' + css + '" vector-effect="non-scaling-stroke"/>';
const timeFormat = (locale, seconds = false) => new Intl.DateTimeFormat(locale, {
  hour12: false, hour: "2-digit", minute: "2-digit", ...(seconds && { second: "2-digit" }),
});

export function chartModel(rows, keys, { start, end, threshold, heroWidth } = {}) {
  const values = rows.flatMap(row => keys.map(key => row[key])).filter(Number.isFinite);
  if (!values.length) return null;
  const isTemp = keys[0] === "temp_c";
  const { width, height, left, right, top, bottom } = heroWidth ?
    { width: heroWidth, height: 185, left: 70, right: heroWidth - 13, top: 12, bottom: 159 } : bounds(isTemp);
  const lo = isTemp ? Math.floor(Math.min(...values, threshold ?? Infinity) / 5) * 5 : 0;
  const limit = keys[0].endsWith("_pct") ? 100 : Math.max(...values, threshold ?? -Infinity);
  const hi = Math.max(lo + (isTemp ? 5 : 1), limit);
  const from = start ?? rows[0].ts, to = Math.max(from + 1, end ?? rows.at(-1).ts);
  const x = ts => left + (right - left) * Math.max(0, Math.min(1, (ts - from) / (to - from)));
  const y = value => bottom - (bottom - top) * (value - lo) / (hi - lo);
  return { width, height, left, right, top, bottom, from, to, lo, hi, x, y };
}

function smoothPath(points) {
  let [x, y] = points[0];
  let path = "M " + precision(x) + " " + precision(y);
  for (const [nextX, nextY] of points.slice(1)) {
    const middle = precision((x + nextX) / 2);
    // Keep the curve between adjacent measurements, including sharp peaks.
    path += " C " + middle + " " + precision(y) + " " + middle + " " + precision(nextY) +
      " " + precision(nextX) + " " + precision(nextY);
    [x, y] = [nextX, nextY];
  }
  return path;
}

function plot(rows, keys, geometry, id, smooth = false) {
  const { x, y, top, bottom } = geometry;
  const define = '<defs><linearGradient id="' + id + '" x1="0" x2="0" y1="' + top + '" y2="' + bottom +
    '" gradientUnits="userSpaceOnUse"><stop class="nas-area-start" offset="0"/><stop class="nas-area-end" offset="1"/></linearGradient></defs>';
  return define + keys.map((key, index) => {
    const css = "nas-series" + (index ? " nas-series-alt" : "");
    const segments = [];
    let points = [];
    for (const row of rows) {
      if (Number.isFinite(row[key])) points.push([x(row.ts), y(row[key])]);
      else if (points.length) { segments.push(points); points = []; }
    }
    if (points.length) segments.push(points);
    return segments.map(segment => {
      const [first] = segment, last = segment.at(-1);
      if (segment.length === 1) return '<circle class="' + css + '" cx="' + precision(first[0]) +
        '" cy="' + precision(first[1]) + '" r="2.3"/>';
      const path = smooth ? smoothPath(segment) : "M " + segment.map(point => point.map(precision).join(" ")).join(" L ");
      return (!index ? '<path class="nas-area" fill="url(#' + id + ')" d="' + path +
        " L " + precision(last[0]) + " " + bottom + " L " + precision(first[0]) + " " + bottom + ' Z"/>' : "") +
        '<path class="' + css + '" d="' + path + '" vector-effect="non-scaling-stroke"/>';
    }).join("");
  }).join("");
}

function seriesFor(t, threshold) {
  const rate = value => bytes(value, true);
  return [
    { tone: "cpu", title: t("CPU 使用率", "CPU utilization"), labels: [t("CPU 总量", "Total CPU"), "IOwait"],
      keys: ["cpu_pct", "cpu_iowait_pct"], format: percent },
    { tone: "memory", title: t("内存占用", "Memory usage"), labels: [t("已用内存", "Used memory")], keys: ["mem_pct"], format: percent },
    { tone: "disk", title: t("磁盘读写吞吐", "Disk throughput"), labels: [t("读取", "Read"), t("写入", "Write")],
      keys: ["disk_read_bps", "disk_write_bps"], format: rate },
    { tone: "network", title: t("网络吞吐", "Network throughput"), labels: ["↓ RX", "↑ TX"],
      keys: ["rx_bps", "tx_bps"], format: rate },
    { tone: "temperature", title: t("CPU 封装温度", "CPU package temperature"), labels: [t("温度", "Temperature"), t("告警阈值", "Alert threshold")],
      keys: ["temp_c"], format: value => scalar(value, "°C", 1), threshold },
  ];
}

export function performanceView(t, data, window, threshold) {
  const windows = [["live", t("实时 10 分钟", "Live 10 min")], ["1h", t("1 小时", "1h")],
    ["6h", t("6 小时", "6h")], ["24h", t("24 小时", "24h")]];
  const desc = data ? t(data.count + " 个采样 · 自动刷新", data.count + " samples · Auto refresh") :
    t("正在加载趋势…", "Loading trends…");
  const series = seriesFor(t, threshold);
  return '<section class="nas-section"><header class="nas-section-head"><div class="lm-segmented" aria-label="' +
    t("时间范围", "Time range") + '">' + windows.map(([value, label]) => '<button data-window value="' + value +
    '" type="button" aria-pressed="' + (value === window) + '">' + label + "</button>").join("") +
    '</div><small class="nas-muted">' + desc + '</small></header><div class="lm-grid-2 nas-history">' +
    series.map((config, index) => chartCard(t, data, window, config, index)).join("") + "</div></section>";
}

function chartCard(t, data, window, config, index) {
  const { title, labels, keys, format, threshold } = config;
  const field = (label, name) => "<div><dt>" + label + "</dt><dd>" +
    esc(keys.map(key => format(data?.stats[key]?.[name])).join(" / ")) + "</dd></div>";
  const legend = '<div class="nas-chart-legend">' + labels.map((label, i) =>
    '<span class="' + (i === 0 ? "nas-primary-legend" : threshold != null ? "nas-threshold-legend" : "nas-alt-legend") +
    '">' + esc(label) + "</span>").join("") + "</div>";
  const rows = data?.points ?? [];
  const geometry = chartModel(rows, keys, {
    start: rows[0]?.ts ?? data?.since, end: data?.until, threshold,
  });
  const surface = geometry ? chartSurface(t, rows, window, config, geometry) :
    '<div class="nas-chart-empty">' + t("等待采样数据", "Waiting for samples") + "</div>";
  return '<article class="lm-card nas-chart-card nas-metric-' + config.tone + '" data-chart="' + index + '"><header class="lm-card-head"><h2>' +
    esc(title) + "</h2>" + legend + '</header><dl class="nas-chart-stats" aria-label="' + esc(title) + '">' +
    field(t("当前", "Latest"), "current") + field(t("平均", "Average"), "avg") + field(t("峰值", "Peak"), "max") +
    "</dl>" + surface + "</article>";
}

function chartSurface(t, rows, window, config, geometry, hero = false) {
  const { title, keys, format, threshold } = config;
  const { width, height, left, right, top, bottom, lo, hi, from, to, x, y } = geometry;
  const time = timeFormat(t("zh-CN", "en"), window === "live");
  const grid = [lo, (lo + hi) / 2, hi].map(value => {
    const py = y(value);
    return line(left, right, py, "nas-chart-rule") +
      '<text text-anchor="end" x="' + (left - 8) + '" y="' + precision(py + 4) + '">' + esc(format(value)) + "</text>";
  }).join("") + [from, (from + to) / 2, to].map((ts, i) =>
    '<text x="' + precision(x(ts)) + '" y="' + (height - 4) + '" text-anchor="' + ["start", "middle", "end"][i] +
    '">' + esc(time.format(ts)) + "</text>").join("");
  const markers = keys.map((_, i) => '<circle r="3.25" class="nas-focus-point' +
    (i ? " nas-focus-alt" : "") + '" data-nas-marker="' + i + '"/>').join("");
  return '<div class="nas-chart-surface" tabindex="0" role="group" aria-label="' + esc(title) +
    '" aria-description="' + t("用方向键查看采样值", "Use arrow keys to inspect samples") + '"><svg viewBox="0 0 ' +
    width + " " + height + '" aria-hidden="true">' + grid +
    plot(rows, keys, geometry, (hero ? "nas-hero-" : "nas-plot-") + keys[0], hero) +
    (hero ? latestMarkers(rows, keys, geometry) : "") +
    (Number.isFinite(threshold) ? line(left, right, y(threshold), "nas-chart-threshold") : "") +
    '<g class="nas-chart-focus" data-nas-focus hidden><line class="nas-crosshair" y1="' + top + '" y2="' + bottom +
    '" vector-effect="non-scaling-stroke"/>' + markers + '</g></svg><div class="nas-tooltip" role="status" hidden></div></div>';
}

function latestMarkers(rows, keys, geometry) {
  return keys.map((key, index) => {
    const row = rows.findLast(point => Number.isFinite(point[key]));
    if (!row) return "";
    return '<circle class="nas-focus-point nas-latest-point' + (index ? " nas-focus-alt" : "") + '" cx="' +
      precision(geometry.x(row.ts)) + '" cy="' + precision(geometry.y(row[key])) + '" r="3"/>';
  }).join("");
}

function connectSurface(surface, t, rows, config, geometry) {
  const { keys, labels, format } = config;
  const time = timeFormat(t("zh-CN", "en"), true);
  const valid = rows.filter(row => keys.some(key => Number.isFinite(row[key])));
  const svg = surface.querySelector("svg"), focus = svg.querySelector("[data-nas-focus]");
  const tooltip = surface.querySelector(".nas-tooltip"), crosshair = focus.querySelector("line");
  const markers = [...focus.querySelectorAll("[data-nas-marker]")];
  let index;
  function hide() { focus.setAttribute("hidden", ""); tooltip.hidden = true; }
  function show(i) {
    if (i === index && !tooltip.hidden) return;
    index = i;
    const row = valid[i], px = precision(geometry.x(row.ts));
    crosshair.setAttribute("x1", px);
    crosshair.setAttribute("x2", px);
    keys.forEach((key, series) => {
      const marker = markers[series];
      marker.toggleAttribute("hidden", !Number.isFinite(row[key]));
      if (!Number.isFinite(row[key])) return;
      marker.setAttribute("cx", px);
      marker.setAttribute("cy", precision(geometry.y(row[key])));
    });
    focus.removeAttribute("hidden");
    tooltip.textContent = time.format(row.ts) + " · " + keys.map((key, i) => labels[i] + " " + format(row[key])).join(" · ");
    tooltip.hidden = false;
  }
  function pointAt(event) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const { x } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const nearest = valid.reduce((best, row, i) =>
      Math.abs(geometry.x(row.ts) - x) < Math.abs(geometry.x(valid[best].ts) - x) ? i : best, 0);
    show(nearest);
  }
  surface.addEventListener("pointermove", pointAt);
  surface.addEventListener("pointerdown", pointAt);
  surface.addEventListener("pointerleave", event => {
    if (event.pointerType !== "touch") hide();
  });
  surface.addEventListener("blur", hide);
  surface.addEventListener("keydown", event => {
    if (event.key === "Escape") return hide();
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const at = index ?? valid.length - 1;
    const next = { ArrowLeft: Math.max(0, at - 1), ArrowRight: Math.min(valid.length - 1, at + 1),
      Home: 0, End: valid.length - 1 }[event.key];
    show(next);
  });
}

export function connectCharts(root, t, data, threshold) {
  if (!data?.points.length) return;
  const series = seriesFor(t, threshold), rows = data.points;
  for (const card of root.querySelectorAll("[data-chart]")) {
    const config = series[Number(card.dataset.chart)];
    const surface = card.querySelector(".nas-chart-surface");
    if (!surface) continue;
    const geometry = chartModel(rows, config.keys, { start: rows[0].ts, end: data.until, threshold: config.threshold });
    connectSurface(surface, t, rows, config, geometry);
  }
}

function heroSeries(t, threshold) {
  const [, , disk, network, temperature] = seriesFor(t, threshold);
  return {
    compute: { tone: "cpu", icon: "cpu", title: t("CPU 与内存", "CPU & memory"),
      labels: ["CPU", t("内存", "Memory")], keys: ["cpu_pct", "mem_pct"], format: percent },
    disk: { ...disk, icon: "disk", title: t("磁盘 I/O", "Disk I/O") },
    network: { ...network, icon: "network", title: t("网络流量", "Network") },
    temperature: { ...temperature, icon: "temp", title: t("温度", "Temperature") },
  };
}

export function heroView(t, { overview, selected = "compute", window = "live", history, loading, error, width = 600 }) {
  const dimensions = heroSeries(t, overview.alerts.temperature);
  const config = Object.hasOwn(dimensions, selected) ? dimensions[selected] : dimensions.compute;
  const { keys, format, threshold } = config;
  const latest = overview.samples.at(-1)?.ts ?? overview.metrics.ts;
  const data = window === "live" ? { points: overview.samples, since: latest - 600000, until: latest } : history;
  const rows = data?.points ?? [];
  const geometry = chartModel(rows, keys, { start: data?.since, end: data?.until, threshold, heroWidth: width });
  const button = (attr, key, label, selected) => '<button type="button" data-' + attr + '="' + key +
    '" aria-pressed="' + (key === selected) + '">' + label + '</button>';
  const legend = '<div class="nas-chart-legend">' + config.labels.map((name, i) =>
    '<span class="' + (i ? (threshold != null ? "nas-threshold-legend" : "nas-alt-legend") : "nas-primary-legend") +
    '">' + esc(name) + "</span>").join("") + '</div>';
  const sampleStatus = error ? t("暂时无法读取历史采样", "History unavailable") :
    loading ? t("正在加载历史采样…", "Loading history…") :
      window === "live" ? t(rows.length + " 个实时采样 · 每 10 秒更新", rows.length + " live samples · Updates every 10s") :
        t(rows.length + " 个历史采样", rows.length + " historical samples");
  const stats = keys.map(key => {
    if (data?.stats?.[key]) return data.stats[key];
    const values = rows.map(row => row[key]).filter(Number.isFinite);
    return values.length ? {
      current: values.at(-1), avg: values.reduce((sum, value) => sum + value, 0) / values.length, max: Math.max(...values),
    } : {};
  });
  const field = (label, fieldKey) => '<div><dt>' + label + '</dt><dd>' +
    esc(stats.map(entry => format(entry[fieldKey])).join(" / ")) + '</dd></div>';
  const content = geometry ? chartSurface(t, rows, window, config, geometry, true) :
    '<div class="nas-chart-empty" role="status">' + esc(loading || error ? sampleStatus : t("等待采样数据", "Waiting for samples")) + "</div>";
  return {
    html: '<section class="lm-card nas-panel nas-hero nas-metric-' + config.tone + '"><header class="nas-hero-header">' +
      '<div class="nas-hero-title"><h2>' + icon("trend") + t("实时趋势", "Live trends") + '</h2>' + legend + '</div>' +
      '<div class="nas-hero-controls"><div class="lm-segmented" role="group" aria-label="' + t("指标切换", "Metric") + '">' +
      Object.entries(dimensions).map(([key, item]) => button("hero-dimension", key, icon(item.icon) + esc(item.title), selected)).join("") +
      '</div><div class="lm-segmented" role="group" aria-label="' + t("时间范围", "Time range") + '">' +
      [["live", "10m"], ["1h", "1h"], ["6h", "6h"]].map(([key, label]) => button("hero-window", key, label, window)).join("") +
      '</div></div></header>' + content + '<footer class="nas-hero-footer"><dl>' +
      field(t("当前", "Latest"), "current") + field(t("平均", "Average"), "avg") + field(t("峰值", "Peak"), "max") +
      '</dl><small>' + esc(sampleStatus) + '</small></footer></section>',
    connect(root) {
      const surface = root.querySelector(".nas-hero .nas-chart-surface");
      if (surface && geometry) connectSurface(surface, t, rows, config, geometry);
    },
  };
}
