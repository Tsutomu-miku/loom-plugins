import { commandProbe, executeHostCommand, planHostCommand, validBinary, validSshTarget } from "./commands.mjs";
import { cleanAgentUrl, cleanModes, defaults, fileBackend, validDirectories } from "./backends.mjs";

const text = (maxLength = 4096) => ({ type: "string", minLength: 1, maxLength });
const natural = (maximum, minimum = 0) => ({ type: "integer", minimum, maximum });
const bool = { type: "boolean" };
const actions = [
  ["list_dir", "列出目录", "read", "GET", "list", { path: text(), limit: natural(500, 1), offset: natural(20000), sort: { enum: ["name","size","mtime"] } }, ["path"]],
  ["stat_path", "读取路径元信息", "read", "GET", "stat", { path: text() }, ["path"]],
  ["search_files", "搜索文件", "read", "GET", "search", { path: text(), keyword: text(255), suffix: text(64), minSize: natural(Number.MAX_SAFE_INTEGER), limit: natural(200, 1) }, ["path"]],
  ["disk_usage", "按子目录检查磁盘用量", "read", "GET", "du", { path: text(), limit: natural(200, 1) }, ["path"]],
  ["read_text", "读取 UTF-8 文本片段", "read", "GET", "read", { path: text(), offset: natural(Number.MAX_SAFE_INTEGER), limit: natural(262144, 4) }, ["path"]],
  ["mkdir", "创建目录", "write", "POST", "mkdir", { path: text(), recursive: bool }, ["path"]],
  ["move", "移动或重命名路径", "write", "POST", "move", { from: text(), to: text() }, ["from","to"]],
  ["move_overwrite", "覆盖目标并移动路径", "confirm", "POST", "move", { from: text(), to: text() }, ["from","to"]],
  ["hardlink", "创建文件硬链接", "write", "POST", "hardlink", { from: text(), to: text() }, ["from","to"]],
  ["write_text", "原子保存 UTF-8 文本", "write", "POST", "write", { path: text(), text: { type: "string", maxLength: 262144 } }, ["path","text"]],
  ["delete", "直接删除路径", "confirm", "DELETE", "", { path: text(), recursive: bool, expectedInode: { type: "string", pattern: "^\\d{1,30}$" } }, ["path"]],
];
const schema = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });
const failure = error => ({ ok: false, summary: /^[a-z_]+$/.test(error?.message) ? error.message : "host_operation_failed" });

const settingsKey = "settings";
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const publicSettings = ({ agent_token, ...value }) => ({...value, hasAgentToken:Boolean(agent_token)});
const errorCode = error => failure(error).summary;

function checked(body, prior) {
  if(!plain(body))throw new Error("invalid_settings");
  const allowed = ["fileMode","commandMode","sshTarget","docker_bin","directories","agent_url","agent_token","services"];
  if(Object.keys(body).some(key=>!allowed.includes(key)))throw new Error("invalid_settings");
  const result = Object.fromEntries(allowed.map(key=>[key,Object.hasOwn(body,key)?body[key]:prior[key]]));
  cleanModes(result);
  result.directories=validDirectories(result.directories);
  if(result.sshTarget!==""&&!validSshTarget(result.sshTarget))throw new Error("invalid_ssh_target");
  if(result.docker_bin!==""&&!validBinary(result.docker_bin))throw new Error("invalid_docker_binary");
  if(!Array.isArray(result.services) || result.services.length>32 ||
      result.services.some(name=>typeof name!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,100}$/.test(name)))
    throw new Error("invalid_services");
  result.services=[...new Set(result.services)];
  result.agent_url=cleanAgentUrl(result.agent_url);
  if(typeof result.agent_token!=="string"||result.agent_token.length>512||/[\s]/.test(result.agent_token))
    throw new Error("invalid_agent_token");
  return result;
}

export function apply(ctx) {
  const settings = () => defaults({ ...ctx.config, ...ctx.kv.get(settingsKey) });
  let mutating=false;
  async function request(method,endpoint,input,signal) {
    if(method==="GET")return fileBackend(ctx,settings()).files(method,endpoint,input,signal);
    if(mutating)throw new Error("file_operation_in_progress");
    mutating=true;
    try {return await fileBackend(ctx,settings()).files(method,endpoint,input,signal);}
    finally {mutating=false;}
  }
  async function status(config,signal) {
    const deadline=AbortSignal.timeout(10000);
    const testSignal=signal?AbortSignal.any([signal,deadline]):deadline;
    const [files,commands]=await Promise.all([
      fileBackend(ctx,config).test(testSignal).catch(()=>({available:false,directories:[]})),
      commandProbe(config,testSignal).catch(()=>({ready:false})),
    ]);
    return {files,commands};
  }
  function route(method,path,handle) {
    ctx.registerRoute({method,path,auth:"admin",async handler(request){
      try {return {body:await handle(request)};}
      catch(error){return {status:422,body:{error:errorCode(error)}};}
    }});
  }
  route("GET","/settings",()=>publicSettings(settings()));
  route("PUT","/settings",({body})=>{
    const next=checked(body,settings());
    ctx.kv.set(settingsKey,next);
    return publicSettings(next);
  });
  route("GET","/status",({signal})=>status(settings(),signal));
  route("POST","/test",({body,signal})=>status(checked(body,settings()),signal));
  for (const [id,name,risk,method,endpoint,properties,required] of actions) {
    ctx.registerAction({ id, name, risk, description: name + "，仅限已开放目录。",
      timeout_seconds: 30, input_schema: schema(properties, required),
      async handler({ input }, { signal }) {
        try {
          if (id === "move_overwrite") input = { ...input, overwrite: true };
          let before;
          if (id === "delete") {
            before = await request("GET", "stat", { path: input.path }, signal);
            input = { expectedInode: before.inode, ...input };
          }
          const data = await request(method, endpoint, input, signal);
          return { ok: true, summary: before ? "已删除 " + before.path + " · " + before.kind + " · " + before.size + " bytes" : name, data };
        } catch (error) { return failure(error); }
      },
    });
  }
  for (const [id,name,risk,timeout_seconds,description] of [
    ["host_read","只读检查主机","read",30,"执行受控只读命令，例如 ps | head -n 5、uname -sr、temperature、docker ps 和 docker logs。"],
    ["host_exec","执行主机运维任务","write",120,"执行 uname、sync 或对已配置的服务执行 systemctl start/restart/reload。支持 local 和 SSH。"],
    ["host_destructive","执行需确认的主机任务","confirm",120,"删除开放目录内的文件，或对已配置服务执行 systemctl stop/disable。"],
  ]) ctx.registerAction({
    id,name,risk,description,timeout_seconds,input_schema:schema({ command: text(1200) },["command"]),
    async handler({ input }, { signal }) {
      try {
        const config=settings();
        const stages=planHostCommand(input.command,risk,config);
        const deadline=AbortSignal.timeout(risk==="read"?28000:115000);
        const runSignal=signal?AbortSignal.any([signal,deadline]):deadline;
        const [op,path,recursive]=stages[0];
        if(op==="@delete"){
          const data=await request("DELETE","",{path,recursive:Boolean(recursive)},runSignal);
          return {ok:true,summary:name,data};
        }
        if(op==="@disk_usage"){
          if(stages.length!==1)throw new Error("host_command_unsupported");
          const data=await request("GET","du",{path},runSignal);
          return {ok:true,summary:name,data};
        }
        const data=await executeHostCommand(stages,config,runSignal);
        return { ok:data.ok, summary:data.ok ? name : "host_command_failed", data };
      } catch (error) { return failure(error); }
    },
  });
}
