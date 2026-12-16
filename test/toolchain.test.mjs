import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { createToolchain, metadata, newer } from "../plugins/ai-engines/toolchain.mjs";

const integrity = "sha512-" + Buffer.alloc(64, 7).toString("base64");
const registry = "https://registry.npmjs.org";
const proxy = "http://fixture-proxy:7890/";
const names = { codex: "@openai/codex", dsh: "@deepseek-ai/dsh" };
const npmRelease = (id, version) => ({
  name: names[id], version, dist: { tarball: registry + "/" + names[id] + "/download.tgz", integrity },
});
const agy = {
  version: "2.0.0", url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/2.0.0-fixture/agy",
};
const launcher = version => "#!/bin/sh\nprintf '%s\\n' '" + version + "'\n";
const output = stdout => ({ stdout, stderr: "" });

test("versions compare semver and accept only official release authorities with strong checksums", () => {
  assert.ok(newer("0.174.0", "0.173.4"));
  assert.ok(newer("0.2.2-rc.10", "0.2.2-rc.5"));
  assert.ok(newer("0.2.2", "0.2.2-rc.5"));
  assert.ok(!newer("0.2.2-alpha.9", "0.2.2"));
  const release = npmRelease("codex", "2.0.0");
  assert.deepEqual(metadata("codex", release), { version: "2.0.0", integrity });
  assert.throws(() => metadata("codex", { ...release, name: "different-package" }), /invalid_release_metadata/);
  assert.throws(() => metadata("agy", { ...agy, url: "https://wrong.invalid/agy" }), /invalid_release_metadata/);
});

async function fixture(t, { useProxy = true, badChecksum = false, wrongVersion = false } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "loom-default-toolchain-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const home = join(folder, "home");
  const dataDir = join(folder, "plugin");
  const prefix = join(home, ".local");
  const bin = join(prefix, "bin");
  const agyTarget = join(home, "vendor", "agy");
  await Promise.all([mkdir(dataDir), mkdir(bin, { recursive: true }), mkdir(dirname(agyTarget), { recursive: true })]);
  await writeFile(join(home, ".npmrc"), "prefix=" + prefix + "\n");
  async function setVersion(id, version) {
    const program = id === "agy" ? agyTarget : join(bin, id);
    await writeFile(program, launcher(version), { mode: 0o700 });
  }
  await Promise.all(["codex", "dsh", "agy"].map(id => setVersion(id, "1.0.0")));
  await symlink(agyTarget, join(bin, "agy"));
  const cache = new Map(), notices = [], calls = [];
  const ctx = { dataDir, kv: { get: key => cache.get(key), set: (key, value) => cache.set(key, value) },
    getService: () => ({ send: async item => notices.push(item) }) };
  const released = launcher("2.0.0");
  const sha512 = badChecksum ? "a".repeat(128) : createHash("sha512").update(released).digest("hex");
  const env = { HOME: home, PATH: bin + ":/usr/bin:/bin", OPENAI_API_KEY: "never-pass-to-subprocess",
    ...(useProxy && { HTTPS_PROXY: proxy }) };
  const service = createToolchain(ctx, { env, platform: "linux", arch: "x64", async run(binary, args, opts) {
    calls.push({ binary, args, opts });
    assert.equal(opts.env.HOME, home);
    assert.ok(!Object.hasOwn(opts.env, "OPENAI_API_KEY"));
    if (args[0] === "--version") return output(execFileSync(binary, args, { encoding: "utf8" }));
    if (binary === "curl") {
      assert.equal(opts.env.HTTPS_PROXY, proxy);
      assert.equal(opts.env.NO_PROXY, "");
      const url = new URL(args.at(-1));
      if (args.includes("--output")) {
        await writeFile(args[args.indexOf("--output") + 1], released);
        return output("");
      }
      if (url.origin === registry) {
        const id = url.pathname.includes("%40openai") ? "codex" : "dsh";
        const suffix = url.pathname.split("/").at(-1);
        return output(JSON.stringify(npmRelease(id, suffix === "latest" ? "2.0.0" : suffix)));
      }
      return output(JSON.stringify({ ...agy, sha512 }));
    }
    assert.equal(binary, "npm");
    if (args[0] === "config") {
      assert.deepEqual(args, ["config", "get", "prefix"]);
      const npmrc = await readFile(join(opts.env.HOME, ".npmrc"), "utf8");
      return output(npmrc.trim().slice("prefix=".length) + "\n");
    }
    assert.deepEqual(args.slice(0, 6), ["install", "-g", "--prefix", prefix, "--registry", registry]);
    assert.ok(args.includes("--ignore-scripts") && args.includes("--strict-ssl"));
    assert.equal(opts.env.HTTPS_PROXY, proxy);
    const [id] = Object.entries(names).find(([, name]) => args.at(-1).startsWith(name + "@"));
    const version = args.at(-1).split("@").at(-1);
    await setVersion(id, wrongVersion && version === "2.0.0" ? "9.0.0" : version);
    return output("");
  } });
  await service.initialize();
  t.after(service.close);
  return { service, prefix, bin, dataDir, home, agyTarget, setVersion, calls, notices };
}

const readTool = async (service, id) => (await service.rows()).find(row => row.id === id);
const absent = path => assert.rejects(lstat(path), { code: "ENOENT" });

test("global npm upgrade and rollback use the active prefix and a live PATH version", async t => {
  const { service, bin, dataDir, setVersion, notices, calls } = await fixture(t);
  assert.equal(service.resolve("codex"), join(bin, "codex"));
  assert.equal((await readTool(service, "codex")).installed, "1.0.0");
  await setVersion("codex", "1.4.0");
  assert.equal((await readTool(service, "codex")).installed, "1.4.0");
  assert.equal((await service.check({ notify: true }))[0].installed, "1.4.0");
  await service.check({ notify: true });
  assert.equal(notices.length, 3);
  await assert.rejects(service.upgrade("codex", "1.9.0"), /release_version_changed/);
  const upgraded = await service.upgrade("codex", "2.0.0");
  assert.equal(upgraded.previous, "1.4.0");
  assert.equal(upgraded.command, join(bin, "codex"));
  assert.equal(upgraded.installed, "2.0.0");
  assert.equal((await service.rollback("codex", "1.4.0")).installed, "1.4.0");
  assert.equal((await service.upgrade("dsh", "2.0.0")).installed, "2.0.0");
  assert.equal((await service.rollback("dsh", "1.0.0")).installed, "1.0.0");
  await setVersion("codex", "1.6.0");
  assert.equal((await readTool(service, "codex")).canRollback, false);
  assert.ok(calls.some(({ args }) => args.at(-1).endsWith("/1.4.0")));
  await absent(join(dataDir, "toolchain", "releases"));
  await absent(join(dataDir, "toolchain", "selections.json"));
  await absent(join(dataDir, "toolchain", "change.lock"));
});

test("a global install with a failed version check restores the previous default CLI", async t => {
  const { service, calls, prefix, home } = await fixture(t, { wrongVersion: true });
  await assert.rejects(service.upgrade("codex", "2.0.0"), /release_smoke_test_failed/);
  assert.equal((await readTool(service, "codex")).installed, "1.0.0");
  assert.deepEqual(calls.filter(call => call.args[0] === "install").map(call => call.args.at(-1)),
    ["@openai/codex@2.0.0", "@openai/codex@1.0.0"]);
  const other = join(home, "other");
  await mkdir(join(other, "bin"), { recursive: true });
  await writeFile(join(home, ".npmrc"), "prefix=" + other + "\n");
  await assert.rejects(service.upgrade("codex", "2.0.0"), /npm_prefix_not_active/);
  assert.equal((await readTool(service, "codex")).command, join(prefix, "bin", "codex"));
});

test("Antigravity atomically replaces its real target and leaves its PATH symlink intact", async t => {
  const { service, bin, agyTarget, dataDir } = await fixture(t);
  const entry = join(bin, "agy");
  const original = await lstat(agyTarget);
  let result = await service.upgrade("agy", "2.0.0");
  assert.equal(result.previous, "1.0.0");
  assert.equal(result.resolvedPath, agyTarget);
  assert.equal(await readlink(entry), agyTarget);
  assert.equal((await lstat(agyTarget + ".prev")).ino, original.ino);
  assert.notEqual((await lstat(agyTarget)).ino, original.ino);
  result = await service.rollback("agy", "1.0.0");
  assert.equal(result.installed, "1.0.0");
  assert.equal(result.previous, "2.0.0");
  assert.equal(await readlink(entry), agyTarget);
  assert.equal((await lstat(agyTarget)).ino, original.ino);
  await absent(join(dataDir, "toolchain", "agy-entry"));
  await chmod(agyTarget + ".prev", 0o600);
  assert.equal((await readTool(service, "agy")).canRollback, false);
});

test("failed integrity or an unavailable proxy leaves the default executable in place", async t => {
  const { service, agyTarget } = await fixture(t, { badChecksum: true });
  await assert.rejects(service.upgrade("agy", "2.0.0"), /release_integrity_mismatch/);
  assert.equal((await readTool(service, "agy")).installed, "1.0.0");
  await absent(agyTarget + ".prev");
  const offline = await fixture(t, { useProxy: false });
  assert.ok((await offline.service.check()).every(row => row.error === "update_proxy_required"));
  await assert.rejects(offline.service.upgrade("codex", "2.0.0"), /update_proxy_required/);
  assert.equal((await readTool(offline.service, "codex")).installed, "1.0.0");
});

test("toolchain rejects live and corrupt locks, recovers a dead owner and allows slow npm installs", async t => {
  const { service, dataDir, calls } = await fixture(t);
  const root = join(dataDir, "toolchain"), lock = join(root, "change.lock");
  await mkdir(root, { recursive: true });
  await writeFile(lock, String(process.pid));
  await assert.rejects(service.upgrade("dsh", "2.0.0"), /toolchain_busy/);
  await writeFile(lock, "damaged");
  await assert.rejects(service.upgrade("dsh", "2.0.0"), /toolchain_lock_invalid/);
  await writeFile(lock, "2147483647");
  await service.upgrade("dsh", "2.0.0");
  assert.equal(calls.find(row => row.args[0] === "install").opts.timeout, 300_000);
  await absent(lock);
});
