import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createCollector, parseMemory } from "../plugins/nas-dashboard/collector.mjs";
import { createAlertTracker, openHistory } from "../plugins/nas-dashboard/history.mjs";
import { checkService, probeAddressAllowed, serviceUrl } from "../plugins/nas-dashboard/probe.mjs";
import { apply } from "../plugins/nas-dashboard/host.mjs";

test("host metrics use deltas, available memory, the configured filesystem and CPU sensors", () => {
  let now = 1000;
  const hw = "/sys/class/hwmon/hwmon0";
  const values = new Map([
    ["/proc/stat", "cpu 10 0 20 70 0 0 0 0"],
    ["/proc/cpuinfo", "processor : 0\nmodel name : Fixture CPU"],
    ["/proc/meminfo", "MemTotal: 100 kB\nMemAvailable: 75 kB\nSwapTotal: 12 kB\nSwapFree: 10 kB"],
    ["/proc/loadavg", "0.10 0.20 0.30 1/100 33"],
    ["/proc/uptime", "350.00 2000"],
    ["/proc/net/dev", "eth0: 100 0 0 0 0 0 0 0 200 0 0 0 0 0 0 0\nveth99: 999 0 0 0 0 0 0 0 999"],
    [hw + "/name", "coretemp\n"], [hw + "/temp1_input", "55200"], [hw + "/temp1_label", "Package id 0"],
  ]);
  const collector = createCollector({
    read: path => values.get(path) ?? "", now: () => now,
    list: path => path === hw ? ["temp1_input"] : path === "/sys/class/hwmon" ? ["hwmon0"] : [],
    disk: path => {
      if (path === "/bad") throw Error("missing");
      return { bsize: 1024, blocks: 100, bfree: 40, bavail: 38 };
    },
  });
  collector.prime();
  now = 2000;
  values.set("/proc/stat", "cpu 20 0 20 80 0 0 0 0");
  values.set("/proc/net/dev", "eth0: 500 0 0 0 0 0 0 0 800");
  const sample = collector.sample([{ path: "/data" }, { path: "/bad" }]);
  assert.deepEqual(sample.cpu, { pct: 50, model: "Fixture CPU", cores: 1, load: [0.1, 0.2, 0.3],
    breakdown: { userPct: 50, systemPct: 0, iowaitPct: 0 } });
  assert.equal(sample.uptimeSeconds, 350);
  assert.equal(sample.memory.pct, 25);
  assert.equal(sample.memory.swapUsed, 2048);
  assert.equal(sample.volumes[0].pct, 60);
  assert.equal(sample.volumes[0].available, 38 * 1024);
  assert.equal(sample.volumes[1].pct, null);
  assert.equal(sample.temperature.primaryC, 55.2);
  assert.equal(sample.network.rxBytesPerSec, 400);
  assert.equal(sample.network.txBytesPerSec, 600);
  assert.equal(parseMemory("MemTotal: 100 kB\nMemFree: 15 kB\nBuffers: 5 kB\nCached: 10 kB").pct, 70);
  values.delete(hw + "/temp1_input");
  assert.deepEqual(collector.sample([]).temperature, { sensors: [], primaryC: null });
});

test("minute samples deduplicate, trim to 24h and report peak time", () => {
  const day = 86_400_000, now = day * 4;
  const history = openHistory(":memory:");
  try {
    history.save({ ts: now - day - 60_000, cpu_pct: 99 });
    history.save({ ts: now - 60_000, cpu_pct: 3 });
    history.save({ ts: now - 5000, cpu_pct: 90 });
    history.save({ ts: now, cpu_pct: 10 });
    history.save({ ts: now + 1000, cpu_pct: 70 });
    const summary = history.read(24, now + 1000);
    assert.equal(summary.count, 2);
    assert.deepEqual(summary.stats.cpu_pct, { min: 3, max: 10, avg: 6.5, peakAt: now, current: 10 });
    assert.equal(history.read(1, now - day).count, 0);
  } finally { history.close(); }
});

test("probe pins checked DNS addresses, rejects special targets, and discards redirects", async () => {
  for (const ip of ["127.12.0.1", "169.254.169.254", "100.100.100.200", "::1", "::ffff:192.168.0.3", "fe80::2", "fd00:ec2::254"])
    assert.equal(probeAddressAllowed(ip), false, ip);
  assert.equal(probeAddressAllowed("192.168.1.3"), true);
  assert.equal(probeAddressAllowed("fd12::a"), true);
  for (const url of ["file:///etc/passwd", "http://u:p@example.test", "http://2130706433", "http://localhost:2375",
    "http://169.254.169.254/", "http://[fd00:ec2::254]/"])
    assert.throws(() => serviceUrl(url));
  for (const url of ["http://127.0.0.1:8096/?token=value", "http://localhost:3000/?auth=value", "http://[::1]:3000/"])
    assert.equal(serviceUrl(url), url);
  const fake = (address, wanted) => ({
    resolve(_name, { all }, cb) { assert.equal(all, true); cb(null, [{ address, family: 4 }]); },
    request(url, options, handler) {
      assert.equal(url.hostname, "service.test");
      assert.equal(options.method, "HEAD");
      assert.equal(options.agent, false);
      const req = new EventEmitter();
      req.end = () => options.lookup(url.hostname, {}, (error, chosen, family) => {
        if (error) return req.emit("error", error);
        assert.equal(family, 4);
        assert.equal(chosen, address);
        handler({ statusCode: 302, headers: { location: "http://127.0.0.1/" }, destroy() { wanted.closed = true; } });
      });
      return req;
    },
  });
  const dropped = { closed: false };
  const online = await checkService("http://service.test", fake("192.168.1.2", dropped));
  assert.equal(online.status, "online");
  assert.equal(online.statusCode, 302);
  assert.ok(online.latencyMs > 0 && dropped.closed);
  assert.equal((await checkService("http://service.test", fake("169.254.169.254", {}))).error, "blocked_service_address");
  assert.equal((await checkService("http://service.test", fake("127.0.0.1", {}))).error, "blocked_service_address");
});

test("alerts require two consecutive samples and persist cooldown", async () => {
  let now = 1000, count = 0;
  const delivered = {};
  const tracker = createAlertTracker(delivered, () => now);
  const send = async () => { count++; return { ok: true }; };
  assert.equal(await tracker.observe("cpu", true, send), false);
  await tracker.observe("cpu", false, send);
  assert.equal(await tracker.observe("cpu", true, send), false);
  assert.equal(await tracker.observe("cpu", true, send), true);
  assert.equal(await tracker.observe("cpu", true, send), false);
  assert.equal(count, 1);
  const reloaded = createAlertTracker(delivered, () => now);
  await reloaded.observe("cpu", true, send);
  assert.equal(await reloaded.observe("cpu", true, send), false);
  now += 30 * 60_000;
  assert.equal(await reloaded.observe("cpu", true, send), true);
});

test("read actions expose the host snapshot, disks, services and historical data", async () => {
  const routes = new Map(), actions = new Map(), kv = new Map();
  let start, stop, samples = 0, probes = 0;
  const testTime = Date.now();
  const history = openHistory(":memory:");
  const initial = { node: "NAS", volumes: [{ path: "/data", label: "" }], services: [
    { id: "safe-service", name: "Service", url: "http://example.test/", probeEnabled: true, alertOnDown: false },
  ], interval: 60, alerts: { enabled: false, services: false, cpu: 90, memory: 90, disk: 85, temperature: 80 } };
  kv.set("dashboard-settings", initial);
  apply({ kv, dataDir: "/unused", getService() {},
    summaries: { async collect() { return [{ id: "external-card" }]; } },
    onActivate(fn) { start = fn; }, onDispose(fn) { stop = fn; },
    registerAction(row) { actions.set(row.id, row); },
    registerRoute(row) { routes.set(row.method + " " + row.path, row.handler); },
  }, { now: () => testTime, statfs() {},
    telemetryStore: {
      async sample() {
        samples++;
        history.save({ ts: testTime, disk_pct: 60 });
        return { historyFault: false,
          snapshot: { ts: testTime, cpu: { pct: 11, load: [1, 2, 3] }, temperature: { primaryC: 50 },
            memory: { pct: 75 }, volumes: [{ path: "/data", pct: 60 }], network: { rxBytesPerSec: 1, txBytesPerSec: 2 } },
        };
      },
      read: (hours, now) => history.read(hours, now),
      close: () => history.close(),
    },
    async probe(url) { assert.equal(url, "http://example.test/"); probes++; return { status: "online", latencyMs: 2 }; },
  });
  start();
  try {
    await delay(180);
    assert.equal(samples, 1);
    const call = (id, input = {}) => {
      assert.equal(actions.get(id).risk, "read");
      return actions.get(id).handler({ input }, {});
    };
    const overview = (await call("overview")).data;
    assert.equal(overview.metrics.cpu.pct, 11);
    assert.equal(overview.summaries[0].id, "external-card");
    assert.deepEqual((await call("overview", { includeSummaries: false })).data.summaries, []);
    assert.equal((await call("check_services")).data.online, 1);
    assert.equal(probes, 2);
    assert.equal((await call("history", { hours: 1 })).data.stats.disk_pct.avg, 60);
    assert.equal((await call("history", { window: "live" })).data.count, 1);
    assert.equal((await call("disks")).data.summary.diskCount, 0);
    const blocked = await routes.get("PUT /settings")({ body: { ...initial, services: [{ ...initial.services[0], url: "http://169.254.169.254/" }] } });
    assert.equal(blocked.status, 422);
    assert.deepEqual(kv.get("dashboard-settings"), initial);
    const local = "http://127.0.0.1:8096/?token=fixture";
    const updated = await routes.get("PUT /settings")({ body: { ...initial, services: [{ ...initial.services[0], url: local }] } });
    assert.equal(updated.body.settings.services[0].url, local);
  } finally { await stop(); }
});
