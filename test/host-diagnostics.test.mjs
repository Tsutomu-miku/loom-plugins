import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createDockerAgent } from "../deploy/nas-docker-agent.mjs";
import { captureHost, processContainer, commandSummary } from "../deploy/docker-agent/host-probe.mjs";
import { noticeContext } from "../plugins/notification-center/context.mjs";
import { snapshotMarkup } from "../plugins/notification-center/ui/snapshot.js";

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), "loom-diagnostics-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return { path, async file(name, value) {
    const target = join(path, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value);
    return target;
  } };
}

test("host probe reads proc counters, named sensors, RAID progress and bounded kernel summaries", async t => {
  const { path, file } = await fixture(t);
  const stat = cpu => "123 (media worker) S " + Array.from({ length: 25 }, (_, i) =>
    i === 10 ? cpu : i === 18 ? 12345 : 0).join(" ");
  await file("proc/stat", "cpu 40 0 0 960 0 0 0 0\n");
  await file("proc/123/stat", stat(5));
  await file("proc/123/status", "VmRSS:    250 kB\n");
  const containerId = "a".repeat(64);
  await file("proc/123/cgroup", "0::/system.slice/docker-" + containerId + ".scope\n");
  await file("proc/123/cmdline", "/usr/bin/worker\0--verbose\0--password\0never-use-this\0");
  await file("proc/123/environ", "TOKEN=never-read-this");
  await file("proc/mdstat", "md0 : active raid5 sda[0] sdb[1]\n 1000 [3/2] [UU_]\n recovery = 17.2%\n");
  await file("sys/block/sda/device/hwmon/hwmon0/temp1_input", "31000");
  await file("sys/block/sdb/device/state", "running");
  await file("sys/class/hwmon/hwmon1/fan1_input", "971");
  const data = await captureHost({ proc: join(path, "proc"), sys: join(path, "sys"), async wait() {
    await file("proc/stat", "cpu 60 0 0 1040 0 0 0 0\n");
    await file("proc/123/stat", stat(10));
  }, async command(file) {
    assert.equal(file, "dmesg");
    return "[ 9.53] Out of memory: cmdline with bearer secret\n[ 10.30] I/O error on disk\n";
  } });
  assert.deepEqual(data.topProcesses, [{ pid: 123, name: "media worker", cpuPct: 5, memBytes: 256000, state: "S", containerId, cmdSummary: "worker --verbose" }]);
  assert.equal(processContainer("4:cpu:/docker/" + containerId), containerId);
  assert.equal(processContainer("0::/system.slice/user.slice"), null);
  assert.equal(commandSummary("/bin/tool\0-p\0private\0--api-key=value\0--batch"), "tool --batch");
  assert.deepEqual(data.disks, [{ name: "sda", temperatureC: 31, smart: null }, { name: "sdb", temperatureC: null, smart: null }]);
  assert.equal(data.fans[0].rpm, 971);
  assert.equal(data.raid[0].progressPct, 17.2);
  assert.equal(data.raid[0].status, "degraded");
  assert.deepEqual(data.kernelAlerts.map(row => row.message), ["I/O error", "Out of memory"]);
  assert.doesNotMatch(JSON.stringify(data), /bearer|password|never-read/i);
});

test("the new diagnostic routes require bearer auth and never retrieve container config or unbounded logs", async t => {
  const { path, file } = await fixture(t);
  const id = "a".repeat(64), now = Date.now();
  const snapshotPath = await file("snapshot.json", JSON.stringify({
    capturedAt: now, secret: "unsafe snapshot field", topProcesses: [{ name: "init", pid: 1, argv: "never expose", memBytes: 1, containerId: id, cmdSummary: "app --verbose password=hidden-value" }],
    disks: [{ name: "sda", temperatureC: 29, smart: "passed", secret: "never copied" }],
  }));
  const token = "fixture-private-token-for-host-diagnostics";
  const engineCalls = [], cli = [];
  const app = await createDockerAgent({ token, stateDir: join(path, "state"), hostSnapshot: snapshotPath,
    async engine(method, endpoint) {
      engineCalls.push([method, endpoint]);
      if (endpoint === "/containers/json?all=1") return [{ Id: id, State: "running" }];
      return { cpu_stats: {}, precpu_stats: { system_cpu_usage: 1 }, memory_stats: { usage: 1000 } };
    }, async run(_, args) {
      cli.push(args);
      if (args[0] === "ps") return id + "\tdemo\n";
      if (args[0] === "inspect") {
        assert.ok(!/Config|Output|Args|Cmd/.test(args[4]));
        assert.match(args[4], /with index \.State "Health"/);
        return [id, "restarting", 17, true, 3, new Date(now).toISOString(), "unhealthy"].join("\t") + "\n";
      }
      return "2026-12-03T00:00:00Z " + Array(180).fill("ℹ".repeat(300)).join("\n") +
        "\n2026-12-03T00:00:01Z --password to-hide\n2026-12-03T00:00:02Z OK\n";
    } });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => { app.closeAllConnections(); app.close(); });
  const get = (endpoint, authorized = true) => fetch("http://127.0.0.1:" + app.address().port + "/v1" + endpoint,
    { headers: authorized ? { authorization: "Bearer " + token } : {} });
  assert.equal((await get("/host/diagnostics", false)).status, 401);
  const report = await (await get("/host/diagnostics")).json();
  assert.equal(report.topProcesses[0].name, "init");
  assert.equal(report.topProcesses[0].containerName, "demo");
  assert.equal(report.topProcesses[0].containerId, id);
  assert.doesNotMatch(report.topProcesses[0].cmdSummary, /hidden-value/);
  assert.deepEqual(report.containers.anomalies[0].reasons, ["restarting", "oomKilled", "unhealthy"]);
  assert.deepEqual(await (await get("/host/diagnostics?scope=disks")).json(), {
    disks: [{ name: "sda", temperatureC: 29, smart: "passed" }],
  });
  assert.doesNotMatch(JSON.stringify(report), /unsafe|never|secret|argv/);
  const logs = "/containers/" + id + "/logs";
  assert.equal((await get(logs, false)).status, 401);
  assert.equal((await get(logs + "?tail=201")).status, 422);
  const output = await (await get(logs + "?tail=200")).text();
  assert.ok(Buffer.byteLength(output) <= 32768);
  assert.deepEqual(JSON.parse(output).lines.slice(-2), ["[REDACTED]", "OK"]);
  assert.ok(engineCalls.every(([method, endpoint]) => method === "GET" &&
    (endpoint.startsWith("/containers/json?") || endpoint.includes("/stats?"))));
  assert.deepEqual(cli.find(item => item[0] === "logs").slice(0, 4), ["logs", "--tail", "200", "--timestamps"]);
});

test("generic notification contexts bound nested fields, strip credentials and escape markup", () => {
  const context = noticeContext({ cause: { name: "<img src=x>", argv: "hidden", note: "Bearer opaque-private" },
    disk: [{ id: "sda", temp: 37 }], huge: Array(24).fill("测".repeat(900)), webhookSecret: "hidden" });
  assert.ok(Buffer.byteLength(JSON.stringify(context)) <= 8192);
  assert.equal(context.cause.note, "[redacted]");
  assert.equal(context.cause.argv, undefined);
  assert.equal(context.webhookSecret, undefined);
  assert.equal(context.truncated, true);
  const markup = snapshotMarkup(context, "Snapshot", false);
  assert.match(markup, /&lt;img src=x&gt;/);
  assert.doesNotMatch(markup, /<img|opaque-private|hidden/);
});
