import { client, RemoteError } from "./client.mjs";
import { localDocker } from "./generated-local.mjs";

const modes = ["auto","local","agent"];
const key = "connection";
function isPath(value){return typeof value==="string"&&value.length<=512&&/^\/[\w ./+-]+$/.test(value)&&!value.split("/").includes("..");}
const defaults={connectionMode:"auto",agent_url:"",agent_token:"",docker_bin:"",socket_path:"",compose_roots:[]};

export function createConnection(ctx, openLocal = localDocker) {
  const config=()=>({...defaults,...ctx.config,...ctx.kv.get(key)});
  const selected=entry=>entry.connectionMode==="auto"?
    entry.agent_url&&entry.agent_token?"agent":"local":entry.connectionMode;
  const describeCurrent=()=> {
    const {agent_token, ...value}=config();
    const {connectionMode,agent_url,docker_bin,socket_path,compose_roots}=value;
    return {connectionMode,activeMode:selected({...value,agent_token}),agent_url,docker_bin,socket_path,compose_roots,hasAgentToken:Boolean(agent_token)};
  };
  let opened, localKey;
  async function agent(path,opts) {
    const entry=config();
    if(selected(entry)==="agent"){
      if(!entry.agent_url||!entry.agent_token)throw new RemoteError("agent_not_configured",503);
      return client(entry.agent_url,entry.agent_token)(path,opts);
    }
    const signature=JSON.stringify([entry.docker_bin,entry.socket_path,entry.compose_roots,entry.self_lock_containers]);
    if(!opened || localKey!==signature){
      localKey=signature;
      const attempt=openLocal(entry,ctx.dataDir);
      opened=attempt;
      attempt.catch(()=>{if(opened===attempt)opened=undefined;});
    }
    try {return await (await opened).request(path,opts);}
    catch(error){
      if (error instanceof RemoteError)throw error;
      throw new RemoteError(/^[a-z_]+$/.test(error?.message)?error.message:"docker_local_unavailable",error.status??503);
    }
  }
  async function describe(signal){
    const value=describeCurrent();
    try {await agent("/capabilities",{signal});return {...value,ready:true};}
    catch(error){return {...value,ready:false,error:error.code??"docker_connection_failed"};}
  }
  async function save(input,signal){
    if(!input||typeof input!=="object"||Array.isArray(input))throw new RemoteError("invalid_connection",422);
    const old=config(), allowed=Object.keys(defaults);
    if(Object.keys(input).some(key=>!allowed.includes(key)))throw new RemoteError("invalid_connection",422);
    const value=Object.fromEntries(allowed.map(key=>[key,input[key]??old[key]]));
    if(!modes.includes(value.connectionMode) || typeof value.agent_url!=="string" || value.agent_url.length>512 ||
      typeof value.agent_token!=="string" || value.agent_token.length>512 || /\s/.test(value.agent_token) ||
      value.socket_path!==""&&!isPath(value.socket_path) || value.docker_bin!==""&&!isPath(value.docker_bin) ||
      !Array.isArray(value.compose_roots) || value.compose_roots.length>16 || !value.compose_roots.every(path=>isPath(path)&&path!=="/"))
      throw new RemoteError("invalid_connection",422);
    if(value.agent_url){
      try {client(value.agent_url,value.agent_token);}catch{throw new RemoteError("invalid_agent_url",422);}
    }
    ctx.kv.set(key,value);
    return describe(signal);
  }
  return {agent,describe,save};
}
