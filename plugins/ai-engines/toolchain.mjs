import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, open, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve as absolute } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const npmRegistry = "https://registry.npmjs.org";
const googleManifest = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app";
export const tools = {
  codex: { name: "Codex CLI", package: "@openai/codex" },
  dsh: { name: "DeepSeek Harness", package: "@deepseek-ai/dsh" },
  agy: { name: "Antigravity CLI" },
};
const versionPattern = /^\d{1,8}\.\d{1,8}\.\d{1,8}(?:-[a-zA-Z0-9.-]{1,50})?$/;
export const validVersion = version => typeof version === "string" && versionPattern.test(version);
const safeFailure = (code, statusCode = 422) => Object.assign(new Error(code), { statusCode });
const supported = id => Object.hasOwn(tools, id);
const names = Object.keys(tools);
const ioLimit = 2 * 1024 * 1024;

export function newer(latest, installed) {
  if (!validVersion(latest) || !validVersion(installed)) return false;
  const parts = version => {
    const [base, pre] = version.split(/-(.+)/);
    return [base.split(".").map(Number), pre?.split(".")];
  };
  const [a, aPre] = parts(latest), [b, bPre] = parts(installed);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  if (!aPre) return Boolean(bPre);
  if (!bPre) return false;
  for (let i = 0; i < Math.max(aPre.length, bPre.length); i++) {
    if (aPre[i] === bPre[i]) continue;
    if (aPre[i] === undefined) return false;
    if (bPre[i] === undefined) return true;
    const an = /^\d+$/.test(aPre[i]), bn = /^\d+$/.test(bPre[i]);
    return an && bn ? Number(aPre[i]) > Number(bPre[i]) : an !== bn ? bn : aPre[i] > bPre[i];
  }
  return false;
}

export function metadata(id, body) {
  const version = body?.version;
  if (!supported(id) || !validVersion(version)) throw safeFailure("invalid_release_metadata");
  if (tools[id].package) {
    const artifact = new URL(body.dist?.tarball ?? "", npmRegistry);
    if (body.name !== tools[id].package || artifact.origin !== npmRegistry ||
      !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(body.dist?.integrity ?? ""))
      throw safeFailure("invalid_release_metadata");
    return { version, integrity: body.dist.integrity };
  }
  const asset = new URL(body.url ?? "", googleManifest);
  if (asset.origin !== "https://storage.googleapis.com" || asset.username || asset.password ||
    !asset.pathname.startsWith("/antigravity-public/antigravity-cli/" + version + "-") ||
    !/^[a-f0-9]{128}$/i.test(body.sha512 ?? "")) throw safeFailure("invalid_release_metadata");
  return { version, url: asset.href, digest: body.sha512.toLowerCase() };
}

function proxyFrom(env) {
  const raw = env.HTTPS_PROXY ?? env.https_proxy ?? env.ALL_PROXY ?? env.all_proxy;
  if (!raw) throw safeFailure("update_proxy_required", 503);
  let url;
  try { url = new URL(raw); } catch { throw safeFailure("invalid_update_proxy"); }
  if (!["http:", "https:"].includes(url.protocol)) throw safeFailure("invalid_update_proxy");
  return url.href;
}

const homedir = (root, home) => home ?? root;
const baselineBinary = (id, home) => id === "agy" && home && existsSync(join(home, "workspaces/tools/agy/bin/agy"))
  ? join(home, "workspaces/tools/agy/bin/agy") : id;
const executable = (directory, id) => id === "agy" ? join(directory, "agy") : join(directory, "node_modules", ".bin", id);
const quote = path => "'" + path.replaceAll("'", "'\"'\"'") + "'";
const stateRecord = row => (row?.active === null || validVersion(row?.active)) &&
  (row.previous === null || validVersion(row.previous)) && typeof row.canRollback === "boolean";

export function createToolchain(ctx, { env = process.env, run = exec, now = Date.now,
  platform = process.platform, arch = process.arch } = {}) {
  const root = join(ctx.dataDir, "toolchain");
  const stateFile = join(root, "selections.json");
  const downloaded = join(root, "releases");
  const release = (id, version) => join(downloaded, id, version);
  const baseline = new Map();
  const catalog = new Map();
  const abort = new AbortController();
  let checking, timer, writing;
  const toolEnv = (home, proxy) => ({
    PATH: env.PATH, HOME: homedir(root, home), LANG: "C.UTF-8", NO_COLOR: "1",
    ...(env.SSL_CERT_FILE && { SSL_CERT_FILE: env.SSL_CERT_FILE }),
    ...(env.NODE_EXTRA_CA_CERTS && { NODE_EXTRA_CA_CERTS: env.NODE_EXTRA_CA_CERTS }),
    ...(proxy && {
      HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy,
      NO_PROXY: "", no_proxy: "",
    }),
  });
  const selections = () => {
    try { return JSON.parse(readFileSync(stateFile, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw safeFailure("invalid_toolchain_state", 503); }
    return {};
  };
  const activeRow = id => {
    const row = selections()[id];
    if (row && !stateRecord(row)) throw safeFailure("invalid_toolchain_state", 503);
    return row;
  };
  const resolve = id => {
    const version = supported(id) ? activeRow(id)?.active : null;
    return version ? executable(release(id, version), id) : baselineBinary(id, env.HOME);
  };
  const localVersion = async (binary, home) => {
    try {
      const { stdout, stderr } = await run(binary, ["--version"], { env: toolEnv(home ?? env.HOME),
        cwd: ctx.dataDir, signal: abort.signal, timeout: 6000, maxBuffer: 8192 });
      return (stdout + "\n" + stderr).match(/\b\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?\b/)?.[0];
    } catch { return undefined; }
  };
  function rows() {
    return names.map(id => {
      const row = activeRow(id), checked = catalog.get(id);
      const active = row?.active ?? baseline.get(id);
      return { id, name: tools[id].name, installed: active, managed: Boolean(row?.active),
        ...(id === "agy" && row?.active && { command: resolve(id) }),
        previous: row?.canRollback ? row.previous ?? baseline.get(id) : undefined,
        canRollback: Boolean(row?.canRollback), latest: checked?.release?.version,
        updateAvailable: active ? newer(checked?.release?.version, active) : Boolean(checked?.release),
        checkedAt: checked?.at, error: checked?.error };
    });
  }
  async function curl(url, proxy, args = [], signal = abort.signal) {
    return run("curl", ["--disable", "--fail", "--silent", "--show-error", "--location", "--max-redirs", "4",
      "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "8", "--max-time", "150",
      "--noproxy", "", ...args, url], { env: toolEnv(env.HOME, proxy), signal, timeout: 155000, maxBuffer: ioLimit });
  }
  function releaseEndpoint(id) {
    if (tools[id].package) return npmRegistry + "/" + encodeURIComponent(tools[id].package) + "/latest";
    if (!["linux", "darwin"].includes(platform) || !["x64", "arm64"].includes(arch))
      throw safeFailure("unsupported_toolchain_platform");
    const libc = platform === "linux" && !process.report?.getReport()?.header?.glibcVersionRuntime ? "_musl" : "";
    return googleManifest + "/manifests/" + platform + "_" + (arch === "x64" ? "amd64" : "arm64") + libc + ".json";
  }
  async function latest(id) {
    const proxy = proxyFrom(env);
    let data;
    try { data = JSON.parse((await curl(releaseEndpoint(id), proxy, ["--max-filesize", String(ioLimit)])).stdout); }
    catch (error) {
      if (error.statusCode) throw error;
      throw safeFailure("release_lookup_failed", 503);
    }
    return metadata(id, data);
  }
  async function check({ notify = false } = {}) {
    if (checking) return checking;
    checking = (async () => {
      await Promise.all(names.map(async id => {
        try { catalog.set(id, { release: await latest(id), at: now() }); }
        catch (error) { catalog.set(id, { error: error.statusCode ? error.message : "release_lookup_failed", at: now() }); }
      }));
      if (notify && typeof ctx.kv?.get === "function") {
        const provider = ctx.getService("notify");
        for (const row of rows().filter(row => row.installed && row.updateAvailable)) {
          const key = "toolchain-notified:" + row.id;
          if (ctx.kv.get(key) === row.latest || !provider) continue;
          try {
            await provider.send({ title: row.name + " 有新版本", body: row.installed + " → " + row.latest,
              level: "info", category: "ai", source: "AI Engines", url: "/p/ai-engines",
              dedupKey: "toolchain:" + row.id + ":" + row.latest });
            ctx.kv.set(key, row.latest);
          } catch { /* A failed dispatch can be retried on the next check. */ }
        }
      }
      return rows();
    })().finally(() => { checking = undefined; });
    return checking;
  }
  async function change(id, expected, executor) {
    if (!supported(id) || !validVersion(expected)) throw safeFailure("invalid_toolchain_selection");
    if (writing) throw safeFailure("toolchain_busy", 409);
    writing = (async () => {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const path = join(root, "change.lock");
      let lock;
      try { lock = await open(path, "wx", 0o600); }
      catch (error) {
        if (error.code === "EEXIST") {
          const prior = Number(readFileSync(path, "utf8"));
          if (!Number.isSafeInteger(prior) || prior <= 1) throw safeFailure("toolchain_busy", 409);
          try { process.kill(prior, 0); throw safeFailure("toolchain_busy", 409); }
          catch (signalError) { if (signalError.code !== "ESRCH") throw signalError; }
          // The owner is gone, and publication of the version pointer was atomic.
          await rm(path);
          lock = await open(path, "wx", 0o600);
        } else throw error;
      }
      try { await lock.writeFile(String(process.pid)); return await executor(); }
      finally { await lock.close(); await rm(path, { force: true }); }
    })();
    try { return await writing; }
    finally { writing = undefined; }
  }
  async function publish(id, row) {
    const replacement = stateFile + "." + randomUUID();
    await writeFile(replacement, JSON.stringify({ ...selections(), [id]: row }) + "\n", { mode: 0o600, flag: "wx" });
    await rename(replacement, stateFile);
  }
  async function stageNpm(id, candidate, dir, home, proxy) {
    // npm refuses to use the same file for both configuration layers.
    const userConfig = join(home, "isolated-user.npmrc");
    const globalConfig = join(home, "isolated-global.npmrc");
    await Promise.all([userConfig, globalConfig].map(path => writeFile(path, "", { mode: 0o600, flag: "wx" })));
    const npm = { ...toolEnv(home, proxy), NPM_CONFIG_USERCONFIG: userConfig, NPM_CONFIG_GLOBALCONFIG: globalConfig };
    const promise = run("npm", ["install", "--prefix", dir, "--registry", npmRegistry, "--ignore-scripts",
      "--no-audit", "--no-fund", "--strict-ssl", "--save-exact", tools[id].package + "@" + candidate.version],
    { env: npm, cwd: dir, signal: abort.signal, timeout: 150000, maxBuffer: ioLimit });
    await promise;
    const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
    const installed = lock.packages?.["node_modules/" + tools[id].package];
    if (installed?.version !== candidate.version || installed?.integrity !== candidate.integrity)
      throw safeFailure("release_integrity_mismatch");
  }
  async function stageAgy(candidate, dir, proxy) {
    const archive = join(dir, "agy-release");
    await curl(candidate.url, proxy, ["--max-filesize", "314572800", "--output", archive]);
    const digest = createHash("sha512");
    for await (const chunk of createReadStream(archive)) digest.update(chunk);
    if (digest.digest("hex") !== candidate.digest) throw safeFailure("release_integrity_mismatch");
    const path = executable(dir, "agy");
    if (new URL(candidate.url).pathname.endsWith(".tar.gz"))
      await run("tar", ["-xzf", archive, "-C", dir, "--no-same-owner", "--no-same-permissions", "--", "antigravity"],
        { cwd: dir, signal: abort.signal, timeout: 40000, maxBuffer: ioLimit });
    await rename(new URL(candidate.url).pathname.endsWith(".tar.gz") ? join(dir, "antigravity") : archive, path);
    if (!(await lstat(path)).isFile()) throw safeFailure("release_integrity_mismatch");
    await chmod(path, 0o700);
    if (existsSync(archive)) await rm(archive);
  }
  async function bindAgy() {
    const base = baselineBinary("agy", env.HOME);
    if (base === "agy") return;
    const link = join(env.HOME, ".local/bin/agy");
    const wrapper = join(root, "agy-entry");
    let current;
    try { current = absolute(dirname(link), await readlink(link)); }
    catch (error) { if (error.code !== "ENOENT") throw safeFailure("agy_entry_not_managed", 409); }
    if (current === wrapper) return;
    if (current && current !== base) throw safeFailure("agy_entry_not_managed", 409);
    const select = "const fs=require('node:fs'), p=require('node:path'); const [state,releases,baseline]=process.argv.slice(1);" +
      "try{const v=JSON.parse(fs.readFileSync(state,'utf8')).agy?.active; if(typeof v==='string'&&/^\\d+\\.\\d+\\.\\d+(?:-[a-zA-Z0-9.-]+)?$/.test(v))" +
      "{process.stdout.write(p.join(releases,'agy',v,'agy'));process.exit(0)}}catch{} process.stdout.write(baseline)";
    const content = "#!/bin/sh\nset -eu\nbinary=$(" + [process.execPath, "-e", select, stateFile, downloaded, base]
      .map(quote).join(" ") + ")\nexec \"$binary\" \"$@\"\n";
    await writeFile(wrapper, content, { mode: 0o700, flag: "w" });
    await mkdir(dirname(link), { recursive: true, mode: 0o700 });
    const next = link + "." + randomUUID();
    await symlink(wrapper, next);
    try { await rename(next, link); }
    finally { await rm(next, { force: true }); }
  }
  async function upgrade(id, version) {
    return change(id, version, async () => {
      const candidate = await latest(id);
      const old = activeRow(id)?.active ?? null;
      const current = old ?? baseline.get(id);
      if (candidate.version !== version || current && !newer(version, current))
        throw safeFailure("release_version_changed", 409);
      const folder = dirname(release(id, version));
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const staging = await mkdtemp(join(folder, ".stage-"));
      try {
        const home = join(staging, "verify-home");
        await mkdir(home, { mode: 0o700 });
        const proxy = proxyFrom(env);
        if (tools[id].package) await stageNpm(id, candidate, staging, home, proxy);
        else await stageAgy(candidate, staging, proxy);
        const actual = await localVersion(executable(staging, id), home);
        if (actual !== version) throw safeFailure("release_smoke_test_failed");
        const final = release(id, version);
        if (existsSync(final)) {
          // A previous installation may already have verified this version.
          if (await localVersion(executable(final, id), home) !== version)
            throw safeFailure("existing_release_invalid");
        } else await rename(staging, final);
        if (id === "agy") await bindAgy();
        await publish(id, { active: version, previous: old, canRollback: Boolean(current) });
        return rows().find(row => row.id === id);
      } catch (error) {
        throw error.statusCode ? error : safeFailure("upgrade_failed", 502);
      } finally { await rm(staging, { recursive: true, force: true }); }
    });
  }
  async function rollback(id, version) {
    return change(id, version, async () => {
      const row = activeRow(id);
      if (!row?.canRollback || version !== (row.previous ?? baseline.get(id)))
        throw safeFailure("rollback_version_changed", 409);
      const binary = row.previous ? executable(release(id, row.previous), id) : baselineBinary(id, env.HOME);
      if (await localVersion(binary) !== version) throw safeFailure("rollback_smoke_test_failed");
      await publish(id, { active: row.previous, previous: row.active, canRollback: Boolean(row.active) });
      return rows().find(item => item.id === id);
    });
  }
  async function initialize() {
    await Promise.all(names.map(async id => baseline.set(id, await localVersion(baselineBinary(id, env.HOME)))));
  }
  function activate() {
    void check({ notify: true }).catch(() => {});
    timer = setInterval(() => { void check({ notify: true }).catch(() => {}); }, 12 * 3600_000);
    timer.unref();
  }
  async function close() {
    clearInterval(timer);
    abort.abort();
    await Promise.allSettled([checking, writing]);
  }
  return { rows, check, resolve, upgrade, rollback, initialize, activate, close };
}
