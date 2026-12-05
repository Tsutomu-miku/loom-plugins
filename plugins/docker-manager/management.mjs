import { RemoteError } from "./client.mjs";

const encode = encodeURIComponent;
const namePattern = "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$";
const lifecycle = { type: "string", enum: ["start", "stop", "restart"] };
const sinceType = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const tailType = { type: "integer", minimum: 1, maximum: 1000 };
const diagnosticTail = { ...tailType, maximum: 200 };
const nameType = { type: "string", pattern: namePattern };
const routeName = new RegExp(namePattern);
const invalid = code => new RemoteError(code, 422);

export function registerManagement(ctx, { agent, route, preferences, schema, target, containerId, digest }) {
  const targetKeyPattern = new RegExp(target.pattern);
  const idPattern = new RegExp(containerId.pattern);
  const selected = { targetKey: target, containerId };
  function containerPath(input, suffix = "", query = {}) {
    if (typeof input.targetKey !== "string" || input.targetKey.length > target.maxLength || !targetKeyPattern.test(input.targetKey))
      throw invalid("invalid_target");
    const params = new URLSearchParams(query);
    if (input.containerId !== undefined) {
      if (!idPattern.test(input.containerId)) throw invalid("invalid_container_id");
      params.set("containerId", input.containerId);
    }
    return "/containers/" + encode(input.targetKey) + suffix + (params.size ? "?" + params : "");
  }
  function stackPath(stack, operation) {
    if (typeof stack !== "string" || !routeName.test(stack)) throw invalid("invalid_stack");
    return "/stacks/" + encode(stack) + "/" + operation;
  }
  function logPath(input, bounded = false) {
    const params = bounded ? { bounded: "1" } : {};
    for (const [field, spec] of [["tail", bounded ? diagnosticTail : tailType], ["since", sinceType]]) {
      if (input[field] === undefined) continue;
      const num = Number(input[field]);
      if (!Number.isSafeInteger(num) || num < spec.minimum || num > spec.maximum) throw invalid("invalid_" + field);
      params[field] = num;
    }
    if (input.timestamps === true || input.timestamps === "1") params.timestamps = "1";
    if (bounded && input.targetKey === undefined) {
      if (!idPattern.test(input.containerId)) throw invalid("invalid_container_id");
      return "/containers/" + encode(input.containerId) + "/logs?" + new URLSearchParams(params);
    }
    return containerPath(input, "/logs", params);
  }
  const inspect = (input, signal) => agent(containerPath(input, "/inspect"), { signal });
  const logs = (input, signal) => agent(logPath(input), { signal });
  const diagnosticCache = new Map(), diagnosticRequests = new Map();
  async function captureSnapshot({ scope } = {}) {
    const path = scope === "disks" ? "/host/diagnostics?scope=disks" : "/host/diagnostics";
    const cached = diagnosticCache.get(path);
    if (cached?.until > Date.now()) return structuredClone(cached.data);
    if (!diagnosticRequests.has(path)) diagnosticRequests.set(path, agent(path, { timeout: 12000 }).then(data => {
      diagnosticCache.set(path, { data, until: Date.now() + 10_000 });
      return data;
    }).finally(() => diagnosticRequests.delete(path)));
    return structuredClone(await diagnosticRequests.get(path));
  }
  ctx.provideService?.("host-diagnostics", { captureSnapshot });
  route("GET", "/inspect", ({ query }) => inspect({ ...query, targetKey: query?.target ?? query?.targetKey }));
  route("GET", "/logs", ({ query }) => logs({ ...query, targetKey: query?.target ?? query?.targetKey }));
  route("GET", "/stacks/:stack/compose", ({ params }) => agent(stackPath(params.stack, "compose"), { timeout: 22000 }));
  route("GET", "/stacks", async () => {
    const [stacks, rows] = await Promise.all([agent("/stacks"), agent("/inventory")]);
    const prefs = await preferences(rows);
    return stacks.map(stack => ({ ...stack, protected: rows.some(row => row.stack === stack.stack &&
      prefs.protectedTargets.includes(row.targetKey)) }));
  });
  for (const path of ["/stats", "/images", "/volumes", "/networks"]) {
    route("GET", path, () => agent(path === "/stats" ? "/containers/stats" : path, { timeout: 30000 }));
  }
  function action(id, [name, description], risk, inputSchema, run, timeout_seconds) {
    ctx.registerAction({
      id, name, description, risk,
      ...(risk === "confirm" && !["container_lifecycle", "stack_lifecycle"].includes(id) && { confirm_always: true }),
      input_schema: inputSchema, ...(timeout_seconds && { timeout_seconds }),
      async handler({ input }, { signal }) {
        try {
          const data = await run(input, signal);
          return { ok: data?.ok !== false, summary: data?.ok === false ? "stack_partial" : id, data };
        } catch (error) {
          return { ok: false, summary: error instanceof RemoteError ? error.message : "agent_request_failed" };
        }
      },
    });
  }
  action("inspect_container", ["查看容器详情", "读取经过脱敏的容器配置、端口和健康状态。"], "read",
    schema(selected, ["targetKey"]), inspect);
  action("container_logs", ["读取容器日志", "读取经过脱敏的日志和健康检查。"], "read",
    schema({ ...selected, tail: diagnosticTail, since: sinceType, timestamps: { type: "boolean" } }),
    (input, signal) => agent(logPath(input, true), { signal, timeout: 14000 }), 16);
  action("host_diagnostics", ["查询宿主机诊断", "读取脱敏的主机进程、容器异常、磁盘、风扇、RAID 与内核告警摘要。"],
    "read", schema({}), () => captureSnapshot(), 15);
  action("resources_overview", ["查询 Docker 资源", "读取镜像、存储卷、网络和容器资源统计。"], "read",
    schema({}), async (_, signal) => {
      const paths = { images: "/images", volumes: "/volumes", networks: "/networks", stats: "/containers/stats" };
      const entries = await Promise.all(Object.entries(paths).map(async ([key, path]) =>
        [key, await agent(path, { signal, timeout: 30000 })]));
      return Object.fromEntries(entries);
    }, 35);

  async function mutate(path, signal, method = "POST", body) {
    return agent(path, { signal, method, body, timeout: 165000 });
  }
  const policy = async () => ({ protectedTargets: (await preferences()).protectedTargets });
  const confirmations = [
    ["container_lifecycle", ["启停容器", "启动、停止或重启一个 Docker 容器。"],
      schema({ ...selected, operation: lifecycle }, ["targetKey", "operation"]),
      async (input, signal) => mutate(containerPath(input, "/" + input.operation), signal, "POST", await policy())],
    ["remove_container", ["删除已停止容器", "删除一个已停止容器并保留挂载卷。"],
      schema(selected, ["targetKey"]),
      async (input, signal) => mutate(containerPath(input), signal, "DELETE", await policy())],
    ["stack_lifecycle", ["启停 Compose 项目", "启动、停止或重启现有 Compose 项目容器。"],
      schema({ stack: nameType, operation: lifecycle }, ["stack", "operation"]),
      async ({ stack, operation }, signal) => mutate(stackPath(stack, operation), signal, "POST", await policy())],
    ["remove_image", ["删除镜像", "删除一个未使用、未保留作回滚的镜像。"],
      schema({ id: digest }, ["id"]), ({ id }, signal) => mutate("/images/" + encode(id), signal, "DELETE")],
    ["prune_dangling_images", ["清理悬空镜像", "仅清理没有标签且未被引用的悬空镜像。"],
      schema({}), (_, signal) => mutate("/images/prune", signal)],
    ["remove_volume", ["删除存储卷", "删除未被任何容器引用的存储卷。"],
      schema({ name: nameType }, ["name"]), ({ name }, signal) => mutate("/volumes/" + encode(name), signal, "DELETE")],
  ];
  for (const [id, descriptor, input, run] of confirmations) action(id, descriptor, "confirm", input, run, 180);
}
