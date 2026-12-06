import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { launch, preview } from "./commands.mjs";

const label = "io.loom.host-ops";
const idleMs = 10 * 60_000;
export const defaultImage = "node:24-bookworm-slim";
export const sandboxPath = "/workspace";
const runner = readFileSync(new URL("./runner-worker.mjs",import.meta.url),"utf8");
const checkMounts = String.raw`
  const { accessSync, constants, existsSync, readFileSync } = require("node:fs");
  const unescape = s => s.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)));
  const mounts = readFileSync("/proc/self/mountinfo", "utf8").trim().split("\n").map(line => {
    const parts = line.split(" "); return { path: unescape(parts[4]), ro: parts[5].split(",").includes("ro") };
  });
  const status=readFileSync("/proc/self/status","utf8");
  if (process.getuid() === 0 || !/^CapEff:\s*0+$/m.test(status) || !/^NoNewPrivs:\s*1$/m.test(status) ||
      !mounts.some(row=>row.path==="/"&&row.ro)) process.exit(1);
  accessSync("/workspace",constants.W_OK|constants.X_OK);
  for (const root of process.argv.slice(1)) {
    const entries = mounts.filter(row => row.path === root || row.path.startsWith(root + "/"));
    if (!entries.some(row => row.path === root) || entries.some(row => !row.ro) || !existsSync(root)) process.exit(1);
  }
`;
const init = 'if [ ! -w /workspace ] || [ "$(stat -c %u /workspace)" != "$1" ]; then chown "$1:$2" /workspace; fi; exec sleep infinity';
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const mount = (type, source, dest, ro = false) =>
  ["--mount", `type=${type},src=${source},dst=${dest}${ro ? ",readonly" : ""}`];
const bounds = ["--network","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges",
  "--pids-limit","192","--memory","768m","--cpus","2","--ipc","none"];

const safeId = value => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value);
export function workspaceName(value = "default") {
  if (typeof value !== "string" || !safeId(value)) throw new Error("invalid_workspace");
  return value;
}

export function sandbox(settings, namespace, transport = launch) {
  const roots = settings.directories.map(row => row.path);
  const version = hash([settings.image, roots, settings.excluded, settings.uid, settings.gid]).slice(0,16);
  const prefix = "loom-host-ops-" + hash(namespace).slice(0,16);
  const name = prefix + "-shell";
  const owner = `${settings.uid}:${settings.gid}`;
  const execute = (args, options) => transport(settings, args, options);
  const deadline = () => ({signal: AbortSignal.timeout(20_000)});
  async function checked(args, options, message = "sandbox_unavailable") {
    const result = await execute(args, options);
    if (!result.ok || result.truncated) throw new Error(message);
    return result.stdout;
  }
  async function info() {
    const result = await execute(["inspect","--type","container","--format","{{json .}}",name],deadline());
    if (!result.ok) {
      if (/no such (?:object|container)/i.test(result.stderr)) return null;
      throw new Error("sandbox_unavailable");
    }
    const container = JSON.parse(result.stdout);
    if (container.Config?.Labels?.[label] !== prefix) throw new Error("sandbox_name_conflict");
    return container;
  }
  async function drop() {
    if (await info()) await checked(["rm","-f",name],deadline());
  }
  function volume(actor, workspace) {
    return prefix + "-" + hash([actor, workspace]).slice(0,32);
  }
  const masked = (settings.excluded ?? []).flatMap(path=>["--tmpfs",path+":ro,nosuid,nodev,noexec,size=4096"]);
  let warm;
  async function ensure(actor, workspace, signal) {
    const workspaceVolume = volume(actor, workspace);
    if (warm === workspaceVolume) return;
    const container = await info();
    const labels = container?.Config.Labels;
    if (container?.State?.Running && labels[label + ".config"] === version &&
        labels[label + ".volume"] === workspaceVolume) {
      await checked(["exec","--user",owner,name,"node","-e",checkMounts,...roots],deadline(),"sandbox_mount_not_readonly");
      warm=workspaceVolume;
      return;
    }
    if (container) await drop();
    await checked(["volume","create","--label",label + "=" + prefix,workspaceVolume],deadline());
    await checked(["run","-d","--pull","never","--name",name,"--label",label + "=" + prefix,
      "--label",label + ".config=" + version,"--label",label + ".volume=" + workspaceVolume,
      ...bounds,"--user","0:0","--cap-add","CHOWN","--tmpfs","/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777",
      ...mount("volume",workspaceVolume,sandboxPath),...roots.flatMap(root => mount("bind",root,root,true)),...masked,
      "--entrypoint","/bin/sh",settings.image,"-c",init,"loom-init",String(settings.uid),String(settings.gid)],
      {signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])}, "sandbox_start_failed");
    try {
      await checked(["exec","--user",owner,name,"node","-e",checkMounts,...roots],deadline(),"sandbox_mount_not_readonly");
    } catch (error) {
      await drop();
      throw error;
    }
    warm=workspaceVolume;
  }

  let queue = Promise.resolve(), timer;
  const lastUse = new Map();
  function serialized(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }
  function idle() {
    clearTimeout(timer);
    timer = setTimeout(() => serialized(async()=>{warm=undefined;await drop();}).catch(() => {}), idleMs);
    timer.unref();
  }
  async function sweep(retentionDays, signal) {
    const min = Date.now() - retentionDays * 86_400_000;
    const raw = await checked(["volume","ls","-q","--filter","label="+label+"="+prefix],{signal});
    const volumes = raw.trim().split("\n").filter(value => value.startsWith(prefix + "-"));
    if (!volumes.length) return;
    const stats = JSON.parse(await checked(["volume","inspect",...volumes],{signal,cap:4*1024*1024}));
    for (const item of stats) {
      const latest = lastUse.get(item.Name) ?? await loadUse(item.Name);
      if (latest == null || latest >= min || item.Labels?.[label] !== prefix) continue;
      const result = await execute(["volume","rm",item.Name],{signal});
      if (result.ok) await saveUse(item.Name, null);
    }
  }
  let saveUse = async () => {}, loadUse = async () => null;
  function persistence(load, save) {
    loadUse = load;
    saveUse = save;
  }
  function run(actor, input, signal) {
    return serialized(async () => {
      signal.throwIfAborted();
      const workspace = workspaceName(input.workspace);
      await ensure(actor, workspace, signal);
      const cwd = input.cwd || sandboxPath;
      if (typeof cwd !== "string" || !posix.isAbsolute(cwd) || /[\u0000-\u001f\u007f]/.test(cwd))
        throw new Error("invalid_working_directory");
      const seconds = input.timeoutSeconds ?? 120;
      try {
        const reply = await execute(["exec","-i","--user",owner,"--workdir",cwd,name,
          "env","-i","PATH=/usr/local/bin:/usr/bin:/bin","HOME=/workspace","WORKSPACE=/workspace","LC_ALL=C",
          "timeout","-k","2",String(seconds),"node","--input-type=module","-e",runner], {
          signal: AbortSignal.any([signal,AbortSignal.timeout((seconds+4)*1_000)]), stdin: input.command, cap:1024*1024,
        });
        if (!reply.ok) warm=undefined;
        if (signal.aborted || reply.exitCode === null || [124,137].includes(reply.exitCode)) await drop();
        const used = volume(actor, workspace);
        lastUse.set(used, Date.now());
        await saveUse(used, lastUse.get(used));
        const outcome=reply.ok&&!reply.truncated ? JSON.parse(reply.stdout) : reply;
        return {...preview(outcome),workspace,reportFiles:outcome.reports??[],
          ...(outcome.reportFilesTruncated&&{reportFilesTruncated:true})};
      } finally { idle(); }
    });
  }
  function reports(actor, workspace, signal, script, args = []) {
    return serialized(async () => {
      signal.throwIfAborted();
      await ensure(actor, workspace, signal);
      try {
        return await checked(["exec","--user",owner,"--workdir",sandboxPath,name,"node","-e",script,...args],
          {signal,cap:1024*1024},"workspace_report_unavailable");
      } finally { idle(); }
    });
  }
  function trusted(script, input, seconds, signal) {
    return execute(["run","--rm","-i","--pull","never",...bounds,"--user",owner,
      ...roots.flatMap(root => mount("bind",root,root,!input.states)), ...masked,"--entrypoint","timeout",settings.image,
      "-k","2",String(seconds),"node","--input-type=module","-"], {
      signal: AbortSignal.any([signal,AbortSignal.timeout((seconds+5)*1000)]),
      cap:1024*1024, stdin:"const REQUEST = "+JSON.stringify(input)+";\n"+script,
    });
  }
  return { run, reports, trusted, persistence, sweep, close: (stop = false) => {
    clearTimeout(timer);
    if (stop) return serialized(async()=>{warm=undefined;await drop();});
  },
    status: async () => ({ ready: (await info())?.State?.Running === true, roots }) };
}
