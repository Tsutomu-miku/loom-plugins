import { useId, useRef, useEffect, useState, Fragment } from "react";
import { TrendingUp } from "lucide-react";
import { Card } from "@loom/plugin-ui";
import type { Translate } from "../../../packages/plugin-ui/workbench";
import { bytes, percent, scalar } from "./format";
import type { Sample, History, Overview } from "./types";
type Series = {
  tone: string;
  title: string;
  labels: string[];
  keys: string[];
  threshold?: number;
  format: (value: number | null | undefined) => string;
};
type Point = [number, number];
function bounds(wide: boolean) {
  const width = wide ? 1180 : 600;
  return { width, height: 121, left: 68, right: width - 12, top: 11, bottom: 96 };
}
const precision = (n: number) => n.toFixed(1);
const timeFormat = (locale: string, seconds = false) =>
  new Intl.DateTimeFormat(locale, {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds && { second: "2-digit" }),
  });

export function chartModel(
  rows: Sample[],
  keys: string[],
  {
    start,
    end,
    threshold,
    heroWidth,
  }: { start?: number; end?: number; threshold?: number; heroWidth?: number } = {},
) {
  const values = rows
    .flatMap((row) => keys.map((key) => row[key]))
    .filter((v): v is number => Number.isFinite(v));
  if (!values.length) return null;
  const isTemp = keys[0] === "temp_c";
  const { width, height, left, right, top, bottom } = heroWidth
    ? { width: heroWidth, height: 185, left: 70, right: heroWidth - 13, top: 12, bottom: 159 }
    : bounds(isTemp);
  const lo = isTemp ? Math.floor(Math.min(...values, threshold ?? Infinity) / 5) * 5 : 0;
  const limit = keys[0].endsWith("_pct") ? 100 : Math.max(...values, threshold ?? -Infinity);
  const hi = Math.max(lo + (isTemp ? 5 : 1), limit);
  const from = start ?? rows[0].ts,
    to = Math.max(from + 1, end ?? rows.at(-1)!.ts);
  const x = (ts: number) => left + (right - left) * Math.max(0, Math.min(1, (ts - from) / (to - from)));
  const y = (value: number) => bottom - ((bottom - top) * (value - lo)) / (hi - lo);
  return { width, height, left, right, top, bottom, from, to, lo, hi, x, y };
}

function smoothPath(points: Point[]) {
  let [x, y] = points[0];
  let path = "M " + precision(x) + " " + precision(y);
  for (const [nextX, nextY] of points.slice(1)) {
    const middle = precision((x + nextX) / 2);
    // Keep the curve between adjacent measurements, including sharp peaks.
    path +=
      " C " +
      middle +
      " " +
      precision(y) +
      " " +
      middle +
      " " +
      precision(nextY) +
      " " +
      precision(nextX) +
      " " +
      precision(nextY);
    [x, y] = [nextX, nextY];
  }
  return path;
}

function seriesFor(t: Translate, threshold: number): Series[] {
  const rate = (value: number | null | undefined) => bytes(value, true);
  return [
    {
      tone: "cpu",
      title: t("CPU 使用率", "CPU utilization"),
      labels: [t("CPU 总量", "Total CPU"), "IOwait"],
      keys: ["cpu_pct", "cpu_iowait_pct"],
      format: percent,
    },
    {
      tone: "memory",
      title: t("内存占用", "Memory usage"),
      labels: [t("已用内存", "Used memory")],
      keys: ["mem_pct"],
      format: percent,
    },
    {
      tone: "disk",
      title: t("磁盘读写吞吐", "Disk throughput"),
      labels: [t("读取", "Read"), t("写入", "Write")],
      keys: ["disk_read_bps", "disk_write_bps"],
      format: rate,
    },
    {
      tone: "network",
      title: t("网络吞吐", "Network throughput"),
      labels: ["RX", "TX"],
      keys: ["rx_bps", "tx_bps"],
      format: rate,
    },
    {
      tone: "temperature",
      title: t("CPU 封装温度", "CPU package temperature"),
      labels: [t("温度", "Temperature"), t("告警阈值", "Alert threshold")],
      keys: ["temp_c"],
      format: (value) => scalar(value, "°C", 1),
      threshold,
    },
  ];
}

function heroSeries(t: Translate, threshold: number): Record<string, Series> {
  const [, , disk, network, temperature] = seriesFor(t, threshold);
  return {
    compute: {
      tone: "cpu",
      title: t("CPU 与内存", "CPU & memory"),
      labels: ["CPU", t("内存", "Memory")],
      keys: ["cpu_pct", "mem_pct"],
      format: percent,
    },
    disk: { ...disk, title: t("磁盘 I/O", "Disk I/O") },
    network: { ...network, title: t("网络流量", "Network") },
    temperature: { ...temperature, title: t("温度", "Temperature") },
  };
}

// Data plots use an SVG viewport sized to the card. All UI icons come from Lucide.
const Plot = "svg";
type ChartProps = { t: Translate; config: Series; data?: History; window: string; hero?: boolean };
function Chart({ t, config: c, data, window, hero }: ChartProps) {
  const id = useId(),
    box = useRef<HTMLDivElement>(null),
    [size, resize] = useState(600),
    [index, inspect] = useState<number>();
  const rows = data?.points ?? [],
    valid = rows.filter((r) => c.keys.some((k) => Number.isFinite(r[k])));
  const g = chartModel(rows, c.keys, {
    start: hero ? data?.since : rows[0]?.ts,
    end: data?.until,
    threshold: c.threshold,
    heroWidth: size,
  });
  const hasPlot = !!g;
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => resize(Math.max(240, e.contentRect.width)));
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [hasPlot]);
  if (!g) return <div className="nas-chart-empty">{t("等待采样数据", "Waiting for samples")}</div>;
  const { left, right, top, bottom, x, y, width, height, lo, hi, from, to } = g;
  const focus = index === undefined ? undefined : valid[Math.min(index, valid.length - 1)];
  const time = timeFormat(t("zh-CN", "en"), window === "live");
  return (
    <div
      ref={box}
      className="nas-chart-surface"
      role="group"
      aria-label={c.title}
      tabIndex={0}
      aria-description={t("用方向键查看采样值", "Use arrow keys to inspect samples")}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect(),
          px = ((e.clientX - rect.left) * width) / rect.width;
        inspect(
          valid.reduce(
            (best, r, i) => (Math.abs(x(r.ts) - px) < Math.abs(x(valid[best].ts) - px) ? i : best),
            0,
          ),
        );
      }}
      onPointerLeave={() => inspect(undefined)}
      onFocus={() => inspect(valid.length - 1)}
      onBlur={() => inspect(undefined)}
      onKeyDown={(e) => {
        const i = index ?? valid.length - 1,
          next: Record<string, number> = {
            ArrowLeft: i - 1,
            ArrowRight: i + 1,
            Home: 0,
            End: valid.length - 1,
          };
        if (e.key === "Escape") inspect(undefined);
        if (Object.hasOwn(next, e.key)) {
          e.preventDefault();
          inspect(Math.max(0, Math.min(valid.length - 1, next[e.key])));
        }
      }}
    >
      <Plot viewBox={"0 0 " + width + " " + height} aria-hidden="true" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop className="nas-area-start" offset="0" />
            <stop className="nas-area-end" offset="1" />
          </linearGradient>
        </defs>
        {[lo, (lo + hi) / 2, hi].map((v) => (
          <Fragment key={v}>
            <line x1={left} x2={right} y1={y(v)} y2={y(v)} className="nas-chart-rule" />
            <text x={left - 8} textAnchor="end" y={y(v) + 4}>
              {c.format(v)}
            </text>
          </Fragment>
        ))}
        {[from, (from + to) / 2, to].map((ts, i) => (
          <text key={i} x={x(ts)} textAnchor={(["start", "middle", "end"] as const)[i]} y={height - 4}>
            {time.format(ts)}
          </text>
        ))}
        {c.keys.map((k, i) => {
          const segments: Point[][] = [];
          let points: Point[] = [];
          for (const r of rows) {
            if (!Number.isFinite(r[k])) {
              points = [];
              continue;
            }
            if (!points.length) segments.push(points);
            points.push([x(r.ts), y(r[k]!)]);
          }
          const css = i ? "nas-series nas-series-alt" : "nas-series",
            last = points.at(-1) ?? segments.at(-1)?.at(-1);
          return (
            <g key={k}>
              {segments.map((seg, j) => {
                const first = seg[0];
                if (seg.length === 1)
                  return <circle key={j} className={css} cx={first[0]} cy={first[1]} r={2.3} />;
                const path = hero
                  ? smoothPath(seg)
                  : "M " + seg.map((p) => p.map(precision).join(" ")).join(" L ");
                return (
                  <Fragment key={j}>
                    {i === 0 && (
                      <path
                        className="nas-area"
                        fill={"url(#" + id + ")"}
                        d={
                          path +
                          " L " +
                          seg.at(-1)![0] +
                          " " +
                          bottom +
                          " L " +
                          first[0] +
                          " " +
                          bottom +
                          " Z"
                        }
                      />
                    )}
                    <path className={css} d={path} vectorEffect="non-scaling-stroke" />
                  </Fragment>
                );
              })}
              {hero && last && (
                <circle
                  className={"nas-focus-point nas-latest-point " + (i ? "nas-focus-alt" : "")}
                  cx={last[0]}
                  cy={last[1]}
                  r={3}
                />
              )}
            </g>
          );
        })}
        {c.threshold != null && (
          <line
            className="nas-chart-threshold"
            x1={left}
            x2={right}
            y1={y(c.threshold)}
            y2={y(c.threshold)}
          />
        )}
        {focus && (
          <g>
            <line className="nas-crosshair" x1={x(focus.ts)} x2={x(focus.ts)} y1={top} y2={bottom} />
            {c.keys.map(
              (k, i) =>
                Number.isFinite(focus[k]) && (
                  <circle
                    className={"nas-focus-point " + (i ? "nas-focus-alt" : "")}
                    key={k}
                    cx={x(focus.ts)}
                    cy={y(focus[k]!)}
                    r={3}
                  />
                ),
            )}
          </g>
        )}
      </Plot>
      {focus && (
        <div role="status" className="nas-tooltip">
          {time.format(focus.ts)} · {c.keys.map((k, i) => c.labels[i] + " " + c.format(focus[k])).join(" · ")}
        </div>
      )}
    </div>
  );
}
function Legend({ c }: { c: Series }) {
  return (
    <div className="nas-chart-legend">
      {c.labels.map((s, i) => (
        <span
          className={!i ? "nas-primary-legend" : c.threshold ? "nas-threshold-legend" : "nas-alt-legend"}
          key={s}
        >
          {s}
        </span>
      ))}
    </div>
  );
}
function Stats({ config: c, data, t }: ChartProps) {
  const stats = c.keys.map((k) => {
    if (data?.stats?.[k]) return data.stats[k];
    const values = data?.points.map((r) => r[k]).filter((v): v is number => Number.isFinite(v)) || [];
    return {
      current: values.at(-1),
      avg: values.reduce((a, b) => a + b, 0) / values.length,
      max: Math.max(...values),
    };
  });
  return (
    <dl className="nas-chart-stats">
      {(["current", "avg", "max"] as const).map((k, i) => (
        <div key={k}>
          <dt>{[t("当前", "Latest"), t("平均", "Average"), t("峰值", "Peak")][i]}</dt>
          <dd>{stats.map((s) => c.format(s[k])).join(" / ")}</dd>
        </div>
      ))}
    </dl>
  );
}
type Range = { t: Translate; window: string; change: (k: string) => void };
export function Trends({
  t,
  data,
  window,
  threshold,
  change,
}: Range & { data?: History; threshold: number }) {
  return (
    <section className="nas-section">
      <header className="nas-section-head">
        <div className="lm-segmented">
          {["live", "1h", "6h", "24h"].map((k) => (
            <button key={k} onClick={() => change(k)} aria-pressed={window === k}>
              {k === "live" ? t("实时 10 分钟", "Live 10 min") : k}
            </button>
          ))}
        </div>
        <small>
          {data?.count} {t("个采样 · 自动刷新", "samples · Auto refresh")}
        </small>
      </header>
      <div className="lm-grid-2 nas-history">
        {seriesFor(t, threshold).map((c) => {
          const props = { config: c, t, window, data };
          return (
            <Card key={c.tone} className={"nas-chart-card nas-metric-" + c.tone}>
              <header className="lm-card-head">
                <h2>{c.title}</h2>
                <Legend c={c} />
              </header>
              <Stats {...props} />
              <Chart key={window} {...props} />
            </Card>
          );
        })}
      </div>
    </section>
  );
}
export function Hero({
  t,
  overview: o,
  history,
  selected = "compute",
  window = "live",
  loading,
  error,
  change,
  select,
}: Partial<Range> & {
  t: Translate;
  overview: Overview;
  history?: History;
  selected?: string;
  loading?: boolean;
  error?: boolean;
  select?: (v: string) => void;
}) {
  const dimensions = heroSeries(t, o.alerts.temperature),
    c = dimensions[selected],
    latest = o.samples.at(-1)?.ts ?? o.metrics.ts;
  const data = window === "live" ? { points: o.samples, since: latest - 600000, until: latest } : history;
  const props = { t, config: c, data, window, hero: true };
  return (
    <Card className={"nas-panel nas-hero nas-metric-" + c.tone}>
      <header className="nas-hero-header">
        <div className="nas-hero-title">
          <h2>
            <TrendingUp />
            {t("实时趋势", "Live trends")}
          </h2>
          <Legend c={c} />
        </div>
        <div className="nas-hero-controls">
          <div className="lm-segmented">
            {Object.entries(dimensions).map(([k, v]) => (
              <button
                key={k}
                data-hero-dimension={k}
                aria-pressed={k === selected}
                onClick={() => select?.(k)}
              >
                {v.title}
              </button>
            ))}
          </div>
          <div className="lm-segmented">
            {["live", "1h", "6h"].map((k) => (
              <button key={k} data-hero-window={k} aria-pressed={k === window} onClick={() => change?.(k)}>
                {k === "live" ? "10m" : k}
              </button>
            ))}
          </div>
        </div>
      </header>
      <Chart key={selected + window} {...props} />
      <footer className="nas-hero-footer">
        <Stats {...props} />
        <small>
          {error
            ? t("历史采样暂不可用", "History unavailable")
            : loading
              ? t("正在加载历史采样", "Loading history")
              : String(data?.points.length ?? 0) + t(" 个采样 · 自动刷新", " samples · Auto refresh")}
        </small>
      </footer>
    </Card>
  );
}
