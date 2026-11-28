import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { cloneSpec } from "../deploy/docker-agent/engine.mjs";
import {
  canonicalTag,
  networkSettings,
  proxyAddress,
} from "../deploy/docker-agent/registry.mjs";
import { createDockerAgent } from "../deploy/nas-docker-agent.mjs";

const oldImage = "sha256:" + "a".repeat(64);
const newImage = "sha256:" + "b".repeat(64);
const digest = "sha256:" + "c".repeat(64);
const oldId = "1".repeat(64);
const newId = "2".repeat(64);
const token = "t".repeat(64);

function original() {
  return {
    Id: oldId,
    Name: "/demo",
    Image: oldImage,
    Config: {
      Image: "example/demo",
      Cmd: ["original"],
      Entrypoint: ["/entry"],
      Hostname: oldId.slice(0, 12),
      Env: ["API_TOKEN=example-fixture-secret"],
      Labels: { "com.qnap.qcs.owner": "fixture" },
    },
    HostConfig: {
      NetworkMode: "private",
      PortBindings: { "80/tcp": [{ HostPort: "8080" }] },
      Binds: ["/host:/config:ro"],
    },
    Mounts: [
      { Type: "volume", Name: "anonymous", Destination: "/scratch", RW: true },
    ],
    NetworkSettings: {
      Networks: {
        private: {
          Aliases: ["demo", oldId.slice(0, 12)],
          IPAMConfig: { IPv4Address: "10.0.0.2" },
        },
        "extra-bridge": { Aliases: ["alias"] },
      },
    },
    State: { Running: true, Status: "running", Health: { Status: "healthy" } },
  };
}

test("clones ports, named or anonymous mounts, and networks while inheriting image defaults", () => {
  const old = original();
  const image = { Config: { Cmd: ["original"], Entrypoint: ["/entry"] } };
  const spec = cloneSpec(old, image, "docker.io/example/demo:latest");
  assert.equal(spec.create.Cmd, undefined);
  assert.equal(spec.create.Entrypoint, undefined);
  assert.equal(spec.create.Hostname, undefined);
  assert.deepEqual(spec.create.Env, old.Config.Env);
  assert.deepEqual(spec.create.Labels, old.Config.Labels);
  assert.deepEqual(
    spec.create.HostConfig.PortBindings,
    old.HostConfig.PortBindings,
  );
  assert.deepEqual(spec.create.HostConfig.Binds, ["/host:/config:ro"]);
  assert.deepEqual(spec.create.HostConfig.Mounts, [
    {
      Type: "volume",
      Source: "anonymous",
      Target: "/scratch",
      ReadOnly: false,
    },
  ]);
  assert.deepEqual(spec.create.NetworkingConfig.EndpointsConfig, {
    private: { Aliases: ["demo"], IPAMConfig: { IPv4Address: "10.0.0.2" } },
  });
  assert.deepEqual(spec.additionalNetworks, [
    ["extra-bridge", { Aliases: ["alias"] }],
  ]);
  old.Config.Cmd = ["user-override"];
  old.Config.Hostname = "my-host";
  const override = cloneSpec(old, image, "example/demo:latest");
  assert.deepEqual(override.create.Cmd, ["user-override"]);
  assert.equal(override.create.Hostname, "my-host");
});

test("registry settings default to proxy and reject unsupported proxy addresses", () => {
  assert.equal(canonicalTag("example/demo"), "docker.io/example/demo:latest");
  assert.equal(
    canonicalTag("registry.internal:5000/demo"),
    "registry.internal:5000/demo:latest",
  );
  assert.equal(canonicalTag("example/demo@" + digest), null);
  assert.equal(networkSettings({}, "http://proxy:80").proxy, "http://proxy:80");
  assert.equal(
    networkSettings({ useProxy: false }, "http://proxy:80").proxy,
    "",
  );
  assert.equal(proxyAddress("socks5://proxy:1080"), "socks5://proxy:1080");
  assert.throws(() => proxyAddress("ftp://proxy"), /invalid_proxy_url/);
  assert.throws(
    () => proxyAddress("http://user:pass@proxy"),
    /invalid_proxy_url/,
  );
  assert.throws(() => proxyAddress("http://proxy/route"), /invalid_proxy_url/);
});

test("failed standalone update leaves the new container and redacted logs until manual switch back", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "docker-simple-agent-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const containers = new Map([[oldId, original()]]);
  const locks = structuredClone(original());
  locks.Id = "3".repeat(64);
  locks.Name = "/nas-docker-agent-testing";
  containers.set(locks.Id, locks);
  const events = [];
  const tags = new Map([["docker.io/example/demo:latest", oldImage]]);
  async function engine(method, uri, payload) {
    const url = new URL(uri, "http://test.invalid");
    events.push([method, uri]);
    if (url.pathname === "/containers/json")
      return Array.from(containers, ([Id]) => ({ Id }));
    if (url.pathname === "/containers/create") {
      assert.equal(payload.Cmd, undefined);
      assert.equal(url.searchParams.get("name"), "demo");
      assert.equal(tags.get(payload.Image), newImage);
      containers.set(newId, {
        ...original(),
        Id: newId,
        Name: "/demo",
        Image: newImage,
        State: { Status: "created", Running: false },
      });
      return { Id: newId };
    }
    if (url.pathname.startsWith("/networks/")) return null;
    const [, , target, path] = url.pathname.split("/");
    const container =
      containers.get(target) ??
      [...containers.values()].find((row) => row.Name === "/" + target);
    if (method === "GET") return container ?? null;
    if (method === "DELETE") containers.delete(container.Id);
    if (path === "stop") container.State = { Status: "exited", Running: false };
    if (path === "rename") container.Name = "/" + url.searchParams.get("name");
    if (path === "start") {
      container.State =
        container.Id === newId
          ? { Status: "exited", Running: false, ExitCode: 17 }
          : { Status: "running", Running: true, Health: { Status: "healthy" } };
    }
    return null;
  }
  async function run(binary, args, _duration, options) {
    events.push([binary, ...args]);
    if (args[0] === "logs")
      return "start failed\nAPI_TOKEN=example-fixture-secret\n";
    if (args.slice(0, 2).join(" ") === "image inspect") {
      if (![oldImage, newImage].includes(args[2]))
        throw new Error("image missing");
      return JSON.stringify([
        {
          Id: args[2],
          Os: "linux",
          Architecture: "amd64",
          Config: { Cmd: ["original"], Entrypoint: ["/entry"] },
        },
      ]);
    }
    if (args.slice(0, 2).join(" ") === "image tag") {
      tags.set(args[3], args[2]);
      return "";
    }
    if (args[0] === "digest" || args[0] === "manifest") {
      assert.equal(options.env.HTTPS_PROXY, "http://127.0.0.1:8081");
      assert.equal(options.env.TMPDIR, join(dir, "tmp"));
      return args[0] === "digest"
        ? digest
        : JSON.stringify({ config: { digest: newImage } });
    }
    throw new Error("Unexpected command: " + args.join(" "));
  }
  const server = await createDockerAgent({
    token,
    stateDir: dir,
    defaultProxyUrl: "http://127.0.0.1:8081",
    engine,
    run,
    selfId: "",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const endpoint = "http://127.0.0.1:" + server.address().port;
  async function api(path, body, authorization = "Bearer " + token) {
    const res = await fetch(endpoint + "/v1" + path, {
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
    return [res.status, await res.json()];
  }
  async function job(path, input) {
    const [status, started] = await api(path, input);
    assert.equal(status, 202);
    for (let attempts = 0; attempts < 100; attempts++) {
      const [, progress] = await api("/updates/" + started.id);
      if (
        ["updated", "check_logs", "failed", "starting"].includes(progress.phase)
      )
        return progress;
      await delay(10);
    }
    throw new Error("Job did not reach its terminal phase");
  }

  assert.equal((await api("/inventory", undefined, ""))[0], 401);
  assert.equal(
    (
      await api("/updates", {
        targetKey: "standalone:nas-docker-agent-testing",
      })
    )[0],
    403,
  );
  const failed = await job("/updates", {
    targetKey: "standalone:demo",
    expectedContainerId: oldId,
  });
  assert.equal(failed.phase, "check_logs");
  assert.equal(failed.cached, true);
  assert.equal(failed.containerState.exitCode, 17);
  assert.ok(failed.logsTail.lines.includes("[REDACTED]"));
  assert.ok(!JSON.stringify(failed).includes("example-fixture-secret"));
  assert.equal(containers.get(newId).Name, "/demo");
  assert.equal(containers.get(oldId).Name, "/demo-prev");
  assert.equal(containers.get(oldId).State.Running, false);
  assert.equal(tags.get("docker.io/example/demo:latest-prev"), oldImage);
  assert.equal(
    (await api("/inventory"))[1].find((row) => row.containerName === "demo")
      .canRollback,
    true,
  );
  assert.ok(
    !(await api("/inventory"))[1].some(
      (row) => row.containerName === "demo-prev",
    ),
  );
  assert.equal((await api("/containers/standalone%3Ademo/logs"))[0], 200);
  const spec = JSON.parse(
    await readFile(join(dir, "standalone", "demo.json"), "utf8"),
  );
  assert.ok(spec.create.Env.includes("API_TOKEN=example-fixture-secret"));
  const recovered = await job("/rollback", { targetKey: "standalone:demo" });
  assert.equal(recovered.phase, "updated");
  assert.equal(containers.get(oldId).Name, "/demo");
  assert.equal(containers.get(oldId).State.Running, true);
  assert.equal(tags.get("docker.io/example/demo:latest"), oldImage);
  assert.equal(
    (await api("/inventory"))[1].find((row) => row.containerName === "demo")
      .canRollback,
    false,
  );
  assert.ok(
    !events.some((event) => event.includes("prune") || event.includes("rmi")),
  );
});
