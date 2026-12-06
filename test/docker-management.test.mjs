import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDockerAgent } from "../deploy/nas-docker-agent.mjs";
import { apply } from "../plugins/docker-manager/host.mjs";

const token = "fixture-agent-token-" + "x".repeat(40);
const id = index => String(index).repeat(64);
const image = index => "sha256:" + id(index);
const find = (rows, name) => rows.find(row => row.name === name);

async function agentFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "docker-management-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "compose");
  await mkdir(directory);
  const config = join(directory, "compose.yml");
  const unsafe = join(directory, "external.yml");
  await writeFile(config, [
    "# comment-unprinted", "services:", "  web:", "    image: example/web:latest",
    "    environment:", "      HTTP_PORT: 8096", "      DB_PASSWORD: source-password",
    "    labels: { display: secret-inline-value }", '    "private_token": quoted-password',
    "    restart: unless-stopped", "    command: |", "      echo command-password",
    "  worker:", "    image: example/worker:stable", "",
  ].join("\n"));
  await writeFile(join(root, "outside.yml"), "outside-config-data");
  await symlink(join(root, "outside.yml"), unsafe);

  const envSecret = "unprinted-database-password";
  const registrySecret = "url-password-fixture";
  const env = ["HTTP_PORT=8096", "API_PRIVATE_KEY=" + envSecret, "DATABASE_URL=mysql://fixture-user:" + registrySecret + "@database/test",
    "AUTH_CODE=xy", "SESSION=eyJhbGciOiJIUzI1NiJ9.fixture.signature"];
  const log = "2026-12-02T04:01:02.500001Z ordinary log\n2026-12-02T04:01:03.000000Z " + envSecret + " " + registrySecret + " xy Bearer example-value\n";
  const composeLabels = (stack, service, file = config) => ({
    "com.docker.compose.project": stack, "com.docker.compose.service": service,
    "com.docker.compose.project.config_files": file, "com.docker.compose.project.working_dir": directory,
  });
  const make = (index, name, state, labels = {}) => ({
    Id: id(index), Name: "/" + name, Image: image(index === 2 ? 2 : 1), Created: "2026-12-01T00:00:00Z",
    State: { Status: state, Running: state === "running", ExitCode: 0, StartedAt: "2026-12-02T03:00:00Z",
      Health: { Status: "healthy", Log: [{ Output: "health " + envSecret }] } },
    Config: { Image: "example/test:latest", Labels: labels, Env: env, Cmd: ["server", "--secret", "positional"],
      Entrypoint: ["/init"], Healthcheck: { Test: ["CMD", "ready", envSecret], Interval: 1000000 } },
    HostConfig: { RestartPolicy: { Name: "unless-stopped" } },
    Mounts: index === 1 ? [{ Type: "volume", Name: "userdata", Source: "/volume/userdata", Destination: "/data", RW: true }] : [],
    NetworkSettings: { Networks: { media: { IPAddress: "172.17.0.2" } }, Ports: { "80/tcp": [{ HostPort: "8096", HostIp: "0.0.0.0" }] } },
  });
  const containers = new Map([
    make(1, "media-web", "running", composeLabels("media", "web")),
    make(2, "media-worker", "exited", composeLabels("media", "worker")),
    make(3, "nas-docker-agent-test", "running", composeLabels("core", "worker")),
    make(4, "core-worker-alt", "exited", composeLabels("core", "worker")),
    make(5, "mihomo", "running"), make(6, "paused", "paused"),
    make(7, "escaped", "exited", composeLabels("escaped", "web", unsafe)), make(8, "anonymous-self", "running"),
    make(9, "standalone-test", "exited"),
  ].map(item => [item.Id, item]));
  const imageRows = [
    { Id: image(1), RepoTags: ["example/web:latest"], Size: 1048576, Created: 1760000000 },
    { Id: image(2), RepoTags: ["example/worker:latest"], Size: 1024 },
    { Id: image(3), RepoTags: ["example/worker:latest-prev"], Size: 1024 },
    { Id: image(4), RepoTags: ["<none>:<none>"], Size: 1024 },
    { Id: image(5), RepoTags: ["example/unused:latest"], Size: 1024 },
  ];
  const changes = [], statsReads = [], cli = [];
  async function engine(method, value) {
    const url = new URL(value, "http://engine.invalid");
    const path = url.pathname.split("/").slice(1).map(part => decodeURIComponent(part));
    if (method !== "GET") changes.push({ method, path, query: Object.fromEntries(url.searchParams) });
    switch (path[0]) {
      case "containers": {
        if (path[1] === "json") return [...containers.values()].map(row => ({
          Id: row.Id, Names: [row.Name], ImageID: row.Image, Mounts: row.Mounts, State: row.State.Status,
        }));
        const row = containers.get(path[1]);
        if (path[2] === "json") return row;
        if (path[2] === "stats") {
          statsReads.push(value);
          return {
            cpu_stats: { cpu_usage: { total_usage: 600 }, system_cpu_usage: 10000, online_cpus: 2 },
            precpu_stats: { cpu_usage: { total_usage: 500 }, system_cpu_usage: 8000 },
            memory_stats: { usage: 1250, limit: 10000, stats: { inactive_file: 250 } },
            networks: { eth0: { rx_bytes: 8, tx_bytes: 13 }, eth1: { rx_bytes: 10, tx_bytes: 14 } },
          };
        }
        if (method === "DELETE") containers.delete(row.Id);
        return null;
      }
      case "images":
        if (path[1] === "json") return imageRows;
        if (path[1] === "prune") return { ImagesDeleted: [{ Deleted: image(4) }], SpaceReclaimed: 1024 };
        return null;
      case "volumes":
        return { Volumes: ["userdata", "spare"].map(Name => ({ Name, Driver: "local", Mountpoint: "/volumes/" + Name })) };
      case "networks":
        return path[1] ? {
          IPAM: { Config: [{ Subnet: "172.17.0.0/16", Gateway: "172.17.0.1" }] },
          Containers: { [id(1)]: { Name: "media-web", IPv4Address: "172.17.0.2/16" } },
        } : [{ Id: id(5), Name: "media", Driver: "bridge", Scope: "local" }];
      default: throw new Error("Unexpected fake Docker Engine path");
    }
  }
  const server = await createDockerAgent({
    token, stateDir: join(root, "state"), selfId: id(8).slice(0, 12), composeRoots: [directory], engine,
    run: async (_binary, args) => {
      cli.push(args);
      if (args[0] === "compose") return JSON.stringify({ services: { web: { image: "example/web" }, worker: { image: "example/worker" } } });
      if (args[0] === "logs") return log;
      throw new Error("Unexpected fake command");
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  async function api(path, method = "GET", body, authorized = true) {
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/v1" + path, {
      method,
      headers: { ...(authorized && { authorization: "Bearer " + token }), ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const json = await response.json();
    return { status: response.status, json };
  }
  return { api, changes, statsReads, cli, config };
}

test("Docker management keeps bearer auth, hard locks and protection in the agent", async t => {
  const { api, changes } = await agentFixture(t);
  assert.equal((await api("/containers/stats", "GET", undefined, false)).status, 401);
  assert.equal((await api("/capabilities")).json.agentVersion, "2.5.0");
  assert.equal((await api("/containers/standalone:anonymous-self/restart", "POST")).json.error, "host_self_lock");
  assert.equal((await api("/containers/standalone:mihomo/stop", "POST")).json.error, "service_protected");
  assert.equal((await api("/stacks/core/restart", "POST")).json.error, "host_self_lock");
  assert.equal((await api("/stacks/media/stop", "POST", { protectedTargets: ["compose:media:web"] })).json.error, "service_protected");
  assert.equal((await api("/containers/compose:media:web", "DELETE")).json.error, "container_must_be_stopped");
  assert.equal((await api("/containers/standalone:paused", "DELETE")).json.error, "container_must_be_stopped");
  assert.equal((await api("/containers/compose:media:worker/start?containerId=" + id(1), "POST")).json.error, "container_changed");
  assert.equal(changes.length, 0);
  assert.equal((await api("/stacks/core/start", "POST")).json.items.filter(row => row.skipped === "host_self_lock").length, 1);
  assert.deepEqual(changes.splice(0), [{ method: "POST", path: ["containers", id(4), "start"], query: {} }]);
  assert.ok((await api("/stacks/media/restart", "POST")).json.ok);
  assert.deepEqual(changes.splice(0).map(row => row.path), [["containers", id(1), "restart"], ["containers", id(2), "restart"]]);
  assert.equal((await api("/containers/compose:media:web/stop", "POST")).status, 200);
  assert.equal((await api("/containers/compose:media:worker/start", "POST")).status, 200);
  assert.equal((await api("/containers/standalone:standalone-test", "DELETE")).status, 200);
  assert.equal(changes[0].path.at(-1), "stop");
  assert.equal(changes[1].path.at(-1), "start");
  assert.deepEqual(changes.at(-1), { method: "DELETE", path: ["containers", id(9)], query: { v: "false" } });
});

test("Docker details, log cursors, and Compose source redact sensitive values", async t => {
  const { api, cli, config } = await agentFixture(t);
  const { json: detail } = await api("/containers/compose:media:web/inspect");
  assert.equal(detail.restartPolicy.name, "unless-stopped");
  assert.equal(detail.ports[0].hostPort, "8096");
  assert.equal(detail.mounts[0].writable, true);
  assert.equal(detail.networks[0].ip, "172.17.0.2");
  assert.equal(find(detail.environment.map(row => ({ ...row, name: row.key })), "HTTP_PORT").value, "8096");
  for (const sensitive of ["unprinted-database-password", "url-password-fixture", "positional", "eyJhbGciOiJIUzI1NiJ9"])
    assert.doesNotMatch(JSON.stringify(detail), new RegExp(sensitive));
  const logs = (await api("/containers/compose:media:web/logs?tail=300&since=123&timestamps=1")).json;
  assert.equal(logs.cursor, 1796184063);
  assert.match(logs.lines[0], /^2026.* ordinary log/);
  assert.doesNotMatch(logs.lines[1], /unprinted|url-password|\bxy\b|example-value/);
  assert.deepEqual(cli.find(args => args[0] === "logs"), ["logs", "--tail", "300", "--since", "123", "--timestamps", id(1)]);
  assert.equal((await api("/containers/compose:media:web/logs?tail=1001")).status, 422);
  const { json: stacks } = await api("/stacks");
  assert.equal(stacks.find(row => row.stack === "media").services, 2);
  assert.equal(stacks.find(row => row.stack === "core").selfLocked, true);
  const { json: source } = await api("/stacks/media/compose");
  assert.equal(source.files[0].path, config);
  assert.match(source.files[0].content, /image: example\/web:latest/);
  assert.match(source.files[0].content, /restart: unless-stopped/);
  assert.doesNotMatch(source.files[0].content, /source-password|command-password|comment-unprinted|secret-inline-value|quoted-password/);
  assert.equal((await api("/stacks/escaped/compose")).status, 404);
  assert.equal((await api("/stacks/%2e%2e%2fetc/compose")).status, 422);
});

test("Docker resources include stopped-container references and preserve rollback images", async t => {
  const { api, changes, statsReads } = await agentFixture(t);
  const [first, second] = await Promise.all([api("/containers/stats"), api("/containers/stats")]);
  assert.deepEqual(first, second);
  assert.deepEqual(first.json[0], { containerId: id(1), cpuPercent: 10, memUsageBytes: 1000,
    memLimitBytes: 10000, memPercent: 10, netRxBytes: 18, netTxBytes: 27 });
  assert.equal(statsReads.length, 4);
  assert.ok(statsReads.every(value => /stream=false&one-shot=true$/.test(value)));
  const { json: images } = await api("/images");
  assert.equal(images.find(row => row.id === image(2)).inUse, true);
  assert.equal(images.find(row => row.id === image(3)).isPrevTag, true);
  assert.equal(images.find(row => row.id === image(4)).dangling, true);
  assert.equal((await api("/images/" + image(2), "DELETE")).json.error, "image_in_use");
  assert.equal((await api("/images/" + image(3), "DELETE")).json.error, "rollback_image_protected");
  assert.equal((await api("/volumes/userdata", "DELETE")).json.error, "volume_in_use");
  assert.equal(changes.length, 0);
  assert.equal((await api("/images/" + image(5), "DELETE")).status, 200);
  assert.deepEqual(changes[0].query, { force: "false", noprune: "true" });
  assert.deepEqual((await api("/images/prune", "POST")).json, { deleted: 1, reclaimedBytes: 1024 });
  assert.deepEqual(JSON.parse(changes[1].query.filters), { dangling: ["true"] });
  const { json: volumes } = await api("/volumes");
  assert.deepEqual(find(volumes, "userdata").usedBy, ["media-web"]);
  assert.equal((await api("/volumes/spare", "DELETE")).status, 200);
  assert.deepEqual(changes.at(-1).query, { force: "false" });
  const { json: networks } = await api("/networks");
  assert.equal(networks[0].subnets[0].subnet, "172.17.0.0/16");
  assert.equal(networks[0].containers[0].name, "media-web");
});

test("Loom exposes management as read and confirm actions and keeps write routes out of the plugin API", () => {
  const actions = new Map(), routes = [], summaries = [];
  apply({
    config: { agent_url: "http://127.0.0.1:3082", agent_token: token },
    kv: new Map(),
    registerAction(action) { actions.set(action.id, action); },
    registerRoute(route) { routes.push(route); },
    registerSummary(summary) { summaries.push(summary); },
  });
  for (const id of ["inspect_container", "container_logs", "host_diagnostics", "resources_overview", "inventory", "check_updates"])
    assert.equal(actions.get(id).risk, "read");
  for (const id of ["container_lifecycle", "remove_container", "stack_lifecycle", "remove_image", "remove_volume",
    "prune_dangling_images", "apply_update", "rollback_previous"])
    assert.equal(actions.get(id).risk, "confirm");
  for (const id of ["container_lifecycle", "stack_lifecycle"])
    assert.equal(actions.get(id).confirm_always, undefined);
  assert.equal(actions.get("remove_container").confirm_always, true);
  assert.ok(routes.every(route => route.auth === "admin"));
  assert.ok(routes.every(route => ["GET", "PUT"].includes(route.method)));
  assert.equal(summaries.length, 1);
});
