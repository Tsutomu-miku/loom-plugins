import { execFile } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  statfs,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  AgentError,
  canonicalTag,
  createRegistry,
  digestPattern,
  networkSettings,
  proxyAddress,
} from "./docker-agent/registry.mjs";
import {
  cloneSpec,
  containerName,
  dockerEngine,
  inspect,
  removeContainer,
  renameContainer,
  startContainer,
  stopContainer,
} from "./docker-agent/engine.mjs";
import { safeLog, secretValues } from "./docker-agent/logs.mjs";
import { createDiagnostics } from "./docker-agent/diagnostics.mjs";
import { createFiles } from "./docker-agent/files.mjs";
import { composeSources, inspectDetails, publishedPorts, within } from "./docker-agent/details.mjs";
import { canChangeContainer, changeContainer, changeStack, groupStacks, management, stackSummaries } from "./docker-agent/management.mjs";

const exec = promisify(execFile);
const name = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/;
const keyPattern =
  /^(?:compose:[a-zA-Z0-9][\w.-]*:[a-zA-Z0-9][\w.-]*|standalone:[a-zA-Z0-9][\w.-]*)$/;
const runPattern = /^run_[a-f0-9-]{1,80}$/;
const lockedName = /^(?:loom|nas-hub|nas-docker-agent|debian-runtime)(?:-|$)/i;
const finished = new Set(["updated", "starting", "check_logs", "failed"]);
const encode = encodeURIComponent;
const agentVersion = "2.4.0";
const identityPattern = /^[a-f0-9]{64}$/;

async function defaultRun(binary, args, timeout, options = {}) {
  const { both, ...rest } = options;
  const result = await exec(binary, args, {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    ...rest,
  });
  return both ? result.stdout + "\n" + result.stderr : result.stdout;
}

async function privateJson(path, data) {
  const tmp = path + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
  await rename(tmp, path);
}

function containerStatus(row) {
  return {
    state: row.State?.Status ?? "unknown",
    healthStatus: row.State?.Health?.Status ?? null,
    exitCode: row.State?.ExitCode ?? null,
    oomKilled: row.State?.OOMKilled === true,
    restartCount: row.RestartCount ?? 0,
  };
}

async function canConnect(proxy) {
  if (!proxy) return false;
  const url = new URL(proxy);
  return new Promise((resolve) => {
    const port = Number(
      url.port || { "http:": 80, "https:": 443, "socks5:": 1080 }[url.protocol],
    );
    const socket = createConnection({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port,
    });
    const done = (answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export async function createDockerAgent({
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
  captureHost,
}) {
  if (
    typeof token !== "string" ||
    token.length < 32 ||
    !isAbsolute(stateDir ?? "")
  )
    throw new Error("Docker agent token and absolute state directory required");
  if (!composeRoots.every((root) => isAbsolute(root) && root !== "/"))
    throw new Error("Compose roots must be absolute directories");
  if (defaultProxyUrl) defaultProxyUrl = proxyAddress(defaultProxyUrl);
  const auth = Buffer.from("Bearer " + token);
  const historyFile = join(stateDir, "history.json");
  const tmpDir = join(stateDir, "tmp");
  const specDir = join(stateDir, "standalone");
  const jobsDir = join(stateDir, "updates");
  await Promise.all(
    [tmpDir, specDir, jobsDir].map((path) =>
      mkdir(path, { recursive: true, mode: 0o700 }),
    ),
  );
  const history = JSON.parse(
    await readFile(historyFile, "utf8").catch((error) => {
      if (error.code === "ENOENT") return "{}";
      throw error;
    }),
  );
  const dockerEnv={...process.env,TMPDIR:tmpDir};
  if(dockerHost) { delete dockerEnv.DOCKER_CONTEXT; dockerEnv.DOCKER_HOST=dockerHost; }
  const docker = (args, timeout = 60000, options) =>
    run(dockerBin, args, timeout, {
      ...options,
      env: dockerEnv,
    });
  const registry = createRegistry({
    run,
    docker,
    tmpDir,
    craneBin,
    insecureRegistries,
  });
  let mutating = false;
  const resources = management(engine, {
    wait,
    rollbackImages: () => new Set(Object.values(history).map(row => row.oldImageId).filter(Boolean)),
  });
  const files = await createFiles(fileRoots, fileDeniedPaths);
  const diagnostics = createDiagnostics({ docker, stats: resources.stats, token, path: hostSnapshot, captureHost });

  async function mutate(callback) {
    if (mutating) throw new AgentError("another_docker_change_running", 409);
    mutating = true;
    try { return await callback(); }
    finally { mutating = false; }
  }

  function isLocked(container, stack, service) {
    const labels = container.Config?.Labels ?? {};
    const fields = [containerName(container.Name), stack ?? labels["com.docker.compose.project"],
      service ?? labels["com.docker.compose.service"]].filter(Boolean);
    return (
      fields.some(
        (field) => lockedName.test(field) || selfLockContainers.includes(field),
      ) ||
      (selfId &&
        /^[a-f0-9]{12,64}$/.test(selfId) &&
        container.Id.startsWith(selfId)) ||
      selfLockContainers.includes(container.Id)
    );
  }

  async function composeDefinition(container, cache) {
    const labels = container.Config?.Labels ?? {};
    const stack = labels["com.docker.compose.project"];
    const service = labels["com.docker.compose.service"];
    if (
      !name.test(stack ?? "") ||
      !name.test(service ?? "") ||
      labels["com.docker.compose.oneoff"]?.toLowerCase() === "true"
    )
      return null;
    const files = (labels["com.docker.compose.project.config_files"] ?? "")
      .split(",")
      .filter(Boolean);
    if (!files.length || files.length > 16) return null;
    const cwd =
      labels["com.docker.compose.project.working_dir"] || dirname(files[0]);
    const cacheKey = JSON.stringify([stack, cwd, files]);
    if (!cache.has(cacheKey)) {
      const load = async () => {
        for (const path of [cwd, ...files]) {
          if (
            !isAbsolute(path) ||
            !composeRoots.some((root) => within(root, path))
          )
            return null;
          const actual = await realpath(path);
          if (!composeRoots.some((root) => within(root, actual))) return null;
        }
        const args = [
          "compose",
          "--project-directory",
          cwd,
          "-p",
          stack,
          ...files.flatMap((file) => ["-f", file]),
        ];
        const definition = JSON.parse(
          await docker([...args, "config", "--format", "json"], 12000),
        );
        return { args, services: definition.services };
      };
      cache.set(
        cacheKey,
        load().catch(() => null),
      );
    }
    const definition = await cache.get(cacheKey);
    if (!definition || !Object.hasOwn(definition.services ?? {}, service))
      return null;
    return {
      stack,
      service,
      files,
      args: definition.args,
      image: definition.services[service].image,
    };
  }

  async function discover() {
    const listed = await engine("GET", "/containers/json?all=1");
    const containers = (
      await Promise.all(listed.map((item) => inspect(engine, item.Id)))
    ).filter(Boolean);
    const byId = new Map(
      containers.map((container) => [container.Id, container]),
    );
    const previous = new Map();
    for (const record of Object.values(history)) {
      const prev = byId.get(record.prevContainerId);
      if (prev && containerName(prev.Name) === record.prevContainerName)
        previous.set(prev.Id, record);
    }
    const composeCache = new Map();
    const rows = await Promise.all(
      containers.map(async (container) => {
        const prev = previous.get(container.Id);
        if (prev && !container.State?.Running) return null;
        const compose = await composeDefinition(container, composeCache);
        const hostname = containerName(container.Name);
        const targetKey = compose
          ? "compose:" + compose.stack + ":" + compose.service
          : "standalone:" + hostname;
        const record = history[targetKey];
        const image = container.Config?.Image ?? "";
        const imageId = container.Image;
        const selfLocked = Boolean(
          isLocked(container, compose?.stack, compose?.service),
        );
        const resident = byId.get(record?.prevContainerId);
        const canRollback = Boolean(
          record?.oldImageId &&
          (compose
            ? (await registry.inspectImage(record.oldImageId))?.Id ===
              record.oldImageId
            : resident &&
              (containerName(resident.Name) === record.prevContainerName
                ? !record.newId || record.newId === container.Id
                : resident.Id === container.Id &&
                  hostname === record.containerName)),
        );
        const last =
          record?.lastRunId && record.newImageId === imageId
            ? await readJob(record.lastRunId)
            : null;
        return {
          container,
          compose,
          public: {
            targetKey,
            sourceType: compose ? "compose" : "standalone",
            ...(compose && { stack: compose.stack, service: compose.service }),
            containerName: hostname,
            containerId: container.Id,
            image,
            normalizedImage: canonicalTag(image),
            imageId,
            ports: publishedPorts(container).filter(port => port.hostPort).map(port => port.hostPort),
            ...containerStatus(container),
            selfLocked,
            ...(selfLocked && { selfLockReason: "host_self_lock" }),
            canRollback,
            ...(last && {
              lastUpdate: {
                phase:
                  last.operation === "rollback" && last.phase === "updated"
                    ? "restored"
                    : last.phase,
                error: last.error,
              },
            }),
            ...(canRollback && { previousVersion: record.oldImageId }),
          },
        };
      }),
    );
    // Keep a recovery row if a daemon interruption left only the renamed original.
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
          previousVersion: record.oldImageId,
        },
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
      const selected = matching.find(row => row.container.Id === containerId);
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
      10000,
      { both: true },
    ).catch(() => "[Docker logs unavailable]");
    const entries = stdout.trimEnd().split(/\r?\n/).filter(Boolean).map(line => {
      const stamp = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) (.*)$/.exec(line);
      return { timestamp: stamp?.[1] ?? null, text: safeLog(stamp?.[2] ?? line, secrets) };
    });
    if (withCursor) entries.sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""));
    const lines = entries.slice(-tail);
    return {
      ...containerStatus(container),
      lines: lines.map(({ timestamp, text }) => timestamps && timestamp ? timestamp + " " + text : text),
      ...(withCursor && { entries: lines, cursor: Math.floor(Date.parse(lines.findLast(line => line.timestamp)?.timestamp) / 1000) || null }),
      healthLog: (container.State?.Health?.Log ?? []).map(({ Output }) =>
        safeLog(Output, secrets),
      ),
    };
  }

  async function observe(id) {
    let deadline;
    for (;;) {
      const container = await inspect(engine, id);
      if (!container) throw new AgentError("container_not_found", 404);
      const status = containerStatus(container);
      const failing =
        status.oomKilled ||
        ["exited", "dead", "restarting"].includes(status.state) ||
        status.healthStatus === "unhealthy";
      if (failing)
        return {
          phase: "check_logs",
          containerState: status,
          logsTail: await readLogs(container, 100),
        };
      if (status.healthStatus === "healthy" && status.state === "running")
        return { phase: "updated", containerState: status };
      deadline ??=
        Date.now() +
        (status.healthStatus
          ? Math.min(
              (container.Config?.Healthcheck?.StartPeriod ?? 0) / 1e6 + 30000,
              90000,
            )
          : 10000);
      if (Date.now() >= deadline)
        return {
          phase:
            status.state === "running" && !status.healthStatus
              ? "updated"
              : "starting",
          containerState: status,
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
        service,
      ],
      180000,
    );
    const listed = await engine(
      "GET",
      "/containers/json?all=1&filters=" +
        encode(
          JSON.stringify({
            label: [
              "com.docker.compose.project=" + stack,
              "com.docker.compose.service=" + service,
            ],
          }),
        ),
    );
    const inspected = (
      await Promise.all(listed.map(({ Id }) => inspect(engine, Id)))
    ).filter(
      (container) =>
        container &&
        container.Config?.Labels?.[
          "com.docker.compose.oneoff"
        ]?.toLowerCase() !== "true",
    );
    if (inspected.length !== 1 || inspected[0].Image !== expectedImage)
      throw new AgentError("unexpected_recreated_image");
    return inspected[0].Id;
  }

  async function standaloneReplace(row, spec, record, previous) {
    const original = row.container;
    const stale = await inspect(engine, record.prevContainerName);
    if (
      stale &&
      (stale.Id !== previous?.prevContainerId || stale.State?.Running)
    )
      throw new AgentError("previous_container_name_occupied", 409);
    await privateJson(join(specDir, record.containerName + ".json"), spec);
    if (stale) await removeContainer(engine, stale.Id);
    await stopContainer(engine, original.Id);
    await renameContainer(engine, original.Id, record.prevContainerName);
    let created;
    try {
      created = await engine(
        "POST",
        "/containers/create?name=" + encode(record.containerName),
        spec.create,
      );
    } catch (error) {
      // A timed-out create may already have created a container. Preserve it for inspection.
      if (await inspect(engine, record.containerName)) throw error;
      await renameContainer(engine, original.Id, record.containerName);
      await docker(["image", "tag", record.oldImageId, record.declaredRepoTag]);
      if (original.State?.Running) await startContainer(engine, original.Id);
      await saveHistory(row.public.targetKey, null);
      throw error;
    }
    await saveHistory(row.public.targetKey, { ...record, newId: created.Id });
    for (const [network, endpoint] of spec.additionalNetworks)
      await engine("POST", "/networks/" + encode(network) + "/connect", {
        Container: created.Id,
        EndpointConfig: endpoint,
      });
    await startContainer(engine, created.Id);
    return created.Id;
  }

  async function update(row, input, phase, runId) {
    const { targetKey, imageId } = row.public;
    if (row.restoreOnly) throw new AgentError("restore_previous_first", 409);
    if (!row.compose && row.container.HostConfig?.AutoRemove)
      throw new AgentError("auto_remove_container", 409);
    if (
      input.expectedCurrentImageId &&
      input.expectedCurrentImageId !== imageId
    )
      throw new AgentError("current_image_changed", 409);
    if (
      input.expectedContainerId &&
      input.expectedContainerId !== row.container.Id
    )
      throw new AgentError("container_changed", 409);
    const declared = canonicalTag(
      row.compose ? row.compose.image : row.public.image,
    );
    if (!declared) throw new AgentError("image_tag_required");
    const net = networkSettings(input, defaultProxyUrl);
    const target = await registry.check({ image: declared, imageId }, net);
    if (target.status === "up_to_date")
      return {
        phase: "updated",
        containerState: containerStatus(row.container),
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
      prevImageTag:
        declared.slice(0, declared.lastIndexOf(":") + 1) +
        declared.slice(
          declared.lastIndexOf(":") + 1,
          declared.lastIndexOf(":") + 124,
        ) +
        "-prev",
      newImageId: target.targetImageId,
      lastRunId: runId,
      updatedAt: new Date().toISOString(),
      ...(row.compose
        ? { stack: row.compose.stack, service: row.compose.service }
        : {
            containerName: row.public.containerName,
            prevContainerId: row.container.Id,
            prevContainerName: row.public.containerName + "-prev",
          }),
    };
    const oldImage = await registry.inspectImage(imageId);
    if (oldImage?.Id !== imageId)
      throw new AgentError("previous_image_missing", 409);
    if (!row.compose) {
      const stale = await inspect(engine, record.prevContainerName);
      if (
        stale &&
        (stale.Id !== prior?.prevContainerId || stale.State?.Running)
      )
        throw new AgentError("previous_container_name_occupied", 409);
    }
    const cached = await registry.pull(declared, target, runId, net);
    const latest = await inspect(engine, row.container.Id);
    if (
      !latest ||
      latest.Name !== row.container.Name ||
      latest.Image !== imageId
    )
      throw new AgentError("container_changed", 409);
    if (!row.compose) {
      const stale = await inspect(engine, record.prevContainerName);
      if (
        stale &&
        (stale.Id !== prior?.prevContainerId || stale.State?.Running)
      )
        throw new AgentError("previous_container_name_occupied", 409);
    }
    await phase("tagging", { cached, previousVersion: imageId });
    await docker(["image", "tag", imageId, record.prevImageTag]);
    await saveHistory(targetKey, record);
    await docker(["image", "tag", target.targetImageId, declared]);
    await phase("recreating");
    const id = row.compose
      ? await composeUp(row, target.targetImageId)
      : await standaloneReplace(
          { ...row, container: latest },
          cloneSpec(latest, oldImage, declared),
          record,
          prior,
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
        newImageId: record.oldImageId,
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
    if (
      !prev ||
      prev.Image !== record.oldImageId ||
      (!renamedBack && containerName(prev.Name) !== record.prevContainerName)
    )
      throw new AgentError("previous_container_missing", 409);
    await phase("recreating");
    if (!row.restoreOnly && !renamedBack) {
      const current = await inspect(engine, row.public.containerName);
      if (
        !current ||
        current.Id !== row.container.Id ||
        current.Image !== record.newImageId
      )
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

  function send(response, status, body) {
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify(body));
  }
  async function parse(request, optional = false, maxBytes = 100000) {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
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
    if (input.protectedTargets === undefined) {
      return ({ public: row }) => defaultProtectedPatterns.some(pattern => [row.containerName, row.service]
        .some(value => value?.toLowerCase().includes(pattern.toLowerCase())));
    }
    if (!Array.isArray(input.protectedTargets) || input.protectedTargets.length > 10000 ||
        input.protectedTargets.some(key => typeof key !== "string" || !keyPattern.test(key)))
      throw new AgentError("invalid_protection");
    const keys = new Set(input.protectedTargets);
    return row => keys.has(row.public.targetKey);
  }

  async function managementRequest(request, url) {
    const { pathname: path, searchParams: query } = url;
    const { method } = request;
    const decoded = value => {
      try { return decodeURIComponent(value); }
      catch { throw new AgentError("invalid_request", 400); }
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
    if (stack && ((stack[2] === "compose" && method === "GET") || (stack[2] !== "compose" && method === "POST"))) {
      const project = decoded(stack[1]);
      if (!name.test(project)) throw new AgentError("invalid_stack");
      async function members() {
        const group = groupStacks(await discover()).get(project);
        if (!group?.length) throw new AgentError("stack_not_found", 404);
        return group;
      }
      if (stack[2] === "compose") {
        const rows = await members();
        return composeSources([...new Set(rows.flatMap(row => row.compose.files))], composeRoots,
          rows.map(row => row.container), token);
      }
      const isProtected = protectedBy(await parse(request, true));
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
        if (!Number.isInteger(tail) || tail < 1 || tail > (bounded ? 200 : 1000)) throw new AgentError("invalid_tail");
        if (since !== null && (!Number.isSafeInteger(since) || since < 0)) throw new AgentError("invalid_since");
        if (bounded) {
          if (!byId && (!keyPattern.test(targetKey) || (containerId !== null && !identityPattern.test(containerId))))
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
    if (deleting || (method === "POST" && ["start", "stop", "restart"].includes(operation))) {
      const action = deleting ? "remove" : operation;
      const isProtected = protectedBy(await parse(request, true));
      return mutate(async () => {
        const target = await row();
        canChangeContainer(target, action, isProtected);
        await changeContainer(engine, target, action);
        return { ok: true };
      });
    }
  }

  const active = new Map();
  async function readJob(runId) {
    if (!runPattern.test(runId)) throw new AgentError("invalid_run", 400);
    if (active.has(runId)) return active.get(runId);
    const job = JSON.parse(
      await readFile(join(jobsDir, runId + ".json"), "utf8").catch((error) => {
        if (error.code === "ENOENT") return "null";
        throw error;
      }),
    );
    if (job && !finished.has(job.phase))
      return { ...job, phase: "failed", error: "update_interrupted" };
    return job;
  }

  async function startJob(input, operation, response) {
    const runId = input.runId ?? "run_" + randomUUID();
    if (!runPattern.test(runId)) throw new AgentError("invalid_run", 400);
    if (mutating) throw new AgentError("another_docker_change_running", 409);
    mutating = true;
    let launched = false;
    try {
      const prior = await readJob(runId);
      if (prior) {
        if (
          prior.targetKey !== input.targetKey ||
          prior.operation !== operation
        )
          throw new AgentError("run_target_conflict", 409);
        return send(response, 200, prior);
      }
      const row = locate(await discover(), input.targetKey);
      if (row.public.selfLocked) throw new AgentError("host_self_lock", 403);
      let job = { id: runId, targetKey: row.public.targetKey, operation };
      const phase = async (step, fields = {}) => {
        job = { ...job, ...fields, phase: step };
        await privateJson(join(jobsDir, runId + ".json"), job);
        active.set(runId, job);
      };
      await phase(operation === "rollback" ? "tagging" : "pulling");
      send(response, 202, job);
      launched = true;
      void (async () => {
        try {
          const { phase: result, ...fields } =
            operation === "rollback"
              ? await rollback(row, phase, runId)
              : await update(row, input, phase, runId);
          await phase(result, fields);
        } catch (error) {
          const reason =
            error instanceof AgentError
              ? error.code
              : "docker_operation_failed";
          const record = history[row.public.targetKey];
          let current;
          if (job.phase === "recreating" || job.phase === "observing") {
            const found = (await discover().catch(() => [])).find(
              (target) =>
                target.public.targetKey === row.public.targetKey &&
                !target.restoreOnly,
            );
            if (
              found &&
              record &&
              found.container.Image ===
                (operation === "update" ? record.newImageId : record.oldImageId)
            )
              current = found.container;
          }
          if (current) {
            const logsTail = await readLogs(current, 100).catch(
              () => undefined,
            );
            await phase("check_logs", {
              error: reason,
              containerState: containerStatus(current),
              logsTail,
            }).catch(() => {});
          } else {
            await phase("failed", { error: reason }).catch(() => {});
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

  const server = createServer(async (request, response) => {
    const supplied = Buffer.from(request.headers.authorization ?? "");
    if (supplied.length !== auth.length || !timingSafeEqual(supplied, auth))
      return send(response, 401, { error: "authentication_required" });
    try {
      const url = new URL(request.url, "http://agent.invalid");
      const path = url.pathname;
      if (request.method === "GET" && path === "/v1/capabilities") {
        const disk = await statfs(stateDir);
        return send(response, 200, {
          agentVersion,
          management: true,
          hostDiagnostics: true,
          files: files.fileRoots.length > 0,
          fileRoots: files.fileRoots,
          defaultProxyUrl: defaultProxyUrl ?? "",
          proxyReachable: await canConnect(defaultProxyUrl),
          stateDirFreeMb: Math.floor((disk.bavail * disk.bsize) / 1048576),
          defaultProtectedPatterns,
          selfLockContainers: [
            "nas-hub",
            "nas-docker-agent",
            "debian-runtime",
            ...selfLockContainers,
          ],
        });
      }
      if (request.method === "GET" && path === "/v1/inventory")
        return send(
          response,
          200,
          (await discover()).map((row) => row.public),
        );
      if (request.method === "POST" && path === "/v1/registry/check") {
        const input = await parse(request);
        if (!Array.isArray(input.items) || input.items.length > 250)
          throw new AgentError("invalid_items");
        const rows = await discover();
        const net = networkSettings(input, defaultProxyUrl);
        const items = [];
        for (let offset = 0; offset < input.items.length; offset += 8) {
          items.push(
            ...(await Promise.all(
              input.items
                .slice(offset, offset + 8)
                .map(async ({ targetKey }) => {
                  try {
                    const row = locate(rows, targetKey);
                    return {
                      ...row.public,
                      ...(await registry.check(row.public, net)),
                    };
                  } catch (error) {
                    return {
                      targetKey,
                      status: "error",
                      errorCode:
                        error instanceof AgentError
                          ? error.code
                          : "registry_error",
                    };
                  }
                }),
            )),
          );
        }
        return send(response, 200, items);
      }
      if (
        request.method === "POST" &&
        ["/v1/updates", "/v1/rollback"].includes(path)
      )
        return await startJob(
          await parse(request),
          path === "/v1/rollback" ? "rollback" : "update",
          response,
        );
      const job = /^\/v1\/updates\/([^/]+)$/.exec(path);
      if (request.method === "GET" && job) {
        const result = await readJob(job[1]);
        return result
          ? send(response, 200, result)
          : send(response, 404, { error: "run_not_found" });
      }
      if (/^\/v1\/files(?:\/|$)/.test(path)) {
        const input = request.method === "GET" ? undefined : await parse(request, false, path.endsWith("/write") ? 1_580_000 : 100000);
        const controller = new AbortController();
        const close = () => controller.abort();
        response.once?.("close", close);
        try {
          if (response.destroyed) return;
          const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal;
          const result = await files.request(request.method, path.slice(3), url.searchParams, input, signal);
          if (!response.destroyed) send(response, 200, result);
          return;
        } catch (error) {
          if (!controller.signal.aborted) throw error;
          return;
        } finally { response.removeListener?.("close", close); }
      }
      const result = await managementRequest(request, url);
      if (result !== undefined) return send(response, 200, result);
      send(response, 404, { error: "route_not_found" });
    } catch (error) {
      send(response, error instanceof AgentError ? error.status : 502, {
        error:
          error instanceof AgentError ? error.code : "agent_request_failed",
      });
    }
  });
  server.requestTimeout = 180000;
  return server;
}

if (import.meta.main) {
  const config = JSON.parse(
    await readFile(process.env.NASHUB_AGENT_CONFIG, "utf8"),
  );
  const token = (
    await readFile(process.env.NASHUB_AGENT_TOKEN_FILE, "utf8")
  ).trim();
  const agent = await createDockerAgent({ ...config, token });
  agent.listen(
    Number(process.env.NASHUB_AGENT_PORT ?? 3082),
    process.env.NASHUB_AGENT_HOST ?? "127.0.0.1",
    () => console.log("NAS Docker agent " + agentVersion + " ready"),
  );
  const stop = () => {
    agent.close();
    agent.closeAllConnections();
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
  const ttl = Number(process.env.NASHUB_AGENT_TTL_SECONDS ?? 0);
  if (ttl > 0) setTimeout(stop, ttl * 1000).unref();
}
