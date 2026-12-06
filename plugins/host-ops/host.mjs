import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { launch, redact, validTarget } from "./commands.mjs";
import { defaultImage, sandbox, workspaceName } from "./sandbox.mjs";

const worker = readFileSync(new URL("./batch-worker.mjs",import.meta.url),"utf8") + "\nawait main(REQUEST);\n";
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const validPath = value => typeof value === "string" && value.startsWith("/") && value !== "/" &&
  posix.normalize(value) === value && !/[\u0000-\u001f\u007f,:"\\]|\/$/.test(value);
const within = (base,path) => path === base || path.startsWith(base + "/");
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const validImage = value => typeof value === "string" && /^[a-zA-Z0-9][\w./:@-]{0,255}$/.test(value);
const maxPlan = 512 * 1024;
const planReference = /^\/workspace\/.loom-plans\/[a-f0-9]{64}\.json$/;
const readPlan = `
  const fs = require("node:fs");
  const file = fs.openSync("/workspace/"+process.argv[1],fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const info=fs.fstatSync(file);
    if (!info.isFile() || info.size>512*1024) process.exit(1);
    const buffer=Buffer.alloc(512*1024+1);
    const count=fs.readSync(file,buffer,0,buffer.length,0);
    if(count>512*1024)process.exit(1);
    process.stdout.write(buffer.subarray(0,count));
  } finally { fs.closeSync(file); }
`;
const defaults = {shellEnabled:false,commandMode:"local",sshTarget:"",docker_bin:"",image:defaultImage,
  uid:1000,gid:100,directories:[],excluded:[],retentionDays:7};

export function settingsFor(input) {
  if (!plain(input)) throw new Error("invalid_settings");
  const value = Object.fromEntries(Object.keys(defaults).map(key=>[key,input[key]??defaults[key]]));
  if (typeof value.shellEnabled !== "boolean" || !["local","ssh"].includes(value.commandMode) ||
      typeof value.sshTarget !== "string" || (value.sshTarget && !validTarget(value.sshTarget)) ||
      (value.shellEnabled && value.commandMode === "ssh" && !value.sshTarget) ||
      typeof value.docker_bin !== "string" ||
      (value.docker_bin && value.docker_bin !== "docker" && !validPath(value.docker_bin)) ||
      !validImage(value.image) ||
      ![value.uid,value.gid].every(id=>Number.isSafeInteger(id)&&id>=1&&id<=65535) ||
      !Number.isSafeInteger(value.retentionDays) || value.retentionDays<1 || value.retentionDays>365)
    throw new Error("invalid_settings");
  const reserved = ["/proc","/sys","/dev","/run","/var/run","/workspace","/tmp","/usr","/bin","/sbin","/lib","/lib64","/etc","/root"];
  if (!Array.isArray(value.directories) || value.directories.some(row=>!plain(row)||!validPath(row.path)||
      (row.label!==undefined&&(typeof row.label!=="string"||row.label.length>80))||
      reserved.some(path=>within(path,row.path)||within(row.path,path)))) throw new Error("invalid_directories");
  value.directories = value.directories.map(({path,label})=>({path,label:label?.trim()||""}));
  if (value.directories.some(({path},index)=>value.directories.some((row,other)=>index!==other&&within(path,row.path))))
    throw new Error("invalid_directories");
  if (!Array.isArray(value.excluded) || value.excluded.some(path=>!validPath(path)||
      !value.directories.some(row=>row.path!==path&&within(row.path,path)))) throw new Error("invalid_excluded_paths");
  if (value.excluded.some((path,index)=>value.excluded.some((other,i)=>index!==i&&within(path,other))))
    throw new Error("invalid_excluded_paths");
  return value;
}

const schema = (properties,required=[]) => ({type:"object",properties,required,additionalProperties:false});
const str = maxLength => ({type:"string",minLength:1,maxLength});
const timeoutSeconds = {type:"integer",minimum:1,maximum:600};
const description = {
  exec:"在没有网络、业务目录只读的主机工作区运行完整 Shell。统计和查重只运行一次，把报告写到 /workspace/report-*，追问用相同 workspace 读取。",
  apply:"一次审批批量修改宿主目录。使用 exec 返回的已冻结 planFile，或使用同一动作 --dry-run 为 operations 生成不可变清单。",
};
const types = {
  mkdir:["path","recursive"], move:["from","to","overwrite"], hardlink:["from","to"],
  write:["path","text"], delete:["path","recursive"],
};

export function parseOperations(input) {
  if (!Array.isArray(input)||!input.length||Buffer.byteLength(JSON.stringify(input))>maxPlan)
    throw new Error("invalid_plan");
  for (const item of input) {
    if (!plain(item)||!Object.hasOwn(types,item.op)||Object.keys(item).some(key=>key!=="op"&&!types[item.op].includes(key)))
      throw new Error("invalid_plan");
    for (const key of types[item.op]) {
      if (["from","to","path"].includes(key)&&!validPath(item[key])) throw new Error("invalid_path");
      if (["recursive","overwrite"].includes(key)&&item[key]!==undefined&&typeof item[key]!=="boolean")
        throw new Error("invalid_plan");
      if (key==="text"&&typeof item.text!=="string") throw new Error("invalid_plan");
    }
  }
  return input;
}
function planStats(operations, states) {
  const groups = {};
  const examples = operations.slice(0,4).map(item=>item.path || item.from + " → " + item.to);
  let affectedBytes = 0;
  for (const [index,item] of operations.entries()) {
    groups[item.op] = (groups[item.op]??0)+1;
    affectedBytes += states[index].reduce((sum,entry)=>sum+(entry?.bytes??0),0);
  }
  return {count:operations.length,groups,examples,affectedBytes};
}
const errorCode = error => /^[a-z_]+$/.test(error?.message) ? error.message : "host_operation_failed";
const result = (ok,summary,data) => ({ok,summary,...(data&&{data})});

export function apply(ctx, makeSandbox = sandbox) {
  const current = () => settingsFor({...ctx.config,...ctx.kv.get("settings"),...ctx.kv.get("workspace-settings")});
  let active, activeKey;
  function backend(config) {
    const key=digest(config);
    if (activeKey!==key) {
      active?.close();
      const next=makeSandbox(config,ctx.dataDir);
      next.persistence?.(
        name=>ctx.kv.get("workspace-use")?.[name]??null,
        (name,value)=>{
          const times=ctx.kv.get("workspace-use")??{};
          if (value===null) delete times[name];
          else times[name]=value;
          ctx.kv.set("workspace-use",times);
        },
      );
      active=next;
      activeKey=key;
    }
    return active;
  }
  const housekeeping = setInterval(async ()=>{
    try {
      const config=current();
      const expiration = Date.now()-86_400_000*config.retentionDays;
      const entries = ctx.kv.get("plan-index")??{};
      for (const [reference,stored] of Object.entries(entries)) {
        if(stored>=expiration) continue;
        ctx.kv.delete(reference);
        delete entries[reference];
      }
      ctx.kv.set("plan-index",entries);
      if (config.shellEnabled) await backend(config).sweep(config.retentionDays,AbortSignal.timeout(30_000));
    } catch { /* A disconnected Docker host can be retried at the next interval. */ }
  }, 60*60_000);
  housekeeping.unref();
  ctx.onDispose?.(()=>{clearInterval(housekeeping);active?.close();});

  async function status(config, test, signal) {
    if (!test && !config.shellEnabled) return {ready:false,enabled:false,directories:[]};
    if (config.commandMode === "ssh" && !config.sshTarget) throw new Error("invalid_settings");
    const scope = backend(config);
    if (!test) {
      const state=await scope.status().catch(()=>({ready:false}));
      return {...state,enabled:config.shellEnabled,directories:config.directories};
    }
    const engine=await launch(config,["info","--format","{{.Name}} {{.OperatingSystem}}"],{signal});
    if (!engine.ok) throw new Error("sandbox_unavailable");
    const text=await scope.reports("human:connection-check","connection-check",signal,
      'const fs=require("node:fs");console.log(JSON.stringify(process.argv.slice(1).map(path=>{try{fs.accessSync(path,fs.constants.R_OK);return {path,ready:true}}catch{return {path,ready:false}}})))',
      config.directories.map(row=>row.path));
    const directories=JSON.parse(text);
    return {ready: directories.every(row=>row.ready),enabled:config.shellEnabled,
      host:redact(engine.stdout.trim()),directories};
  }
  function route(method,path,run) {
    ctx.registerRoute({method,path,auth:"admin", async handler(request) {
      try { return {body:await run(request)}; }
      catch(error){return {status:422,body:{error:errorCode(error)}};}
    }});
  }
  route("GET","/settings",()=>current());
  route("PUT","/settings",({body})=>{
    const updated=settingsFor(body);
    ctx.kv.set("workspace-settings",updated);
    if (!updated.shellEnabled) void active?.close(true)?.catch(()=>{});
    return updated;
  });
  route("GET","/status",({signal})=>status(current(),false,signal));
  route("POST","/test",({body,signal})=>status(settingsFor(body),true,signal));
  route("GET","/batch-results/:runId",({params})=>{
    const report=/^run_[a-f0-9-]{36}$/.test(params.runId)&&ctx.kv.get("batch-result:"+params.runId);
    if(!report)throw new Error("batch_report_unavailable");
    return report;
  });

  async function trusted(config, operations, states, timeout, signal) {
    const value=await backend(config).trusted(worker,{
      directories:config.directories.map(row=>row.path),excluded:config.excluded,operations,states,
    },timeout,signal);
    if(!value.ok || value.truncated) throw new Error(states?"batch_result_unavailable":"plan_check_failed");
    const data=JSON.parse(value.stdout);
    if(data.error) throw new Error(data.error);
    return data;
  }
  async function seal(actor, config, workspace, rows, summary, timeout, signal) {
    const operations=parseOperations(rows);
    const {states}=await trusted(config,operations,undefined,timeout,signal);
    const stats=planStats(operations,states);
    const approvalSummary=redact([
      summary || "主机目录批量变更", String(stats.count)+" 项", JSON.stringify(stats.groups),
      "影响体积约 "+stats.affectedBytes+" B", ...stats.examples,
    ].join(" · ")).slice(0,500);
    const record={actor,workspace,config:digest(config),operations,states,stats,approvalSummary,created:Date.now()};
    const reference=digest(record);
    const index=ctx.kv.get("plan-index")??{};
    ctx.kv.set("plan:"+reference,record);
    index["plan:"+reference]=record.created;
    ctx.kv.set("plan-index",index);
    return {planFile:"/workspace/.loom-plans/"+reference+".json",approvalSummary,...stats};
  }

  ctx.registerAction({
    id:"exec",name:"执行工作区 Shell",description:description.exec,risk:"write",timeout_seconds:610,
    input_schema:schema({command:str(32768),workspace:str(80),cwd:str(4096),timeoutSeconds,summary:str(500)},["command"]),
    async handler({actor,input},{signal}) {
      try {
        const config=current();
        if(!config.shellEnabled) return result(false,"shell_disabled");
        if(!input.command.trim()||Buffer.byteLength(input.command)>32768||input.command.includes("\0"))
          throw new Error("invalid_command");
        const runtime=backend(config);
        const data=await runtime.run(actor,input,signal);
        if(data.ok) {
          const planFiles=data.reportFiles.filter(path=>path.startsWith("/workspace/plan-")&&path.endsWith(".json"));
          if(planFiles.length) data.planFiles=[];
          for (const path of planFiles) {
            try {
              const text=await runtime.reports(actor,data.workspace,signal,readPlan,[posix.basename(path)]);
              const plan=JSON.parse(text);
              data.planFiles.push({path,...await seal(actor,config,data.workspace,
                Array.isArray(plan)?plan:plan.operations,plan.summary??input.summary,input.timeoutSeconds??120,signal)});
            } catch (error) { data.planFiles.push({path,error:errorCode(error)}); }
          }
        }
        return result(data.ok,data.ok?"host_command_completed":"host_command_failed",data);
      } catch(error){return result(false,errorCode(error));}
    },
  });
  ctx.registerAction({
    id:"apply",name:"应用已冻结主机变更",description:description.apply,risk:"confirm",supports_dry_run:true,timeout_seconds:610,
    input_schema:{...schema({planFile:str(4096),operations:{type:"array",minItems:1,items:{type:"object",
      properties:{text:{type:"string","x-secret":true}}}},
      workspace:str(80),timeoutSeconds,summary:str(500)}),oneOf:[{required:["planFile"]},{required:["operations"]}]},
    async handler({actor,input,dry_run,run_id},{signal}) {
      try {
        const config=current();
        if(!config.shellEnabled)return result(false,"shell_disabled");
        const workspace=workspaceName(input.workspace);
        const timeout=input.timeoutSeconds??180;
        if(dry_run&&input.operations) return result(true,"host_plan_prepared",await seal(actor,config,workspace,input.operations,input.summary,timeout,signal));
        if(!input.planFile||!planReference.test(input.planFile)) throw new Error("sealed_plan_required");
        const name="plan:"+posix.basename(input.planFile,".json");
        const plan=ctx.kv.get(name);
        if(!plan||plan.actor!==actor||plan.config!==digest(config)||
          (input.workspace!==undefined&&plan.workspace!==workspace)||
          plan.created<Date.now()-config.retentionDays*86_400_000) throw new Error("invalid_plan_reference");
        if (dry_run) return result(true,"host_plan_prepared",plan.stats);
        if (input.summary!==plan.approvalSummary) throw new Error("plan_summary_mismatch");
        if (plan.consumed) throw new Error("plan_already_used");
        ctx.kv.set(name,{...plan,consumed:true});
        const {results}=await trusted(config,plan.operations,plan.states,timeout,signal);
        const counts={total:results.length,applied:results.filter(row=>row.status==="applied").length};
        const bounded=Buffer.byteLength(JSON.stringify(results))>160*1024;
        if(bounded && run_id) {
          const key="batch-result:"+run_id, created=Date.now();
          ctx.kv.set(key,{results,created});
          ctx.kv.set("plan-index",{...ctx.kv.get("plan-index"),[key]:created});
        }
        return result(counts.applied===counts.total,counts.applied===counts.total?"host_batch_applied":"host_batch_partial",
          {...counts,results:bounded?results.slice(0,100):results,truncated:bounded,...(bounded&&run_id&&{report:run_id})});
      } catch(error){return result(false,errorCode(error));}
    },
  });
}
