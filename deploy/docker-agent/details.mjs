import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import { containerName } from "./engine.mjs";
import { sensitiveKey, safeLog, secretValues } from "./logs.mjs";
import { AgentError } from "./registry.mjs";

export function within(root, path) {
  const rel = relative(root, path);
  return !rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../"));
}

export function publishedPorts(container) {
  const config = container.HostConfig?.PortBindings ?? {};
  return Object.entries({ ...config, ...container.NetworkSettings?.Ports })
    .flatMap(([containerPort, active]) => {
      const bindings = active?.length ? active : config[containerPort];
      return (bindings?.length ? bindings : [{}]).map(binding => ({
      containerPort, host: binding.HostIp ?? "", hostPort: binding.HostPort ?? "",
      }));
    });
}

export function inspectDetails(container, state, token) {
  const { Config: config = {}, HostConfig: host = {}, State: raw = {} } = container;
  const secrets = secretValues(container, token);
  const redact = value => safeLog(value ?? "", secrets, { keepUrls: true });
  const args = values => {
    let nextSecret = false;
    return (values ?? []).map(value => {
      const hidden = nextSecret;
      nextSecret = /^--?[^=]+$/.test(value) && sensitiveKey(value);
      return hidden ? "[REDACTED]" : redact(value);
    });
  };
  const environment = (config.Env ?? []).map(entry => {
    const at = entry.indexOf("=");
    const key = at < 0 ? entry : entry.slice(0, at);
    const value = at < 0 ? "" : entry.slice(at + 1);
    return { key: redact(key), value: sensitiveKey(key) ? "[REDACTED]" : redact(value) };
  });
  const health = config.Healthcheck;
  return {
    id: container.Id, name: redact(containerName(container.Name)), image: redact(config.Image),
    createdAt: container.Created, startedAt: raw.StartedAt, finishedAt: raw.FinishedAt, ...state,
    restartPolicy: {
      name: redact(host.RestartPolicy?.Name), maximumRetryCount: host.RestartPolicy?.MaximumRetryCount ?? 0,
    },
    ports: publishedPorts(container),
    mounts: (container.Mounts ?? []).map(mount => ({
      type: redact(mount.Type), source: redact(mount.Source), destination: redact(mount.Destination), writable: mount.RW === true,
    })),
    networks: Object.entries(container.NetworkSettings?.Networks ?? {}).map(([name, net]) => ({
      name: redact(name), ip: net.IPAddress ?? "", ip6: net.GlobalIPv6Address ?? "", gateway: net.Gateway ?? "",
    })),
    healthcheck: health ? {
      test: args(health.Test), intervalNs: health.Interval, timeoutNs: health.Timeout,
      startPeriodNs: health.StartPeriod, retries: health.Retries,
    } : null,
    healthLog: (raw.Health?.Log ?? []).map(({ Start, End, ExitCode, Output }) => ({
      start: Start, end: End, exitCode: ExitCode, output: redact(Output),
    })),
    command: args(config.Cmd),
    entrypoint: args(config.Entrypoint),
    labels: Object.entries(config.Labels ?? {}).map(([key, value]) => ({
      key: redact(key), value: sensitiveKey(key) ? "[REDACTED]" : redact(value),
    })),
    environment,
  };
}

// Keep the original line order and common Compose structure. Anything outside
// the supported scalar forms is masked, including comments, blocks and aliases.
const opaqueSection = /^(?:environment|env_file|secrets|args|labels|annotations|command|entrypoint|healthcheck|include|configs|driver_opts|credential_spec|x-.+)$/i;
const plainKey = /^(?:[\w.-]+|"[\w.-]+"|'[\w.-]+')$/;
const simpleField = /^(?:version|image|container_name|restart|hostname|user|working_dir|network_mode|pid|ipc|driver|external|name|replicas|published|target|protocol|mode|read_only|privileged|subnet|gateway|mem_limit|cpus|init)$/;
const plainValue = /^(?:"[\w./:@%+-]+"|'[\w./:@%+-]+'|[\w./:@%+-]+)$/;
const simpleList = /^(?:ports|expose|volumes|networks|depends_on|profiles)$/;

export function redactCompose(source, secrets) {
  let maskedIndent = null, listIndent = null;
  return source.split(/\r?\n/).map(line => {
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
      const mask = sensitiveKey(simpleKey) || opaqueSection.test(simpleKey) ||
        (value && !(simpleField.test(simpleKey) && plainValue.test(value)));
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

export async function composeSources(files, roots, containers, token) {
  const secrets = [...new Set(containers.flatMap(container => secretValues(container, token)))];
  let remaining = 1024 * 1024;
  const result = [];
  for (const path of files) {
    const actual = await realpath(path).catch(() => "");
    if (!actual || !roots.some(root => within(root, path) && within(root, actual)))
      throw new AgentError("compose_path_forbidden", 403);
    const file = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch(() => { throw new AgentError("compose_unavailable", 404); });
    try {
      if (process.platform === "linux") {
        const opened = await realpath("/proc/self/fd/" + file.fd).catch(() => "");
        if (!opened || !roots.some(root => within(root, opened)))
          throw new AgentError("compose_path_forbidden", 403);
      }
      const stat = await file.stat();
      if (!stat.isFile()) throw new AgentError("compose_path_forbidden", 403);
      const size = stat.size;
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
