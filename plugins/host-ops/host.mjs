import { createBackend, hostDescription } from "./backends.mjs";
import { redact, validTarget } from "./commands.mjs";
import { defaultImage, hash } from "./sandbox-common.mjs";
import { posix } from "node:path";

const validPath = value => typeof value==="string" && value.startsWith("/") && value!=="/" &&
  posix.normalize(value)===value && !/[\u0000-\u001f\u007f,:"\\]|\/$/.test(value);
const within = (base,path) => path===base||path.startsWith(base+"/");
const plain = value => value&&typeof value==="object"&&!Array.isArray(value);
const defaults = {shellEnabled:false,commandMode:"auto",sshTarget:"",docker_bin:"",image:defaultImage,
  uid:null,gid:null,directories:[],excluded:[],retentionDays:7};
const validId = id => id===null||(Number.isSafeInteger(id)&&id>=1&&id<=4294967294);
const errorCode = error => /^[a-z_]+$/.test(error?.message)?error.message:"host_operation_failed";
const result = (ok,summary,data) => ({ok,summary,...(data&&{data})});

export function settingsFor(input) {
  if(!plain(input))throw new Error("invalid_settings");
  const value=Object.fromEntries(Object.keys(defaults).map(key=>[key,input[key]??defaults[key]]));
  if(typeof value.shellEnabled!=="boolean"||!["auto","local","ssh","bwrap"].includes(value.commandMode)||
      typeof value.sshTarget!=="string"||(value.sshTarget&&!validTarget(value.sshTarget))||
      (value.shellEnabled&&value.commandMode==="ssh"&&!value.sshTarget)||
      typeof value.docker_bin!=="string"||(value.docker_bin&&value.docker_bin!=="docker"&&!validPath(value.docker_bin))||
      typeof value.image!=="string"||!/^[a-zA-Z0-9][\w./:@-]{0,255}$/.test(value.image)||
      ![value.uid,value.gid].every(validId)||!Number.isSafeInteger(value.retentionDays)||value.retentionDays<1||value.retentionDays>365)
    throw new Error("invalid_settings");
  const reserved=["/proc","/sys","/dev","/run","/var/run","/workspace","/tmp","/usr","/bin","/sbin","/lib","/lib64",
    "/lib32","/etc","/root","/loom-node"];
  if(!Array.isArray(value.directories)||value.directories.some(row=>!plain(row)||!validPath(row.path)||
      (row.label!==undefined&&(typeof row.label!=="string"||row.label.length>80))||
      reserved.some(path=>within(path,row.path)||within(row.path,path))))throw new Error("invalid_directories");
  value.directories=value.directories.map(({path,label})=>({path,label:label?.trim()||""}));
  if(value.directories.some(({path},index)=>value.directories.some((row,i)=>index!==i&&within(path,row.path))))
    throw new Error("invalid_directories");
  if(!Array.isArray(value.excluded)||value.excluded.some((path,index)=>!validPath(path)||
      !value.directories.some(row=>row.path!==path&&within(row.path,path))||
      value.excluded.some((other,i)=>index!==i&&within(path,other))))throw new Error("invalid_excluded_paths");
  return value;
}

const str = maxLength=>({type:"string",minLength:1,maxLength});
const commandFields={command:str(32768),workspace:str(80),cwd:str(4096),
  timeoutSeconds:{type:"integer",minimum:1,maximum:600},summary:str(500)};
const modes=[
  {id:"exec",name:"查询与分析",risk:"write",
    description:"断网查询、扫描和哈希。开放目录只读，报告写入 /workspace 供同一 workspace 的后续调用读取。"},
  {id:"exec_write",name:"目录变更",risk:"confirm",confirm_always:true,
    description:"一次人工确认后运行完整 Shell。仅开放目录可写，仍断网；同一 workspace 可读取查询动作生成的报告。summary 写清将修改的目录、操作和影响。"},
];

export function apply(ctx, factory=createBackend) {
  const current=()=>settingsFor({...ctx.config,...ctx.kv.get("settings"),...ctx.kv.get("workspace-settings")});
  let active, activeKey;
  function backend(config) {
    const key=hash(config);
    if(activeKey!==key){
      const previous=active;
      activeKey=key;
      const pending=(async()=>{
        if(previous)await previous.then(value=>value.close(true)).catch(()=>{});
        const next=await factory(config,ctx.dataDir);
        next.persistence(
          name=>ctx.kv.get("workspace-use")?.[name]??null,
          (name,value)=>{
            const times=ctx.kv.get("workspace-use")??{};
            if(value===null)delete times[name];
            else times[name]=value;
            ctx.kv.set("workspace-use",times);
          },
        );
        return next;
      })();
      active=pending;
      void pending.catch(()=>{if(active===pending){active=undefined;activeKey=undefined;}});
    }
    return active;
  }
  const housekeeping=setInterval(async()=>{
    try{
      const config=current();
      if(config.shellEnabled)await (await backend(config)).sweep(config.retentionDays,AbortSignal.timeout(30_000));
    }catch{ /* Disconnected backends are retried at the next interval. */ }
  },60*60_000);
  housekeeping.unref();
  ctx.onDispose?.(async()=>{clearInterval(housekeeping);if(active)await active.then(value=>value.close()).catch(()=>{});});

  async function status(config,test,signal){
    if(!test&&!config.shellEnabled)return {state:"disabled",directories:[]};
    try{
      const scope=await backend(config);
      if(!test)return {state:(await scope.status()).ready?"ready":"idle",directories:[]};
      const [directories,host]=await Promise.all([scope.probe(signal),hostDescription(config,signal)]);
      return {state:directories.every(row=>row.ready)?"ready":"error",directories,
        hostname:redact(host.hostname),system:redact(host.system)};
    }catch(error){
      if(test)throw error;
      return {state:"error",directories:[]};
    }
  }
  function route(method,path,run){
    ctx.registerRoute({method,path,auth:"admin",async handler(request){
      try{return {body:await run(request)};}
      catch(error){return {status:422,body:{error:errorCode(error)}};}
    }});
  }
  route("GET","/settings",()=>current());
  route("PUT","/settings",({body})=>{
    const updated=settingsFor(body);
    ctx.kv.set("workspace-settings",updated);
    if(!updated.shellEnabled&&active){
      const previous=active;
      active=undefined;
      activeKey=undefined;
      void previous.then(value=>value.close(true)).catch(()=>{});
    }
    return updated;
  });
  route("GET","/status",({signal})=>status(current(),false,signal));
  route("POST","/test",({body,signal})=>status(settingsFor(body),true,signal));

  for(const mode of modes){
    const write=mode.id==="exec_write";
    ctx.registerAction({...mode,timeout_seconds:655,
      input_schema:{type:"object",properties:commandFields,required:write?["command","summary"]:["command"],additionalProperties:false},
      async handler({actor,input},{signal}){
        try{
          const config=current();
          if(!config.shellEnabled)return result(false,"shell_disabled");
          if(!input.command.trim()||input.command.includes("\0")||Buffer.byteLength(input.command)>32768)
            throw new Error("invalid_command");
          if(write&&!input.summary?.trim())throw new Error("write_summary_required");
          const scope=await backend(config);
          const data=await (write?scope.execWrite(actor,input,signal):scope.execReadOnly(actor,input,signal));
          return result(data.ok,data.ok?"host_command_completed":"host_command_failed",data);
        }catch(error){return result(false,errorCode(error));}
      },
    });
  }
}
