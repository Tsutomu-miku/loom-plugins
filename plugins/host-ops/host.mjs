import { commandProbe, executeHostCommand, planHostCommand, validBinary, validSshTarget } from "./commands.mjs";
import { cleanAgentUrl, cleanModes, defaults, fileBackend, validDirectories } from "./backends.mjs";

const text = (maxLength = 4096) => ({ type: "string", minLength: 1, maxLength });
const natural = (maximum, minimum = 0) => ({ type: "integer", minimum, maximum });
const bool = { type: "boolean" };
const actions = [
  ["list_dir", "列出目录，用 nextOffset 续查至 null", "read", "GET", "list", { path: text(),
    limit: natural(Number.MAX_SAFE_INTEGER, 1), offset: natural(Number.MAX_SAFE_INTEGER), sort: { enum: ["name","size","mtime"] } }, ["path"]],
  ["stat_path", "读取路径元信息", "read", "GET", "stat", { path: text() }, ["path"]],
  ["search_files", "搜索文件", "read", "GET", "search", {
    path: text(), keyword: text(255), suffix: text(64), minSize: natural(Number.MAX_SAFE_INTEGER),
    kind: { enum: ["file", "dir", "symlink"] }, links: { type: "string", pattern: "^[+-]?\\d{1,15}$" },
    limit: { ...natural(Number.MAX_SAFE_INTEGER, 1), description: "本页期望结果数。默认 50。" },
    offset: { ...natural(Number.MAX_SAFE_INTEGER), description: "续查位置，直接传入上次返回的 nextOffset。" },
  }, ["path"]],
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
const errorCode = error => /^[a-z_]+$/.test(error?.message) ? error.message : "host_operation_failed";
const failure = error => ({ ok: false, summary: errorCode(error) });

const settingsKey = "settings";
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const publicSettings = ({ agent_token, ...value }) => ({...value, hasAgentToken:Boolean(agent_token)});

async function deletePaths(files, stages, roots, signal, name) {
  const paths = stages.map(([, path]) => path);
  const recursive = stages[0][2] === "recursive";
  const targets = [];
  for (const path of paths) {
    try {
      signal.throwIfAborted();
      if (roots.includes(path)) throw Error("file_root_protected");
      if (recursive && paths.some(other => other.startsWith(path + "/"))) throw Error("overlapping_delete_paths");
      const { inode } = await files("GET", "stat", { path }, signal);
      if (typeof inode !== "string" || !/^\d+$/.test(inode)) throw Error("file_stat_unavailable");
      targets.push({ path, recursive, expectedInode: inode });
    } catch (error) {
      return { ...failure(error), data: { path, deletedCount: 0 } };
    }
  }
  if (targets.length === 1) {
    signal.throwIfAborted();
    const data = await files("DELETE", "", targets[0], signal);
    return { ok: true, summary: name, data };
  }
  const results = [];
  for (const [index, target] of targets.entries()) {
    if (signal.aborted) {
      results.push(...targets.slice(index).map(({ path }) => ({ path, status: "skipped" })));
      break;
    }
    try {
      await files("DELETE", "", target, signal);
      results.push({ path: target.path, status: "deleted" });
    } catch (error) {
      results.push({ path: target.path, status: "failed", error: errorCode(error) });
    }
  }
  const deletedCount = results.filter(item => item.status === "deleted").length;
  const ok = deletedCount === targets.length;
  return { ok, summary: ok ? "已删除 " + deletedCount + " 项" : deletedCount ? "file_delete_partial" : "file_delete_failed",
    data: { deletedCount, results } };
}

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
  function request(method,endpoint,input,signal) {
    return fileBackend(ctx,settings()).files(method,endpoint,input,signal);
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
    const description = id === "search_files"
      ? "搜索已开放目录。保持筛选条件不变，用返回的 nextOffset 作为下一次的 offset，直到 nextOffset 为 null。空页也可能需要续查。"
      : name + "，仅限已开放目录。";
    ctx.registerAction({ id, name, risk, description,
      timeout_seconds: id === "delete" || id === "disk_usage" ? 120 : 30, input_schema: schema(properties, required),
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
    ["host_read","只读检查主机","read",30,"检查主机与开放目录，例如 ls -la /path | head -n 5、du -sh /path、ps、dmesg、cat /etc/os-release 和 docker logs。"],
    ["host_exec","执行主机运维任务","write",120,"创建开放目录内的目录（mkdir [-p] /path）、执行 sync 或管理已配置的服务。写文件请用 write_text。"],
    ["host_destructive","执行需确认的主机任务","confirm",120,"用 rm [-r] -- 后接开放目录内的一至多个绝对路径批量删除，或对已配置服务执行 systemctl stop/disable。"],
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
          return await deletePaths(fileBackend(ctx,config).files,stages,config.directories.map(row=>row.path),runSignal,name);
        }
        if(op==="@mkdir"){
          const data=await request("POST","mkdir",{path,recursive:Boolean(recursive)},runSignal);
          return {ok:true,summary:name,data};
        }
        if(op==="@disk_usage"){
          if(stages.length!==1)throw new Error("host_command_unsupported");
          const data=await request("GET","du",{path},runSignal);
          return {ok:true,summary:name,data};
        }
        if(op==="@df"){
          await request("GET","stat",{path},runSignal);
          const data=await executeHostCommand([["df","-h",path],...stages.slice(1)],config,runSignal);
          return {ok:data.ok,summary:data.ok?name:"host_command_failed",data};
        }
        if(op==="@find"){
          const [, , kind, links]=stages[0];
          const result=await request("GET","search",{path,limit:Number.MAX_SAFE_INTEGER,
            ...(kind&&{kind}),...(links&&{links})},runSignal);
          const text=result.items.map(item=>item.path.replace(/[\r\n]/g," ")).join("\n");
          const data=await executeHostCommand(stages.slice(1),config,runSignal,text&&text+"\n");
          return {ok:data.ok,summary:data.ok?name:"host_command_failed",
            data:{...data,truncated:Boolean(data.truncated||result.truncated),nextOffset:result.nextOffset}};
        }
        if(op==="@list_dir" || op==="@disk_summary"){
          const target=path ?? config.directories[0]?.path;
          if (!target) throw new Error("file_root_unavailable");
          let lines, truncated, nextOffset;
          if(op==="@list_dir"){
            const result=await request("GET","list",{path:target,limit:Number.MAX_SAFE_INTEGER},runSignal);
            const includeHidden=stages[0][3]==="all";
            lines=result.items.filter(item=>includeHidden||!item.name.startsWith(".")).map(item=>recursive==="long" ?
              [item.kind,item.mode,item.nlink,item.size,item.mtime,item.name].join("\t") : item.name);
            truncated=result.truncated||result.nextOffset!==null&&result.nextOffset!==undefined;
            nextOffset=result.nextOffset;
          } else {
            const result=await request("GET","du",{path:target,limit:200},runSignal);
            const bytes=result.totalBytes;
            if (!Number.isFinite(bytes)) throw Error("disk_total_unavailable");
            const units=["B","KiB","MiB","GiB","TiB"];
            const unit=Math.min(units.length-1,Math.floor(Math.log(Math.max(1,bytes))/Math.log(1024)));
            lines=[(bytes/1024**unit).toFixed(unit ? 1 : 0)+" "+units[unit]+"\t"+target];
            truncated=result.truncated;
          }
          const listing=lines.map(line=>line.replace(/[\r\n]/g," ")).join("\n");
          const data=await executeHostCommand(stages.slice(1),config,runSignal,listing&&listing+"\n");
          return {ok:data.ok,summary:data.ok?name:"host_command_failed",
            data:{...data,truncated:Boolean(data.truncated||truncated),...(nextOffset !== undefined && {nextOffset})}};
        }
        const data=await executeHostCommand(stages,config,runSignal);
        return { ok:data.ok, summary:data.ok ? name : "host_command_failed", data };
      } catch (error) { return failure(error); }
    },
  });
}
