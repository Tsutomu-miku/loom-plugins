// src/docker-manager/local.mjs
import { access, stat as stat2, constants as constants2 } from "node:fs/promises";
import { homedir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { delimiter, isAbsolute as isAbsolute4, join as join5 } from "node:path";

// deploy/nas-docker-agent.mjs
import { execFile } from "node:child_process";
import { randomUUID as randomUUID2, timingSafeEqual } from "node:crypto";
import {
  mkdir as mkdir2,
  readFile as readFile2,
  realpath as realpath3,
  rename as rename2,
  statfs,
  writeFile
} from "node:fs/promises";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { dirname as dirname2, isAbsolute as isAbsolute3, join as join3 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

// deploy/docker-agent/registry.mjs
import { join } from "node:path";
import { rm } from "node:fs/promises";
var digestPattern = /^sha256:[a-f0-9]{64}$/;
var tagPattern = /^(?:[a-z0-9][a-z0-9.:-]*\/)*[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127})?$/;
var repository = (tag) => tag.lastIndexOf(":") > tag.lastIndexOf("/") ? tag.slice(0, tag.lastIndexOf(":")) : tag;
function canonicalTag(reference) {
  if (typeof reference !== "string" || !tagPattern.test(reference)) return null;
  const tag = repository(reference) === reference ? reference + ":latest" : reference;
  const first = tag.split("/")[0];
  if (!tag.includes("/")) return "docker.io/library/" + tag;
  if (!first.includes(".") && !first.includes(":") && first !== "localhost")
    return "docker.io/" + tag;
  if (["docker.io", "index.docker.io", "registry-1.docker.io"].includes(first)) {
    const rest = tag.slice(first.length + 1);
    return "docker.io/" + (rest.includes("/") ? rest : "library/" + rest);
  }
  return tag;
}
var AgentError = class extends Error {
  constructor(code, status2 = 422) {
    super(code);
    this.code = code;
    this.status = status2;
  }
};
function registryError(error) {
  if (error instanceof AgentError) return error;
  const message = String(error.stderr ?? error.message ?? "");
  if (error.killed || error.code === "ETIMEDOUT" || /deadline exceeded|i\/o timeout/i.test(message))
    return new AgentError("timeout");
  if (/proxyconnect|proxy error|proxy authentication/i.test(message))
    return new AgentError("proxy_unreachable");
  if (/too many requests|toomanyrequests|\b429\b/i.test(message))
    return new AgentError("rate_limited");
  if (/unauthorized|authentication required|denied|\b40[13]\b/i.test(message))
    return new AgentError("auth_required");
  if (/no child with platform|no matching manifest|no match for platform/i.test(
    message
  ))
    return new AgentError("platform_unavailable");
  return new AgentError("registry_read_failed");
}
function proxyAddress(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new AgentError("invalid_proxy_url");
  }
  if (!["http:", "https:", "socks5:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname))
    throw new AgentError("invalid_proxy_url");
  return url.origin === "null" ? url.href : url.origin;
}
function networkSettings(input, defaultProxyUrl) {
  const {
    useProxy = true,
    proxyUrl = "",
    timeoutMs = 2e4,
    pullTimeoutMs = 42e4
  } = input;
  if (typeof useProxy !== "boolean" || typeof proxyUrl !== "string" || !Number.isInteger(timeoutMs) || timeoutMs < 1e3 || timeoutMs > 6e4 || !Number.isInteger(pullTimeoutMs) || pullTimeoutMs < 1e3 || pullTimeoutMs > 18e5)
    throw new AgentError("invalid_network_settings");
  return {
    proxy: useProxy ? proxyUrl ? proxyAddress(proxyUrl) : defaultProxyUrl : "",
    timeoutMs,
    pullTimeoutMs
  };
}
function createRegistry({
  run,
  docker,
  tmpDir,
  craneBin,
  insecureRegistries = []
}) {
  const insecure = new Set(insecureRegistries);
  function crane(args, reference, proxy, timeout) {
    if (proxy === void 0) throw new AgentError("proxy_unreachable");
    return run(
      craneBin,
      [
        ...args,
        ...insecure.has(reference.split("/")[0]) ? ["--insecure"] : []
      ],
      timeout,
      {
        env: {
          ...process.env,
          HTTP_PROXY: proxy,
          HTTPS_PROXY: proxy,
          http_proxy: proxy,
          https_proxy: proxy,
          NO_PROXY: "",
          no_proxy: "",
          ALL_PROXY: "",
          all_proxy: "",
          TMPDIR: tmpDir
        }
      }
    );
  }
  async function inspectImage(id) {
    if (!id) return null;
    try {
      const [result] = JSON.parse(await docker(["image", "inspect", id], 8e3));
      return result ?? null;
    } catch {
      return null;
    }
  }
  async function check(row, net) {
    if (row.image?.includes("@") || digestPattern.test(row.image))
      return { status: "pinned" };
    const reference = canonicalTag(row.image);
    if (!reference || /^(?:docker\.io\/)?(?:local|nashub-backup)\//.test(row.image))
      return { status: "local_only" };
    try {
      const clock = Date.now() + net.timeoutMs;
      const image = await inspectImage(row.imageId);
      if (!image?.Os || !image.Architecture)
        throw new AgentError("platform_unavailable");
      const platform = [image.Os, image.Architecture, image.Variant].filter(Boolean).join("/");
      const manifestDigest = (await crane(
        ["digest", "--platform", platform, reference],
        reference,
        net.proxy,
        Math.max(1, clock - Date.now())
      )).trim();
      if (!digestPattern.test(manifestDigest))
        throw new AgentError("registry_error");
      const pinned = repository(reference) + "@" + manifestDigest;
      const manifest = JSON.parse(
        await crane(
          ["manifest", pinned],
          reference,
          net.proxy,
          Math.max(1, clock - Date.now())
        )
      );
      const targetImageId = manifest.config?.digest;
      if (!digestPattern.test(targetImageId))
        throw new AgentError("platform_unavailable");
      return {
        status: targetImageId === row.imageId ? "up_to_date" : "update_available",
        manifestDigest,
        targetImageId
      };
    } catch (error) {
      const code = registryError(error).code;
      return {
        status: "error",
        errorCode: code === "registry_read_failed" ? "registry_error" : code
      };
    }
  }
  async function pull(reference, target, runId, net) {
    if ((await inspectImage(target.targetImageId))?.Id === target.targetImageId)
      return true;
    const pinned = repository(reference) + "@" + target.manifestDigest;
    const archive = join(tmpDir, runId + ".tar");
    const deadline = Date.now() + net.pullTimeoutMs;
    try {
      await crane(
        ["pull", pinned, archive],
        reference,
        net.proxy,
        net.pullTimeoutMs
      );
      try {
        await docker(
          ["image", "load", "--input", archive],
          Math.max(1, deadline - Date.now())
        );
      } catch (error) {
        throw new AgentError(error.killed ? "timeout" : "image_import_failed");
      }
      if ((await inspectImage(target.targetImageId))?.Id !== target.targetImageId)
        throw new AgentError("target_image_mismatch");
      return false;
    } catch (error) {
      throw registryError(error);
    } finally {
      await rm(archive, { force: true });
    }
  }
  return { check, pull, inspectImage };
}

// deploy/docker-agent/engine.mjs
import { request } from "node:http";
import { isDeepStrictEqual } from "node:util";
var containerName = (value) => String(value ?? "").replace(/^\//, "");
var encode = encodeURIComponent;
function dockerEngine(socketPath2 = "/var/run/docker.sock") {
  return (method, path, body, accepted = []) => new Promise((resolve, reject) => {
    const data = body === void 0 ? void 0 : JSON.stringify(body);
    const call = request(
      {
        socketPath: socketPath2,
        method,
        path,
        headers: data ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data)
        } : {},
        timeout: 65e3
      },
      (response) => {
        let text2 = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          text2 += chunk;
          if (text2.length > 16 * 1024 * 1024)
            response.destroy(new AgentError("engine_response_too_large"));
        });
        response.on("error", reject);
        response.on("end", () => {
          const status2 = response.statusCode;
          if (status2 < 300 || accepted.includes(status2)) {
            try {
              resolve(status2 === 404 ? null : text2 ? JSON.parse(text2) : null);
            } catch {
              reject(new AgentError("engine_invalid_response"));
            }
          } else {
            reject(
              new AgentError(
                "engine_request_failed",
                status2 === 409 ? 409 : 502
              )
            );
          }
        });
      }
    );
    call.on(
      "timeout",
      () => call.destroy(new AgentError("engine_timeout", 504))
    );
    call.on("error", reject);
    call.end(data);
  });
}
var inspect = (engine, id) => engine("GET", "/containers/" + encode(id) + "/json", void 0, [404]);
var stopContainer = (engine, id) => engine("POST", "/containers/" + encode(id) + "/stop?t=30", void 0, [304]);
var startContainer = (engine, id) => engine("POST", "/containers/" + encode(id) + "/start", void 0, [304]);
var restartContainer = (engine, id) => engine("POST", "/containers/" + encode(id) + "/restart?t=30");
var renameContainer = (engine, id, name2) => engine("POST", "/containers/" + encode(id) + "/rename?name=" + encode(name2));
var removeContainer = (engine, id) => engine("DELETE", "/containers/" + encode(id) + "?v=false", void 0, [404]);
function cloneSpec(old, oldImage, reference) {
  const config = { ...old.Config, Image: reference };
  const host = structuredClone(old.HostConfig ?? {});
  for (const key of ["Entrypoint", "Cmd", "Healthcheck"]) {
    if (config[key] == null || isDeepStrictEqual(config[key], oldImage.Config?.[key]))
      delete config[key];
  }
  if (config.Hostname === old.Id.slice(0, 12)) delete config.Hostname;
  for (const mount of old.Mounts ?? []) {
    if (mount.Type !== "volume" || !mount.Name) continue;
    if ((host.Mounts ?? []).some((item) => item.Target === mount.Destination) || (host.Binds ?? []).some(
      (bind) => bind.split(":").slice(1).includes(mount.Destination)
    ))
      continue;
    if ((host.VolumesFrom ?? []).length) continue;
    (host.Mounts ??= []).push({
      Type: "volume",
      Source: mount.Name,
      Target: mount.Destination,
      ReadOnly: !mount.RW
    });
  }
  const endpoints = {};
  if (!/^(?:host$|none$|container:)/.test(host.NetworkMode ?? "")) {
    for (const [key, network] of Object.entries(
      old.NetworkSettings?.Networks ?? {}
    )) {
      const endpoint = {};
      if (network.IPAMConfig) endpoint.IPAMConfig = network.IPAMConfig;
      if (network.Aliases)
        endpoint.Aliases = network.Aliases.filter(
          (alias) => alias !== old.Id.slice(0, 12) && alias !== old.Id
        );
      if (network.Links) endpoint.Links = network.Links;
      if (network.DriverOpts) endpoint.DriverOpts = network.DriverOpts;
      if (network.GwPriority) endpoint.GwPriority = network.GwPriority;
      endpoints[key] = endpoint;
    }
  }
  const mode = host.NetworkMode === "default" ? "bridge" : host.NetworkMode;
  const primary = Object.keys(endpoints).find(
    (key) => key === mode || old.NetworkSettings.Networks[key].NetworkID === mode
  ) ?? Object.keys(endpoints)[0];
  return {
    create: {
      ...config,
      HostConfig: host,
      ...primary && {
        NetworkingConfig: {
          EndpointsConfig: { [primary]: endpoints[primary] }
        }
      }
    },
    additionalNetworks: Object.entries(endpoints).filter(
      ([key]) => key !== primary
    )
  };
}

// deploy/docker-agent/logs.mjs
var sensitive = /TOKEN|KEY|SECRET|PASSWORD|PASSWD|COOKIE|CREDENTIAL|AUTH|PRIVATE/i;
var tokenLike = /\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:sk|xox[baprs])[-_][\w-]{12,}|AKIA[A-Z0-9]{16})\b|\b[a-fA-F0-9]{32,}\b|(?<![\w/+-])(?=[\w+-]{24,})(?=[\w+-]*[A-Z])(?=[\w+-]*[a-z])(?=[\w+-]*\d)[\w+-]+/g;
var credentialUrl = /\b[a-z][\w+.-]*:\/\/[^\s"'<>/]+@[^\s"'<>]+/gi;
var sensitiveKey = (key) => sensitive.test(key);
function safeLog(value, secrets, { keepUrls = false } = {}) {
  let text2 = String(value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  for (const secret of secrets) {
    if (!secret) continue;
    if (secret.length > 3) text2 = text2.replaceAll(secret, "[REDACTED]");
    else {
      const plain = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text2 = text2.replace(new RegExp("(?<![\\w])" + plain + "(?![\\w])", "g"), "[REDACTED]");
    }
  }
  text2 = text2.replace(
    /\b(?:authorization|cookie|set-cookie)\s*[:=][^\r\n]*/gi,
    "[REDACTED HEADER]"
  ).replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer [REDACTED]").replace(
    /\b[\w.-]*(?:token|password|passwd|secret|cookie|key|credential|auth|private)[\w.-]*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi,
    "[REDACTED]"
  ).replace(credentialUrl, "[REDACTED]").replace(tokenLike, "[REDACTED]");
  if (!keepUrls) text2 = text2.replace(/https?:\/\/[^\s"'<>]+/gi, "[URL]");
  return text2.slice(0, 1e3);
}
function secretValues(container, token) {
  const values = /* @__PURE__ */ new Set([token]);
  for (const entry of container.Config?.Env ?? []) {
    const index = entry.indexOf("=");
    if (index < 0) continue;
    const value = entry.slice(index + 1);
    if (value && (sensitiveKey(entry.slice(0, index)) || safeLog(value, [], { keepUrls: true }) !== value))
      values.add(value);
    if (/^[a-z][\w+.-]*:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        for (const part of [url.username, url.password]) {
          if (part) values.add(part);
          if (part.includes("%")) values.add(decodeURIComponent(part));
        }
        for (const [key, secret] of url.searchParams) if (sensitiveKey(key) && secret) values.add(secret);
      } catch {
      }
    }
  }
  for (const [key, value] of Object.entries(container.Config?.Labels ?? {})) {
    if (value && sensitiveKey(key)) values.add(value);
  }
  return [...values].filter(Boolean).sort((left, right) => right.length - left.length);
}

// deploy/docker-agent/diagnostics.mjs
import { lstat, readFile } from "node:fs/promises";
var containerIdPattern = /^[a-f0-9]{64}$/;
var statusFields = ["State.Status", "State.ExitCode", "State.OOMKilled", "RestartCount", "State.FinishedAt"];
var stateFormat = "{{.Id}}	" + statusFields.map((field) => "{{." + field + "}}").join("	") + '	{{with index .State "Health"}}{{.Status}}{{end}}';
var maxLogBytes = 32 * 1024;
var validState = (value) => ["created", "running", "paused", "restarting", "removing", "exited", "dead"].includes(value);
var validHealth = (value) => ["starting", "healthy", "unhealthy"].includes(value);
var iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;
function readState(line) {
  const [id, state, exit, oom, count2, finished2, health] = line.split("	");
  if (!containerIdPattern.test(id)) return;
  return {
    id,
    state: validState(state) ? state : "unknown",
    exitCode: Number.isInteger(Number(exit)) ? Number(exit) : null,
    oomKilled: oom === "true",
    restartCount: Number(count2) || 0,
    finishedAt: iso.test(finished2) ? finished2 : null,
    healthStatus: validHealth(health) ? health : null
  };
}
var safeName = (value) => safeLog(value, []).replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 100) || "container";
var number = (value) => Number.isFinite(value) ? value : null;
var rowsOf = (value, limit, item) => Array.isArray(value) ? value.slice(0, limit).filter((row) => row && typeof row === "object").map(item) : null;
var safeProcess = (row, names, token) => ({
  pid: number(row.pid),
  name: safeName(row.name ?? "process"),
  cpuPct: number(row.cpuPct),
  memBytes: number(row.memBytes),
  state: /^[A-Zt]$/.test(row.state) ? row.state : null,
  containerId: containerIdPattern.test(row.containerId) ? row.containerId : null,
  containerName: names?.has(row.containerId) ? safeName(names.get(row.containerId)) : null,
  cmdSummary: typeof row.cmdSummary === "string" ? safeLog(row.cmdSummary, [token]).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120) : null
});
var safeDisk = (row) => ({
  name: safeName(row.name ?? ""),
  temperatureC: number(row.temperatureC),
  smart: ["passed", "failed"].includes(row.smart) ? row.smart : null
});
var safeRaid = (row) => ({
  name: safeName(row.name ?? ""),
  level: /^(raid\d+|linear)$/.test(row.level) ? row.level : null,
  status: ["inactive", "degraded", "healthy", "unknown"].includes(row.status) ? row.status : null,
  expected: number(row.expected),
  active: number(row.active),
  operation: ["recovery", "resync", "reshape", "check", "repair"].includes(row.operation) ? row.operation : null,
  progressPct: number(row.progressPct)
});
var safeKernel = (row) => ({
  message: ["Out of memory", "Process killed by OOM", "I/O error", "Temperature above threshold", "Thermal fault"].includes(row.message) ? row.message : "Kernel alert",
  uptimeSeconds: number(row.uptimeSeconds)
});
function createDiagnostics({ docker, stats, token, path, captureHost: captureHost2, now = Date.now }) {
  let cache, loading;
  async function host() {
    if (captureHost2) return captureHost2().catch(() => void 0);
    if (!path) return;
    try {
      const file = await lstat(path);
      if (!file.isFile() || file.size > 48 * 1024 || file.mtimeMs < now() - 6e4) return;
      const host2 = JSON.parse(await readFile(path, "utf8"));
      if (Number.isFinite(host2.capturedAt) && host2.capturedAt > now() - 6e4 && host2.capturedAt <= now() + 5e3)
        return host2;
    } catch {
    }
  }
  async function containers() {
    const [listing, resources] = await Promise.all([
      docker(["ps", "--all", "--no-trunc", "--format", "{{.ID}}	{{.Names}}"], 5e3),
      stats().catch(() => [])
    ]);
    const names = new Map(listing.trim().split(/\r?\n/).map((line) => line.split("	", 2)).filter(([id, label]) => containerIdPattern.test(id) && label));
    const anomalies = [];
    const ids = [...names.keys()].slice(0, 128);
    for (let offset = 0; offset < ids.length; offset += 24) {
      const info2 = await docker(
        ["inspect", "--type", "container", "--format", stateFormat, ...ids.slice(offset, offset + 24)],
        5e3,
        { maxBuffer: 128 * 1024 }
      ).catch((error) => error.stdout ?? "");
      for (const line of info2.split(/\r?\n/)) {
        const row = readState(line);
        if (!row || !names.has(row.id)) continue;
        const reasons = [];
        if (row.state === "restarting") reasons.push("restarting");
        if (row.oomKilled) reasons.push("oomKilled");
        if (row.healthStatus === "unhealthy") reasons.push("unhealthy");
        if (row.state === "exited" && row.exitCode && Date.parse(row.finishedAt) > now() - 864e5) reasons.push("nonzeroExit");
        if (reasons.length) anomalies.push({ ...row, name: safeName(names.get(row.id)), reasons });
      }
    }
    const top = resources.filter((row) => names.has(row.containerId)).map((row) => ({
      id: row.containerId,
      name: safeName(names.get(row.containerId)),
      cpuPct: row.cpuPercent ?? null,
      memBytes: row.memUsageBytes ?? null
    }));
    return {
      top: [...new Map([
        ...top.sort((a, b) => (b.cpuPct ?? 0) - (a.cpuPct ?? 0)).slice(0, 4),
        ...top.sort((a, b) => (b.memBytes ?? 0) - (a.memBytes ?? 0)).slice(0, 4)
      ].map((row) => [row.id, row])).values()],
      anomalies: anomalies.slice(0, 12),
      names
    };
  }
  async function capture() {
    if (cache?.until > now()) return cache.data;
    if (loading) return loading;
    loading = (async () => {
      const [physical, dockerStatus] = await Promise.all([host(), containers().catch(() => null)]);
      const data = {
        capturedAt: now(),
        hostSampleAt: physical?.capturedAt ?? null,
        topProcesses: rowsOf(physical?.topProcesses, 8, (row) => safeProcess(row, dockerStatus?.names, token)),
        containers: dockerStatus && { top: dockerStatus.top, anomalies: dockerStatus.anomalies },
        disks: rowsOf(physical?.disks, 24, safeDisk),
        fans: rowsOf(physical?.fans, 16, (row) => ({ name: safeName(row.name ?? ""), rpm: number(row.rpm) })),
        raid: rowsOf(physical?.raid, 12, safeRaid),
        kernelAlerts: rowsOf(physical?.kernelAlerts, 10, safeKernel)
      };
      cache = { until: now() + 12e3, data };
      return data;
    })();
    try {
      return await loading;
    } finally {
      loading = void 0;
    }
  }
  async function disks() {
    const snapshot2 = await host();
    return { disks: rowsOf(snapshot2?.disks, 24, safeDisk) };
  }
  async function resolveId(targetKey, id) {
    const [kind, project, service] = targetKey.split(":");
    const filters = kind === "compose" ? [
      "--filter",
      "label=com.docker.compose.project=" + project,
      "--filter",
      "label=com.docker.compose.service=" + service
    ] : [];
    const listing = await docker(["ps", "--all", "--no-trunc", ...filters, "--format", "{{.ID}}	{{.Names}}"], 5e3);
    const matches = listing.trim().split(/\r?\n/).map((line) => line.split("	", 2)).filter(([candidate, label]) => containerIdPattern.test(candidate) && (id === null || candidate === id) && (kind === "compose" || label === project));
    return matches.length === 1 ? matches[0][0] : void 0;
  }
  async function logs(id, { tail, since, timestamps }) {
    const state = await docker(["inspect", "--type", "container", "--format", stateFormat, id], 5e3).then((value) => readState(value.trimEnd())).catch(() => void 0);
    if (!state || state.id !== id) return;
    const args = ["logs", "--tail", String(tail), "--timestamps"];
    if (since !== null) args.push("--since", String(since));
    const raw = await docker([...args, id], 7e3, { both: true, maxBuffer: 256 * 1024 }).catch(() => "");
    const rows = raw.split(/\r?\n/).filter(Boolean).slice(-tail).map((line) => {
      const first = line.indexOf(" ");
      const stamp = first > 0 && iso.test(line.slice(0, first)) ? line.slice(0, first) : null;
      const message = (stamp ? line.slice(first + 1) : line).replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
      const text2 = /(?:--(?:token|password|secret|credential|api[-_]?key)\b|\b(?:secret|token|password|auth)\b.{0,20}\b(?:is|value)\b)/i.test(message) ? "[REDACTED]" : safeLog(message, [token]);
      return { timestamp: stamp, text: text2 };
    });
    const result = (entries2) => ({
      ...state,
      lines: entries2.map(({ timestamp, text: text2 }) => timestamps && timestamp ? timestamp + " " + text2 : text2),
      entries: entries2,
      cursor: Math.floor(Date.parse(entries2.findLast((line) => line.timestamp)?.timestamp) / 1e3) || null
    });
    while (Buffer.byteLength(JSON.stringify(result(rows))) > maxLogBytes) rows.shift();
    return result(rows);
  }
  return { capture, disks, logs, resolveId };
}

// deploy/docker-agent/files.mjs
import { constants as flags, existsSync, fstatSync, lstatSync, realpathSync } from "node:fs";
import { link, lstat as lstat2, mkdir, open, opendir, readdir, realpath, rename, rmdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, join as join2, relative, sep } from "node:path";
var maxText = 256 * 1024;
var status = {
  ENOENT: ["file_not_found", 404],
  EEXIST: ["file_exists", 409],
  ENOTEMPTY: ["directory_not_empty", 409],
  EXDEV: ["different_filesystem", 409],
  EACCES: ["file_access_denied", 403],
  EPERM: ["file_access_denied", 403],
  ELOOP: ["symlink_not_allowed", 403],
  ENOTDIR: ["not_a_directory", 422],
  EISDIR: ["not_a_text_file", 422]
};
var folderFlags = flags.O_RDONLY | flags.O_DIRECTORY | flags.O_NOFOLLOW;
var descriptorPaths = process.platform === "linux" && existsSync("/proc/self/fd");
var physicalPaths = /* @__PURE__ */ new WeakMap();
function fdPath(handle) {
  if (descriptorPaths) return "/proc/self/fd/" + handle.fd;
  const path = physicalPaths.get(handle);
  const opened = fstatSync(handle.fd, { bigint: true });
  const current = lstatSync(path, { bigint: true });
  if (realpathSync(path) !== path || current.ino !== opened.ino || current.dev !== opened.dev)
    fail("file_changed", 409);
  return path;
}
async function openDirectory(path) {
  const handle = await open(path, folderFlags);
  if (!descriptorPaths) physicalPaths.set(handle, path);
  return handle;
}
var within = (root, path) => path === root || path.startsWith(root + sep);
var decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function fail(code, httpStatus = 422) {
  throw new AgentError(code, httpStatus);
}
function pathname(path) {
  if (typeof path !== "string" || path.length > 4096 || !isAbsolute(path) || /[\u0000-\u001f\u007f\\]/.test(path) || path === "/" || path.split("/").some((part, i) => i > 0 && (!part || part === "." || part === "..")))
    fail("invalid_path");
  return path;
}
function integer(value, fallback, min, max) {
  if (value === void 0 || value === null) return fallback;
  if (typeof value !== "number" && !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail("invalid_number");
  return Number(value);
}
var searchPageBytes = 240 * 1024;
var searchSliceMs = 2500;
function fileSearchPage(query) {
  const offset = integer(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integer(query.get("limit"), 50, 1, Number.MAX_SAFE_INTEGER);
  const minSize = integer(query.get("minSize"), 0, 0, Number.MAX_SAFE_INTEGER);
  const keyword = (query.get("keyword") ?? "").toLowerCase(), suffix = (query.get("suffix") ?? "").toLowerCase();
  const kind = query.get("kind"), links = query.get("links");
  if (keyword.length > 255 || suffix.length > 64 || kind && !["file", "dir", "symlink"].includes(kind) || links != null && !/^[+-]?\d{1,15}$/.test(links)) fail("invalid_filter");
  const items = [];
  let bytes = 0;
  return {
    offset,
    limit,
    needsMetadata: Boolean(minSize || kind || links),
    matchesName(name2) {
      const lower = name2.toLowerCase();
      return lower.includes(keyword) && lower.endsWith(suffix);
    },
    get full() {
      return items.length >= limit;
    },
    add(row) {
      if (!row || row.size < minSize || kind && row.kind !== kind) return true;
      if (links) {
        const count2 = Math.abs(Number(links));
        if (!(links[0] === "+" ? row.nlink > count2 : links[0] === "-" ? row.nlink < count2 : row.nlink === count2))
          return true;
      }
      const size = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (items.length >= limit || bytes + size > searchPageBytes) return false;
      bytes += size;
      items.push(row);
      return true;
    },
    result(position, more) {
      return { items, scanned: Math.max(0, position - offset), truncated: more, nextOffset: more ? position : null };
    }
  };
}
function directoryPage(rows, offset, limit) {
  const items = [];
  let bytes = 0;
  for (let index = offset; index < rows.length && items.length < limit; index++) {
    bytes += Buffer.byteLength(JSON.stringify(rows[index])) + 1;
    if (bytes > searchPageBytes) break;
    items.push(rows[index]);
  }
  return {
    items,
    total: rows.length,
    truncated: false,
    nextOffset: offset + items.length < rows.length ? offset + items.length : null
  };
}
function boundedText(text2, offset, truncated) {
  const fits = (end) => Buffer.byteLength(JSON.stringify(text2.slice(0, end))) <= searchPageBytes;
  if (!fits(text2.length)) {
    let lo = 0, hi = text2.length;
    while (lo < hi) {
      const end = Math.ceil((lo + hi) / 2);
      if (fits(end)) lo = end;
      else hi = end - 1;
    }
    if (/[\uD800-\uDBFF]/.test(text2[lo - 1] ?? "")) lo--;
    text2 = text2.slice(0, lo);
    truncated = true;
  }
  return { text: text2, offset, nextOffset: offset + Buffer.byteLength(text2), truncated };
}
function boolean(value) {
  if (value === void 0) return false;
  if (typeof value !== "boolean") fail("invalid_request");
  return value;
}
function info(stat3, path) {
  return {
    name: basename(path),
    path,
    kind: stat3.isDirectory() ? "dir" : stat3.isSymbolicLink() ? "symlink" : stat3.isFile() ? "file" : "other",
    size: Number(stat3.size),
    mtime: stat3.mtime.toISOString(),
    inode: String(stat3.ino),
    nlink: Number(stat3.nlink),
    mode: (Number(stat3.mode) & 4095).toString(8).padStart(4, "0")
  };
}
async function at(parent, name2) {
  return lstat2(join2(fdPath(parent), name2), { bigint: true }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}
function regular(stat3) {
  if (!stat3?.isFile()) fail("not_a_text_file");
}
async function textChunk(path, limit, offset) {
  const file = await open(path, flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK);
  try {
    const stat3 = await file.stat();
    regular(stat3);
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await file.read(buffer, 0, limit, offset);
    const truncated = offset + bytesRead < stat3.size;
    let text2;
    try {
      text2 = decode.decode(buffer.subarray(0, bytesRead), { stream: truncated });
    } catch {
      fail("not_a_text_file");
    } finally {
      try {
        decode.decode();
      } catch {
      }
    }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text2)) fail("not_a_text_file");
    return boundedText(text2, offset, truncated);
  } finally {
    await file.close();
  }
}
async function createFiles(fileRoots, fileDeniedPaths = []) {
  if (!Array.isArray(fileRoots) || fileRoots.length > 16 || !Array.isArray(fileDeniedPaths) || fileDeniedPaths.length > 100)
    throw new Error("Invalid file roots");
  const roots = await Promise.all([...new Set(fileRoots.map(pathname))].map(async (path) => ({ path, real: await realpath(path) })));
  if (roots.some((root) => root.real === "/")) throw new Error("File root cannot be /");
  if (roots.some((root, i) => roots.some((other, j) => i !== j && (within(root.path, other.path) || within(root.real, other.real)))))
    throw new Error("File roots cannot overlap");
  roots.sort((a, b) => b.path.length - a.path.length);
  const denied = [...new Set((await Promise.all(fileDeniedPaths.map(async (value) => {
    const path = pathname(value);
    return [path, await realpath(path).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return path;
    })];
  }))).flat())];
  const blocked = (path) => denied.some((item) => within(item, path));
  const physical = (root, path) => join2(root.real, relative(root.path, path));
  const protectedPath = (root, path) => blocked(path) || blocked(physical(root, path));
  function locate(input) {
    const path = pathname(input);
    const root = roots.find((item) => within(item.path, path));
    const parts = root && relative(root.path, path).split(sep).filter(Boolean);
    if (!root || protectedPath(root, path)) fail("file_path_forbidden", 403);
    return { root, path, parts };
  }
  async function withDir(root, parts, operation) {
    let dir = await openDirectory(root.real);
    try {
      for (const part of parts) {
        const next = await openDirectory(join2(fdPath(dir), part));
        await dir.close();
        dir = next;
      }
      return await operation(dir);
    } finally {
      await dir.close();
    }
  }
  function withParent(input, operation) {
    const { root, path, parts } = locate(input);
    if (!parts.length) fail("file_root_protected", 403);
    const name2 = parts.pop();
    return withDir(root, parts, (parent) => operation(parent, name2, path, root));
  }
  function list(input, query, signal) {
    const { root, path, parts } = locate(input);
    const limit = integer(query.get("limit"), 100, 1, Number.MAX_SAFE_INTEGER);
    const offset = integer(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
    const sort = query.get("sort") ?? "name";
    if (!["name", "size", "mtime"].includes(sort)) fail("invalid_sort");
    return withDir(root, parts, async (dir) => {
      const rows = [];
      const handle = await opendir(fdPath(dir));
      for await (const member of handle) {
        signal?.throwIfAborted();
        const child = join2(path, member.name);
        if (protectedPath(root, child)) continue;
        const stat4 = await at(dir, member.name);
        if (stat4) rows.push(info(stat4, child));
      }
      rows.sort((a, b) => (sort === "size" ? b.size - a.size : sort === "mtime" ? b.mtime.localeCompare(a.mtime) : 0) || a.name.localeCompare(b.name, void 0, { numeric: true }));
      return directoryPage(rows, offset, limit);
    });
  }
  function stat3(input) {
    const { root, path, parts } = locate(input);
    if (!parts.length) return withDir(root, [], async (dir) => info(await dir.stat({ bigint: true }), path));
    return withParent(path, async (dir, name2) => {
      const value = await at(dir, name2);
      if (!value) fail("file_not_found", 404);
      return info(value, path);
    });
  }
  async function traverse(root, parts, path, visit, signal) {
    let scanned = 0;
    async function walk(dir, folder) {
      const handle = await opendir(fdPath(dir));
      for await (const member of handle) {
        signal?.throwIfAborted();
        scanned++;
        const child = join2(folder, member.name);
        if (protectedPath(root, child)) continue;
        const stat4 = await at(dir, member.name);
        if (!stat4) continue;
        visit(stat4, child);
        if (!stat4.isDirectory()) continue;
        const subdir = await openDirectory(join2(fdPath(dir), member.name)).catch((error) => {
          if (!["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) throw error;
        });
        if (!subdir) continue;
        try {
          await walk(subdir, child);
        } finally {
          await subdir.close();
        }
      }
    }
    await withDir(root, parts, (dir) => walk(dir, path));
    return scanned;
  }
  async function search(path, query, signal) {
    const { root, path: base, parts } = locate(path);
    const page = fileSearchPage(query);
    let position = 0, deadline;
    async function walk(dir, folder) {
      const members = await readdir(fdPath(dir), { withFileTypes: true });
      members.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      for (const member of members) {
        signal?.throwIfAborted();
        const child = join2(folder, member.name);
        if (protectedPath(root, child)) continue;
        if (position >= page.offset) {
          if (page.full || deadline !== void 0 && Date.now() >= deadline) return true;
          deadline ??= Date.now() + searchSliceMs;
          if (page.matchesName(member.name)) {
            const stat4 = await at(dir, member.name);
            if (stat4 && !page.add(info(stat4, child))) return true;
          }
        }
        position++;
        if (!member.isDirectory()) continue;
        const subdir = await openDirectory(join2(fdPath(dir), member.name)).catch((error) => {
          if (!["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) throw error;
        });
        if (!subdir) continue;
        try {
          if (await walk(subdir, child)) return true;
        } finally {
          await subdir.close();
        }
      }
      return false;
    }
    const more = await withDir(root, parts, (dir) => walk(dir, base));
    return page.result(position, more);
  }
  async function diskUsage(path, query, signal) {
    const { root, path: base, parts } = locate(path);
    const limit = integer(query.get("limit"), 15, 1, 200);
    const bins = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Set(), unique = /* @__PURE__ */ new Set();
    let totalBytes = 0;
    const scanned = await traverse(root, parts, base, (stat4, path2) => {
      const head = join2(base, relative(base, path2).split(sep)[0]);
      const inode = stat4.dev + ":" + stat4.ino;
      const bytes = Number(stat4.blocks) * 512;
      if (!unique.has(inode)) {
        unique.add(inode);
        totalBytes += bytes;
      }
      const key = head + ":" + inode;
      if (seen.has(key)) return;
      seen.add(key);
      bins.set(head, (bins.get(head) ?? 0) + bytes);
    }, signal);
    return {
      items: [...bins].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([path2, bytes]) => ({ path: path2, bytes })),
      totalBytes,
      scanned,
      truncated: false
    };
  }
  function makeDirectory(input) {
    const recursive = boolean(input.recursive);
    if (!recursive) return withParent(input.path, (parent, name2) => mkdir(join2(fdPath(parent), name2), { mode: 493 }));
    const { root, parts } = locate(input.path);
    return withDir(root, [], async (first) => {
      let current = first;
      try {
        for (const part of parts) {
          const next = join2(fdPath(current), part);
          await mkdir(next, { mode: 493 }).catch((error) => {
            if (error.code !== "EEXIST") throw error;
          });
          const opened = await openDirectory(next);
          if (current !== first) await current.close();
          current = opened;
        }
      } finally {
        if (current !== first) await current.close();
      }
    });
  }
  function transfer(input, hardlink) {
    const overwrite = boolean(input.overwrite);
    if (input.from === input.to) fail("same_path");
    return withParent(input.from, (sourceDir, from, fromPath, fromRoot) => withParent(input.to, async (targetDir, to, toPath, toRoot) => {
      const source = join2(fdPath(sourceDir), from), target = join2(fdPath(targetDir), to);
      const before = await at(sourceDir, from);
      if (!before) fail("file_not_found", 404);
      if (!before.isFile() && !before.isDirectory()) fail("symlink_not_allowed", 403);
      if (before.isDirectory() && [fromPath, toPath, physical(fromRoot, fromPath), physical(toRoot, toPath)].some((path) => denied.some((item) => within(path, item))))
        fail("file_path_forbidden", 403);
      if (hardlink && !before.isFile()) fail("not_a_file");
      if (before.dev !== (await targetDir.stat({ bigint: true })).dev) fail("different_filesystem", 409);
      const existing = await at(targetDir, to);
      if (existing && (!overwrite || hardlink)) fail("file_exists", 409);
      if (existing?.isSymbolicLink()) fail("symlink_not_allowed", 403);
      if (hardlink) return link(source, target);
      if (overwrite) return rename(source, target);
      if (before.isDirectory()) await mkdir(target, { mode: 448 });
      else await link(source, target);
      const claimed = await at(targetDir, to);
      try {
        if ((await at(sourceDir, from))?.ino !== before.ino || !before.isDirectory() && claimed?.ino !== before.ino) fail("file_changed", 409);
        if (before.isDirectory()) await rename(source, target);
        else await unlink(source);
      } catch (error) {
        if (claimed && (await at(targetDir, to))?.ino === claimed.ino)
          await (before.isDirectory() ? rmdir(target) : unlink(target)).catch(() => {
          });
        throw error;
      }
    }));
  }
  function write(input) {
    const { text: text2 } = input;
    if (typeof text2 !== "string" || Buffer.byteLength(text2) > maxText || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text2)) fail("invalid_text");
    return withParent(input.path, async (parent, name2) => {
      const current = await at(parent, name2);
      const target = join2(fdPath(parent), name2);
      if (current) {
        regular(current);
        await textChunk(target, maxText, 0);
      }
      const stage = join2(fdPath(parent), ".loom-write-" + randomUUID());
      const file = await open(stage, "wx", current ? Number(current.mode) & 511 : 420);
      try {
        try {
          await file.writeFile(text2);
          await file.sync();
        } finally {
          await file.close();
        }
        if (current) {
          if ((await at(parent, name2))?.ino !== current.ino) fail("file_changed", 409);
          await rename(stage, target);
        } else await link(stage, target);
      } finally {
        await unlink(stage).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    });
  }
  function remove(input, signal) {
    const recursive = boolean(input.recursive);
    return withParent(input.path, async (parent, name2, path, root) => {
      const value = await at(parent, name2);
      if (!value) fail("file_not_found", 404);
      const expected = input.expectedInode;
      if (expected !== void 0 && String(value.ino) !== expected) fail("file_changed", 409);
      const before = info(value, path);
      async function check(dir, member, path2, deleting) {
        signal?.throwIfAborted();
        if (protectedPath(root, path2)) fail("file_path_forbidden", 403);
        const target = join2(fdPath(dir), member);
        const meta = await at(dir, member);
        if (!meta) return;
        if (meta.dev !== value.dev) fail("different_filesystem", 409);
        if (!meta.isDirectory()) {
          if (deleting) await unlink(target);
          return;
        }
        if (recursive) {
          const children = await openDirectory(target);
          try {
            const handle = await opendir(fdPath(children));
            for await (const entry of handle) await check(children, entry.name, join2(path2, entry.name), deleting);
          } finally {
            await children.close();
          }
        }
        if (deleting) await rmdir(target);
      }
      if (recursive) await check(parent, name2, path, false);
      await check(parent, name2, path, true);
      return { deleted: before };
    });
  }
  async function request2(method, endpoint, query, input, signal) {
    try {
      if (!roots.length) fail("files_disabled", 404);
      if (method === "GET") {
        const path = query.get("path");
        switch (endpoint) {
          case "/files/list":
            return await list(path, query, signal);
          case "/files/stat":
            return await stat3(path);
          case "/files/search":
            return await search(path, query, signal);
          case "/files/du":
            return await diskUsage(path, query, signal);
          case "/files/read":
            return await withParent(path, (dir, name2) => textChunk(
              join2(fdPath(dir), name2),
              integer(query.get("limit"), 64 * 1024, 4, maxText),
              integer(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER)
            ));
        }
      }
      if (method === "DELETE" && endpoint === "/files") return await remove(input, signal);
      if (method !== "POST") fail("file_route_not_found", 404);
      switch (endpoint) {
        case "/files/mkdir":
          await makeDirectory(input);
          break;
        case "/files/move":
          await transfer(input, false);
          break;
        case "/files/hardlink":
          await transfer(input, true);
          break;
        case "/files/write":
          await write(input);
          break;
        default:
          fail("file_route_not_found", 404);
      }
      return { ok: true };
    } catch (error) {
      if (status[error.code]) fail(...status[error.code]);
      throw error;
    }
  }
  return { request: request2, fileRoots: roots.map((item) => item.path) };
}

// deploy/docker-agent/details.mjs
import { constants } from "node:fs";
import { open as open2, realpath as realpath2 } from "node:fs/promises";
import { isAbsolute as isAbsolute2, relative as relative2 } from "node:path";
function within2(root, path) {
  const rel = relative2(root, path);
  return !rel || !isAbsolute2(rel) && rel !== ".." && !rel.startsWith("../");
}
function publishedPorts(container) {
  const config = container.HostConfig?.PortBindings ?? {};
  return Object.entries({ ...config, ...container.NetworkSettings?.Ports }).flatMap(([containerPort, active]) => {
    const bindings = active?.length ? active : config[containerPort];
    return (bindings?.length ? bindings : [{}]).map((binding) => ({
      containerPort,
      host: binding.HostIp ?? "",
      hostPort: binding.HostPort ?? ""
    }));
  });
}
function inspectDetails(container, state, token) {
  const { Config: config = {}, HostConfig: host = {}, State: raw = {} } = container;
  const secrets = secretValues(container, token);
  const redact = (value) => safeLog(value ?? "", secrets, { keepUrls: true });
  const args = (values) => {
    let nextSecret = false;
    return (values ?? []).map((value) => {
      const hidden = nextSecret;
      nextSecret = /^--?[^=]+$/.test(value) && sensitiveKey(value);
      return hidden ? "[REDACTED]" : redact(value);
    });
  };
  const environment = (config.Env ?? []).map((entry) => {
    const at2 = entry.indexOf("=");
    const key = at2 < 0 ? entry : entry.slice(0, at2);
    const value = at2 < 0 ? "" : entry.slice(at2 + 1);
    return { key: redact(key), value: sensitiveKey(key) ? "[REDACTED]" : redact(value) };
  });
  const health = config.Healthcheck;
  return {
    id: container.Id,
    name: redact(containerName(container.Name)),
    image: redact(config.Image),
    createdAt: container.Created,
    startedAt: raw.StartedAt,
    finishedAt: raw.FinishedAt,
    ...state,
    restartPolicy: {
      name: redact(host.RestartPolicy?.Name),
      maximumRetryCount: host.RestartPolicy?.MaximumRetryCount ?? 0
    },
    ports: publishedPorts(container),
    mounts: (container.Mounts ?? []).map((mount) => ({
      type: redact(mount.Type),
      source: redact(mount.Source),
      destination: redact(mount.Destination),
      writable: mount.RW === true
    })),
    networks: Object.entries(container.NetworkSettings?.Networks ?? {}).map(([name2, net]) => ({
      name: redact(name2),
      ip: net.IPAddress ?? "",
      ip6: net.GlobalIPv6Address ?? "",
      gateway: net.Gateway ?? ""
    })),
    healthcheck: health ? {
      test: args(health.Test),
      intervalNs: health.Interval,
      timeoutNs: health.Timeout,
      startPeriodNs: health.StartPeriod,
      retries: health.Retries
    } : null,
    healthLog: (raw.Health?.Log ?? []).map(({ Start, End, ExitCode, Output }) => ({
      start: Start,
      end: End,
      exitCode: ExitCode,
      output: redact(Output)
    })),
    command: args(config.Cmd),
    entrypoint: args(config.Entrypoint),
    labels: Object.entries(config.Labels ?? {}).map(([key, value]) => ({
      key: redact(key),
      value: sensitiveKey(key) ? "[REDACTED]" : redact(value)
    })),
    environment
  };
}
var opaqueSection = /^(?:environment|env_file|secrets|args|labels|annotations|command|entrypoint|healthcheck|include|configs|driver_opts|credential_spec|x-.+)$/i;
var plainKey = /^(?:[\w.-]+|"[\w.-]+"|'[\w.-]+')$/;
var simpleField = /^(?:version|image|container_name|restart|hostname|user|working_dir|network_mode|pid|ipc|driver|external|name|replicas|published|target|protocol|mode|read_only|privileged|subnet|gateway|mem_limit|cpus|init)$/;
var plainValue = /^(?:"[\w./:@%+-]+"|'[\w./:@%+-]+'|[\w./:@%+-]+)$/;
var simpleList = /^(?:ports|expose|volumes|networks|depends_on|profiles)$/;
function redactCompose(source, secrets) {
  let maskedIndent = null, listIndent = null;
  return source.split(/\r?\n/).map((line) => {
    const [, indentation, raw] = /^(\s*)(.*)$/.exec(line);
    if (!raw || raw.startsWith("#")) return raw ? indentation + "# [REDACTED]" : "";
    if (maskedIndent !== null && indentation.length > maskedIndent) return "";
    maskedIndent = null;
    if (listIndent !== null && indentation.length <= listIndent) listIndent = null;
    if (listIndent !== null && raw.startsWith("- ") && plainValue.test(raw.slice(2)))
      return safeLog(line, secrets, { keepUrls: true });
    const split = /^(.*?):(?:\s+|$)(.*)$/.exec(raw);
    const key = split?.[1], value = split?.[2];
    if (key && plainKey.test(key)) {
      const simpleKey = key.replace(/^['"]|['"]$/g, "");
      const mask = sensitiveKey(simpleKey) || opaqueSection.test(simpleKey) || value && !(simpleField.test(simpleKey) && plainValue.test(value));
      if (mask) {
        maskedIndent = indentation.length;
        return safeLog(indentation + key + ': "[REDACTED]"', secrets, { keepUrls: true });
      }
      if (!value && simpleList.test(simpleKey)) listIndent = indentation.length;
      return safeLog(line, secrets, { keepUrls: true });
    }
    maskedIndent = indentation.length;
    return indentation + (/^- /.test(raw) ? '- "[REDACTED]"' : "# [REDACTED]");
  }).join("\n");
}
async function composeSources(files, roots, containers, token) {
  const secrets = [...new Set(containers.flatMap((container) => secretValues(container, token)))];
  let remaining = 1024 * 1024;
  const result = [];
  for (const path of files) {
    const actual = await realpath2(path).catch(() => "");
    if (!actual || !roots.some((root) => within2(root, path) && within2(root, actual)))
      throw new AgentError("compose_path_forbidden", 403);
    const file = await open2(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => {
      throw new AgentError("compose_unavailable", 404);
    });
    try {
      if (process.platform === "linux") {
        const opened = await realpath2("/proc/self/fd/" + file.fd).catch(() => "");
        if (!opened || !roots.some((root) => within2(root, opened)))
          throw new AgentError("compose_path_forbidden", 403);
      }
      const stat3 = await file.stat();
      if (!stat3.isFile()) throw new AgentError("compose_path_forbidden", 403);
      const size = stat3.size;
      if (size > remaining) throw new AgentError("compose_too_large", 413);
      const bytes = Buffer.alloc(size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== size) throw new AgentError("compose_changed", 409);
      remaining -= size;
      result.push({ path, content: redactCompose(bytes.subarray(0, size).toString("utf8"), secrets) });
    } finally {
      await file.close();
    }
  }
  return { files: result };
}

// deploy/docker-agent/management.mjs
var actions = /* @__PURE__ */ new Map([["start", startContainer], ["stop", stopContainer], ["restart", restartContainer]]);
var encode2 = encodeURIComponent;
var previousTag = (tag) => /-prev(?:$|[-_.])/.test(tag.split("/").at(-1)?.split(":").at(-1) ?? "");
var number2 = (value) => Number.isFinite(value) && value >= 0 ? value : null;
var count = (values) => values.reduce((total, value) => total + (number2(value) ?? 0), 0);
var digest = /^sha256:[a-f0-9]{64}$/;
var volumeName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/;
var stopped = /* @__PURE__ */ new Set(["created", "exited", "dead"]);
function groupStacks(rows) {
  const groups = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (!row.compose || row.restoreOnly) continue;
    const group = groups.get(row.compose.stack) ?? [];
    group.push(row);
    groups.set(row.compose.stack, group);
  }
  return groups;
}
var attention = (row) => row.healthStatus === "unhealthy" || row.oomKilled || ["dead", "restarting"].includes(row.state) || row.state === "exited" && row.exitCode !== null && row.exitCode !== 0;
function stackSummaries(groups, isProtected) {
  return [...groups].map(([stack, members]) => ({
    stack,
    total: members.length,
    services: new Set(members.map((row) => row.compose.service)).size,
    running: members.filter(({ public: row }) => row.state === "running").length,
    attention: members.filter(({ public: row }) => attention(row)).length,
    configFiles: [...new Set(members.flatMap((row) => row.compose.files))],
    selfLocked: members.some(({ public: row }) => row.selfLocked),
    protected: members.some(isProtected)
  }));
}
function canChangeContainer(row, operation, isProtected) {
  if (row.public.selfLocked) throw new AgentError("host_self_lock", 403);
  if (row.restoreOnly) throw new AgentError("restore_only_container", 409);
  if (operation !== "start" && isProtected(row)) throw new AgentError("service_protected", 403);
  if (operation === "remove" && (row.container.State?.Running || !stopped.has(row.public.state)))
    throw new AgentError("container_must_be_stopped", 409);
}
async function changeContainer(engine, row, operation) {
  const action = operation === "remove" ? removeContainer : actions.get(operation);
  if (!action) throw new AgentError("invalid_lifecycle");
  await action(engine, row.container.Id);
}
async function changeStack(engine, members, operation, isProtected) {
  if (!actions.has(operation)) throw new AgentError("invalid_lifecycle");
  const allowed = (row) => operation !== "start" || !row.public.selfLocked;
  for (const row of members.filter(allowed)) canChangeContainer(row, operation, isProtected);
  const results = [];
  for (const row of members) {
    if (!allowed(row)) {
      results.push({ containerName: row.public.containerName, ok: true, skipped: "host_self_lock" });
      continue;
    }
    try {
      if ((operation !== "start" || row.public.state !== "running") && (operation !== "stop" || !stopped.has(row.public.state)))
        await changeContainer(engine, row, operation);
      results.push({ containerName: row.public.containerName, ok: true });
    } catch (error) {
      results.push({
        containerName: row.public.containerName,
        ok: false,
        error: error instanceof AgentError ? error.code : "docker_operation_failed"
      });
    }
  }
  return { ok: results.every((row) => row.ok), items: results };
}
function snapshot(row, current, earlier) {
  const { cpu_stats: cpu = {}, precpu_stats: before = {}, memory_stats: mem = {}, networks } = current;
  const previous = before.system_cpu_usage > 0 ? before : earlier?.cpu_stats;
  const cpuDelta = cpu.cpu_usage?.total_usage - previous?.cpu_usage?.total_usage;
  const sysDelta = cpu.system_cpu_usage - previous?.system_cpu_usage;
  const cores = cpu.online_cpus || cpu.cpu_usage?.percpu_usage?.length;
  const cache = mem.stats?.total_inactive_file ?? mem.stats?.inactive_file ?? 0;
  const usage = number2(mem.usage) === null ? null : Math.max(0, mem.usage - cache);
  const limit = number2(mem.limit);
  const interfaces = networks && Object.values(networks);
  return {
    containerId: row.Id,
    cpuPercent: cores && cpuDelta >= 0 && sysDelta > 0 ? cpuDelta / sysDelta * cores * 100 : null,
    memUsageBytes: usage,
    memLimitBytes: limit,
    memPercent: usage !== null && limit > 0 ? usage / limit * 100 : null,
    netRxBytes: interfaces ? count(interfaces.map((net) => net.rx_bytes)) : null,
    netTxBytes: interfaces ? count(interfaces.map((net) => net.tx_bytes)) : null
  };
}
function management(engine, { wait, rollbackImages }) {
  const containers = () => engine("GET", "/containers/json?all=1");
  let statsCache, statsRequest;
  let previousStats = /* @__PURE__ */ new Map();
  async function stats() {
    if (statsCache?.until > Date.now()) return statsCache.items;
    if (statsRequest) return statsRequest;
    statsRequest = (async () => {
      const running = (await containers()).filter((row) => row.State === "running");
      const samples = /* @__PURE__ */ new Map(), items = [];
      const read = (id) => engine("GET", "/containers/" + encode2(id) + "/stats?stream=false&one-shot=true", void 0, [404, 409]);
      for (let offset = 0; offset < running.length; offset += 8) {
        const results = await Promise.allSettled(running.slice(offset, offset + 8).map(async (row) => {
          let current = await read(row.Id);
          if (!current?.cpu_stats) return;
          let earlier = previousStats.get(row.Id);
          if (!earlier && !(current.precpu_stats?.system_cpu_usage > 0)) {
            earlier = current;
            await wait(1e3);
            current = await read(row.Id);
            if (!current?.cpu_stats) return;
          }
          samples.set(row.Id, current);
          return snapshot(row, current, earlier);
        }));
        for (const result of results)
          if (result.status === "fulfilled" && result.value) items.push(result.value);
      }
      previousStats = samples;
      statsCache = { items, until: Date.now() + 4e3 };
      return items;
    })();
    try {
      return await statsRequest;
    } finally {
      statsRequest = void 0;
    }
  }
  async function images() {
    const [rows, all] = await Promise.all([engine("GET", "/images/json"), containers()]);
    const used = new Set(all.map((row) => row.ImageID).filter(Boolean));
    const rollback = rollbackImages();
    return rows.map((row) => {
      const repoTags = (row.RepoTags ?? []).filter((tag) => tag && tag !== "<none>:<none>");
      const isPrevTag = repoTags.some(previousTag) || rollback.has(row.Id);
      return {
        id: row.Id,
        repoTags,
        inUse: used.has(row.Id),
        isPrevTag,
        dangling: !repoTags.length && !(row.RepoDigests ?? []).some((tag) => tag && tag !== "<none>@<none>"),
        sizeBytes: number2(row.Size),
        created: number2(row.Created)
      };
    });
  }
  async function deleteImage(id) {
    if (!digest.test(id)) throw new AgentError("invalid_image");
    const image = (await images()).find((row) => row.id === id);
    if (!image) throw new AgentError("image_not_found", 404);
    if (image.inUse || image.isPrevTag) throw new AgentError(image.inUse ? "image_in_use" : "rollback_image_protected", 409);
    await engine("DELETE", "/images/" + encode2(id) + "?force=false&noprune=true");
    return { ok: true };
  }
  async function pruneImages() {
    const dangling = (await images()).filter((row) => row.dangling && !row.inUse);
    const candidates = new Set(dangling.filter((row) => !row.isPrevTag).map((row) => row.id));
    if (!candidates.size) return { deleted: 0, reclaimedBytes: 0 };
    if (dangling.some((row) => row.isPrevTag)) throw new AgentError("rollback_image_protected", 409);
    const filters = encode2(JSON.stringify({ dangling: ["true"] }));
    const result = await engine("POST", "/images/prune?filters=" + filters);
    return {
      deleted: new Set((result?.ImagesDeleted ?? []).map((row) => row.Deleted).filter((id) => candidates.has(id))).size,
      reclaimedBytes: number2(result?.SpaceReclaimed) ?? 0
    };
  }
  async function volumes() {
    const [response, all] = await Promise.all([engine("GET", "/volumes"), containers()]);
    const references = /* @__PURE__ */ new Map();
    for (const row of all) for (const mount of row.Mounts ?? []) {
      if (mount.Type !== "volume" || !mount.Name) continue;
      if (!references.has(mount.Name)) references.set(mount.Name, /* @__PURE__ */ new Set());
      references.get(mount.Name).add(containerName(row.Names?.[0]) || row.Id.slice(0, 12));
    }
    return (response?.Volumes ?? []).map((row) => {
      const usedBy = [...references.get(row.Name) ?? []];
      return { name: row.Name, driver: row.Driver, mountpoint: row.Mountpoint, inUse: Boolean(usedBy.length), usedBy };
    });
  }
  async function deleteVolume(name2) {
    if (!volumeName.test(name2)) throw new AgentError("invalid_volume");
    const volume = (await volumes()).find((row) => row.name === name2);
    if (!volume) throw new AgentError("volume_not_found", 404);
    if (volume.inUse) throw new AgentError("volume_in_use", 409);
    await engine("DELETE", "/volumes/" + encode2(name2) + "?force=false");
    return { ok: true };
  }
  async function networks() {
    const all = await engine("GET", "/networks");
    return Promise.all(all.map(async (network) => {
      const detail = await engine("GET", "/networks/" + encode2(network.Id), void 0, [404]);
      return {
        id: network.Id,
        name: network.Name,
        driver: network.Driver,
        scope: network.Scope,
        subnets: (detail?.IPAM?.Config ?? network.IPAM?.Config ?? []).map(({ Subnet, Gateway }) => ({ subnet: Subnet, gateway: Gateway })),
        containers: Object.entries(detail?.Containers ?? {}).map(([id, row]) => ({
          id,
          name: row.Name,
          ip: row.IPv4Address,
          ip6: row.IPv6Address
        }))
      };
    }));
  }
  return { stats, images, deleteImage, pruneImages, volumes, deleteVolume, networks };
}

// deploy/nas-docker-agent.mjs
var exec = promisify(execFile);
var name = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/;
var keyPattern = /^(?:compose:[a-zA-Z0-9][\w.-]*:[a-zA-Z0-9][\w.-]*|standalone:[a-zA-Z0-9][\w.-]*)$/;
var runPattern = /^run_[a-f0-9-]{1,80}$/;
var lockedName = /^(?:loom|nas-hub|nas-docker-agent|debian-runtime)(?:-|$)/i;
var finished = /* @__PURE__ */ new Set(["updated", "starting", "check_logs", "failed"]);
var encode3 = encodeURIComponent;
var agentVersion = "2.4.0";
var identityPattern = /^[a-f0-9]{64}$/;
async function defaultRun(binary, args, timeout, options = {}) {
  const { both, ...rest } = options;
  const result = await exec(binary, args, {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    ...rest
  });
  return both ? result.stdout + "\n" + result.stderr : result.stdout;
}
async function privateJson(path, data) {
  const tmp = path + "." + randomUUID2();
  await writeFile(tmp, JSON.stringify(data), { mode: 384, flag: "wx" });
  await rename2(tmp, path);
}
function containerStatus(row) {
  return {
    state: row.State?.Status ?? "unknown",
    healthStatus: row.State?.Health?.Status ?? null,
    exitCode: row.State?.ExitCode ?? null,
    oomKilled: row.State?.OOMKilled === true,
    restartCount: row.RestartCount ?? 0
  };
}
async function canConnect(proxy) {
  if (!proxy) return false;
  const url = new URL(proxy);
  return new Promise((resolve) => {
    const port = Number(
      url.port || { "http:": 80, "https:": 443, "socks5:": 1080 }[url.protocol]
    );
    const socket = createConnection({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port
    });
    const done = (answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(1e3, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
async function createDockerAgent({
  token,
  stateDir,
  dockerBin = "docker",
  dockerHost,
  craneBin = "crane",
  composeRoots = [],
  fileRoots = [],
  fileDeniedPaths = [],
  defaultProxyUrl,
  defaultProtectedPatterns = ["mihomo", "clash"],
  selfLockContainers = [],
  insecureRegistries = [],
  run = defaultRun,
  engine = dockerEngine(),
  selfId = process.env.HOSTNAME,
  wait = delay,
  hostSnapshot = "/run/nashub/diagnostics/snapshot.json",
  captureHost: captureHost2
}) {
  if (typeof token !== "string" || token.length < 32 || !isAbsolute3(stateDir ?? ""))
    throw new Error("Docker agent token and absolute state directory required");
  if (!composeRoots.every((root) => isAbsolute3(root) && root !== "/"))
    throw new Error("Compose roots must be absolute directories");
  if (defaultProxyUrl) defaultProxyUrl = proxyAddress(defaultProxyUrl);
  const auth = Buffer.from("Bearer " + token);
  const historyFile = join3(stateDir, "history.json");
  const tmpDir = join3(stateDir, "tmp");
  const specDir = join3(stateDir, "standalone");
  const jobsDir = join3(stateDir, "updates");
  await Promise.all(
    [tmpDir, specDir, jobsDir].map(
      (path) => mkdir2(path, { recursive: true, mode: 448 })
    )
  );
  const history = JSON.parse(
    await readFile2(historyFile, "utf8").catch((error) => {
      if (error.code === "ENOENT") return "{}";
      throw error;
    })
  );
  const dockerEnv = { ...process.env, TMPDIR: tmpDir };
  if (dockerHost) {
    delete dockerEnv.DOCKER_CONTEXT;
    dockerEnv.DOCKER_HOST = dockerHost;
  }
  const docker = (args, timeout = 6e4, options) => run(dockerBin, args, timeout, {
    ...options,
    env: dockerEnv
  });
  const registry = createRegistry({
    run,
    docker,
    tmpDir,
    craneBin,
    insecureRegistries
  });
  let mutating = false;
  const resources = management(engine, {
    wait,
    rollbackImages: () => new Set(Object.values(history).map((row) => row.oldImageId).filter(Boolean))
  });
  const files = await createFiles(fileRoots, fileDeniedPaths);
  const diagnostics = createDiagnostics({ docker, stats: resources.stats, token, path: hostSnapshot, captureHost: captureHost2 });
  async function mutate(callback) {
    if (mutating) throw new AgentError("another_docker_change_running", 409);
    mutating = true;
    try {
      return await callback();
    } finally {
      mutating = false;
    }
  }
  function isLocked(container, stack, service) {
    const labels = container.Config?.Labels ?? {};
    const fields = [
      containerName(container.Name),
      stack ?? labels["com.docker.compose.project"],
      service ?? labels["com.docker.compose.service"]
    ].filter(Boolean);
    return fields.some(
      (field) => lockedName.test(field) || selfLockContainers.includes(field)
    ) || selfId && /^[a-f0-9]{12,64}$/.test(selfId) && container.Id.startsWith(selfId) || selfLockContainers.includes(container.Id);
  }
  async function composeDefinition(container, cache) {
    const labels = container.Config?.Labels ?? {};
    const stack = labels["com.docker.compose.project"];
    const service = labels["com.docker.compose.service"];
    if (!name.test(stack ?? "") || !name.test(service ?? "") || labels["com.docker.compose.oneoff"]?.toLowerCase() === "true")
      return null;
    const files2 = (labels["com.docker.compose.project.config_files"] ?? "").split(",").filter(Boolean);
    if (!files2.length || files2.length > 16) return null;
    const cwd = labels["com.docker.compose.project.working_dir"] || dirname2(files2[0]);
    const cacheKey = JSON.stringify([stack, cwd, files2]);
    if (!cache.has(cacheKey)) {
      const load = async () => {
        for (const path of [cwd, ...files2]) {
          if (!isAbsolute3(path) || !composeRoots.some((root) => within2(root, path)))
            return null;
          const actual = await realpath3(path);
          if (!composeRoots.some((root) => within2(root, actual))) return null;
        }
        const args = [
          "compose",
          "--project-directory",
          cwd,
          "-p",
          stack,
          ...files2.flatMap((file) => ["-f", file])
        ];
        const definition2 = JSON.parse(
          await docker([...args, "config", "--format", "json"], 12e3)
        );
        return { args, services: definition2.services };
      };
      cache.set(
        cacheKey,
        load().catch(() => null)
      );
    }
    const definition = await cache.get(cacheKey);
    if (!definition || !Object.hasOwn(definition.services ?? {}, service))
      return null;
    return {
      stack,
      service,
      files: files2,
      args: definition.args,
      image: definition.services[service].image
    };
  }
  async function discover() {
    const listed = await engine("GET", "/containers/json?all=1");
    const containers = (await Promise.all(listed.map((item) => inspect(engine, item.Id)))).filter(Boolean);
    const byId = new Map(
      containers.map((container) => [container.Id, container])
    );
    const previous = /* @__PURE__ */ new Map();
    for (const record of Object.values(history)) {
      const prev = byId.get(record.prevContainerId);
      if (prev && containerName(prev.Name) === record.prevContainerName)
        previous.set(prev.Id, record);
    }
    const composeCache = /* @__PURE__ */ new Map();
    const rows = await Promise.all(
      containers.map(async (container) => {
        const prev = previous.get(container.Id);
        if (prev && !container.State?.Running) return null;
        const compose = await composeDefinition(container, composeCache);
        const hostname = containerName(container.Name);
        const targetKey = compose ? "compose:" + compose.stack + ":" + compose.service : "standalone:" + hostname;
        const record = history[targetKey];
        const image = container.Config?.Image ?? "";
        const imageId = container.Image;
        const selfLocked = Boolean(
          isLocked(container, compose?.stack, compose?.service)
        );
        const resident = byId.get(record?.prevContainerId);
        const canRollback = Boolean(
          record?.oldImageId && (compose ? (await registry.inspectImage(record.oldImageId))?.Id === record.oldImageId : resident && (containerName(resident.Name) === record.prevContainerName ? !record.newId || record.newId === container.Id : resident.Id === container.Id && hostname === record.containerName))
        );
        const last = record?.lastRunId && record.newImageId === imageId ? await readJob(record.lastRunId) : null;
        return {
          container,
          compose,
          public: {
            targetKey,
            sourceType: compose ? "compose" : "standalone",
            ...compose && { stack: compose.stack, service: compose.service },
            containerName: hostname,
            containerId: container.Id,
            image,
            normalizedImage: canonicalTag(image),
            imageId,
            ports: publishedPorts(container).filter((port) => port.hostPort).map((port) => port.hostPort),
            ...containerStatus(container),
            selfLocked,
            ...selfLocked && { selfLockReason: "host_self_lock" },
            canRollback,
            ...last && {
              lastUpdate: {
                phase: last.operation === "rollback" && last.phase === "updated" ? "restored" : last.phase,
                error: last.error
              }
            },
            ...canRollback && { previousVersion: record.oldImageId }
          }
        };
      })
    );
    for (const record of previous.values()) {
      const targetKey = "standalone:" + record.containerName;
      if (rows.some((row) => row?.public.targetKey === targetKey)) continue;
      const container = byId.get(record.prevContainerId);
      if (container.State?.Running) continue;
      const selfLocked = Boolean(isLocked(container));
      rows.push({
        container,
        compose: null,
        restoreOnly: true,
        public: {
          targetKey,
          containerId: container.Id,
          sourceType: "standalone",
          containerName: record.containerName,
          image: record.declaredRepoTag,
          normalizedImage: record.declaredRepoTag,
          imageId: record.oldImageId,
          ...containerStatus(container),
          selfLocked,
          restoreOnly: true,
          canRollback: true,
          previousVersion: record.oldImageId
        }
      });
    }
    return rows.filter(Boolean);
  }
  function locate(rows, targetKey, containerId) {
    if (typeof targetKey !== "string" || !keyPattern.test(targetKey))
      throw new AgentError("invalid_target");
    if (containerId != null && !identityPattern.test(containerId))
      throw new AgentError("invalid_container_id");
    const matching = rows.filter((row) => row.public.targetKey === targetKey);
    if (!matching.length) throw new AgentError("container_not_found", 404);
    if (containerId != null) {
      const selected = matching.find((row) => row.container.Id === containerId);
      if (!selected) throw new AgentError("container_changed", 409);
      return selected;
    }
    if (matching.length !== 1)
      throw new AgentError("ambiguous_compose_service", 409);
    return matching[0];
  }
  async function readLogs(container, tail, { since, timestamps = false, withCursor = false } = {}) {
    const secrets = secretValues(container, token);
    const args = ["logs", "--tail", String(tail)];
    if (since != null) args.push("--since", String(since));
    if (timestamps || withCursor) args.push("--timestamps");
    const stdout = await docker(
      [...args, container.Id],
      1e4,
      { both: true }
    ).catch(() => "[Docker logs unavailable]");
    const entries2 = stdout.trimEnd().split(/\r?\n/).filter(Boolean).map((line) => {
      const stamp = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) (.*)$/.exec(line);
      return { timestamp: stamp?.[1] ?? null, text: safeLog(stamp?.[2] ?? line, secrets) };
    });
    if (withCursor) entries2.sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""));
    const lines = entries2.slice(-tail);
    return {
      ...containerStatus(container),
      lines: lines.map(({ timestamp, text: text2 }) => timestamps && timestamp ? timestamp + " " + text2 : text2),
      ...withCursor && { entries: lines, cursor: Math.floor(Date.parse(lines.findLast((line) => line.timestamp)?.timestamp) / 1e3) || null },
      healthLog: (container.State?.Health?.Log ?? []).map(
        ({ Output }) => safeLog(Output, secrets)
      )
    };
  }
  async function observe(id) {
    let deadline;
    for (; ; ) {
      const container = await inspect(engine, id);
      if (!container) throw new AgentError("container_not_found", 404);
      const status2 = containerStatus(container);
      const failing = status2.oomKilled || ["exited", "dead", "restarting"].includes(status2.state) || status2.healthStatus === "unhealthy";
      if (failing)
        return {
          phase: "check_logs",
          containerState: status2,
          logsTail: await readLogs(container, 100)
        };
      if (status2.healthStatus === "healthy" && status2.state === "running")
        return { phase: "updated", containerState: status2 };
      deadline ??= Date.now() + (status2.healthStatus ? Math.min(
        (container.Config?.Healthcheck?.StartPeriod ?? 0) / 1e6 + 3e4,
        9e4
      ) : 1e4);
      if (Date.now() >= deadline)
        return {
          phase: status2.state === "running" && !status2.healthStatus ? "updated" : "starting",
          containerState: status2
        };
      await wait(500);
    }
  }
  async function saveHistory(key, entry) {
    const next = { ...history };
    if (entry) next[key] = entry;
    else delete next[key];
    await privateJson(historyFile, next);
    if (entry) history[key] = entry;
    else delete history[key];
  }
  async function composeUp(row, expectedImage) {
    const { args, service, stack } = row.compose;
    await docker(
      [
        ...args,
        "up",
        "-d",
        "--no-deps",
        "--pull",
        "never",
        "--no-build",
        "--force-recreate",
        service
      ],
      18e4
    );
    const listed = await engine(
      "GET",
      "/containers/json?all=1&filters=" + encode3(
        JSON.stringify({
          label: [
            "com.docker.compose.project=" + stack,
            "com.docker.compose.service=" + service
          ]
        })
      )
    );
    const inspected = (await Promise.all(listed.map(({ Id }) => inspect(engine, Id)))).filter(
      (container) => container && container.Config?.Labels?.["com.docker.compose.oneoff"]?.toLowerCase() !== "true"
    );
    if (inspected.length !== 1 || inspected[0].Image !== expectedImage)
      throw new AgentError("unexpected_recreated_image");
    return inspected[0].Id;
  }
  async function standaloneReplace(row, spec, record, previous) {
    const original = row.container;
    const stale = await inspect(engine, record.prevContainerName);
    if (stale && (stale.Id !== previous?.prevContainerId || stale.State?.Running))
      throw new AgentError("previous_container_name_occupied", 409);
    await privateJson(join3(specDir, record.containerName + ".json"), spec);
    if (stale) await removeContainer(engine, stale.Id);
    await stopContainer(engine, original.Id);
    await renameContainer(engine, original.Id, record.prevContainerName);
    let created;
    try {
      created = await engine(
        "POST",
        "/containers/create?name=" + encode3(record.containerName),
        spec.create
      );
    } catch (error) {
      if (await inspect(engine, record.containerName)) throw error;
      await renameContainer(engine, original.Id, record.containerName);
      await docker(["image", "tag", record.oldImageId, record.declaredRepoTag]);
      if (original.State?.Running) await startContainer(engine, original.Id);
      await saveHistory(row.public.targetKey, null);
      throw error;
    }
    await saveHistory(row.public.targetKey, { ...record, newId: created.Id });
    for (const [network, endpoint] of spec.additionalNetworks)
      await engine("POST", "/networks/" + encode3(network) + "/connect", {
        Container: created.Id,
        EndpointConfig: endpoint
      });
    await startContainer(engine, created.Id);
    return created.Id;
  }
  async function update(row, input, phase, runId) {
    const { targetKey, imageId } = row.public;
    if (row.restoreOnly) throw new AgentError("restore_previous_first", 409);
    if (!row.compose && row.container.HostConfig?.AutoRemove)
      throw new AgentError("auto_remove_container", 409);
    if (input.expectedCurrentImageId && input.expectedCurrentImageId !== imageId)
      throw new AgentError("current_image_changed", 409);
    if (input.expectedContainerId && input.expectedContainerId !== row.container.Id)
      throw new AgentError("container_changed", 409);
    const declared = canonicalTag(
      row.compose ? row.compose.image : row.public.image
    );
    if (!declared) throw new AgentError("image_tag_required");
    const net = networkSettings(input, defaultProxyUrl);
    const target = await registry.check({ image: declared, imageId }, net);
    if (target.status === "up_to_date")
      return {
        phase: "updated",
        containerState: containerStatus(row.container)
      };
    if (target.status !== "update_available")
      throw new AgentError(target.errorCode ?? "image_tag_required");
    if (input.targetImageId && input.targetImageId !== target.targetImageId)
      throw new AgentError("target_image_changed", 409);
    const prior = history[targetKey];
    const record = {
      kind: row.public.sourceType,
      declaredRepoTag: declared,
      oldImageId: imageId,
      prevImageTag: declared.slice(0, declared.lastIndexOf(":") + 1) + declared.slice(
        declared.lastIndexOf(":") + 1,
        declared.lastIndexOf(":") + 124
      ) + "-prev",
      newImageId: target.targetImageId,
      lastRunId: runId,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      ...row.compose ? { stack: row.compose.stack, service: row.compose.service } : {
        containerName: row.public.containerName,
        prevContainerId: row.container.Id,
        prevContainerName: row.public.containerName + "-prev"
      }
    };
    const oldImage = await registry.inspectImage(imageId);
    if (oldImage?.Id !== imageId)
      throw new AgentError("previous_image_missing", 409);
    if (!row.compose) {
      const stale = await inspect(engine, record.prevContainerName);
      if (stale && (stale.Id !== prior?.prevContainerId || stale.State?.Running))
        throw new AgentError("previous_container_name_occupied", 409);
    }
    const cached = await registry.pull(declared, target, runId, net);
    const latest = await inspect(engine, row.container.Id);
    if (!latest || latest.Name !== row.container.Name || latest.Image !== imageId)
      throw new AgentError("container_changed", 409);
    if (!row.compose) {
      const stale = await inspect(engine, record.prevContainerName);
      if (stale && (stale.Id !== prior?.prevContainerId || stale.State?.Running))
        throw new AgentError("previous_container_name_occupied", 409);
    }
    await phase("tagging", { cached, previousVersion: imageId });
    await docker(["image", "tag", imageId, record.prevImageTag]);
    await saveHistory(targetKey, record);
    await docker(["image", "tag", target.targetImageId, declared]);
    await phase("recreating");
    const id = row.compose ? await composeUp(row, target.targetImageId) : await standaloneReplace(
      { ...row, container: latest },
      cloneSpec(latest, oldImage, declared),
      record,
      prior
    );
    await phase("observing");
    return observe(id);
  }
  async function rollback(row, phase, runId) {
    const { targetKey } = row.public;
    const record = history[targetKey];
    if (!record || !row.public.canRollback)
      throw new AgentError("previous_version_missing", 409);
    const oldImage = await registry.inspectImage(record.oldImageId);
    if (oldImage?.Id !== record.oldImageId)
      throw new AgentError("previous_image_missing", 409);
    await phase("tagging", { previousVersion: record.oldImageId });
    async function observeRestored(id) {
      await phase("observing");
      const result = await observe(id);
      await saveHistory(targetKey, {
        lastRunId: runId,
        newImageId: record.oldImageId
      });
      return result;
    }
    if (row.compose) {
      if (canonicalTag(row.compose.image) !== record.declaredRepoTag)
        throw new AgentError("compose_image_changed", 409);
      await docker(["image", "tag", record.oldImageId, record.declaredRepoTag]);
      await phase("recreating");
      const id = await composeUp(row, record.oldImageId);
      return observeRestored(id);
    }
    const prev = await inspect(engine, record.prevContainerId);
    const renamedBack = containerName(prev?.Name) === record.containerName;
    if (!prev || prev.Image !== record.oldImageId || !renamedBack && containerName(prev.Name) !== record.prevContainerName)
      throw new AgentError("previous_container_missing", 409);
    await phase("recreating");
    if (!row.restoreOnly && !renamedBack) {
      const current = await inspect(engine, row.public.containerName);
      if (!current || current.Id !== row.container.Id || current.Image !== record.newImageId)
        throw new AgentError("container_changed", 409);
      await stopContainer(engine, current.Id);
      await removeContainer(engine, current.Id);
    }
    await docker(["image", "tag", record.oldImageId, record.declaredRepoTag]);
    if (!renamedBack)
      await renameContainer(engine, prev.Id, record.containerName);
    await startContainer(engine, prev.Id);
    return observeRestored(prev.Id);
  }
  function send(response, status2, body) {
    response.writeHead(status2, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    });
    response.end(JSON.stringify(body));
  }
  async function parse(request2, optional = false, maxBytes = 1e5) {
    let size = 0;
    const chunks = [];
    for await (const chunk of request2) {
      size += chunk.length;
      if (size > maxBytes) throw new AgentError("request_too_large", 413);
      chunks.push(chunk);
    }
    if (optional && !size) return {};
    let value;
    try {
      value = JSON.parse(Buffer.concat(chunks));
    } catch {
      throw new AgentError("invalid_json", 400);
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new AgentError("invalid_request", 400);
    return value;
  }
  function protectedBy(input) {
    if (input.protectedTargets === void 0) {
      return ({ public: row }) => defaultProtectedPatterns.some((pattern) => [row.containerName, row.service].some((value) => value?.toLowerCase().includes(pattern.toLowerCase())));
    }
    if (!Array.isArray(input.protectedTargets) || input.protectedTargets.length > 1e4 || input.protectedTargets.some((key) => typeof key !== "string" || !keyPattern.test(key)))
      throw new AgentError("invalid_protection");
    const keys = new Set(input.protectedTargets);
    return (row) => keys.has(row.public.targetKey);
  }
  async function managementRequest(request2, url) {
    const { pathname: path, searchParams: query } = url;
    const { method } = request2;
    const decoded = (value) => {
      try {
        return decodeURIComponent(value);
      } catch {
        throw new AgentError("invalid_request", 400);
      }
    };
    if (method === "GET") {
      if (path === "/v1/host/diagnostics")
        return query.get("scope") === "disks" ? diagnostics.disks() : diagnostics.capture();
      if (path === "/v1/containers/stats") return resources.stats();
      if (path === "/v1/images") return resources.images();
      if (path === "/v1/volumes") return resources.volumes();
      if (path === "/v1/networks") return resources.networks();
      if (path === "/v1/stacks") {
        const groups = groupStacks(await discover());
        return stackSummaries(groups, protectedBy({}));
      }
    }
    if (method === "POST" && path === "/v1/images/prune") return mutate(resources.pruneImages);
    const asset = /^\/v1\/(images|volumes)\/([^/]+)$/.exec(path);
    if (method === "DELETE" && asset) {
      const id = decoded(asset[2]);
      return mutate(() => asset[1] === "images" ? resources.deleteImage(id) : resources.deleteVolume(id));
    }
    const stack = /^\/v1\/stacks\/([^/]+)\/(compose|start|stop|restart)$/.exec(path);
    if (stack && (stack[2] === "compose" && method === "GET" || stack[2] !== "compose" && method === "POST")) {
      const project = decoded(stack[1]);
      if (!name.test(project)) throw new AgentError("invalid_stack");
      async function members() {
        const group = groupStacks(await discover()).get(project);
        if (!group?.length) throw new AgentError("stack_not_found", 404);
        return group;
      }
      if (stack[2] === "compose") {
        const rows = await members();
        return composeSources(
          [...new Set(rows.flatMap((row2) => row2.compose.files))],
          composeRoots,
          rows.map((row2) => row2.container),
          token
        );
      }
      const isProtected = protectedBy(await parse(request2, true));
      return mutate(async () => changeStack(engine, await members(), stack[2], isProtected));
    }
    const match = /^\/v1\/containers\/([^/]+)(?:\/(inspect|logs|start|stop|restart))?$/.exec(path);
    if (!match) return;
    const operation = match[2];
    const targetKey = decoded(match[1]), containerId = query.get("containerId");
    const row = async () => locate(await discover(), targetKey, containerId);
    if (method === "GET") {
      if (operation === "inspect") {
        const { container } = await row();
        return inspectDetails(container, containerStatus(container), token);
      }
      if (operation === "logs") {
        const byId = identityPattern.test(targetKey);
        const bounded = byId || query.get("bounded") === "1";
        const tail = Number(query.get("tail") ?? (bounded ? 100 : 200));
        const since = query.has("since") ? Number(query.get("since")) : null;
        if (!Number.isInteger(tail) || tail < 1 || tail > (bounded ? 200 : 1e3)) throw new AgentError("invalid_tail");
        if (since !== null && (!Number.isSafeInteger(since) || since < 0)) throw new AgentError("invalid_since");
        if (bounded) {
          if (!byId && (!keyPattern.test(targetKey) || containerId !== null && !identityPattern.test(containerId)))
            throw new AgentError("invalid_target");
          const id = byId ? targetKey : await diagnostics.resolveId(targetKey, containerId);
          const recent = id && await diagnostics.logs(id, { tail, since, timestamps: query.get("timestamps") === "1" });
          if (!recent) throw new AgentError("container_not_found", 404);
          return recent;
        }
        return readLogs((await row()).container, tail, { since, timestamps: query.get("timestamps") === "1", withCursor: true });
      }
    }
    const deleting = method === "DELETE" && !operation;
    if (deleting || method === "POST" && ["start", "stop", "restart"].includes(operation)) {
      const action = deleting ? "remove" : operation;
      const isProtected = protectedBy(await parse(request2, true));
      return mutate(async () => {
        const target = await row();
        canChangeContainer(target, action, isProtected);
        await changeContainer(engine, target, action);
        return { ok: true };
      });
    }
  }
  const active = /* @__PURE__ */ new Map();
  async function readJob(runId) {
    if (!runPattern.test(runId)) throw new AgentError("invalid_run", 400);
    if (active.has(runId)) return active.get(runId);
    const job = JSON.parse(
      await readFile2(join3(jobsDir, runId + ".json"), "utf8").catch((error) => {
        if (error.code === "ENOENT") return "null";
        throw error;
      })
    );
    if (job && !finished.has(job.phase))
      return { ...job, phase: "failed", error: "update_interrupted" };
    return job;
  }
  async function startJob(input, operation, response) {
    const runId = input.runId ?? "run_" + randomUUID2();
    if (!runPattern.test(runId)) throw new AgentError("invalid_run", 400);
    if (mutating) throw new AgentError("another_docker_change_running", 409);
    mutating = true;
    let launched = false;
    try {
      const prior = await readJob(runId);
      if (prior) {
        if (prior.targetKey !== input.targetKey || prior.operation !== operation)
          throw new AgentError("run_target_conflict", 409);
        return send(response, 200, prior);
      }
      const row = locate(await discover(), input.targetKey);
      if (row.public.selfLocked) throw new AgentError("host_self_lock", 403);
      let job = { id: runId, targetKey: row.public.targetKey, operation };
      const phase = async (step, fields = {}) => {
        job = { ...job, ...fields, phase: step };
        await privateJson(join3(jobsDir, runId + ".json"), job);
        active.set(runId, job);
      };
      await phase(operation === "rollback" ? "tagging" : "pulling");
      send(response, 202, job);
      launched = true;
      void (async () => {
        try {
          const { phase: result, ...fields } = operation === "rollback" ? await rollback(row, phase, runId) : await update(row, input, phase, runId);
          await phase(result, fields);
        } catch (error) {
          const reason = error instanceof AgentError ? error.code : "docker_operation_failed";
          const record = history[row.public.targetKey];
          let current;
          if (job.phase === "recreating" || job.phase === "observing") {
            const found = (await discover().catch(() => [])).find(
              (target) => target.public.targetKey === row.public.targetKey && !target.restoreOnly
            );
            if (found && record && found.container.Image === (operation === "update" ? record.newImageId : record.oldImageId))
              current = found.container;
          }
          if (current) {
            const logsTail = await readLogs(current, 100).catch(
              () => void 0
            );
            await phase("check_logs", {
              error: reason,
              containerState: containerStatus(current),
              logsTail
            }).catch(() => {
            });
          } else {
            await phase("failed", { error: reason }).catch(() => {
            });
          }
        } finally {
          active.delete(runId);
          mutating = false;
        }
      })();
    } finally {
      if (!launched) mutating = false;
    }
  }
  const server = createServer(async (request2, response) => {
    const supplied = Buffer.from(request2.headers.authorization ?? "");
    if (supplied.length !== auth.length || !timingSafeEqual(supplied, auth))
      return send(response, 401, { error: "authentication_required" });
    try {
      const url = new URL(request2.url, "http://agent.invalid");
      const path = url.pathname;
      if (request2.method === "GET" && path === "/v1/capabilities") {
        const disk = await statfs(stateDir);
        return send(response, 200, {
          agentVersion,
          management: true,
          hostDiagnostics: true,
          files: files.fileRoots.length > 0,
          fileRoots: files.fileRoots,
          defaultProxyUrl: defaultProxyUrl ?? "",
          proxyReachable: await canConnect(defaultProxyUrl),
          stateDirFreeMb: Math.floor(disk.bavail * disk.bsize / 1048576),
          defaultProtectedPatterns,
          selfLockContainers: [
            "nas-hub",
            "nas-docker-agent",
            "debian-runtime",
            ...selfLockContainers
          ]
        });
      }
      if (request2.method === "GET" && path === "/v1/inventory")
        return send(
          response,
          200,
          (await discover()).map((row) => row.public)
        );
      if (request2.method === "POST" && path === "/v1/registry/check") {
        const input = await parse(request2);
        if (!Array.isArray(input.items) || input.items.length > 250)
          throw new AgentError("invalid_items");
        const rows = await discover();
        const net = networkSettings(input, defaultProxyUrl);
        const items = [];
        for (let offset = 0; offset < input.items.length; offset += 8) {
          items.push(
            ...await Promise.all(
              input.items.slice(offset, offset + 8).map(async ({ targetKey }) => {
                try {
                  const row = locate(rows, targetKey);
                  return {
                    ...row.public,
                    ...await registry.check(row.public, net)
                  };
                } catch (error) {
                  return {
                    targetKey,
                    status: "error",
                    errorCode: error instanceof AgentError ? error.code : "registry_error"
                  };
                }
              })
            )
          );
        }
        return send(response, 200, items);
      }
      if (request2.method === "POST" && ["/v1/updates", "/v1/rollback"].includes(path))
        return await startJob(
          await parse(request2),
          path === "/v1/rollback" ? "rollback" : "update",
          response
        );
      const job = /^\/v1\/updates\/([^/]+)$/.exec(path);
      if (request2.method === "GET" && job) {
        const result2 = await readJob(job[1]);
        return result2 ? send(response, 200, result2) : send(response, 404, { error: "run_not_found" });
      }
      if (/^\/v1\/files(?:\/|$)/.test(path)) {
        const input = request2.method === "GET" ? void 0 : await parse(request2, false, path.endsWith("/write") ? 158e4 : 1e5);
        const controller = new AbortController();
        const close = () => controller.abort();
        response.once?.("close", close);
        try {
          if (response.destroyed) return;
          const signal = request2.signal ? AbortSignal.any([request2.signal, controller.signal]) : controller.signal;
          const result2 = await files.request(request2.method, path.slice(3), url.searchParams, input, signal);
          if (!response.destroyed) send(response, 200, result2);
          return;
        } catch (error) {
          if (!controller.signal.aborted) throw error;
          return;
        } finally {
          response.removeListener?.("close", close);
        }
      }
      const result = await managementRequest(request2, url);
      if (result !== void 0) return send(response, 200, result);
      send(response, 404, { error: "route_not_found" });
    } catch (error) {
      send(response, error instanceof AgentError ? error.status : 502, {
        error: error instanceof AgentError ? error.code : "agent_request_failed"
      });
    }
  });
  server.requestTimeout = 18e4;
  return server;
}
if (import.meta.main) {
  const config = JSON.parse(
    await readFile2(process.env.NASHUB_AGENT_CONFIG, "utf8")
  );
  const token = (await readFile2(process.env.NASHUB_AGENT_TOKEN_FILE, "utf8")).trim();
  const agent = await createDockerAgent({ ...config, token });
  agent.listen(
    Number(process.env.NASHUB_AGENT_PORT ?? 3082),
    process.env.NASHUB_AGENT_HOST ?? "127.0.0.1",
    () => console.log("NAS Docker agent " + agentVersion + " ready")
  );
  const stop = () => {
    agent.close();
    agent.closeAllConnections();
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
  const ttl = Number(process.env.NASHUB_AGENT_TTL_SECONDS ?? 0);
  if (ttl > 0) setTimeout(stop, ttl * 1e3).unref();
}

// deploy/docker-agent/host-probe.mjs
import { execFile as execFile2 } from "node:child_process";
import { open as open3, readFile as readFile3, readdir as readdir2, rename as rename3, stat, writeFile as writeFile2 } from "node:fs/promises";
import { basename as basename2, dirname as dirname3, join as join4 } from "node:path";
import { setTimeout as delay2 } from "node:timers/promises";
import { promisify as promisify2 } from "node:util";
import { pathToFileURL } from "node:url";
var exec2 = promisify2(execFile2);
var diskName = /^(?:sd[a-z]+|nvme\d+n\d+|mmcblk\d+|hd[a-z]+)$/;
var arrayName = /^md\d+$/;
var text = async (path) => readFile3(path, "utf8").catch(() => "");
var entries = async (path) => readdir2(path).catch(() => []);
var metric = (value) => {
  const number3 = Number(value.trim());
  return value.trim() && Number.isFinite(number3) ? number3 : null;
};
var temperature = (reading) => {
  const value = metric(reading);
  return value !== null && value >= -4e4 && value <= 15e4 ? value / 1e3 : null;
};
function processStat(value) {
  const item = /^(\d+) \((.*)\) (\S) (.*)$/s.exec(value.trim());
  if (!item) return;
  const fields = item[4].split(/\s+/);
  const ticks = Number(fields[10]) + Number(fields[11]), start = Number(fields[18]);
  if (!Number.isFinite(ticks) || !Number.isFinite(start)) return;
  return {
    pid: Number(item[1]),
    name: safeLog(item[2], []).replace(/[^a-zA-Z0-9._:/ -]/g, "").slice(0, 32) || "process",
    state: item[3],
    ticks,
    start
  };
}
function processContainer(cgroup) {
  for (const line of cgroup.split("\n")) {
    const match = /(?:^|\/)(?:docker\/([a-f0-9]{64})|docker-([a-f0-9]{64})\.scope)(?:\/|$)/.exec(line.split(":").slice(2).join(":"));
    if (match) return match[1] ?? match[2];
  }
  return null;
}
function commandSummary(raw) {
  const [program, ...args] = raw.split("\0");
  if (!program || !/^[a-z0-9_.+-]+$/i.test(basename2(program))) return null;
  const flags2 = args.flatMap((arg) => /^--[a-z][a-z0-9-]{0,24}$/i.test(arg) && !/token|secret|password|passwd|cookie|credential|auth|private|key|login/i.test(arg) ? [arg] : []);
  return safeLog([basename2(program), ...flags2].join(" "), []).slice(0, 120);
}
async function processMetadata(proc, item) {
  const base = join4(proc, String(item.pid));
  const cgroup = await text(join4(base, "cgroup"));
  let cmdSummary = null;
  try {
    const file = await open3(join4(base, "cmdline"), "r");
    try {
      const buffer = Buffer.alloc(2048);
      const { bytesRead } = await file.read(buffer);
      cmdSummary = commandSummary(buffer.toString("utf8", 0, bytesRead));
    } finally {
      await file.close();
    }
  } catch {
  }
  if (processStat(await text(join4(base, "stat")))?.start !== item.start)
    return { containerId: null, cmdSummary: null };
  return { containerId: processContainer(cgroup), cmdSummary };
}
async function captureProcesses(proc) {
  const cpu = (await text(join4(proc, "stat"))).split("\n", 1)[0].trim().split(/\s+/);
  const ticks = cpu[0] === "cpu" ? cpu.slice(1, 9).reduce((sum, part) => sum + Number(part), 0) : 0;
  const tasks = [];
  for (const entry of await entries(proc)) {
    if (!/^[1-9]\d{0,9}$/.test(entry)) continue;
    const item = processStat(await text(join4(proc, entry, "stat")));
    if (item) tasks.push(item);
  }
  return { ticks, tasks };
}
async function topProcesses(proc, wait) {
  const first = await captureProcesses(proc);
  await wait(500);
  const second = await captureProcesses(proc);
  const previous = new Map(first.tasks.map((item) => [item.pid, item]));
  const total = second.ticks - first.ticks;
  const ranked = [];
  for (const item of second.tasks) {
    const before = previous.get(item.pid);
    const cpuPct = before?.start === item.start && total > 0 ? Math.round(Math.max(0, Math.min(100, 100 * (item.ticks - before.ticks) / total)) * 10) / 10 : null;
    const status2 = await text(join4(proc, String(item.pid), "status"));
    const rss = /^VmRSS:\s*(\d+)\s*kB/m.exec(status2);
    ranked.push({ pid: item.pid, name: item.name, start: item.start, state: item.state, cpuPct, memBytes: rss ? Number(rss[1]) * 1024 : 0 });
  }
  const cpu = [...ranked].sort((a, b) => (b.cpuPct ?? 0) - (a.cpuPct ?? 0) || b.memBytes - a.memBytes);
  const memory = [...ranked].sort((a, b) => b.memBytes - a.memBytes);
  const top = [...new Map([...cpu.slice(0, 4), ...memory.slice(0, 4), ...cpu].map((item) => [item.pid, item])).values()].slice(0, 8);
  return Promise.all(top.map(async ({ start, ...item }) => ({ ...item, ...await processMetadata(proc, { ...item, start }) })));
}
function raidStatus(mdstat) {
  return mdstat.split(/\n(?=\S)/).flatMap((block) => {
    const [name2, tail] = block.split(/\s*:\s*/, 2);
    if (!arrayName.test(name2)) return [];
    const health = /\[(\d+)\/(\d+)\]\s*\[([U_]+)\]/.exec(tail);
    const progress = /\b(recovery|resync|reshape|check|repair)\s*=\s*(\d+(?:\.\d+)?)%/.exec(tail);
    return [{
      name: name2,
      level: /\b(raid\d+|linear)\b/.exec(tail)?.[1] ?? null,
      status: /\binactive\b/.test(tail) ? "inactive" : health?.[3].includes("_") ? "degraded" : health ? "healthy" : "unknown",
      expected: health ? Number(health[1]) : null,
      active: health ? Number(health[2]) : null,
      operation: progress?.[1] ?? null,
      progressPct: progress ? Number(progress[2]) : null
    }];
  }).slice(0, 12);
}
function kernelSummary(output) {
  const patterns = [
    [/out of memory/i, "Out of memory"],
    [/killed process/i, "Process killed by OOM"],
    [/\bI\/O error\b/i, "I/O error"],
    [/temperature above threshold/i, "Temperature above threshold"],
    [/\bthermal\b.*\b(?:critical|trip|throttl|fault)/i, "Thermal fault"]
  ];
  return output.split(/\r?\n/).map((line) => {
    const keyword = patterns.find(([pattern]) => pattern.test(line))?.[1];
    return keyword && { message: keyword, uptimeSeconds: Number(/^\[\s*(\d+(?:\.\d+)?)\]/.exec(line)?.[1]) || null };
  }).filter(Boolean).slice(-10).reverse();
}
async function diskHealth(name2, sys, command) {
  const base = join4(sys, "block", name2, "device", "hwmon");
  let temperatureC = null, smart = null;
  for (const driver of await entries(base)) {
    if (!/^hwmon\d+$/.test(driver)) continue;
    temperatureC = temperature(await text(join4(base, driver, "temp1_input")));
    if (temperatureC !== null) break;
  }
  const device = "/dev/" + name2;
  if ((await stat(device).catch(() => null))?.isBlockDevice()) {
    const raw = await command("smartctl", ["-j", "-n", "standby", "-H", "-A", device]);
    try {
      const data = JSON.parse(raw);
      if (typeof data.smart_status?.passed === "boolean") smart = data.smart_status.passed ? "passed" : "failed";
      if (temperatureC === null && Number.isFinite(data.temperature?.current)) temperatureC = data.temperature.current;
    } catch {
    }
  }
  return { name: name2, temperatureC, smart };
}
async function captureHost({
  proc = "/proc",
  sys = "/sys",
  wait = delay2,
  command = async (file, args) => exec2(file, args, { timeout: 1500, maxBuffer: 512 * 1024 }).then((result) => result.stdout).catch((error) => error.stdout ?? "")
} = {}) {
  const sensors = join4(sys, "class", "hwmon");
  const fans = [];
  for (const driver of await entries(sensors)) for (const file of await entries(join4(sensors, driver))) {
    if (!/^hwmon\d+$/.test(driver) || !/^fan\d+_input$/.test(file)) continue;
    const rpm = metric(await text(join4(sensors, driver, file)));
    if (rpm !== null && rpm >= 0) fans.push({ name: driver + "/" + file.replace("_input", ""), rpm });
  }
  const [top, disks, mdstat, kernel] = await Promise.all([
    topProcesses(proc, wait),
    entries(join4(sys, "block")).then((list) => Promise.all(list.filter((name2) => diskName.test(name2)).slice(0, 24).map((name2) => diskHealth(name2, sys, command)))),
    text(join4(proc, "mdstat")),
    command("dmesg", [])
  ]);
  return {
    capturedAt: Date.now(),
    topProcesses: top,
    disks,
    fans: fans.length ? fans.slice(0, 16) : null,
    raid: mdstat ? raidStatus(mdstat) : null,
    kernelAlerts: kernel ? kernelSummary(kernel) : null
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2];
  if (!path || dirname3(path) === ".") throw new Error("A snapshot path is required");
  const stage = path + ".next";
  do {
    const snapshot2 = await captureHost();
    await writeFile2(stage, JSON.stringify(snapshot2), { mode: 420 });
    await rename3(stage, path);
    if (process.argv[3] !== "--watch") break;
    await delay2(15e3);
  } while (true);
}

// src/docker-manager/local.mjs
function socketPath(value = "", env = process.env.DOCKER_HOST) {
  const input = value || env || "/var/run/docker.sock";
  const path = input.startsWith("unix://") ? input.slice(7) : input;
  if (!isAbsolute4(path) || /[\u0000-\u001f\u007f]/.test(path)) throw new Error("invalid_docker_socket");
  return path;
}
async function find(bin) {
  const paths = isAbsolute4(bin) ? [bin] : (process.env.PATH ?? "").split(delimiter).filter(isAbsolute4).map((path) => join5(path, bin));
  for (const path of paths) {
    try {
      await access(path, constants2.X_OK);
      if ((await stat2(path)).isFile()) return path;
    } catch {
    }
  }
  throw new Error("docker_cli_unavailable");
}
async function localDocker(config, dataDir, { engine: injected, run, capture = captureHost } = {}) {
  if (!dataDir) throw new Error("docker_data_unavailable");
  const socket = socketPath(config.socket_path), dockerBin = await find(config.docker_bin || "docker");
  if (!injected && !(await stat2(socket).catch(() => void 0))?.isSocket()) throw new Error("docker_socket_unavailable");
  const engine = injected ?? dockerEngine(socket);
  try {
    await engine("GET", "/version");
  } catch {
    throw new Error("docker_socket_unavailable");
  }
  const token = randomBytes(32).toString("hex");
  const roots = config.compose_roots?.length ? config.compose_roots : [homedir()].filter((root) => isAbsolute4(root) && root !== "/");
  const app = await createDockerAgent({
    token,
    dockerBin,
    dockerHost: "unix://" + socket,
    engine,
    run,
    composeRoots: roots,
    stateDir: join5(dataDir, "native-docker", createHash("sha256").update(socket).digest("hex").slice(0, 16)),
    hostSnapshot: null,
    captureHost: capture,
    selfLockContainers: config.self_lock_containers ?? []
  });
  const handler = app.listeners("request")[0];
  function request2(path, { body, method = body === void 0 ? "GET" : "POST", signal } = {}) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      let code = 200;
      const data = body === void 0 ? void 0 : Buffer.from(JSON.stringify(body));
      const request3 = {
        method,
        url: "/v1" + path,
        signal,
        headers: { authorization: "Bearer " + token },
        async *[Symbol.asyncIterator]() {
          if (data) yield data;
        }
      };
      const response = {
        writeHead(status2) {
          code = status2;
        },
        end(json) {
          try {
            const value = JSON.parse(json);
            if (code >= 400) {
              const error = new Error(value.error || "docker_request_failed");
              error.code = error.message;
              error.status = code;
              reject(error);
            } else resolve(value);
          } catch (error) {
            reject(error);
          }
        }
      };
      Promise.resolve(handler(request3, response)).catch(reject);
    });
  }
  return { request: request2, details: { socket, dockerBin } };
}
export {
  localDocker,
  socketPath
};
