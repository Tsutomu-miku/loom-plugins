import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createCollector, toPoint } from "../plugins/nas-dashboard/collector.mjs";
import { diskIo, isDataRaidDegraded, parseDiskstats, readArrays } from "../plugins/nas-dashboard/disks.mjs";
import { openHistory } from "../plugins/nas-dashboard/history.mjs";
import { apply } from "../plugins/nas-dashboard/host.mjs";
import { openTelemetry } from "../plugins/nas-dashboard/telemetry.mjs";
import { chartModel, heroView, performanceView } from "../scripts/render-components.mjs";
import { serviceIcon } from "../scripts/render-components.mjs";
import { overviewCards, serviceCards } from "../scripts/render-components.mjs";
import { storageOverview } from "../scripts/render-components.mjs";

const counters = (name, read, sectorsRead, readMs, write, sectorsWritten, writeMs, inFlight, busy) =>
  `  8 0 ${name} ${read} 0 ${sectorsRead} ${readMs} ${write} 0 ${sectorsWritten} ${writeMs} ${inFlight} ${busy} 0`;

const start = name => counters(name, 10, 50, 16, 25, 100, 32, 0, 100);
const end = name => counters(name, 14, 90, 24, 27, 120, 48, 1, 360);

test("diskstats returns byte rates, IOPS, busy percentage, latency and cumulative totals", () => {
  const previous = parseDiskstats(start("sda") + "\n" + start("sda1") + "\n" + start("loop0"));
  assert.deepEqual([...previous.keys()], ["sda"]);
  const current = parseDiskstats(end("sda")).get("sda");
  const measured = diskIo(current, previous.get("sda"), 2000);
  assert.deepEqual(measured, {
    readBytesPerSec: 10240, writeBytesPerSec: 5120, readIops: 2, writeIops: 1,
    utilPct: 13, avgLatencyMs: 4, inFlight: 1, totalReadBytes: 46080, totalWriteBytes: 61440,
  });
  assert.equal(diskIo(current, previous.get("sda"), 50).utilPct, 100);
  assert.equal(diskIo(previous.get("sda"), current, 2000).avgLatencyMs, null);
  assert.equal(diskIo(current, undefined, 150).readBytesPerSec, null);
});

const fixtureMdstat = [
  "Personalities : [raid1] [raid5]",
  "md1 : active raid5 sdc3[0] sdd3[1] sda3[2] sdb3[3]",
  "      11691190272 blocks super 1.0 level 5, 512k chunk, algorithm 2 [4/4] [UUUU]",
  "md4 : active raid5 sda6[0] sdb6[1] sdd6[3](F)",
  "      110000000 blocks [4/2] [UU__]",
  "md5 : active raid1 nvme0n1p3[0] nvme1n1p3[2](S)",
  "      216088576 blocks [2/1] [U_]",
  "      [=====>...............] recovery = 28.1% (604800/2152300) finish=1.1min",
  "md321 : active raid1 nvme0n1p5[0]",
  "      6702656 blocks [2/1] [U_]",
].join("\n");

test("RAID parses health, sysfs slots, real sync progress and the internal swap exception", () => {
  const sys = new Map([
    ["/sys/block/md1/md/dev-sdb3/slot", "3"],
    ["/sys/block/md5/md/sync_completed", "600 / 2000"],
    ["/sys/block/md5/md/sync_action", "recover"],
  ]);
  const arrays = readArrays(fixtureMdstat, path => sys.get(path) ?? "", () => ({}));
  assert.deepEqual(arrays.map(row => [row.name, row.role, row.health]), [
    ["md1", "data", "healthy"], ["md4", "data", "degraded"], ["md5", "data", "rebuilding"], ["md321", "system", "degraded"],
  ]);
  const [healthy, degraded, recovering, system] = arrays;
  assert.equal(healthy.bitmap, "UUUU");
  assert.equal(healthy.chunkBytes, 524288);
  assert.deepEqual(healthy.members.map(row => [row.slot, row.disk, row.up]),
    [[0, "sdc", true], [1, "sdd", true], [2, "sda", true], [3, "sdb", true]]);
  assert.equal(degraded.members.at(-1).faulty, true);
  assert.equal(degraded.activeDisks, 2);
  assert.equal(recovering.syncPct, 30);
  assert.equal(recovering.members[0].disk, "nvme0n1");
  assert.equal(recovering.members[1].spare, true);
  assert.equal(isDataRaidDegraded(system), false);
  assert.equal(isDataRaidDegraded(recovering), true);
});

test("collector discovers physical media, mounted volumes and identity without touching drive serials", () => {
  let at = 1000;
  const reads = [];
  const paths = new Map([
    ["/proc/mdstat", fixtureMdstat],
    ["/proc/mounts", "/dev/sda / ext4 rw 0 0\n/dev/mapper/pool /data\\040drive xfs rw 0 0\n"],
    ["/proc/uptime", "1000 6000"], ["/proc/meminfo", "MemTotal: 100 kB\nMemFree: 10 kB\nMemAvailable: 40 kB\nBuffers: 3 kB\nCached: 20 kB\nSReclaimable: 8 kB"],
    ["/proc/stat", "cpu 100 20 40 800 20 0 0 0"], ["/proc/diskstats", start("sda") + "\n" + start("md1")],
    ["/sys/block/sda/size", "7814037168"], ["/sys/block/sda/queue/rotational", "1"],
    ["/sys/block/sda/device/model", "Disk 4TB"], ["/sys/block/sda/device/vendor", "Fixture"], ["/sys/block/sda/device/rev", "R1"],
    ["/sys/block/sda/device/state", "running"], ["/sys/block/sda/device/queue_depth", "32"],
    ["/sys/block/sdb/size", "100000"], ["/sys/block/sdb/queue/rotational", "0"],
    ["/sys/block/nvme0n1/size", "500000000"], ["/sys/block/nvme0n1/device/firmware_rev", "NV1"],
  ]);
  const collector = createCollector({ now: () => at, host: () => ({ hostname: "fixture", kernel: "5.10.0" }),
    read(path) {
      reads.push(path);
      return paths.get(path) ?? "";
    },
    list: path => path === "/sys/block" ? ["nvme0n1", "sda", "sdb", "sda1", "loop1", "dm-1", "md1", "fbdisk0"] : [],
    disk: () => ({ bsize: 4096, blocks: 100, bfree: 20, bavail: 18 }),
  });
  collector.prime();
  at = 3000;
  paths.set("/proc/stat", "cpu 122 23 53 849 30 1 2 0");
  paths.set("/proc/diskstats", end("sda") + "\n" + end("md1"));
  const snapshot = collector.sample([{ path: "/data drive/subvol" }]);
  assert.deepEqual(snapshot.host, { hostname: "fixture", kernel: "5.10.0", uptimeSeconds: 1000 });
  assert.deepEqual(snapshot.cpu.breakdown, { userPct: 25, systemPct: 16, iowaitPct: 10 });
  assert.equal(snapshot.memory.activeUsedBytes, 59 * 1024);
  assert.equal(snapshot.memory.availableBytes, 40 * 1024);
  assert.equal(snapshot.memory.cacheBytes, 31 * 1024);
  assert.equal(snapshot.volumes[0].device, "/dev/mapper/pool");
  assert.equal(snapshot.volumes[0].fsType, "xfs");
  assert.deepEqual(snapshot.disks.map(disk => [disk.name, disk.media]), [["nvme0n1", "nvme"], ["sda", "hdd"], ["sdb", "ssd"]]);
  assert.equal(snapshot.disks[0].firmware, "NV1");
  assert.equal(snapshot.disks[1].vendor, "Fixture");
  assert.equal(snapshot.disks[1].queueDepth, 32);
  assert.ok(snapshot.disks[1].arrays.includes("md1"));
  assert.equal(snapshot.arrays[0].io.readBytesPerSec, 10240);
  assert.equal(snapshot.diskIo.readBytesPerSec, 10240);
  assert.equal(toPoint(snapshot).cpu_iowait_pct, 10);
  assert.equal(toPoint(snapshot).disk_write_bps, 5120);
  assert.ok(!reads.some(path => /\/serial(?:$|\/)/.test(path)));
  assert.doesNotMatch(JSON.stringify(snapshot.disks), /"serial"/);
});

test("legacy SQLite history migrates in place and retains every old value", t => {
  const root = mkdtempSync(join(tmpdir(), "loom-dashboard-v2-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = join(root, "metrics.sqlite"), ts = 60_000 * 55;
  const legacy = new DatabaseSync(file);
  legacy.exec(`CREATE TABLE samples (ts INTEGER PRIMARY KEY, cpu_pct REAL, mem_pct REAL, disk_pct REAL,
    temp_c REAL, load_1m REAL, rx_bps REAL, tx_bps REAL) STRICT;`);
  legacy.prepare("INSERT INTO samples VALUES (?, 10, 20, 30, 40, 1.1, 100, 200)").run(ts);
  legacy.close();
  const history = openHistory(file);
  try {
    history.save({ ts: ts + 60_000, cpu_pct: 11, cpu_iowait_pct: 1, disk_read_bps: 200, disk_write_bps: 400 });
    const { points, stats } = history.read(1, ts + 60_000);
    assert.deepEqual({ ...points[0] }, { ts, cpu_pct: 10, mem_pct: 20, disk_pct: 30, temp_c: 40,
      load_1m: 1.1, rx_bps: 100, tx_bps: 200, cpu_iowait_pct: null, disk_read_bps: null, disk_write_bps: null });
    assert.equal(stats.disk_read_bps.avg, 200);
    assert.equal(stats.cpu_iowait_pct.current, 1);
  } finally { history.close(); }
  openHistory(file).close();
});

test("a locked history database leaves the event loop available and persists after the lock is released", async t => {
  const root = mkdtempSync(join(tmpdir(), "loom-dashboard-worker-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = join(root, "metrics.sqlite");
  openHistory(file).close();
  const db = new DatabaseSync(file);
  const store = openTelemetry(file);
  let settled = false;
  try {
    db.exec("BEGIN IMMEDIATE");
    const reading = store.sample([]).finally(() => { settled = true; });
    await delay(30);
    assert.equal(settled, false);
    db.exec("ROLLBACK");
    const { snapshot, historyFault } = await reading;
    assert.equal(historyFault, false);
    const history = await store.read(1, snapshot.ts);
    assert.equal(history.count, 1);
  } finally {
    db.close();
    await store.close();
  }
  assert.equal(existsSync(file + "-wal"), false);
  const reopened = openHistory(file);
  try { assert.equal(reopened.read(1, Date.now()).count, 1); }
  finally { reopened.close(); }
});

test("default RAID alerts only track data arrays and the disks action reports the current snapshot", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const routes = new Map(), actions = new Map(), kv = new Map(), notices = [], events = [];
  let start, stop, ts = 250000, healthy = true;
  const nasDisk = { name: "sda", media: "hdd", sizeBytes: 4000000000000 };
  apply({ kv, dataDir: "/unused", summaries: { async collect() { return []; } },
    events: { async emit(topic, data) { events.push({ topic, data }); } },
    getService: name => name === "notify" ? { async send(notice) { notices.push(notice); return { ok: true }; } }
      : name === "host-diagnostics" ? { async captureSnapshot({ scope } = {}) {
        const disks = [{ name: "sda", temperatureC: 32 }];
        return scope === "disks" ? { disks } : { disks, topProcesses: [{ name: "fixture" }] };
      } } : undefined,
    onActivate(fn) { start = fn; }, onDispose(fn) { stop = fn; },
    registerAction(action) { actions.set(action.id, action); },
    registerRoute(route) { routes.set(route.method + " " + route.path, route.handler); },
  }, { now: () => ts, telemetryStore: { close() {}, async sample() {
    const snapshot = { ts, cpu: { pct: 10, load: [1] }, memory: { pct: 25 }, temperature: { primaryC: 40 },
      network: { rxBytesPerSec: 0, txBytesPerSec: 0 }, volumes: [], disks: [nasDisk],
      arrays: [{ name: "md0", role: "data", level: "raid5", degraded: healthy ? 0 : 1, health: healthy ? "healthy" : "degraded",
        raidDisks: 4, activeDisks: healthy ? 4 : 3, bitmap: healthy ? "UUUU" : "UUU_" },
      { name: "md321", role: "system", level: "raid1", degraded: 1, health: "degraded" }],
      diskIo: { readBytesPerSec: 100, writeBytesPerSec: 200, readIops: 1, writeIops: 2 } };
    return { snapshot, historyFault: false };
  } } });
  async function tick(milliseconds) {
    t.mock.timers.tick(milliseconds);
    await new Promise(setImmediate);
  }
  start();
  try {
    await tick(150);
    ts += 10000; await tick(10000);
    assert.deepEqual(notices, []);
    healthy = false;
    ts += 10000; await tick(10000);
    assert.equal(notices.length, 0);
    ts += 10000; await tick(10000);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].level, "error");
    assert.equal(notices[0].groupKey, "nas-dashboard:raid:md0");
    assert.match(notices[0].body, /3\/4 \[UUU_\]/);
    assert.equal(notices[0].context.topProcesses[0].name, "fixture");
    assert.equal(events[0].topic, "nas.alert.triggered");
    assert.deepEqual(events[0].data.context, notices[0].context);
    assert.equal((await routes.get("GET /status")({})).body.raidDegraded, true);
    const action = actions.get("disks");
    assert.equal(action.risk, "read");
    const result = action.handler().data;
    assert.deepEqual(result.disks, [{ ...nasDisk, temperatureC: 32 }]);
    assert.equal(result.summary.dataArraysHealthy, 0);
    assert.equal(result.summary.totalIops, 3);
    ts += 10000; await tick(10000);
    assert.equal(notices.length, 1);
  } finally { await stop(); }
});

test("performance renders five SVG charts with separated gaps and a visible threshold domain", () => {
  const points = [1, 2, 3].map((ts, i) => ({ ts, cpu_pct: 30, cpu_iowait_pct: 1, mem_pct: 20,
    temp_c: 55, disk_read_bps: i === 1 ? null : 500, disk_write_bps: 100, rx_bps: 20, tx_bps: 10 }));
  const chart = chartModel(points, ["temp_c"], { threshold: 80, start: 1, end: 3 });
  assert.equal(chart.hi, 80);
  const html = performanceView((_zh, en) => en, { points, stats: {}, count: 3, since: 1, until: 3 }, "live", 80);
  assert.equal((html.match(/<svg /g) ?? []).length, 5);
  assert.match(html, /nas-chart-threshold/);
  assert.match(html, /aria-pressed="true">Live 10 min/);
  assert.match(html, /Disk throughput/);
});

test("overview trends switch dimensions and use only the selected window's samples", () => {
  const t = (_zh, en) => en;
  const points = [20, 100, null, 40, 60].map((cpu_pct, i) => ({ ts: 100000 + i * 10000, cpu_pct, mem_pct: 30,
    disk_read_bps: 80, disk_write_bps: 50, temp_c: 48 }));
  const overview = { samples: points, metrics: { ts: points.at(-1).ts }, alerts: { temperature: 75 } };
  const compute = heroView(t, { overview }).html;
  const lines = [...compute.matchAll(/class="nas-series" d="([^"]+)"/g)].map(([, path]) => path);
  assert.equal(lines.length, 2);
  assert.ok(lines.every(path => path.includes(" C ")));
  assert.match(compute, /data-hero-dimension="compute" aria-pressed="true"/);
  assert.match(compute, /60% \/ 30%/);
  assert.match(compute, /nas-latest-point/);
  const loading = heroView(t, { overview, selected: "disk", window: "1h", loading: true }).html;
  assert.match(loading, /Loading history/);
  assert.doesNotMatch(loading, /80 B\/s/);
  const historic = heroView(t, { overview, selected: "disk", window: "1h", history: {
    points: [{ ts: 10, disk_read_bps: 125, disk_write_bps: 60 }], since: 0, until: 60,
  } }).html;
  assert.match(historic, /data-hero-window="1h" aria-pressed="true"/);
  assert.match(historic, /125 B\/s \/ 60 B\/s/);
  const temperature = heroView(t, { overview, selected: "temperature" }).html;
  assert.match(temperature, /nas-chart-threshold/);
  assert.match(temperature, /48°C/);
});

test("drive bays distinguish zero from missing rates and label measured capacity", () => {
  const t = (_zh, en) => en;
  const html = storageOverview(t, {
    volumes: [{ total: 1000, used: 500, available: 300, pct: 50 }],
    arrays: [],
    disks: [{ name: "sda", model: "<drive>", state: "running", sizeBytes: 2 ** 40, arrays: [],
      io: { readBytesPerSec: 0, writeBytesPerSec: null, utilPct: null } },
    { name: "sdb", state: "running", temperatureC: 35, sizeBytes: 2 ** 40, arrays: [],
      io: { readBytesPerSec: null, writeBytesPerSec: null, utilPct: null } }],
  });
  assert.equal((html.match(/class="lm-card\b/g) ?? []).length, 1);
  assert.equal((html.match(/class="nas-drive-bay"/g) ?? []).length, 2);
  assert.match(html, /Bay 1 · sda/);
  assert.match(html, /在线|Online/);
  assert.match(html, /Bay 2 · sdb.*35°C/);
  assert.match(html, /&lt;drive&gt;/);
  assert.match(html, /aria-label="Read".*?<\/svg>0 B\/s/);
  assert.match(html, /aria-label="Write".*?<\/svg>—/);
  assert.match(html, /Reserved 200 B/);
  assert.doesNotMatch(html, /<progress|<table/);
  assert.match(html, /value="storage"/);
});

test("connector cards merge with matching shortcuts and consume their summary once", () => {
  const t = (_zh, en) => en;
  const summary = (title, id) => ({ title, id, pluginId: "connectors", route: "/p/connectors", status: "ok",
    metrics: [{ label: "Movies", value: "180" }, { label: "Playing", value: "2" }, { label: "Extra", value: "hidden" }] });
  const { cards, plugins } = overviewCards({
    summaries: [summary("Jellyfin", "media"), summary("MoviePilot", "films"), { pluginId: "task-board" }],
    services: { services: [{ id: "j", status: "online", latencyMs: 4 }, { id: "f", status: "offline", latencyMs: 12 }] },
    shortcuts: [{ id: "j", name: " jellyfin ", group: "Media", url: "http://media.example:8096" },
      { id: "f", name: "Files", group: "Storage", url: "http://nas.example:8990" }],
  });
  assert.deepEqual(plugins, [{ pluginId: "task-board" }]);
  assert.equal(cards.length, 3);
  const html = serviceCards(t, cards, "", "");
  assert.equal((html.match(/class="nas-service-metrics"/g) ?? []).length, 2);
  assert.match(html, /Movies.*180.*Playing.*2/);
  assert.doesNotMatch(html, /Extra|>4 ms|>12 ms/);
  assert.match(html, /title="[^"]*Latency 4 ms/);
  assert.match(html, /Storage · :8990/);
  assert.match(html, /aria-label="Offline"/);
  assert.match(html, /href="\/p\/connectors" data-navigate/);
});

test("service icons match familiar service names ahead of broader URL or group hints", () => {
  assert.match(serviceIcon({ name: "Jellyfin", group: "下载" }), /is-brand.*<svg/);
  assert.match(serviceIcon({ name: "Downloads", url: "https://jellyfin.example" }), /is-info/);
  assert.match(serviceIcon({ name: "Example", url: "https://mihomo.example" }), /<circle/);
  assert.match(serviceIcon({ name: "Unbranded" }), /is-neutral.*<svg/);
});
