import { DatabaseSync } from "node:sqlite";

export const metricKeys = ["cpu_pct", "mem_pct", "disk_pct", "temp_c", "load_1m", "rx_bps", "tx_bps"];
const minute = 60_000;
const day = 1440 * minute;

export function openHistory(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS samples (ts INTEGER PRIMARY KEY, ${metricKeys.map(key => key + " REAL").join(", ")}) STRICT;`);
  const write = db.prepare("INSERT OR IGNORE INTO samples VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const trim = db.prepare("DELETE FROM samples WHERE ts <= ?");
  const select = db.prepare("SELECT * FROM samples WHERE ts > ? AND ts <= ? ORDER BY ts");
  return {
    save(point) {
      const bucket = Math.floor(point.ts / minute) * minute;
      write.run(bucket, ...metricKeys.map(key => point[key] ?? null));
      trim.run(bucket - day);
    },
    read(hours, now = Date.now()) {
      const points = select.all(now - hours * 60 * minute, now);
      const stats = Object.fromEntries(metricKeys.map(key => {
        const values = points.filter(row => Number.isFinite(row[key]));
        if (!values.length) return [key, null];
        const max = values.reduce((peak, row) => row[key] > peak[key] ? row : peak);
        return [key, {
          min: Math.min(...values.map(row => row[key])), max: max[key], peakAt: max.ts,
          avg: values.reduce((sum, row) => sum + row[key], 0) / values.length,
          current: values.at(-1)[key],
        }];
      }));
      return {
        hours, count: points.length, since: now - hours * 60 * minute, until: now,
        stats, points: points.length > 360
          ? points.filter((_, index) => index % Math.ceil(points.length / 359) === 0 || index === points.length - 1)
          : points,
      };
    },
    close: () => db.close(),
  };
}

export function createAlertTracker(delivered = {}, now = Date.now) {
  const streak = new Map();
  const pending = new Set();
  return {
    reset() { streak.clear(); },
    async observe(key, exceeded, send) {
      if (!exceeded) { streak.delete(key); return false; }
      const count = Math.min(2, (streak.get(key) ?? 0) + 1);
      streak.set(key, count);
      if (count < 2 || pending.has(key) || now() - (delivered[key] ?? -Infinity) < 30 * minute) return false;
      pending.add(key);
      try {
        const result = await send();
        if (!result?.ok) return false;
        delivered[key] = now();
        return true;
      } finally { pending.delete(key); }
    },
  };
}
