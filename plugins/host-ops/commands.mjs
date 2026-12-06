import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";

const sshTarget = /^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?(?:[a-zA-Z0-9][a-zA-Z0-9_.-]*|\[[a-fA-F0-9:]+\])$/;
const service = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,100}$/;
const coreService = /^(?:loom|nas-hub|docker|containerd|sshd?|network(?:ing|manager)?|systemd(?:[-.]|$)|init|firewall|ufw|nftables|nashub|podman)(?:[.@-]|$)/i;
const container = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const safeReadPaths = /^(?:\/etc\/os-release|\/proc\/(?:mdstat|loadavg|meminfo|uptime|cpuinfo)|\/sys\/class\/(?:thermal\/thermal_zone\d+\/(?:type|temp)|hwmon\/hwmon\d+\/(?:name|(?:temp|fan)\d+_input)))$/;
const redact = value => String(value ?? "")
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
  .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g, "[REDACTED]")
  .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi, "[REDACTED]")
  .replace(/\b[\w.-]*(?:token|password|passwd|secret|cookie|api[-_]?key|credential|authorization|run-key)[\w.-]*\b\s*(?:[:=]\s*|\s+)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi, "[REDACTED]")
  .replace(/\b[a-z][\w+.-]*:\/\/[^\s/@]+@/gi, "[REDACTED]@")
  .replace(/\b(?:loom_mcp_[\w-]+|gh[pousr]_[\w]+|github_pat_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|[a-f0-9]{32,})\b/gi, "[REDACTED]")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");

export const redactHostOutput = redact;
export const validSshTarget = value => typeof value === "string" && value.length <= 200 && sshTarget.test(value);
export const validBinary = value => typeof value === "string" && value.length < 512 &&
  (value === "docker" || isAbsolute(value) && /^\/[\w ./+-]+$/.test(value) && !value.split("/").includes(".."));
export const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const rejected = () => { throw new Error("host_command_unsupported"); };
const maxDeleteTargets = 32;

function tokenize(input, maxArgs) {
  if (typeof input !== "string" || !input.trim() || input.length > 1200 || /[\u0000-\u001f\u007f]/.test(input))
    return rejected();
  const stages = [[]];
  let token = "", quoted = "", started = false;
  function finish() {
    if (started) stages.at(-1).push(token);
    token = ""; started = false;
  }
  for (const char of input) {
    if (quoted) {
      if (quoted === char) quoted = "";
      else token += char;
      continue;
    }
    if ("'\"".includes(char)) { quoted = char; started = true; continue; }
    if (char === " ") { finish(); continue; }
    if (char === "|") { finish(); stages.push([]); continue; }
    if (";&<>\`$\\()".includes(char)) return rejected();
    token += char; started = true;
  }
  finish();
  if (quoted || stages.length > 5 || stages.some(stage => !stage.length || stage.length > maxArgs)) return rejected();
  return stages;
}
const exactly = (args, ...allowed) => allowed.includes(args.join(" "));
const bounded = value => /^\d{1,5}$/.test(value) && Number(value) > 0 && Number(value) <= 10000;
const psColumns = "pid,comm,stat";
function readStage([name,...args], later, docker) {
  if (later) switch (name) {
    case "head": case "tail":
      if (!args.length || args.length === 2 && ["-n","-c"].includes(args[0]) && bounded(args[1])) return [name,...args];
      break;
    case "grep": {
      const pattern = args.at(-1), options = args.slice(0, -1);
      if (pattern && options.every(option => /^-[EinFivc]+$/.test(option))) return [name,...options,"--",pattern];
      break;
    }
    case "sort":
      if (args.every(arg => /^-[nruhf]+$/.test(arg) || /^-k\d+(?:,\d+)?$/.test(arg))) return [name,...args];
      break;
    case "uniq":
      if (exactly(args,"","-c","-d")) return [name,...args];
      break;
    case "awk":
      if (args.length === 1 && /^(?:NR\s*(?:<=?|>=?|==)\s*\d{1,5}|\{\s*print\s+\$[0-9](?:\s*,\s*\$[0-9])*\s*\})$/.test(args[0]))
        return [name,args[0]];
      break;
  }
  if (later) return rejected();
  switch (name) {
    case "hostname": case "uptime": case "whoami":
      if (!args.length) return [name];
      break;
    case "uname": if (exactly(args,"","-s","-r","-sr","-rs","-m","-a")) return [name,...args]; break;
    case "free": if (exactly(args,"","-h","-m","-k")) return [name,...args]; break;
    case "df":
      if (exactly(args,"","-h","-hT","-T","-P")) return [name,...args];
      if (args.length === 2 && args[0] === "-h" && isAbsolute(args[1])) return ["@df",args[1]];
      break;
    case "find": {
      const [path,...filters] = args;
      if (!isAbsolute(path ?? "")) break;
      if (filters.at(-1) === "-print") filters.pop();
      let kind = "", links = "";
      while (filters.length) {
        const [flag,value] = filters.splice(0,2);
        if (flag === "-type" && !kind && /^[fdl]$/.test(value)) kind = { f:"file", d:"dir", l:"symlink" }[value];
        else if (flag === "-links" && !links && /^[+-]?\d{1,15}$/.test(value)) links = value;
        else return rejected();
      }
      return ["@find",path,kind,links];
    }
    case "ps":
      if (exactly(args,"","-e","-A")) return ["ps","-o",psColumns];
      if (args.length === 2 && ["-o", "-eo"].includes(args[0]) &&
          /^(?:pid|ppid|comm|stat|user|pcpu|pmem|rss|vsz|time)(?:,(?:pid|ppid|comm|stat|user|pcpu|pmem|rss|vsz|time))*$/.test(args[1]))
        return ["ps",...args];
      break;
    case "dmesg": if (!args.length) return [name]; break;
    case "ports": case "netstat": if (exactly(args,"","-tuln")) return ["netstat","-tuln"]; break;
    case "ss": if (exactly(args,"","-tuln","-lnt","-tun")) return ["ss",args[0] ?? "-tuln"]; break;
    case "temperature": if (!args.length) return ["@temperature"]; break;
    case "cat": if (args.length && args.every(path=>safeReadPaths.test(path))) return ["cat",...args]; break;
    case "du":
      if (args.length === 1 && isAbsolute(args[0])) return ["@disk_usage",args[0]];
      if (args.length === 2 && ["-sh","-hs"].includes(args[0]) && isAbsolute(args[1])) return ["@disk_summary",args[1]];
      break;
    case "ls": {
      const path = isAbsolute(args.at(-1) ?? "") ? args.pop() : null;
      if (args.every(arg => /^-[alh]+$/.test(arg))) return ["@list_dir",path,args.join("").includes("l") ? "long" : "",
        args.join("").includes("a") ? "all" : ""];
      break;
    }
    case "docker": {
      const [action,...flags]=args;
      if (action==="ps" && exactly(flags,"","-a","--all")) return [docker,"ps",...flags,"--format","{{.Names}}\t{{.Status}}"];
      if (action==="stats" && exactly(flags,"","--no-stream")) return [docker,"stats","--no-stream","--format","{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"];
      if (action==="inspect" && flags.length===1 && container.test(flags[0]))
        return [docker,"inspect","--type","container","--format","{{.Name}} {{.State.Status}} {{.RestartCount}} {{.Config.Image}}",flags[0]];
      if (action==="logs" && container.test(flags[0] ?? "") && (flags.length === 1 || flags.length === 2 && bounded(flags[1]) ||
          flags.length === 3 && flags[1] === "--tail" && bounded(flags[2]))) {
        const lines = Number(flags.at(-1) === flags[0] ? 80 : flags.at(-1));
        if (lines <= 200) return [docker,"logs","--tail",String(lines),flags[0]];
      }
      break;
    }
  }
  return rejected();
}
export function planHostCommand(input, risk, config = {}) {
  const stages = tokenize(input, risk === "confirm" ? maxDeleteTargets + 3 : 12);
  const docker = config.docker_bin || "docker";
  if (!validBinary(docker)) throw new Error("invalid_docker_binary");
  const [name,...args] = stages[0];
  if (stages.length === 1) {
    if (name === "sync" && !args.length && risk === "write") return [["sync"]];
    if (name === "mkdir" && risk === "write" &&
        (args.length === 1 || args.length === 2 && args[0] === "-p") && isAbsolute(args.at(-1)))
      return [["@mkdir",args.at(-1),...(args[0] === "-p" ? ["recursive"] : [])]];
    const [verb,target] = args;
    if (name === "systemctl" && args.length === 2 && service.test(target ?? "") && !coreService.test(target) &&
        (config.services ?? []).includes(target) && (risk === "write" && ["start","restart","reload","try-restart"].includes(verb) ||
          risk === "confirm" && ["stop","disable"].includes(verb))) return [[name,...args]];
    if (name === "rm" && risk === "confirm") {
      const recursive = args[0] === "-r";
      const [separator, ...paths] = args.slice(recursive ? 1 : 0);
      if (separator !== "--" || !paths.length || paths.length > maxDeleteTargets || !paths.every(isAbsolute))
        return rejected();
      return [...new Set(paths)].map(path => ["@delete", path, ...(recursive ? ["recursive"] : [])]);
    }
  }
  if (risk === "confirm") return rejected();
  return stages.map((stage,index)=>readStage(stage,index>0,docker));
}

export function startProcess(file,args,{signal,stdin,cap=128*1024,piped=false,preview=false}={}) {
  const child=spawn(file,args,{signal,stdio:["pipe","pipe","pipe"]});
  let size=0, clipped=false, problem, output=[], errors=[];
  const capture=chunks=>data=>{
    const remaining=cap-size;
    if (remaining>0) { const part=data.subarray(0,remaining); chunks.push(part); size+=part.length; }
    if (data.length>remaining && !clipped) {
      clipped=true;
      // Structured SSH responses require a complete record. Command previews keep draining.
      if (!preview) child.kill();
    }
  };
  if(!piped)child.stdout.on("data",capture(output));
  child.stderr.on("data",capture(errors));
  child.stdin.on("error",()=>{});
  child.on("error",error=>{problem=error;});
  const result=new Promise(resolve=>child.on("close",code=>resolve({
    ok:code===0&&!problem&&(preview||!clipped), stdout:Buffer.concat(output).toString("utf8"),
    stderr:Buffer.concat(errors).toString("utf8"), clipped, code, problem,
  })));
  if(stdin!==undefined)child.stdin.end(stdin);
  return {child,result};
}
export function startSsh(target, command, options) {
  if(!validSshTarget(target)) throw new Error("ssh_target_required");
  return startProcess("ssh",["-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ConnectTimeout=8",
    "-o","ControlMaster=no","-o","ControlPath=none","-o","ClearAllForwardings=yes","--",target,command],options);
}
export function runSsh(target, command, options) {
  return startSsh(target, command, options).result;
}
const temperature = "for p in /sys/class/thermal/thermal_zone*/temp /sys/class/hwmon/hwmon*/temp*_input; do [ -r \"$p\" ] || continue; printf '%s ' \"$p\"; cat \"$p\"; done";
const environment = "hostname; uname -sr; command -v docker || true";
const commandText = stage => stage[0] === "@temperature" ? "("+temperature+")" : stage.map(quote).join(" ");

async function localShell(script, signal) {
  return startProcess("/bin/sh",["-c",script],{signal,stdin:""}).result;
}
async function localPipeline(stages,signal,stdin="") {
  const active = stages.map(([file,...args],index)=>startProcess(file==="@temperature"?"/bin/sh":file,
    file==="@temperature"?["-c",temperature]:args,{signal,piped:index<stages.length-1,preview:true}));
  active[0].child.stdin.end(stdin);
  for(let i=1;i<active.length;i++)active[i-1].child.stdout.pipe(active[i].child.stdin);
  const results=await Promise.all(active.map(item=>item.result));
  const last=results.at(-1);
  const failure = !last.ok ? last : results.slice(0,-1).findLast(item=>
    !item.ok && (item.problem || (item.code!==null && item.code!==141)));
  return {...last,stderr:results.map(result=>result.stderr).filter(Boolean).join("\n"),
    ok:!failure,code:failure ? failure.code : last.code,clipped:results.some(result=>result.clipped)};
}
export async function commandProbe(settings,signal) {
  const docker = settings.docker_bin;
  const script = docker ? "hostname; uname -sr; command -v "+quote(docker)+" || true" : environment;
  const result = settings.commandMode==="ssh" ? await runSsh(settings.sshTarget,script,{signal,stdin:""}) : await localShell(script,signal);
  const [hostname,system,binary] = result.stdout.trim().split(/\r?\n/);
  return {ready:result.ok&&Boolean(hostname&&system), hostname:hostname?.slice(0,128), system:system?.slice(0,128), docker:binary?.slice(0,512)};
}
export function commandOutput(result) {
  const output=Buffer.from(redact([result.stdout,result.stderr].filter(Boolean).join("\n")));
  const limit=64*1024;
  const preview=new TextDecoder("utf-8",{ignoreBOM:true}).decode(output.subarray(0,limit),{stream:true});
  return {ok:result.ok,exitCode:result.code??null,output:preview,truncated:Boolean(result.clipped||output.length>limit)};
}
export async function executeHostCommand(stages,settings,signal,stdin) {
  const result = !stages.length ? {ok:true,code:0,stdout:stdin} : settings.commandMode === "ssh" && stdin === undefined
    ? await runSsh(settings.sshTarget,stages.map(commandText).join(" | "),{signal,stdin:"",preview:true})
    : await localPipeline(stages,signal,stdin);
  return commandOutput(result);
}
