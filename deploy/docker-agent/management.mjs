import { AgentError } from "./registry.mjs";
import { containerName, removeContainer, restartContainer, startContainer, stopContainer } from "./engine.mjs";

const actions = new Map([["start", startContainer], ["stop", stopContainer], ["restart", restartContainer]]);
const encode = encodeURIComponent;
const previousTag = tag => /-prev(?:$|[-_.])/.test(tag.split("/").at(-1)?.split(":").at(-1) ?? "");
const number = value => Number.isFinite(value) && value >= 0 ? value : null;
const count = values => values.reduce((total, value) => total + (number(value) ?? 0), 0);
const digest = /^sha256:[a-f0-9]{64}$/;
const volumeName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/;
const stopped = new Set(["created", "exited", "dead"]);

export function groupStacks(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.compose || row.restoreOnly) continue;
    const group = groups.get(row.compose.stack) ?? [];
    group.push(row);
    groups.set(row.compose.stack, group);
  }
  return groups;
}

const attention = row => row.healthStatus === "unhealthy" || row.oomKilled || ["dead", "restarting"].includes(row.state) ||
  (row.state === "exited" && row.exitCode !== null && row.exitCode !== 0);

export function stackSummaries(groups, isProtected) {
  return [...groups].map(([stack, members]) => ({
    stack,
    total: members.length,
    services: new Set(members.map(row => row.compose.service)).size,
    running: members.filter(({ public: row }) => row.state === "running").length,
    attention: members.filter(({ public: row }) => attention(row)).length,
    configFiles: [...new Set(members.flatMap(row => row.compose.files))],
    selfLocked: members.some(({ public: row }) => row.selfLocked),
    protected: members.some(isProtected),
  }));
}

export function canChangeContainer(row, operation, isProtected) {
  if (row.public.selfLocked) throw new AgentError("host_self_lock", 403);
  if (row.restoreOnly) throw new AgentError("restore_only_container", 409);
  if (operation !== "start" && isProtected(row)) throw new AgentError("service_protected", 403);
  if (operation === "remove" && (row.container.State?.Running || !stopped.has(row.public.state)))
    throw new AgentError("container_must_be_stopped", 409);
}

export async function changeContainer(engine, row, operation) {
  const action = operation === "remove" ? removeContainer : actions.get(operation);
  if (!action) throw new AgentError("invalid_lifecycle");
  await action(engine, row.container.Id);
}

export async function changeStack(engine, members, operation, isProtected) {
  if (!actions.has(operation)) throw new AgentError("invalid_lifecycle");
  const allowed = row => operation !== "start" || !row.public.selfLocked;
  for (const row of members.filter(allowed)) canChangeContainer(row, operation, isProtected);
  const results = [];
  // Docker operations are per container. Return partial results if the daemon
  // rejects an operation despite the preflight.
  for (const row of members) {
    if (!allowed(row)) {
      results.push({ containerName: row.public.containerName, ok: true, skipped: "host_self_lock" });
      continue;
    }
    try {
      if ((operation !== "start" || row.public.state !== "running") &&
          (operation !== "stop" || !stopped.has(row.public.state)))
        await changeContainer(engine, row, operation);
      results.push({ containerName: row.public.containerName, ok: true });
    } catch (error) {
      results.push({ containerName: row.public.containerName, ok: false,
        error: error instanceof AgentError ? error.code : "docker_operation_failed" });
    }
  }
  return { ok: results.every(row => row.ok), items: results };
}

function snapshot(row, current, earlier) {
  const { cpu_stats: cpu = {}, precpu_stats: before = {}, memory_stats: mem = {}, networks } = current;
  const previous = before.system_cpu_usage > 0 ? before : earlier?.cpu_stats;
  const cpuDelta = cpu.cpu_usage?.total_usage - previous?.cpu_usage?.total_usage;
  const sysDelta = cpu.system_cpu_usage - previous?.system_cpu_usage;
  const cores = cpu.online_cpus || cpu.cpu_usage?.percpu_usage?.length;
  const cache = mem.stats?.total_inactive_file ?? mem.stats?.inactive_file ?? 0;
  const usage = number(mem.usage) === null ? null : Math.max(0, mem.usage - cache);
  const limit = number(mem.limit);
  const interfaces = networks && Object.values(networks);
  return {
    containerId: row.Id,
    cpuPercent: cores && cpuDelta >= 0 && sysDelta > 0 ? cpuDelta / sysDelta * cores * 100 : null,
    memUsageBytes: usage, memLimitBytes: limit,
    memPercent: usage !== null && limit > 0 ? usage / limit * 100 : null,
    netRxBytes: interfaces ? count(interfaces.map(net => net.rx_bytes)) : null,
    netTxBytes: interfaces ? count(interfaces.map(net => net.tx_bytes)) : null,
  };
}

export function management(engine, { wait, rollbackImages }) {
  const containers = () => engine("GET", "/containers/json?all=1");
  let statsCache, statsRequest;
  let previousStats = new Map();

  async function stats() {
    if (statsCache?.until > Date.now()) return statsCache.items;
    if (statsRequest) return statsRequest;
    statsRequest = (async () => {
      const running = (await containers()).filter(row => row.State === "running");
      const samples = new Map(), items = [];
      const read = id => engine("GET", "/containers/" + encode(id) + "/stats?stream=false&one-shot=true", undefined, [404, 409]);
      for (let offset = 0; offset < running.length; offset += 8) {
        const results = await Promise.allSettled(running.slice(offset, offset + 8).map(async row => {
          let current = await read(row.Id);
          if (!current?.cpu_stats) return;
          let earlier = previousStats.get(row.Id);
          if (!earlier && !(current.precpu_stats?.system_cpu_usage > 0)) {
            earlier = current;
            await wait(1000);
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
      statsCache = { items, until: Date.now() + 4000 };
      return items;
    })();
    try { return await statsRequest; }
    finally { statsRequest = undefined; }
  }

  async function images() {
    const [rows, all] = await Promise.all([engine("GET", "/images/json"), containers()]);
    const used = new Set(all.map(row => row.ImageID).filter(Boolean));
    const rollback = rollbackImages();
    return rows.map(row => {
      const repoTags = (row.RepoTags ?? []).filter(tag => tag && tag !== "<none>:<none>");
      const isPrevTag = repoTags.some(previousTag) || rollback.has(row.Id);
      return {
        id: row.Id, repoTags, inUse: used.has(row.Id), isPrevTag,
        dangling: !repoTags.length && !(row.RepoDigests ?? []).some(tag => tag && tag !== "<none>@<none>"),
        sizeBytes: number(row.Size), created: number(row.Created),
      };
    });
  }

  async function deleteImage(id) {
    if (!digest.test(id)) throw new AgentError("invalid_image");
    const image = (await images()).find(row => row.id === id);
    if (!image) throw new AgentError("image_not_found", 404);
    if (image.inUse || image.isPrevTag) throw new AgentError(image.inUse ? "image_in_use" : "rollback_image_protected", 409);
    await engine("DELETE", "/images/" + encode(id) + "?force=false&noprune=true");
    return { ok: true };
  }

  async function pruneImages() {
    const dangling = (await images()).filter(row => row.dangling && !row.inUse);
    const candidates = new Set(dangling.filter(row => !row.isPrevTag).map(row => row.id));
    if (!candidates.size) return { deleted: 0, reclaimedBytes: 0 };
    if (dangling.some(row => row.isPrevTag)) throw new AgentError("rollback_image_protected", 409);
    const filters = encode(JSON.stringify({ dangling: ["true"] }));
    const result = await engine("POST", "/images/prune?filters=" + filters);
    return { deleted: new Set((result?.ImagesDeleted ?? []).map(row => row.Deleted).filter(id => candidates.has(id))).size,
      reclaimedBytes: number(result?.SpaceReclaimed) ?? 0 };
  }

  async function volumes() {
    const [response, all] = await Promise.all([engine("GET", "/volumes"), containers()]);
    const references = new Map();
    for (const row of all) for (const mount of row.Mounts ?? []) {
      if (mount.Type !== "volume" || !mount.Name) continue;
      if (!references.has(mount.Name)) references.set(mount.Name, new Set());
      references.get(mount.Name).add(containerName(row.Names?.[0]) || row.Id.slice(0, 12));
    }
    return (response?.Volumes ?? []).map(row => {
      const usedBy = [...(references.get(row.Name) ?? [])];
      return { name: row.Name, driver: row.Driver, mountpoint: row.Mountpoint, inUse: Boolean(usedBy.length), usedBy };
    });
  }

  async function deleteVolume(name) {
    if (!volumeName.test(name)) throw new AgentError("invalid_volume");
    const volume = (await volumes()).find(row => row.name === name);
    if (!volume) throw new AgentError("volume_not_found", 404);
    if (volume.inUse) throw new AgentError("volume_in_use", 409);
    await engine("DELETE", "/volumes/" + encode(name) + "?force=false");
    return { ok: true };
  }

  async function networks() {
    const all = await engine("GET", "/networks");
    return Promise.all(all.map(async network => {
      const detail = await engine("GET", "/networks/" + encode(network.Id), undefined, [404]);
      return {
        id: network.Id, name: network.Name, driver: network.Driver, scope: network.Scope,
        subnets: (detail?.IPAM?.Config ?? network.IPAM?.Config ?? []).map(({ Subnet, Gateway }) => ({ subnet: Subnet, gateway: Gateway })),
        containers: Object.entries(detail?.Containers ?? {}).map(([id, row]) => ({
          id, name: row.Name, ip: row.IPv4Address, ip6: row.IPv6Address,
        })),
      };
    }));
  }

  return { stats, images, deleteImage, pruneImages, volumes, deleteVolume, networks };
}
