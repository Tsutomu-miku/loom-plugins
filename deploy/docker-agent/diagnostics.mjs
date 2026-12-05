import { lstat, readFile } from "node:fs/promises";
import { safeLog } from "./logs.mjs";

export const containerIdPattern = /^[a-f0-9]{64}$/;
const statusFields = ["State.Status", "State.ExitCode", "State.OOMKilled", "RestartCount", "State.FinishedAt"];
const stateFormat = "{{.Id}}\t" + statusFields.map(field => "{{." + field + "}}").join("\t") +
  '\t{{with index .State "Health"}}{{.Status}}{{end}}';
const maxLogBytes = 32 * 1024;
const validState = value => ["created", "running", "paused", "restarting", "removing", "exited", "dead"].includes(value);
const validHealth = value => ["starting", "healthy", "unhealthy"].includes(value);
const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;

function readState(line) {
  const [id, state, exit, oom, count, finished, health] = line.split("\t");
  if (!containerIdPattern.test(id)) return;
  return { id, state: validState(state) ? state : "unknown", exitCode: Number.isInteger(Number(exit)) ? Number(exit) : null,
    oomKilled: oom === "true", restartCount: Number(count) || 0, finishedAt: iso.test(finished) ? finished : null,
    healthStatus: validHealth(health) ? health : null };
}
const safeName = value => safeLog(value, []).replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 100) || "container";
const number = value => Number.isFinite(value) ? value : null;
const rowsOf = (value, limit, item) => Array.isArray(value)
  ? value.slice(0, limit).filter(row => row && typeof row === "object").map(item) : null;
const safeProcess = (row, names, token) => ({ pid: number(row.pid), name: safeName(row.name ?? "process"), cpuPct: number(row.cpuPct),
  memBytes: number(row.memBytes), state: /^[A-Zt]$/.test(row.state) ? row.state : null,
  containerId: containerIdPattern.test(row.containerId) ? row.containerId : null,
  containerName: names?.has(row.containerId) ? safeName(names.get(row.containerId)) : null,
  cmdSummary: typeof row.cmdSummary === "string" ? safeLog(row.cmdSummary, [token]).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120) : null });
const safeDisk = row => ({ name: safeName(row.name ?? ""), temperatureC: number(row.temperatureC),
  smart: ["passed", "failed"].includes(row.smart) ? row.smart : null });
const safeRaid = row => ({ name: safeName(row.name ?? ""), level: /^(raid\d+|linear)$/.test(row.level) ? row.level : null,
  status: ["inactive", "degraded", "healthy", "unknown"].includes(row.status) ? row.status : null,
  expected: number(row.expected), active: number(row.active),
  operation: ["recovery", "resync", "reshape", "check", "repair"].includes(row.operation) ? row.operation : null,
  progressPct: number(row.progressPct) });
const safeKernel = row => ({
  message: ["Out of memory", "Process killed by OOM", "I/O error", "Temperature above threshold", "Thermal fault"]
    .includes(row.message) ? row.message : "Kernel alert",
  uptimeSeconds: number(row.uptimeSeconds),
});

export function createDiagnostics({ docker, stats, token, path, captureHost, now = Date.now }) {
  let cache, loading;
  async function host() {
    if (captureHost) return captureHost().catch(() => undefined);
    if (!path) return;
    try {
      const file = await lstat(path);
      if (!file.isFile() || file.size > 48 * 1024 || file.mtimeMs < now() - 60_000) return;
      const host = JSON.parse(await readFile(path, "utf8"));
      if (Number.isFinite(host.capturedAt) && host.capturedAt > now() - 60_000 && host.capturedAt <= now() + 5000)
        return host;
    } catch { /* Sensors remain optional during startup or on unsupported hosts. */ }
  }
  async function containers() {
    const [listing, resources] = await Promise.all([
      docker(["ps", "--all", "--no-trunc", "--format", "{{.ID}}\t{{.Names}}"], 5000),
      stats().catch(() => []),
    ]);
    const names = new Map(listing.trim().split(/\r?\n/).map(line => line.split("\t", 2))
      .filter(([id, label]) => containerIdPattern.test(id) && label));
    const anomalies = [];
    const ids = [...names.keys()].slice(0, 128);
    for (let offset = 0; offset < ids.length; offset += 24) {
      const info = await docker(["inspect", "--type", "container", "--format", stateFormat, ...ids.slice(offset, offset + 24)],
        5000, { maxBuffer: 128 * 1024 }).catch(error => error.stdout ?? "");
      for (const line of info.split(/\r?\n/)) {
        const row = readState(line);
        if (!row || !names.has(row.id)) continue;
        const reasons = [];
        if (row.state === "restarting") reasons.push("restarting");
        if (row.oomKilled) reasons.push("oomKilled");
        if (row.healthStatus === "unhealthy") reasons.push("unhealthy");
        if (row.state === "exited" && row.exitCode && Date.parse(row.finishedAt) > now() - 86_400_000) reasons.push("nonzeroExit");
        if (reasons.length) anomalies.push({ ...row, name: safeName(names.get(row.id)), reasons });
      }
    }
    const top = resources.filter(row => names.has(row.containerId)).map(row => ({
      id: row.containerId, name: safeName(names.get(row.containerId)),
      cpuPct: row.cpuPercent ?? null, memBytes: row.memUsageBytes ?? null,
    }));
    return {
      top: [...new Map([...top.sort((a, b) => (b.cpuPct ?? 0) - (a.cpuPct ?? 0)).slice(0, 4),
        ...top.sort((a, b) => (b.memBytes ?? 0) - (a.memBytes ?? 0)).slice(0, 4)].map(row => [row.id, row])).values()],
      anomalies: anomalies.slice(0, 12),
      names,
    };
  }
  async function capture() {
    if (cache?.until > now()) return cache.data;
    if (loading) return loading;
    loading = (async () => {
      const [physical, dockerStatus] = await Promise.all([host(), containers().catch(() => null)]);
      const data = {
        capturedAt: now(), hostSampleAt: physical?.capturedAt ?? null, topProcesses: rowsOf(physical?.topProcesses, 8, row => safeProcess(row, dockerStatus?.names, token)),
        containers: dockerStatus && { top: dockerStatus.top, anomalies: dockerStatus.anomalies }, disks: rowsOf(physical?.disks, 24, safeDisk),
        fans: rowsOf(physical?.fans, 16, row => ({ name: safeName(row.name ?? ""), rpm: number(row.rpm) })),
        raid: rowsOf(physical?.raid, 12, safeRaid), kernelAlerts: rowsOf(physical?.kernelAlerts, 10, safeKernel),
      };
      cache = { until: now() + 12_000, data };
      return data;
    })();
    try { return await loading; } finally { loading = undefined; }
  }
  async function disks() {
    const snapshot = await host();
    return { disks: rowsOf(snapshot?.disks, 24, safeDisk) };
  }

  async function resolveId(targetKey, id) {
    const [kind, project, service] = targetKey.split(":");
    const filters = kind === "compose" ? ["--filter", "label=com.docker.compose.project=" + project,
      "--filter", "label=com.docker.compose.service=" + service] : [];
    const listing = await docker(["ps", "--all", "--no-trunc", ...filters, "--format", "{{.ID}}\t{{.Names}}"], 5000);
    const matches = listing.trim().split(/\r?\n/).map(line => line.split("\t", 2))
      .filter(([candidate, label]) => containerIdPattern.test(candidate) && (id === null || candidate === id) &&
        (kind === "compose" || label === project));
    return matches.length === 1 ? matches[0][0] : undefined;
  }

  async function logs(id, { tail, since, timestamps }) {
    const state = await docker(["inspect", "--type", "container", "--format", stateFormat, id], 5000)
      .then(value => readState(value.trimEnd())).catch(() => undefined);
    if (!state || state.id !== id) return;
    const args = ["logs", "--tail", String(tail), "--timestamps"];
    if (since !== null) args.push("--since", String(since));
    // Read only the bounded recent output. Avoid failures injecting CLI stderr into the payload.
    const raw = await docker([...args, id], 7000, { both: true, maxBuffer: 256 * 1024 }).catch(() => "");
    const rows = raw.split(/\r?\n/).filter(Boolean).slice(-tail).map(line => {
      const first = line.indexOf(" ");
      const stamp = first > 0 && iso.test(line.slice(0, first)) ? line.slice(0, first) : null;
      const message = (stamp ? line.slice(first + 1) : line).replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
      const text = /(?:--(?:token|password|secret|credential|api[-_]?key)\b|\b(?:secret|token|password|auth)\b.{0,20}\b(?:is|value)\b)/i.test(message)
        ? "[REDACTED]" : safeLog(message, [token]);
      return { timestamp: stamp, text };
    });
    const result = entries => ({
      ...state, lines: entries.map(({ timestamp, text }) => timestamps && timestamp ? timestamp + " " + text : text),
      entries, cursor: Math.floor(Date.parse(entries.findLast(line => line.timestamp)?.timestamp) / 1000) || null,
    });
    while (Buffer.byteLength(JSON.stringify(result(rows))) > maxLogBytes) rows.shift();
    return result(rows);
  }
  return { capture, disks, logs, resolveId };
}
