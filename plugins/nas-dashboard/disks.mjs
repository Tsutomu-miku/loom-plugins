import { join } from "node:path";

const physical = /^(?:[svh]d[a-z]+|nvme\d+n\d+)$/;
const partition = /^([svh]d[a-z]+|nvme\d+n\d+)(?:p?\d+)?$/;
const systemArrays = new Set(["md9", "md13", "md256", "md321", "md322"]);
const integer = text => /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;

// Linux diskstats and sysfs block sizes count sectors of 512 bytes.
export function parseDiskstats(text) {
  const devices = new Map();
  for (const line of text.split("\n")) {
    const [, , name, ...fields] = line.trim().split(/\s+/);
    if (!physical.test(name ?? "") && !/^md\d+$/.test(name ?? "")) continue;
    const counters = fields.slice(0, 11).map(integer);
    if (counters.length !== 11 || counters.includes(null)) continue;
    const [reads, , sectorsRead, readMs, writes, , sectorsWritten, writeMs, inFlight, busyMs] = counters;
    devices.set(name, { reads, sectorsRead, readMs, writes, sectorsWritten, writeMs, inFlight, busyMs });
  }
  return devices;
}

export function diskIo(current, before, elapsedMs) {
  const delta = key => current && before && elapsedMs > 0 && current[key] >= before[key]
    ? current[key] - before[key] : null;
  const rate = (key, factor = 1) => {
    const value = delta(key);
    return value === null ? null : value * factor * 1000 / elapsedMs;
  };
  const reads = delta("reads"), writes = delta("writes");
  const readMs = delta("readMs"), writeMs = delta("writeMs"), busy = delta("busyMs");
  return {
    readBytesPerSec: rate("sectorsRead", 512), writeBytesPerSec: rate("sectorsWritten", 512),
    readIops: rate("reads"), writeIops: rate("writes"),
    utilPct: busy === null ? null : Math.min(100, 100 * busy / elapsedMs),
    avgLatencyMs: reads !== null && writes !== null && readMs !== null && writeMs !== null && reads + writes > 0
      ? (readMs + writeMs) / (reads + writes) : null,
    inFlight: current?.inFlight ?? null,
    totalReadBytes: current ? current.sectorsRead * 512 : null,
    totalWriteBytes: current ? current.sectorsWritten * 512 : null,
  };
}

function mdstatRows(text) {
  return [...text.matchAll(/^(md\d+)\s*:\s*(active|inactive)\s*([^\n]*)([\s\S]*?)(?=^\S|(?![\s\S]))/gm)]
    .map(([, name, state, description, detail]) => ({ name, state, description, detail }));
}

export function readArrays(mdstat, read, io) {
  return mdstatRows(mdstat).map(({ name, state, description, detail }) => {
    const field = key => read(join("/sys/block", name, "md", key)).trim();
    const reported = detail.match(/\[(\d+)\/(\d+)\]\s+\[([U_]+)\]/);
    const bitmap = reported?.[3] ?? "";
    const size = integer(read(join("/sys/block", name, "size")).trim());
    const sizeBytes = size === null ? Number(detail.match(/(\d+)\s+blocks/)?.[1] ?? 0) * 1024 : size * 512;
    const role = sizeBytes >= 16 * 1024 ** 3 && !systemArrays.has(name) ? "data" : "system";
    const level = field("level") || description.match(/\b(?:raid\d+|linear|multipath|faulty)\b/)?.[0] || "unknown";
    const candidates = [...description.matchAll(/\b([\w-]+)\[(\d+)\]((?:\([A-Z]+\))*)/g)];
    const raidDisks = integer(field("raid_disks")) ?? (reported ? Number(reported[1]) : candidates.length);
    const members = candidates.map(([, part, index, flags]) => {
      const status = field("dev-" + part + "/state");
      const sysSlot = field("dev-" + part + "/slot");
      const slot = sysSlot ? integer(sysSlot) : Number(index) < raidDisks ? Number(index) : null;
      const spare = flags.includes("(S)") || /(?:^|,)spare(?:,|$)/.test(status);
      const faulty = flags.includes("(F)") || /(?:^|,)faulty(?:,|$)/.test(status);
      const up = state === "active" && !spare && !faulty &&
        (status ? /(?:^|,)in_sync(?:,|$)/.test(status) : slot !== null && (bitmap ? bitmap[slot] === "U" : true));
      return { partition: part, disk: part.match(partition)?.[1] ?? part, slot, spare, faulty, up };
    }).sort((a, b) => (a.slot ?? Infinity) - (b.slot ?? Infinity) || a.partition.localeCompare(b.partition));
    const sysDegraded = integer(field("degraded"));
    const activeDisks = sysDegraded !== null ? Math.max(0, raidDisks - sysDegraded) :
      reported ? Number(reported[2]) : members.filter(member => member.up).length;
    const degraded = sysDegraded ?? Math.max(0, raidDisks - activeDisks);
    const work = detail.match(/\b(recovery|resync|reshape|check|repair)\s*=\s*(\d+(?:\.\d+)?)%/);
    const syncAction = field("sync_action") || work?.[1] || "idle";
    const completed = field("sync_completed").match(/^(\d+)\s*\/\s*(\d+)$/);
    const pct = completed && Number(completed[2]) > 0 ? 100 * Number(completed[1]) / Number(completed[2]) :
      work ? Number(work[2]) : null;
    const rebuilding = ["recover", "recovery", "resync", "reshape", "check", "repair"].includes(syncAction);
    const arrayState = field("array_state");
    const failed = state !== "active" || ["inactive", "clear", "suspended", "broken"].includes(arrayState);
    const health = failed ? "degraded" : rebuilding ? "rebuilding" : degraded ? "degraded" : "healthy";
    const chunkBytes = integer(field("chunk_size")) ?? Number(detail.match(/(\d+)k\s+chunk/)?.[1] ?? 0) * 1024;
    return { name, role, level, state, arrayState, sizeBytes, chunkBytes,
      raidDisks, activeDisks, degraded, health, members, syncAction,
      bitmap: bitmap || Array.from({ length: raidDisks }, (_, slot) => members.some(member => member.slot === slot && member.up) ? "U" : "_").join(""),
      syncPct: pct === null ? null : Math.min(100, Math.max(0, pct)), io: io(name) };
  }).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

export function readDisks(read, list, arrays, io) {
  return list("/sys/block").filter(name => physical.test(name)).sort().flatMap(name => {
    const field = path => read(join("/sys/block", name, path)).trim();
    const size = integer(field("size"));
    if (!size) return [];
    const rotational = field("queue/rotational");
    const nvme = name.startsWith("nvme");
    return [{
      name, media: nvme ? "nvme" : rotational === "1" ? "hdd" : rotational === "0" ? "ssd" : "unknown",
      vendor: field("device/vendor") || null, model: field("device/model") || null,
      firmware: field("device/rev") || field("device/firmware_rev") || null,
      transport: field("device/transport") || (nvme ? "pcie" : null),
      sizeBytes: size * 512, state: field("device/state") || null,
      queueDepth: integer(field("device/queue_depth")) ?? integer(field("queue/nr_requests")),
      arrays: arrays.filter(array => array.members.some(member => member.disk === name)).map(array => array.name),
      io: io(name),
    }];
  });
}

export function isDataRaidDegraded(array) {
  return array.role === "data" && (array.degraded > 0 || array.health === "degraded");
}

export function sumRates(rows, key) {
  const rates = rows.map(row => row.io[key]).filter(Number.isFinite);
  return rates.length ? rates.reduce((a, b) => a + b, 0) : null;
}

export function storageSummary({ disks = [], arrays = [], volumes = [], diskIo = {} } = {}) {
  const data = arrays.filter(array => array.role === "data");
  const { readBytesPerSec = null, writeBytesPerSec = null, readIops = null, writeIops = null } = diskIo;
  return { summary: {
    diskCount: disks.length, hddCount: disks.filter(row => row.media === "hdd").length,
    ssdCount: disks.filter(row => row.media === "ssd").length, nvmeCount: disks.filter(row => row.media === "nvme").length,
    totalPhysicalBytes: disks.reduce((sum, disk) => sum + disk.sizeBytes, 0),
    dataArraysHealthy: data.filter(row => row.health === "healthy").length, dataArraysTotal: data.length,
    totalReadBytesPerSec: readBytesPerSec, totalWriteBytesPerSec: writeBytesPerSec,
    totalIops: readIops === null && writeIops === null ? null : (readIops ?? 0) + (writeIops ?? 0),
  }, disks, arrays, volumes };
}
