import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, createReadStream, readFileSync, realpathSync, statSync } from "node:fs";
import { access, chmod, link, lstat, mkdir, mkdtemp, open, rename, rm } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const installTimeout = 300_000;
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
    if (body.name !== tools[id].package || artifact.origin !== npmRegistry || artifact.username || artifact.password ||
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

export function createToolchain(ctx, { env = process.env, run = exec, now = Date.now,
  platform = process.platform, arch = process.arch } = {}) {
  const root = join(ctx.dataDir, "toolchain");
  const installed = new Map();
  const catalog = new Map();
  const abort = new AbortController();
  let checking, timer, writing;
  const pathEntries = (env.PATH ?? "/usr/bin:/bin").split(delimiter).filter(isAbsolute);
  function locate(id) {
    for (const folder of pathEntries) {
      const command = join(folder, id);
      try {
        accessSync(command, constants.X_OK);
        const info = statSync(command);
        if (info.isFile()) return {
          command, target: realpathSync(command),
          fingerprint: [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(":"),
        };
      } catch { /* Continue searching PATH. */ }
    }
    return {};
  }
  const toolEnv = proxy => ({
    PATH: env.PATH, HOME: env.HOME ?? root, LANG: "C.UTF-8", NO_COLOR: "1",
    ...(env.SSL_CERT_FILE && { SSL_CERT_FILE: env.SSL_CERT_FILE }),
    ...(env.NODE_EXTRA_CA_CERTS && { NODE_EXTRA_CA_CERTS: env.NODE_EXTRA_CA_CERTS }),
    ...(env.NPM_CONFIG_PREFIX && { NPM_CONFIG_PREFIX: env.NPM_CONFIG_PREFIX }),
    ...(env.npm_config_prefix && { npm_config_prefix: env.npm_config_prefix }),
    ...(proxy && {
      HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy,
      NO_PROXY: "", no_proxy: "",
    }),
  });
  async function localVersion(binary, signal = abort.signal) {
    if (!binary) return;
    try {
      const { stdout, stderr } = await run(binary, ["--version"], {
        env: toolEnv(), cwd: ctx.dataDir, signal, timeout: 6000, maxBuffer: 8192,
      });
      return (stdout + "\n" + stderr).match(/\b\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?\b/)?.[0];
    } catch { return undefined; }
  }
  async function probe(id, signal) {
    const current = locate(id);
    const version = await localVersion(current.command, signal);
    const state = { ...current, version };
    installed.set(id, state);
    return state;
  }
  const key = id => "toolchain-rollback:" + id;
  function rollbackVersion(id, current) {
    const row = ctx.kv?.get(key(id));
    if (!current.version || row?.current !== current.version ||
        row?.command !== current.command || row?.target !== current.target ||
        !validVersion(row.previous)) return;
    if (id === "agy") {
      try { accessSync(current.target + ".prev", constants.X_OK); }
      catch { return; }
    }
    return row.previous;
  }
  function row(id, current) {
    const checked = catalog.get(id);
    const previous = rollbackVersion(id, current);
    return {
      id, name: tools[id].name, installed: current.version,
      command: current.command, resolvedPath: current.target,
      previous, canRollback: !!previous, latest: checked?.release?.version,
      updateAvailable: current.version ? newer(checked?.release?.version, current.version) : Boolean(checked?.release),
      checkedAt: checked?.at, error: checked?.error,
    };
  }
  const rows = () => Promise.all(names.map(async id => row(id, await probe(id))));
  async function curl(url, proxy, args = [], signal = abort.signal) {
    return run("curl", ["--disable", "--fail", "--silent", "--show-error", "--location", "--max-redirs", "4",
      "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "8", "--max-time", "150",
      "--noproxy", "", ...args, url], { env: toolEnv(proxy), signal, timeout: 155000, maxBuffer: ioLimit });
  }
  function releaseEndpoint(id) {
    if (tools[id].package) return npmRegistry + "/" + encodeURIComponent(tools[id].package) + "/latest";
    if (!["linux", "darwin"].includes(platform) || !["x64", "arm64"].includes(arch))
      throw safeFailure("unsupported_toolchain_platform");
    const libc = platform === "linux" && !process.report?.getReport()?.header?.glibcVersionRuntime ? "_musl" : "";
    return googleManifest + "/manifests/" + platform + "_" + (arch === "x64" ? "amd64" : "arm64") + libc + ".json";
  }
  async function latest(id, version) {
    const proxy = proxyFrom(env);
    let data;
    try { data = JSON.parse((await curl(version ? npmRegistry + "/" + encodeURIComponent(tools[id].package) + "/" + version : releaseEndpoint(id), proxy, ["--max-filesize", String(ioLimit)])).stdout); }
    catch (error) {
      if (error.statusCode) throw error;
      throw safeFailure("release_lookup_failed", 503);
    }
    const candidate = metadata(id, data);
    if (version && candidate.version !== version) throw safeFailure("release_version_changed", 409);
    return candidate;
  }
  async function check({ notify = false } = {}) {
    if (checking) return checking;
    checking = (async () => {
      await Promise.all(names.map(async id => {
        try { catalog.set(id, { release: await latest(id), at: now() }); }
        catch (error) { catalog.set(id, { error: error.statusCode ? error.message : "release_lookup_failed", at: now() }); }
      }));
      const current = await rows();
      if (notify && typeof ctx.kv?.get === "function") {
        const provider = ctx.getService("notify");
        for (const row of current.filter(row => row.installed && row.updateAvailable)) {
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
      return current;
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
          if (!Number.isSafeInteger(prior) || prior < 1 || prior > 2147483647) throw safeFailure("toolchain_lock_invalid", 409);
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
  async function npmPrefix(current) {
    const { stdout } = await run("npm", ["config", "get", "prefix"], {
      env: toolEnv(), cwd: ctx.dataDir, signal: abort.signal, timeout: 8000, maxBuffer: 8192,
    });
    const reported = stdout.trim();
    if (!isAbsolute(reported) || /[\r\n\0]/.test(reported)) throw safeFailure("invalid_npm_prefix");
    const prefix = realpathSync(reported);
    const bin = realpathSync(join(prefix, "bin"));
    await Promise.all([prefix, bin].map(path => access(path, constants.W_OK)));
    if (!pathEntries.some(path => {
      try { return realpathSync(path) === bin; } catch { return false; }
    }) || current.command && realpathSync(dirname(current.command)) !== bin) {
      throw safeFailure("npm_prefix_not_active", 409);
    }
    return prefix;
  }
  async function installNpm(id, version, prefix, signal) {
    // npm verifies the registry's package integrity while installing the exact version.
    const scope = tools[id].package.split("/")[0];
    await run("npm", ["install", "-g", "--prefix", prefix, "--registry", npmRegistry,
      "--" + scope + ":registry=" + npmRegistry,
      "--ignore-scripts", "--no-audit", "--no-fund", "--strict-ssl", tools[id].package + "@" + version],
    { env: toolEnv(proxyFrom(env)), cwd: ctx.dataDir, signal, timeout: installTimeout, maxBuffer: ioLimit });
  }
  function remember(id, current, previous) {
    ctx.kv?.set(key(id), previous ? {
      command: current.command, target: current.target, current: current.version, previous,
    } : null);
  }
  async function changeNpm(id, version, current) {
    const prefix = await npmPrefix(current);
    if (current.version) await latest(id, current.version);
    const before = locate(id);
    if (before.command !== current.command || before.fingerprint !== current.fingerprint)
      throw safeFailure("installation_changed", 409);
    const prior = ctx.kv?.get(key(id));
    if (current.version) remember(id, { ...current, version }, current.version);
    try {
      await installNpm(id, version, prefix, abort.signal);
      const next = await probe(id);
      if (!next.command || realpathSync(dirname(next.command)) !== realpathSync(join(prefix, "bin")) ||
          next.version !== version) throw safeFailure("release_smoke_test_failed");
      return next;
    } catch (error) {
      if (current.version) {
        // Recovery still runs if the plugin is disposed during the install.
        const recovery = AbortSignal.timeout(installTimeout + 16_000);
        try {
          const observed = await probe(id, recovery);
          if (observed.version !== current.version || observed.target !== current.target) {
            await installNpm(id, current.version, prefix, recovery);
            if ((await probe(id, recovery)).version !== current.version) throw Error("restore failed");
          }
          ctx.kv?.set(key(id), prior ?? null);
        } catch { throw safeFailure("automatic_rollback_failed", 502); }
      }
      throw error.statusCode ? error : safeFailure("install_failed", 502);
    }
  }
  async function stageAgy(candidate, dir) {
    const archive = join(dir, "download");
    await curl(candidate.url, proxyFrom(env), ["--max-filesize", "314572800", "--output", archive]);
    const digest = createHash("sha512");
    for await (const chunk of createReadStream(archive)) digest.update(chunk);
    if (digest.digest("hex") !== candidate.digest) throw safeFailure("release_integrity_mismatch");
    if (!new URL(candidate.url).pathname.endsWith(".tar.gz")) return archive;
    await run("tar", ["-xzf", archive, "-C", dir, "--no-same-owner", "--no-same-permissions", "--", "antigravity"],
      { cwd: dir, env: toolEnv(), signal: abort.signal, timeout: 40000, maxBuffer: ioLimit });
    return join(dir, "antigravity");
  }
  async function changeAgy(current, version, candidate) {
    if (!current.target || !current.version) throw safeFailure("agy_installation_required", 409);
    const target = current.target;
    const previous = target + ".prev";
    const staging = await mkdtemp(join(dirname(target), ".agy-update-"));
    const old = join(staging, "previous");
    const next = join(staging, "next");
    try {
      if (candidate) {
        const staged = await stageAgy(candidate, staging);
        if (!(await lstat(staged)).isFile()) throw safeFailure("invalid_release_binary");
        await chmod(staged, 0o700);
        await rename(staged, next);
      } else {
        if (!(await lstat(previous)).isFile()) throw safeFailure("rollback_smoke_test_failed");
        await link(previous, next);
      }
      if (await localVersion(next) !== version) throw safeFailure("release_smoke_test_failed");
      const before = locate("agy");
      if (before.target !== target || before.fingerprint !== current.fingerprint)
        throw safeFailure("installation_changed", 409);
      await link(target, old);
      await rename(next, target);
      try {
        const observed = await probe("agy");
        if (observed.target !== target || observed.version !== version)
          throw safeFailure("release_smoke_test_failed");
        await rename(old, previous);
        return observed;
      } catch (error) {
        await rename(old, target);
        await probe("agy", AbortSignal.timeout(8000));
        throw error;
      }
    } finally { await rm(staging, { recursive: true, force: true }); }
  }
  async function upgrade(id, version) {
    return change(id, version, async () => {
      const current = await probe(id);
      const candidate = await latest(id);
      if (candidate.version !== version || current.version && !newer(version, current.version))
        throw safeFailure("release_version_changed", 409);
      const next = tools[id].package ? await changeNpm(id, version, current) : await changeAgy(current, version, candidate);
      remember(id, next, current.version);
      return row(id, next);
    });
  }
  async function rollback(id, version) {
    return change(id, version, async () => {
      const current = await probe(id);
      if (rollbackVersion(id, current) !== version) throw safeFailure("rollback_version_changed", 409);
      if (tools[id].package) await latest(id, version);
      const next = tools[id].package ? await changeNpm(id, version, current) : await changeAgy(current, version);
      remember(id, next, current.version);
      return row(id, next);
    });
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
  return { rows, check, locate, resolve: id => locate(id).command ?? id, version: id => installed.get(id)?.version,
    upgrade, rollback, initialize: rows, activate, close };
}
