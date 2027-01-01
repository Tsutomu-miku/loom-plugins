import type { Translate } from "../../../packages/plugin-ui/workbench";
import type { Metrics, Settings } from "./types";
type Value = number | null | undefined;
export const scalar = (value: Value, suffix = "", digits = 0) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(value * 10 ** digits) / 10 ** digits + suffix
    : "—";
export const percent = (value: Value) => scalar(value, "%", 1);
export function bytes(value: Value, rate = false) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const index = Math.max(0, Math.min(4, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024))));
  const unit = ["B", "KiB", "MiB", "GiB", "TiB"][index];
  return scalar(value / 1024 ** index, " " + unit + (rate ? "/s" : ""), index ? 1 : 0);
}
export function uptime(value: number, t: Translate) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  const days = Math.floor(value / 86400),
    hours = Math.floor(value / 3600) % 24;
  return t("已运行 " + days + " 天 " + hours + " 小时", "Uptime " + days + "d " + hours + "h");
}
export const tone = (value: number | undefined, limit: number) =>
  typeof value !== "number" || !Number.isFinite(value)
    ? "neutral"
    : value >= limit
      ? "danger"
      : value >= limit * 0.85
        ? "warn"
        : "ok";
export function status(metrics: Metrics, alerts: Settings["alerts"]) {
  const states = [
    tone(metrics.cpu.pct, alerts.cpu),
    tone(metrics.memory?.pct, alerts.memory),
    tone(metrics.temperature.primaryC, alerts.temperature),
    ...metrics.volumes.map((disk) => tone(disk.pct, alerts.disk)),
  ];
  return ["danger", "warn", "ok", "neutral"].find((state) => states.includes(state));
}
