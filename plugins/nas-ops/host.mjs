import { createHostSsh } from "./ssh.mjs";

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
const failure = error => ({ ok: false, summary: /^[a-z_]+$/.test(error?.message) ? error.message : "nas_operation_failed" });

function configuredAgent(config) {
  if (!config.agent_url || !config.agent_token) return;
  const base = new URL(config.agent_url);
  if (!["http:","https:"].includes(base.protocol) || base.username || base.password || base.hash || base.search)
    throw new Error("invalid_agent_url");
  async function call(path, method, body, signal) {
    const deadline = AbortSignal.timeout(12000);
    const response = await fetch(new URL(base.pathname.replace(/\/$/,"") + "/v1" + path, base), {
      redirect: "error", method, signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { authorization: "Bearer " + config.agent_token, ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(/^[a-z_]+$/.test(result?.error) ? result.error : "agent_request_failed");
    return result;
  }
  return { capabilities: signal => call("/capabilities", "GET", undefined, signal),
    files(method, operation, input, signal) {
      const path = "/files" + (operation ? "/" + operation : "");
      return method === "GET" ? call(path + "?" + new URLSearchParams(input), method, undefined, signal) : call(path, method, input, signal);
    } };
}

export function apply(ctx) {
  const fallback = configuredAgent(ctx.config);
  const agent = () => ctx.getService?.("nas-agent") ?? fallback;
  const host = createHostSsh(ctx.config);
  const request = (method, endpoint, input, signal) => {
    const configured = agent();
    if (!configured) throw new Error("nas_agent_unavailable");
    return configured.files(method, endpoint, input, signal);
  };
  for (const [id,name,risk,method,endpoint,properties,required] of actions) {
    ctx.registerAction({ id, name, risk, description: name + "，仅限已开放的 NAS 目录。",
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
    ["host_read","只读检查 NAS 宿主机","read",30,"hostname、uptime、free、df、ps、ports、temperature、docker ps、docker stats、docker logs <容器> [行数]，或运行管理员登记的只读任务。"],
    ["host_exec","执行宿主机运维任务","write",120,"用 run <名称> 执行管理员登记的常规 SSH 运维任务。"],
    ["host_destructive","执行需确认的宿主机任务","confirm",120,"用 run <名称> 执行管理员登记的破坏性 SSH 运维任务。目录删除可使用 nas-ops.delete。"],
  ]) ctx.registerAction({
    id,name,risk,description,timeout_seconds,input_schema:schema({ command: text(500) },["command"]),
    async handler({ input }, { signal }) {
      try {
        const data = await host.execute(input.command,risk,signal);
        return { ok:data.ok, summary:data.ok ? name : "host_command_failed", data };
      } catch (error) { return failure(error); }
    },
  });
  ctx.registerRoute({ method: "GET", path: "/status", auth: "admin", async handler({ signal }) {
    const configured = agent();
    const [capabilities, result] = await Promise.all([
      configured?.capabilities(signal).catch(() => undefined),
      host.execute("hostname", "read", signal).catch(() => undefined),
    ]);
    return { body: { agent: capabilities ? { version: capabilities.agentVersion, roots: capabilities.fileRoots ?? [], files: capabilities.files === true } : null,
      ssh: { alias: host.alias, ready: result?.ok === true, hostname: result?.ok === true ? result.output.trim().slice(0,128) : null },
      recipes: host.recipes } };
  } });
}
