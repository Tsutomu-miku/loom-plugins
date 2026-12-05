import { execFile } from "node:child_process";
import { open, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { safeLog } from "./logs.mjs";

const exec = promisify(execFile);
const diskName = /^(?:sd[a-z]+|nvme\d+n\d+|mmcblk\d+|hd[a-z]+)$/;
const arrayName = /^md\d+$/;
const text = async path => readFile(path, "utf8").catch(() => "");
const entries = async path => readdir(path).catch(() => []);
const metric = value => {
  const number = Number(value.trim());
  return value.trim() && Number.isFinite(number) ? number : null;
};
const temperature = reading => {
  const value = metric(reading);
  return value !== null && value >= -40000 && value <= 150000 ? value / 1000 : null;
};

export function processStat(value) {
  const item = /^(\d+) \((.*)\) (\S) (.*)$/s.exec(value.trim());
  if (!item) return;
  const fields = item[4].split(/\s+/);
  const ticks = Number(fields[10]) + Number(fields[11]), start = Number(fields[18]);
  if (!Number.isFinite(ticks) || !Number.isFinite(start)) return;
  return { pid: Number(item[1]), name: safeLog(item[2], []).replace(/[^a-zA-Z0-9._:/ -]/g, "").slice(0, 32) || "process",
    state: item[3], ticks, start };
}

export function processContainer(cgroup) {
  for (const line of cgroup.split("\n")) {
    const match = /(?:^|\/)(?:docker\/([a-f0-9]{64})|docker-([a-f0-9]{64})\.scope)(?:\/|$)/.exec(line.split(":").slice(2).join(":"));
    if (match) return match[1] ?? match[2];
  }
  return null;
}

export function commandSummary(raw) {
  const [program, ...args] = raw.split("\0");
  if (!program || !/^[a-z0-9_.+-]+$/i.test(basename(program))) return null;
  // Command-line arguments may contain credentials even without a recognizable
  // flag. Keep the program and ordinary option names, never their values.
  const flags = args.flatMap(arg => /^--[a-z][a-z0-9-]{0,24}$/i.test(arg) &&
    !/token|secret|password|passwd|cookie|credential|auth|private|key|login/i.test(arg) ? [arg] : []);
  return safeLog([basename(program), ...flags].join(" "), []).slice(0, 120);
}

async function processMetadata(proc, item) {
  const base = join(proc, String(item.pid));
  const cgroup = await text(join(base, "cgroup"));
  let cmdSummary = null;
  try {
    const file = await open(join(base, "cmdline"), "r");
    try {
      const buffer = Buffer.alloc(2048);
      const { bytesRead } = await file.read(buffer);
      cmdSummary = commandSummary(buffer.toString("utf8", 0, bytesRead));
    } finally { await file.close(); }
  } catch { /* Processes can exit or hide their command line between samples. */ }
  if (processStat(await text(join(base, "stat")))?.start !== item.start)
    return { containerId: null, cmdSummary: null };
  return { containerId: processContainer(cgroup), cmdSummary };
}

async function captureProcesses(proc) {
  const cpu = (await text(join(proc, "stat"))).split("\n", 1)[0].trim().split(/\s+/);
  const ticks = cpu[0] === "cpu" ? cpu.slice(1, 9).reduce((sum, part) => sum + Number(part), 0) : 0;
  const tasks = [];
  for (const entry of await entries(proc)) {
    if (!/^[1-9]\d{0,9}$/.test(entry)) continue;
    const item = processStat(await text(join(proc, entry, "stat")));
    if (item) tasks.push(item);
  }
  return { ticks, tasks };
}

async function topProcesses(proc, wait) {
  const first = await captureProcesses(proc);
  await wait(500);
  const second = await captureProcesses(proc);
  const previous = new Map(first.tasks.map(item => [item.pid, item]));
  const total = second.ticks - first.ticks;
  const ranked = [];
  for (const item of second.tasks) {
    const before = previous.get(item.pid);
    const cpuPct = before?.start === item.start && total > 0
      ? Math.round(Math.max(0, Math.min(100, 100 * (item.ticks - before.ticks) / total)) * 10) / 10 : null;
    const status = await text(join(proc, String(item.pid), "status"));
    const rss = /^VmRSS:\s*(\d+)\s*kB/m.exec(status);
    ranked.push({ pid: item.pid, name: item.name, start: item.start, state: item.state, cpuPct, memBytes: rss ? Number(rss[1]) * 1024 : 0 });
  }
  const cpu = [...ranked].sort((a, b) => (b.cpuPct ?? 0) - (a.cpuPct ?? 0) || b.memBytes - a.memBytes);
  const memory = [...ranked].sort((a, b) => b.memBytes - a.memBytes);
  const top = [...new Map([...cpu.slice(0, 4), ...memory.slice(0, 4), ...cpu].map(item => [item.pid, item])).values()].slice(0, 8);
  return Promise.all(top.map(async ({ start, ...item }) => ({ ...item, ...await processMetadata(proc, { ...item, start }) })));
}

export function raidStatus(mdstat) {
  return mdstat.split(/\n(?=\S)/).flatMap(block => {
    const [name, tail] = block.split(/\s*:\s*/, 2);
    if (!arrayName.test(name)) return [];
    const health = /\[(\d+)\/(\d+)\]\s*\[([U_]+)\]/.exec(tail);
    const progress = /\b(recovery|resync|reshape|check|repair)\s*=\s*(\d+(?:\.\d+)?)%/.exec(tail);
    return [{ name, level: /\b(raid\d+|linear)\b/.exec(tail)?.[1] ?? null,
      status: /\binactive\b/.test(tail) ? "inactive" : health?.[3].includes("_") ? "degraded" : health ? "healthy" : "unknown",
      expected: health ? Number(health[1]) : null, active: health ? Number(health[2]) : null,
      operation: progress?.[1] ?? null, progressPct: progress ? Number(progress[2]) : null }];
  }).slice(0, 12);
}

export function kernelSummary(output) {
  const patterns = [
    [/out of memory/i, "Out of memory"], [/killed process/i, "Process killed by OOM"],
    [/\bI\/O error\b/i, "I/O error"], [/temperature above threshold/i, "Temperature above threshold"],
    [/\bthermal\b.*\b(?:critical|trip|throttl|fault)/i, "Thermal fault"],
  ];
  return output.split(/\r?\n/).map(line => {
    const keyword = patterns.find(([pattern]) => pattern.test(line))?.[1];
    return keyword && { message: keyword, uptimeSeconds: Number(/^\[\s*(\d+(?:\.\d+)?)\]/.exec(line)?.[1]) || null };
  }).filter(Boolean).slice(-10).reverse();
}

async function diskHealth(name, sys, command) {
  const base = join(sys, "block", name, "device", "hwmon");
  let temperatureC = null, smart = null;
  for (const driver of await entries(base)) {
    if (!/^hwmon\d+$/.test(driver)) continue;
    temperatureC = temperature(await text(join(base, driver, "temp1_input")));
    if (temperatureC !== null) break;
  }
  const device = "/dev/" + name;
  if ((await stat(device).catch(() => null))?.isBlockDevice()) {
    const raw = await command("smartctl", ["-j", "-n", "standby", "-H", "-A", device]);
    try {
      const data = JSON.parse(raw);
      if (typeof data.smart_status?.passed === "boolean") smart = data.smart_status.passed ? "passed" : "failed";
      if (temperatureC === null && Number.isFinite(data.temperature?.current)) temperatureC = data.temperature.current;
    } catch { /* SMART is optional. */ }
  }
  return { name, temperatureC, smart };
}

export async function captureHost({ proc = "/proc", sys = "/sys", wait = delay,
  command = async (file, args) => exec(file, args, { timeout: 1500, maxBuffer: 512 * 1024 })
    .then(result => result.stdout).catch(error => error.stdout ?? "") } = {}) {
  const sensors = join(sys, "class", "hwmon");
  const fans = [];
  for (const driver of await entries(sensors)) for (const file of await entries(join(sensors, driver))) {
    if (!/^hwmon\d+$/.test(driver) || !/^fan\d+_input$/.test(file)) continue;
    const rpm = metric(await text(join(sensors, driver, file)));
    if (rpm !== null && rpm >= 0) fans.push({ name: driver + "/" + file.replace("_input", ""), rpm });
  }
  const [top, disks, mdstat, kernel] = await Promise.all([
    topProcesses(proc, wait),
    entries(join(sys, "block")).then(list => Promise.all(list.filter(name => diskName.test(name)).slice(0, 24)
      .map(name => diskHealth(name, sys, command)))),
    text(join(proc, "mdstat")),
    command("dmesg", []),
  ]);
  return { capturedAt: Date.now(), topProcesses: top, disks, fans: fans.length ? fans.slice(0, 16) : null,
    raid: mdstat ? raidStatus(mdstat) : null, kernelAlerts: kernel ? kernelSummary(kernel) : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2];
  if (!path || dirname(path) === ".") throw new Error("A snapshot path is required");
  const stage = path + ".next";
  do {
    const snapshot = await captureHost();
    await writeFile(stage, JSON.stringify(snapshot), { mode: 0o644 });
    await rename(stage, path);
    if (process.argv[3] !== "--watch") break;
    await delay(15_000);
  } while (true);
}
