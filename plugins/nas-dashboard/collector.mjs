import { readFileSync, readdirSync, statfsSync } from "node:fs";
import { join } from "node:path";

const percent = (used, total) => total > 0 ? Math.round(1000 * Math.min(1, Math.max(0, used / total))) / 10 : null;
const temperature = value => Math.round(value / 100) / 10;
const number = value => value?.trim() && Number.isFinite(Number(value)) ? Number(value) : null;

export function parseCpu(text) {
  const values = text.match(/^cpu\s+(.*)$/m)?.[1].trim().split(/\s+/).slice(0, 8).map(Number);
  if (!values || values.length < 4 || !values.every(Number.isFinite)) return null;
  return { total: values.reduce((sum, value) => sum + value, 0), idle: values[3] + (values[4] ?? 0) };
}

export function parseMemory(text) {
  const bytes = Object.fromEntries([...text.matchAll(/^(\w+):\s+(\d+)\s+kB\b/gm)]
    .map(([, key, amount]) => [key, Number(amount) * 1024]));
  if (!bytes.MemTotal) return null;
  const available = Math.min(bytes.MemTotal,
    bytes.MemAvailable ?? (bytes.MemFree ?? 0) + (bytes.Buffers ?? 0) + (bytes.Cached ?? 0));
  const used = bytes.MemTotal - available;
  return { total: bytes.MemTotal, used, available, pct: percent(used, bytes.MemTotal),
    buffers: bytes.Buffers ?? 0, cached: bytes.Cached ?? 0,
    swapTotal: bytes.SwapTotal ?? 0, swapUsed: Math.max(0, (bytes.SwapTotal ?? 0) - (bytes.SwapFree ?? 0)) };
}

export function parseNetwork(text) {
  const stats = new Map();
  for (const line of text.split("\n")) {
    const [name, counters] = line.trim().split(":");
    if (!counters || !name || /^(?:lo$|veth|docker|br-|virbr|cni|flannel)/.test(name)) continue;
    const fields = counters.trim().split(/\s+/);
    if (/^\d+$/.test(fields[0] ?? "") && /^\d+$/.test(fields[8] ?? ""))
      stats.set(name, { rx: Number(fields[0]), tx: Number(fields[8]) });
  }
  return stats;
}

export function createCollector({
  read = path => readFileSync(path, "utf8"), list = readdirSync, disk = statfsSync, now = Date.now,
} = {}) {
  const readText = path => { try { return read(path); } catch { return ""; } };
  const listNames = path => { try { return list(path); } catch { return []; } };
  function readTemperature() {
    const sensors = [];
    const path = "/sys/class/hwmon";
    for (const device of listNames(path).filter(name => /^hwmon\d+$/.test(name))) {
      const dir = join(path, device);
      if (!["coretemp", "k10temp", "zenpower", "cpu_thermal"].includes(readText(join(dir, "name")).trim())) continue;
      for (const name of listNames(dir).filter(name => /^temp\d+_input$/.test(name)).sort()) {
        const value = number(readText(join(dir, name)));
        if (value === null || value < -40000 || value > 150000) continue;
        const label = readText(join(dir, name.replace("_input", "_label"))).trim() || name.replace("_input", "");
        sensors.push({ label, celsius: temperature(value) });
      }
    }
    if (!sensors.length) {
      for (const zone of listNames("/sys/class/thermal").filter(name => /^thermal_zone\d+$/.test(name))) {
        const path = join("/sys/class/thermal", zone);
        const label = readText(join(path, "type")).trim();
        const value = number(readText(join(path, "temp")));
        if (/^(?:cpu[-_]|x86_pkg_temp)/i.test(label) && value !== null && value >= -40000 && value <= 150000)
          sensors.push({ label, celsius: temperature(value) });
      }
    }
    const packages = sensors.filter(row => /^(?:Package|Tdie)/i.test(row.label));
    const primary = packages.length ? packages : sensors;
    return { sensors, primaryC: primary.length ? Math.max(...primary.map(sensor => sensor.celsius)) : null };
  }
  let prev;
  function counters() {
    const ts = now(), cpu = parseCpu(readText("/proc/stat")), net = parseNetwork(readText("/proc/net/dev"));
    return { ts, cpu, net };
  }
  function sample(volumes) {
    const current = counters(), elapsed = (current.ts - (prev?.ts ?? current.ts)) / 1000;
    const cpu = current.cpu, base = prev?.cpu;
    const total = cpu && base ? cpu.total - base.total : 0;
    const cpuPct = total > 0 && cpu.idle >= base.idle ? percent(total - (cpu.idle - base.idle), total) : null;
    const net = { interfaces: [...current.net.keys()], rxBytes: 0, txBytes: 0, rxBytesPerSec: null, txBytesPerSec: null };
    for (const [name, point] of current.net) {
      net.rxBytes += point.rx; net.txBytes += point.tx;
      const before = prev?.net.get(name);
      if (elapsed <= 0 || !before || point.rx < before.rx || point.tx < before.tx) continue;
      net.rxBytesPerSec += (point.rx - before.rx) / elapsed;
      net.txBytesPerSec += (point.tx - before.tx) / elapsed;
    }
    prev = current;
    const info = readText("/proc/cpuinfo");
    const load = readText("/proc/loadavg").trim().split(/\s+/).slice(0, 3).map(number);
    return {
      ts: current.ts, cpu: { pct: cpuPct, model: /^(?:model name|Hardware)\s*:\s*(.+)$/m.exec(info)?.[1]?.trim() ?? null,
        cores: [...info.matchAll(/^processor\s*:/gm)].length || null, load: load.length === 3 ? load : [null, null, null] },
      uptimeSeconds: number(readText("/proc/uptime").split(/\s+/)[0]),
      memory: parseMemory(readText("/proc/meminfo")),
      volumes: volumes.map(volume => {
        try {
          const { bsize, blocks, bfree, bavail } = disk(volume.path);
          const total = bsize * blocks, available = bsize * bavail, used = bsize * (blocks - bfree);
          return { ...volume, total, available, used, pct: percent(used, total) };
        } catch { return { ...volume, pct: null }; }
      }),
      temperature: readTemperature(), network: net,
    };
  }
  return { prime() { prev = counters(); }, sample };
}

export const toPoint = snapshot => ({
  ts: snapshot.ts, cpu_pct: snapshot.cpu.pct, mem_pct: snapshot.memory?.pct ?? null,
  disk_pct: snapshot.volumes[0]?.pct ?? null, temp_c: snapshot.temperature.primaryC,
  load_1m: snapshot.cpu.load[0], rx_bps: snapshot.network.rxBytesPerSec, tx_bps: snapshot.network.txBytesPerSec,
});
