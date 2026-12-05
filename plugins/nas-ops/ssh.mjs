import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const docker = "/share/CACHEDEV1_DATA/.qpkg/container-station/bin/docker";
const safePaths = new Set(["/proc/mdstat", "/proc/loadavg", "/proc/meminfo", "/proc/uptime", "/proc/sys/kernel/hostname"]);
const plain = new Map([
  ["hostname", ["hostname"]], ["uptime", ["uptime"]], ["free", ["free", "-m"]], ["mem", ["free", "-m"]],
  ["df", ["df", "-h"]], ["ps", ["ps", "-o", "pid,comm,pcpu,pmem,stat"]],
  ["ports", ["netstat", "-tuln"]], ["temperature", ["cat", "/sys/class/thermal/thermal_zone0/temp"]],
  ["docker ps", [docker, "ps", "--format", "{{.Names}}\t{{.Status}}"]],
  ["docker stats", [docker, "stats", "--no-stream", "--format", "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"]],
]);
const badScriptPath = /(?:^|\/)(?:\.\.?|\.ssh|secrets?|credentials?)(?:\/|$)|[\u0000-\u001f\u007f\\]/i;
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const maxOutput = 32 * 1024;

export function planHostCommand(input, risk, recipes = {}) {
  const command = input?.trim();
  if (!command || command.length > 500 || /[\u0000-\u001f\u007f]/.test(command)) throw new Error("host_command_unsupported");
  if (risk === "read") {
    if (plain.has(command)) return plain.get(command);
    const [tool, ...args] = command.split(/ +/);
    if (tool === "cat" && args.length === 1 && safePaths.has(args[0])) return [tool, args[0]];
    const log = /^docker logs ([a-zA-Z0-9][a-zA-Z0-9_.-]{0,127})(?: (\d{1,3}))?$/.exec(command);
    if (log && Number(log[2] ?? 80) > 0 && Number(log[2] ?? 80) <= 200)
      return [docker, "logs", "--tail", log[2] ?? "80", log[1]];
  }
  if (risk === "write" && command === "sync") return ["sync"];
  const recipe = /^run ([a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})$/.exec(command)?.[1];
  const selected = recipe && Object.hasOwn(recipes, recipe) ? recipes[recipe] : null;
  if (selected?.risk === risk && typeof selected.path === "string" &&
      /^\/(?:[\w.-]+\/)*[\w.-]+$/.test(selected.path) && !badScriptPath.test(selected.path))
    return [selected.path];
  throw new Error("host_command_unsupported");
}

export function redactHostOutput(value) {
  return String(value ?? "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?-----END [^-\n]*PRIVATE KEY-----/g, "[REDACTED]")
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*$/g, "[REDACTED]")
    .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi, "[REDACTED]")
    .replace(/(?:--)?\b[\w.-]*(?:token|password|passwd|secret|cookie|api[-_]?key|credential|authorization)[\w.-]*\b\s*(?:[:=]\s*|\s+)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi, "[REDACTED]")
    .replace(/\b[a-z][\w+.-]*:\/\/[^\s/@]+@/gi, "[REDACTED]@")
    .replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-f0-9]{32,})\b/gi, "[REDACTED]")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

export function createHostSsh(config, run = exec) {
  const alias = config.ssh_host ?? "nas-tsumi";
  const recipes = config.host_recipes ?? {};
  async function execute(command, risk, signal) {
    if (!slug.test(alias)) throw new Error("invalid_ssh_host");
    const commandArgs = planHostCommand(command, risk, recipes);
    const remote = commandArgs.map(quote).join(" ");
    let output, succeeded = true;
    try {
      output = await run("ssh", ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=8",
        "-o", "ClearAllForwardings=yes", "--", alias, remote],
      { signal, timeout: risk === "read" ? 28_000 : 115_000, maxBuffer: 128 * 1024, encoding: "utf8" });
    } catch (error) {
      succeeded = false;
      output = error;
    }
    const bytes = Buffer.from(redactHostOutput([output.stdout, output.stderr].filter(Boolean).join("\n")));
    return { ok: succeeded, output: bytes.subarray(0, maxOutput).toString("utf8"), truncated: bytes.length > maxOutput || output.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" };
  }
  return { alias, execute, recipes: Object.entries(recipes).filter(([name, value]) => slug.test(name) &&
    ["read","write","confirm"].includes(value?.risk)).map(([name, value]) => ({ name, risk: value.risk })) };
}
