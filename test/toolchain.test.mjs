import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createToolchain, metadata, newer } from "../plugins/ai-engines/toolchain.mjs";

const integrity = "sha512-" + Buffer.alloc(64, 7).toString("base64");
const codex = { name: "@openai/codex", version: "2.0.0",
  dist: { tarball: "https://registry.npmjs.org/@openai/codex/-/codex-2.0.0.tgz", integrity } };
const dsh = { name: "@deepseek-ai/dsh", version: "1.0.0",
  dist: { tarball: "https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-1.0.0.tgz", integrity } };
const agy = { version: "2.0.0", url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/2.0.0-fixture/main.tar.gz",
  sha512: "a".repeat(128) };

test("versions compare semver and only accept official release authorities and strong checksums", () => {
  assert.ok(newer("0.174.0", "0.173.4"));
  assert.ok(newer("0.2.2-rc.10", "0.2.2-rc.5"));
  assert.ok(newer("0.2.2", "0.2.2-rc.5"));
  assert.ok(!newer("0.2.2-alpha.9", "0.2.2"));
  assert.deepEqual(metadata("codex", codex), { version: "2.0.0", integrity });
  assert.throws(() => metadata("codex", { ...codex, name: "different-package" }), /invalid_release_metadata/);
  assert.throws(() => metadata("agy", { ...agy, url: "https://wrong.invalid/signed.tar.gz" }), /invalid_release_metadata/);
});

async function fixture(t, proxy = true) {
  const folder = await mkdtemp(join(tmpdir(), "loom-toolchain-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const cache = new Map(), notices = [], subprocesses = [];
  const ctx = { dataDir: folder, kv: { get: key => cache.get(key), set: (key, v) => cache.set(key, v) },
    getService: () => ({ send: async item => notices.push(item) }) };
  const run = async (binary, args, opts) => {
    subprocesses.push({ binary, args, opts });
    if (args[0] === "--version") {
      if (binary.startsWith(folder)) return { stdout: await readFile(binary, "utf8"), stderr: "" };
      return { stdout: binary === "dsh" ? "1.0.0" : "1.0.0", stderr: "" };
    }
    if (binary === "curl") {
      assert.equal(opts.env.HTTPS_PROXY, "http://fixture-proxy:7890/");
      assert.equal(opts.env.NO_PROXY, "");
      const url = args.at(-1);
      if (args.includes("--output")) {
        await writeFile(args[args.indexOf("--output") + 1], "wrong archive");
        return { stdout: "" };
      }
      return { stdout: JSON.stringify(url.includes("%40openai") ? codex : url.includes("%40deepseek") ? dsh : agy) };
    }
    if (binary === "npm") {
      assert.ok(args.includes("--ignore-scripts") && args.includes("--strict-ssl"));
      assert.notEqual(opts.env.NPM_CONFIG_USERCONFIG, opts.env.NPM_CONFIG_GLOBALCONFIG);
      assert.equal(await readFile(opts.env.NPM_CONFIG_USERCONFIG, "utf8"), "");
      assert.equal(await readFile(opts.env.NPM_CONFIG_GLOBALCONFIG, "utf8"), "");
      assert.equal(args.at(-1), "@openai/codex@2.0.0");
      const output = join(opts.cwd, "node_modules/.bin/codex");
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, "codex-cli 2.0.0");
      await writeFile(join(opts.cwd, "package-lock.json"), JSON.stringify({ packages: {
        "node_modules/@openai/codex": { version: "2.0.0", integrity },
      } }));
      return { stdout: "" };
    }
    throw Error("unexpected subprocess");
  };
  const service = createToolchain(ctx, { run, platform: "linux", arch: "x64", env: { PATH: "/bin", ...(proxy &&
    { HTTPS_PROXY: "http://fixture-proxy:7890", OPENAI_API_KEY: "never-pass-to-version-check" }) } });
  await service.initialize();
  t.after(service.close);
  return { service, subprocesses, notices };
}

test("upgrade verifies a version through the proxy, switches only the managed tool, and rolls back", async t => {
  const { service, notices, subprocesses } = await fixture(t);
  assert.equal(service.resolve("codex"), "codex");
  const checked = await service.check({ notify: true });
  assert.equal(checked.find(row => row.id === "codex").latest, "2.0.0");
  assert.equal(checked.find(row => row.id === "dsh").updateAvailable, false);
  await service.check({ notify: true });
  assert.equal(notices.length, 2);
  await assert.rejects(service.upgrade("codex", "1.9.0"), /release_version_changed/);
  const upgraded = await service.upgrade("codex", "2.0.0");
  assert.equal(upgraded.previous, "1.0.0");
  assert.match(service.resolve("codex"), /2\.0\.0\/node_modules\/\.bin\/codex$/);
  assert.ok(subprocesses.every(call => !Object.hasOwn(call.opts.env, "OPENAI_API_KEY")));
  assert.equal((await service.rollback("codex", "1.0.0")).installed, "1.0.0");
  assert.equal(service.resolve("codex"), "codex");
  assert.equal((await service.rollback("codex", "2.0.0")).installed, "2.0.0");
});

test("failed integrity or unavailable proxy cannot switch the active executable", async t => {
  const { service } = await fixture(t);
  await assert.rejects(service.upgrade("agy", "2.0.0"), /release_integrity_mismatch/);
  assert.equal(service.resolve("agy"), "agy");
  const offline = await fixture(t, false);
  assert.ok((await offline.service.check()).every(row => row.error === "update_proxy_required"));
  await assert.rejects(offline.service.upgrade("codex", "2.0.0"), /update_proxy_required/);
  assert.equal(offline.service.resolve("codex"), "codex");
});

test("verified Antigravity upgrades preserve the user's existing launcher and roll it back", async t => {
  const { execFileSync } = await import("node:child_process");
  const { createHash } = await import("node:crypto");
  const { symlink } = await import("node:fs/promises");
  const home = await mkdtemp(join(tmpdir(), "loom-toolchain-agy-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const from = join(home, "workspaces/tools/agy/bin/agy");
  const entry = join(home, ".local/bin/agy");
  await mkdir(dirname(from), { recursive: true });
  await mkdir(dirname(entry), { recursive: true });
  await writeFile(from, "#!/bin/sh\nprintf '1.0.0\\n'\n", { mode: 0o700 });
  await symlink(from, entry);
  const released = "#!/bin/sh\nprintf '2.0.0\\n'\n";
  const signed = { ...agy, url: agy.url.replace(/\.tar\.gz$/, ""), sha512: createHash("sha512").update(released).digest("hex") };
  const service = createToolchain({ dataDir: home }, { platform: "linux", arch: "x64",
    env: { PATH: process.env.PATH, HOME: home, HTTPS_PROXY: "http://fixture-proxy:7890" },
    async run(binary, args) {
      if (binary === "curl") {
        if (args.includes("--output")) await writeFile(args[args.indexOf("--output") + 1], released);
        return { stdout: JSON.stringify(signed), stderr: "" };
      }
      return { stdout: binary.endsWith("/agy") ? execFileSync(binary, args, { encoding: "utf8" }) : "1.0.0", stderr: "" };
    },
  });
  await service.initialize();
  t.after(service.close);
  await service.upgrade("agy", "2.0.0");
  assert.equal(execFileSync(entry, ["--version"], { encoding: "utf8" }).trim(), "2.0.0");
  await service.rollback("agy", "1.0.0");
  assert.equal(execFileSync(entry, ["--version"], { encoding: "utf8" }).trim(), "1.0.0");
});
