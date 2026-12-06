import { hostname, release, type } from "node:os";
import { remoteProbe } from "./commands.mjs";
import { sandbox } from "./sandbox.mjs";
import { bwrapAvailable, bwrapSandbox } from "./bwrap.mjs";

const unprivileged = [65534,65534];
export function parseIdentity(value) {
  const fields=value.trim().split(/\r?\n/);
  if(fields.length!==2||!fields.every(field=>/^\d+$/.test(field)&&Number(field)<=4294967294))
    throw new Error("sandbox_identity_unavailable");
  const ids=fields.map(Number);
  return ids.includes(0)?unprivileged:ids;
}

export async function executionIdentity(settings, probe=remoteProbe) {
  if(settings.uid!=null&&settings.gid!=null)return { uid:settings.uid,gid:settings.gid };
  let ids;
  if(settings.commandMode==="ssh"){
    const reply=await probe(settings.sshTarget,"id -u && id -g",{signal:AbortSignal.timeout(12000)});
    if(!reply.ok||reply.truncated)throw new Error("sandbox_identity_unavailable");
    ids=parseIdentity(reply.stdout);
  }else{
    const local=[process.getuid?.()??0,process.getgid?.()??0];
    ids=local.includes(0)?unprivileged:local;
  }
  return {uid:settings.uid??ids[0],gid:settings.gid??ids[1]};
}

export async function hostDescription(settings,signal) {
  if(settings.commandMode!=="ssh")return {hostname:hostname(),system:type()+" "+release()};
  const reply=await remoteProbe(settings.sshTarget,"hostname && uname -sr",{signal});
  if(!reply.ok||reply.truncated)throw new Error("sandbox_unavailable");
  const [host,system]=reply.stdout.trim().split(/\r?\n/);
  return {hostname:host,system};
}

export async function createBackend(settings,dataDir,drivers={}) {
  const identity=await executionIdentity(settings,drivers.remoteProbe);
  const config={...settings,...identity};
  const check=drivers.bwrapAvailable??bwrapAvailable;
  const useBwrap=["auto","bwrap"].includes(settings.commandMode)&&await check(config);
  if(settings.commandMode==="bwrap"&&!useBwrap)throw new Error("bwrap_unavailable");
  const backend=useBwrap?(drivers.bwrap??bwrapSandbox)(config,dataDir):(drivers.docker??sandbox)(config,dataDir);
  return {...backend,kind:useBwrap?"bwrap":"docker",identity};
}
