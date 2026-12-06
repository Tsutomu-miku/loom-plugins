import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { launchProcess } from "./commands.mjs";
import { execution, hash, sandboxPath, script, serialized, shellEnv, shellResult } from "./sandbox-common.mjs";

const isolation = ["--unshare-user","--disable-userns","--unshare-net","--unshare-pid","--unshare-ipc",
  "--unshare-uts","--unshare-cgroup-try","--die-with-parent","--new-session","--cap-drop","ALL","--clearenv"];

export async function bwrapAvailable(settings, launch=launchProcess) {
  // Bubblewrap uses the local service account's real filesystem permissions.
  if(process.platform!=="linux"||process.getuid()===0||settings.uid!==process.getuid()||settings.gid!==process.getgid())
    return false;
  const result=await launch("setpriv",["--no-new-privs","--","bwrap",...isolation,"--ro-bind","/usr","/usr",
    "--ro-bind-try","/lib","/lib","--ro-bind-try","/lib64","/lib64","--remount-ro","/","--",
    "/usr/bin/prlimit","--core=0","--","/usr/bin/true"],
    {signal:AbortSignal.timeout(4000)});
  return result.ok;
}

function systemMounts(nodePath) {
  const pairs = ["/usr","/bin","/sbin","/lib","/lib64","/lib32","/etc/ld.so.cache"];
  return [...pairs.filter(path=>existsSync(path)).flatMap(path=>["--ro-bind",realpathSync(path),path]),
    "--ro-bind",nodePath,"/loom-node"];
}

export function bubblewrapArgs(settings,{directory,mask,cwd,seconds,write,nodePath=realpathSync(process.execPath)}) {
  return ["--no-new-privs","--","bwrap",...isolation,...systemMounts(nodePath),
    "--dev","/dev","--proc","/proc","--remount-ro","/proc","--tmpfs","/tmp",
    ...shellEnv.flatMap(entry=>["--setenv",...entry.split("=")]),
    ...settings.directories.flatMap(({path})=>[write?"--bind":"--ro-bind",path,path]),
    ...(settings.excluded??[]).flatMap(path=>["--ro-bind",mask,path]),
    "--bind",directory,sandboxPath,"--remount-ro","/","--chdir",cwd,"--",
    "/usr/bin/prlimit","--as=2147483648","--nproc=2048","--core=0","--",
    "/usr/bin/timeout","-k","2",String(seconds),"/loom-node","--v8-pool-size=1","--input-type=module","-e",script(settings,write)];
}

export function bwrapSandbox(settings,statePath,launch=launchProcess) {
  const store=join(statePath,"shell-workspaces"), mask=join(store,"masked");
  const serial=serialized();
  let loadUse=async()=>null, saveUse=async()=>{};
  async function prepare(actor,workspace) {
    const id=hash([actor,workspace]);
    const directory=join(store,id);
    await mkdir(directory,{mode:0o700,recursive:true});
    await mkdir(mask,{mode:0o500,recursive:true});
    const [info,empty]=await Promise.all([lstat(directory),lstat(mask)]);
    if(!info.isDirectory()||!empty.isDirectory()||info.uid!==settings.uid||empty.uid!==settings.uid)
      throw new Error("sandbox_workspace_unavailable");
    return {directory,id};
  }
  function run(actor,input,signal,write) {
    return serial(async()=>{
      signal.throwIfAborted();
      const {workspace,cwd,seconds}=execution(input,write),{directory,id}=await prepare(actor,workspace);
      const args=bubblewrapArgs(settings,{directory,mask,cwd,seconds,write});
      const reply=await launch("setpriv",args,{
        signal:AbortSignal.any([signal,AbortSignal.timeout((seconds+4)*1000)]),stdin:input.command,cap:1024*1024,
      });
      await saveUse("bwrap:"+id,Date.now());
      return shellResult(reply,workspace);
    });
  }
  return {
    execReadOnly:(actor,input,signal)=>run(actor,input,signal,false),
    execWrite:(actor,input,signal)=>run(actor,input,signal,true),
    status:async()=>({ready:false}),
    async probe(signal) {
      const result=await run("human:connection-check",{command:"true",workspace:"connection-check"},signal,false);
      if(!result.ok)throw new Error("sandbox_unavailable");
      return settings.directories.map(({path})=>({path,ready:true}));
    },
    sweep(days,signal){
      return serial(async()=>{
        const min=Date.now()-days*86_400_000;
        const folders=await readdir(store).catch(error=>{if(error.code==="ENOENT")return [];throw error;});
        for(const id of folders.filter(value=>/^[a-f0-9]{64}$/.test(value))){
          signal.throwIfAborted();
          const last=await loadUse("bwrap:"+id);
          if(last==null||last>=min)continue;
          await rm(join(store,id),{recursive:true,force:true});
          await saveUse("bwrap:"+id,null);
        }
      });
    },
    persistence(load,save){loadUse=load;saveUse=save;},
    close(){},
  };
}
