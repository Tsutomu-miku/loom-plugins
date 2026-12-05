import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, normalize, sep } from "node:path";
import { runSsh } from "./commands.mjs";
import { createFiles } from "./generated-files.mjs";

const within = (root, path) => path === root || path.startsWith(root + sep);
const modes = { fileMode: ["local","agent","ssh"], commandMode: ["local","ssh"] };
const err = code => { throw new Error(code); };
export const pathOk = value => typeof value === "string" && value !== "/" && value.length <= 4096 && isAbsolute(value) &&
  normalize(value) === value && !value.endsWith("/") && !/[\u0000-\u001f\u007f\\]/.test(value);

export function cleanAgentUrl(value) {
  if (!value) return "";
  if (typeof value !== "string" || value.length > 512) return err("invalid_agent_url");
  let base;
  try { base=new URL(value); } catch { return err("invalid_agent_url"); }
  if (!["http:","https:"].includes(base.protocol) || base.username || base.password || base.hash || base.search)
    return err("invalid_agent_url");
  return value.replace(/\/$/,"");
}
export function validDirectories(rows) {
  if (!Array.isArray(rows) || rows.length > 16) return err("invalid_directories");
  return rows.map(({ path,label } = {},index) => {
    if (!pathOk(path) || rows.some((other,i)=>index!==i && typeof other?.path==="string" && within(path,other.path)) ||
        label !== undefined && (typeof label !== "string" || label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)))
      return err("invalid_directories");
    return { path,label:label?.trim() ?? "" };
  });
}
export function defaults(config = {}) {
  return { fileMode: config.agent_url && config.agent_token ? "agent" : "local",
    commandMode: config.sshTarget ? "ssh" : "local", directories: [], sshTarget: "", docker_bin: "",
    agent_url: "", agent_token: "", services: [], ...config };
}
export function cleanModes(input) {
  for(const [field,values] of Object.entries(modes)) if(!values.includes(input[field]))err("invalid_"+field);
}
async function direct(url, token, path, options) {
  const { method = "GET", signal, body } = options ?? {};
  const deadline = AbortSignal.timeout(12000);
  const response = await fetch(url+"/v1"+path,{method,redirect:"error",
    signal:signal?AbortSignal.any([signal,deadline]):deadline,
    headers:{authorization:"Bearer "+token,...(body&&{"content-type":"application/json"})},
    ...(body&&{body:JSON.stringify(body)})});
  const result=await response.json();
  if(!response.ok)err(/^[a-z_]+$/.test(result?.error)?result.error:"agent_request_failed");
  return result;
}
function agentConnection(ctx,config) {
  if(!config.agent_url&&!config.agent_token) return ctx.getService?.("host-agent") ?? ctx.getService?.("nas-agent");
  if(!config.agent_url||!config.agent_token)return;
  const url=cleanAgentUrl(config.agent_url);
  return { capabilities:signal=>direct(url,config.agent_token,"/capabilities",{signal}),
    files(method,operation,input,signal){
      const path="/files"+(operation?"/"+operation:"");
      return method==="GET"?direct(url,config.agent_token,path+"?"+new URLSearchParams(input),{signal})
        :direct(url,config.agent_token,path,{signal,method,body:input});
    } };
}
const accessible = async path => {
  try { await access(path,constants.R_OK|constants.X_OK); return (await stat(path)).isDirectory(); }
  catch { return false; }
};
const rootsFor = (roots,input) => {
  const required = [input.path,input.from,input.to].filter(value=>value!==undefined);
  if (!required.length || !required.every(path=>pathOk(path)&&roots.some(root=>within(root,path)))) err("file_path_forbidden");
  return [...new Set(required.map(path=>roots.find(root=>within(root,path))))];
};
const packedSource = new URL("./generated-files.mjs",import.meta.url);
let packed;
async function remoteFile(target,input,signal) {
  packed ??= readFile(packedSource,"utf8");
  const program=await packed;
  const code=program+`
const request = ${JSON.stringify(input)};
const accessible = async path => { try { return (await (await import("node:fs/promises")).stat(path)).isDirectory(); } catch { return false; } };
try {
  if(request.probe) {
    const paths = await Promise.all(request.roots.map(async path => [path,await accessible(path)]));
    process.stdout.write(JSON.stringify({ data:Object.fromEntries(paths) }));
  } else {
    const module = await createFiles(request.roots);
    const data = await module.request(request.method,request.path,new URLSearchParams(request.input),request.input);
    process.stdout.write(JSON.stringify({ data }));
  }
} catch(error) { process.stdout.write(JSON.stringify({ error:error.code ?? "remote_files_failed" })); }`;
  const result=await runSsh(target,"node --input-type=module -",{stdin:code,signal,cap:2_200_000});
  if(!result.ok)err("ssh_node_unavailable");
  let body;
  try {body=JSON.parse(result.stdout);} catch{return err("remote_files_failed");}
  if(body.error)err(/^[a-z_]+$/.test(body.error)?body.error:"remote_files_failed");
  return body.data;
}

export function fileBackend(ctx,settings) {
  const { fileMode,sshTarget,directories }=settings;
  const roots=directories.map(row=>row.path);
  function localForbidden() {
    return [ctx.dataDir && dirname(dirname(ctx.dataDir)),ctx.config?.protectedPath].filter(pathOk).map(value=>normalize(value));
  }
  async function test(signal) {
    if (fileMode==="agent"){
      const agent=agentConnection(ctx,settings);
      const caps=await agent?.capabilities(signal).catch(()=>undefined);
      return {available:caps?.files===true, version:caps?.agentVersion,
        directories:await Promise.all(directories.map(async row=>{
          if(!caps?.files || !(caps.fileRoots??[]).some(path=>within(path,row.path)))
            return {...row,ready:false,reason:"not_mounted"};
          try {
            const status=await agent.files("GET","stat",{path:row.path},signal);
            return {...row,ready:status.kind==="dir",reason:status.kind==="dir"?undefined:"not_accessible"};
          } catch { return {...row,ready:false,reason:"not_accessible"}; }
        }))};
    }
    if(fileMode==="ssh"){
      const found=await remoteFile(sshTarget,{probe:true,roots},signal).catch(()=>undefined);
      return {available:Boolean(found),directories:directories.map(row=>({...row,ready:found?.[row.path]===true,
        reason:found?.[row.path]===true?undefined:found?"not_accessible":"ssh_node_unavailable"}))};
    }
    return {available:true,directories:await Promise.all(directories.map(async row=>{
      const ready=await accessible(row.path) && !localForbidden().some(path=>within(path,row.path));
      return {...row,ready,reason:ready?undefined:"not_accessible"};
    }))};
  }
  async function files(method,operation,input,signal) {
    const selected=rootsFor(roots,input), path="/files"+(operation?"/"+operation:"");
    if(method!=="GET"&&[input.path,input.from,input.to].some(value=>roots.includes(value)))
      err("file_root_protected");
    if(fileMode==="agent"){
      const agent=agentConnection(ctx,settings);
      if(!agent)err("host_agent_unavailable");
      return agent.files(method,operation,input,signal);
    }
    if(fileMode==="ssh") return remoteFile(sshTarget,{roots:selected,method,path,input},signal);
    const denied=localForbidden();
    for (const root of selected) {
      let actual;
      try {actual=await realpath(root);} catch{return err("file_root_unavailable");}
      if(denied.some(existing=>within(existing,actual)))err("file_path_forbidden");
    }
    return (await createFiles(selected,denied)).request(method,path,new URLSearchParams(input),input);
  }
  return { test,files };
}
