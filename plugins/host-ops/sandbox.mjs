import { randomUUID } from "node:crypto";
import { launch } from "./commands.mjs";
import { execution, hash, sandboxPath, script, serialized, shellEnv, shellResult } from "./sandbox-common.mjs";

export { defaultImage, workspaceName } from "./sandbox-common.mjs";
const label = "io.loom.host-ops";
const idleMs = 10 * 60_000;
const mount = (type, source, dest, readOnly = false) =>
  ["--mount", `type=${type},src=${source},dst=${dest}${readOnly?",readonly":""}`];
const bounds = ["--network","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges",
  "--pids-limit","192","--memory","768m","--cpus","2","--ipc","none"];

export function sandbox(settings, namespace, transport = launch) {
  const roots = settings.directories.map(row=>row.path);
  const version = hash([2,settings.image,roots,settings.excluded,settings.uid,settings.gid]).slice(0,16);
  // Keep volume names stable across upgrades and policy tiers.
  const prefix = "loom-host-ops-" + hash(namespace).slice(0,16);
  const name = prefix + "-shell";
  const owner = `${settings.uid}:${settings.gid}`;
  const execute = (args,options) => transport(settings,args,options);
  const deadline = () => ({signal:AbortSignal.timeout(20_000)});
  const serial = serialized();
  const lastUse = new Map();
  let saveUse = async()=>{}, loadUse = async()=>null, warm, timer;
  const scopeArgs = (volume, readOnly) => [
    ...mount("volume",volume,sandboxPath),
    ...roots.flatMap(root=>mount("bind",root,root,readOnly)),
    ...(settings.excluded??[]).flatMap(path=>["--tmpfs",path+":ro,nosuid,nodev,noexec,size=4096"]),
    "--tmpfs","/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777",
  ];
  const volumeName = (actor, workspace) => prefix + "-" + hash([actor,workspace]).slice(0,32);
  const runner=(seconds,write,cwd)=>["env","-i",...shellEnv,"timeout","-k","2",String(seconds),
    "node","--input-type=module","-e",script(settings,write,false,cwd)];
  async function checked(args, options, failure="sandbox_unavailable") {
    const reply=await execute(args,options);
    if(!reply.ok||reply.truncated)throw new Error(failure);
    return reply.stdout;
  }
  async function info() {
    const result=await execute(["inspect","--type","container","--format","{{json .}}",name],deadline());
    if (!result.ok) {
      if (/no such (?:object|container)/i.test(result.stderr))return null;
      throw new Error("sandbox_unavailable");
    }
    const container=JSON.parse(result.stdout);
    if(container.Config?.Labels?.[label]!==prefix)throw new Error("sandbox_name_conflict");
    return container;
  }
  async function drop() {
    warm=undefined;
    if(await info())await checked(["rm","-f",name],deadline());
  }
  async function volumeCreate(volume) {
    await checked(["volume","create","--label",label+"="+prefix,volume],deadline());
  }
  async function ensureRead(volume, signal) {
    if(warm===volume)return;
    const container=await info();
    const labels=container?.Config.Labels;
    if(!container?.State?.Running||labels[label+".config"]!==version||labels[label+".volume"]!==volume) {
      if(container)await drop();
      await volumeCreate(volume);
      await checked(["run","-d","--pull","never","--name",name,"--label",label+"="+prefix,
        "--label",label+".config="+version,"--label",label+".volume="+volume,...bounds,"--user","0:0","--cap-add","CHOWN",
        ...scopeArgs(volume,true),"--entrypoint","/bin/sh",settings.image,"-c",
        'chown "$1" /workspace && exec sleep infinity',"loom-init",owner],
        {signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])},"sandbox_start_failed");
    }
    try {
      await checked(["exec","--user",owner,name,"node","--input-type=module","-e",script(settings,false,true)],
        deadline(),"sandbox_mount_not_readonly");
    } catch(error) {
      await drop();
      throw error;
    }
    warm=volume;
  }
  async function createWriteVolume(volume) {
    if (warm===volume) {
      await drop();
      return;
    }
    await drop();
    await volumeCreate(volume);
    await checked(["run","--rm","--pull","never",...bounds,"--user","0:0","--cap-add","CHOWN",
      ...mount("volume",volume,sandboxPath),"--entrypoint","chown",settings.image,owner,sandboxPath],
      deadline(),"sandbox_workspace_unavailable");
  }
  function idle() {
    clearTimeout(timer);
    timer=setTimeout(()=>serial(drop).catch(()=>{}),idleMs);
    timer.unref();
  }
  function run(actor,input,signal,write) {
    return serial(async()=>{
      signal.throwIfAborted();
      const {workspace,cwd,seconds}=execution(input,write),volume=volumeName(actor,workspace);
      if(write)await createWriteVolume(volume);
      else await ensureRead(volume,signal);
      signal.throwIfAborted();
      const temporary=write?prefix+"-write-"+randomUUID():null;
      const args=write
        ? ["run","--rm","-i","--pull","never","--name",temporary,"--label",label+"="+prefix,
          ...bounds,"--user",owner,"--workdir",sandboxPath,...scopeArgs(volume,false),
          "--entrypoint","env",settings.image,...runner(seconds,true,cwd).slice(1)]
        : ["exec","-i","--user",owner,"--workdir",cwd,name,...runner(seconds,false)];
      try {
        const reply=await execute(args,{
          signal:AbortSignal.any([signal,AbortSignal.timeout((seconds+(write?30:4))*1000)]),
          stdin:input.command,cap:1024*1024,
        });
        if (write&&(!reply.ok||signal.aborted)) await execute(["rm","-f",temporary],deadline());
        if (!write&&!reply.ok) warm=undefined;
        if (!write&&(signal.aborted||reply.exitCode===null||[124,137].includes(reply.exitCode)))await drop();
        const now=Date.now();
        lastUse.set(volume,now);
        await saveUse(volume,now);
        return shellResult(reply,workspace);
      } finally { idle(); }
    });
  }
  async function probe(signal) {
    return serial(async()=>{
      await checked(["info","--format","{{.Name}}"],{signal});
      const container=await info();
      if(container?.State?.Running&&container.Config.Labels[label+".config"]===version) {
        const output=await checked(["exec","--user",owner,name,"node","-e",readable(),...roots],{signal});
        return JSON.parse(output);
      }
      const args=["run","--rm","--pull","never",...bounds,"--user",owner,...roots.flatMap(root=>mount("bind",root,root,true)),
        ...(settings.excluded??[]).flatMap(path=>["--tmpfs",path+":ro,nosuid,nodev,noexec,size=4096"]),
        "--entrypoint","node",settings.image,"-e",readable(),...roots];
      return JSON.parse(await checked(args,{signal}));
    });
  }
  async function sweep(retentionDays, signal) {
    return serial(async()=>{
      const min=Date.now()-retentionDays*86_400_000;
      const raw=await checked(["volume","ls","-q","--filter","label="+label+"="+prefix],{signal});
      const volumes=raw.trim().split("\n").filter(value=>value.startsWith(prefix+"-"));
      if(!volumes.length)return;
      const stats=JSON.parse(await checked(["volume","inspect",...volumes],{signal,cap:4*1024*1024}));
      for(const item of stats) {
        const latest=lastUse.get(item.Name)??await loadUse(item.Name);
        if(latest==null||latest>=min||item.Labels?.[label]!==prefix)continue;
        const reply=await execute(["volume","rm",item.Name],{signal});
        if(reply.ok)await saveUse(item.Name,null);
      }
    });
  }
  return {
    execReadOnly:(actor,input,signal)=>run(actor,input,signal,false),
    execWrite:(actor,input,signal)=>run(actor,input,signal,true),
    status:async()=>({ready:(await info())?.State?.Running===true}),probe,sweep,
    persistence(load,save){loadUse=load;saveUse=save;},
    close(stop=false){clearTimeout(timer);if(stop)return serial(drop);},
  };
}

function readable() {
  return `const { accessSync, constants }=require("node:fs");
  console.log(JSON.stringify(process.argv.slice(1).map(path=>{
    try{accessSync(path,constants.R_OK|constants.X_OK);return {path,ready:true}}
    catch{return {path,ready:false}}
  })))`;
}
