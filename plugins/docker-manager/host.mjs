import { setTimeout as delay } from "node:timers/promises";
import { proxyAddress, RemoteError } from "./client.mjs";
import { createConnection } from "./connection.mjs";
import { registerManagement } from "./management.mjs";

const targetPattern =
  "^(?:compose:[a-zA-Z0-9][a-zA-Z0-9_.-]*:[a-zA-Z0-9][a-zA-Z0-9_.-]*|standalone:[a-zA-Z0-9][a-zA-Z0-9_.-]*)$";
const target = { type: "string", pattern: targetPattern, maxLength: 530 };
const digest = { type: "string", pattern: "^sha256:[a-f0-9]{64}$" };
const containerId = { type: "string", pattern: "^[a-f0-9]{64}$" };
const terminal = new Set(["updated", "starting", "check_logs", "failed"]);
const settingsDefault = {
  useProxy: true,
  proxyUrl: "",
  pullTimeoutSec: 420,
  protectedTargets: [],
};
const schema = (properties, required = []) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const updateInput = {
  targetKey: target,
  expectedCurrentImageId: digest,
  expectedContainerId: containerId,
  targetImageId: digest,
};
const keyPattern = new RegExp(targetPattern);

function cleanSettings(value) {
  const { useProxy, proxyUrl, pullTimeoutSec, protectedTargets } = value ?? {};
  if (
    typeof useProxy !== "boolean" ||
    typeof proxyUrl !== "string" ||
    proxyUrl.length > 300 ||
    !Number.isInteger(pullTimeoutSec) ||
    pullTimeoutSec < 1 ||
    pullTimeoutSec > 1800 ||
    !Array.isArray(protectedTargets) ||
    protectedTargets.length > 10000 ||
    protectedTargets.some(
      (key) =>
        typeof key !== "string" || key.length > 530 || !keyPattern.test(key),
    )
  )
    throw new RemoteError("invalid_settings", 422);
  if (proxyUrl) proxyAddress(proxyUrl);
  return {
    useProxy,
    proxyUrl,
    pullTimeoutSec,
    protectedTargets: [...new Set(protectedTargets)].sort(),
  };
}

export function apply(ctx) {
  const connection = createConnection(ctx);
  const { agent } = connection;
  const fileRoutes = {
    GET: new Set(["list", "stat", "search", "du", "read"]),
    POST: new Set(["mkdir", "move", "hardlink", "write"]),
    DELETE: new Set([""]),
  };
  const access = {
    capabilities: signal => agent("/capabilities", { signal }),
    files: (method, operation, input, signal) => {
      if (!Object.hasOwn(fileRoutes, method) || !fileRoutes[method].has(operation)) throw new RemoteError("unsupported_file_operation", 422);
      const path = "/files" + (operation ? "/" + operation : "");
      const timeout = 115000;
      return method === "GET" ? agent(path + "?" + new URLSearchParams(input), { signal, timeout })
        : agent(path, { method, body: input, signal, timeout });
    },
  };
  ctx.provideService?.("host-agent", access);
  ctx.provideService?.("nas-agent", access);
  async function preferences(rows, capabilities, persist = true) {
    const saved = ctx.kv.get("settings");
    if (saved) return saved;
    capabilities ??= await agent("/capabilities");
    rows ??= await agent("/inventory");
    const raced = ctx.kv.get("settings");
    if (raced) return raced;
    const legacy = ctx.kv.get("global_settings");
    const profiles = ctx.kv.get("service_profiles");
    const protectedTargets = rows
      .filter((row) => {
        const aliases = [row.containerName, row.service].filter(Boolean);
        const existing =
          row.stack && row.service && row.stack + "/" + row.service;
        return (
          (capabilities.defaultProtectedPatterns ?? []).some((pattern) =>
            aliases.some((alias) =>
              alias.toLowerCase().includes(pattern.toLowerCase()),
            ),
          ) ||
          profiles?.[existing]?.protected ||
          (legacy?.protectedRules ?? []).some((rule) =>
            [...aliases, row.stack, row.stack + "/*", existing].includes(rule),
          )
        );
      })
      .map((row) => row.targetKey);
    const next = { ...settingsDefault, protectedTargets };
    if (legacy?.pullMode === "proxy") {
      next.pullTimeoutSec = Math.max(
        1,
        Math.floor((legacy.pullTimeoutMs ?? 420000) / 1000),
      );
    }
    if (persist) {
      ctx.kv.set("settings", next);
      ctx.kv.delete("global_settings");
      ctx.kv.delete("service_profiles");
    }
    return next;
  }
  const network = (prefs, input) => ({
    useProxy: input.useProxy ?? prefs.useProxy,
    proxyUrl: prefs.proxyUrl,
    pullTimeoutMs: prefs.pullTimeoutSec * 1000,
  });
  const decorate = (row, settings) => ({
    ...row,
    protected: settings.protectedTargets.includes(row.targetKey),
  });
  function route(method, path, handler) {
    ctx.registerRoute({
      method,
      path,
      auth: "admin",
      handler: async (request) => {
        try {
          return { body: await handler(request) };
        } catch (error) {
          return {
            status: error.status ?? 422,
            body: { error: error.code ?? "agent_request_failed" },
          };
        }
      },
    });
  }
  route("GET", "/connection", ({ signal }) => connection.describe(signal));
  route("PUT", "/connection", ({ body, signal }) => connection.save(body, signal));
  route("GET", "/inventory", async () => {
    const rows = await agent("/inventory");
    const prefs = await preferences(rows);
    return rows.map((row) => decorate(row, prefs));
  });
  async function inventory(signal) {
    const rows = await agent("/inventory", { signal });
    const settings = await preferences(rows, undefined, false);
    const containers = rows.map(({ targetKey, containerName, stack, service, state, healthStatus, image, selfLocked }) => ({
      targetKey, containerName, stack, service, state, health: healthStatus ?? null, image,
      protected: Boolean(selfLocked) || settings.protectedTargets.includes(targetKey),
    }));
    const unhealthy = containers.filter(row => row.state !== "running" || row.health === "unhealthy");
    return { total: containers.length, running: containers.filter(row => row.state === "running").length,
      unhealthy: unhealthy.length, protected: containers.filter(row => row.protected).length, containers };
  }
  ctx.registerAction({
    id: "inventory", name: "查询 Docker 容器状态", description: "读取 Docker 容器运行、健康与保护状态。",
    risk: "read", input_schema: schema({}),
    async handler(_invocation, { signal }) {
      return { ok: true, summary: "docker_inventory", data: await inventory(signal) };
    },
  });
  let cached;
  ctx.registerSummary?.({
    id: "docker-containers", order: 10,
    async collect({ locale, signal }) {
      if (!cached || Date.now() - cached.at >= 15000) cached = { data: await inventory(signal), at: Date.now() };
      const { data, at } = cached;
      const en = locale === "en";
      return {
        title: en ? "Docker" : "Docker 管理", route: "/p/docker",
        status: data.unhealthy ? "warn" : "ok", updatedAt: new Date(at).toISOString(),
        metrics: (en ? ["Total", "Running", "Attention", "Protected"] : ["总数", "运行中", "异常或停止", "已保护"])
          .map((label, index) => ({ label, value: String([data.total, data.running, data.unhealthy, data.protected][index]) })),
        items: data.containers.filter(row => row.state !== "running" || row.health === "unhealthy").slice(0, 3)
          .map(row => ({ label: row.containerName, detail: row.health === "unhealthy" ? (en ? "Unhealthy" : "健康检查失败") : row.state, tone: "warn" })),
      };
    },
  });
  route("GET", "/settings", async () => {
    const capabilities = await agent("/capabilities");
    return { ...(await preferences(undefined, capabilities)), capabilities };
  });
  route("PUT", "/settings", async ({ body }) => {
    const prefs = await preferences();
    const next = cleanSettings({
      ...prefs,
      ...body,
      protectedTargets: prefs.protectedTargets,
    });
    ctx.kv.set("settings", next);
    return next;
  });
  route("PUT", "/protection", async ({ body }) => {
    const rows = await agent("/inventory");
    const prefs = await preferences(rows);
    if (typeof body?.protected !== "boolean")
      throw new RemoteError("invalid_settings", 422);
    const keys = new Set(prefs.protectedTargets);
    const selected =
      body.targetKey === undefined
        ? rows
        : rows.filter((row) => row.targetKey === body.targetKey);
    if (!selected.length) throw new RemoteError("container_not_found", 404);
    if (body.targetKey && selected.some((row) => row.selfLocked))
      throw new RemoteError("host_self_lock", 403);
    for (const row of selected.filter((item) => !item.selfLocked)) {
      if (body.protected) keys.add(row.targetKey);
      else keys.delete(row.targetKey);
    }
    const next = cleanSettings({ ...prefs, protectedTargets: [...keys] });
    ctx.kv.set("settings", next);
    return next;
  });
  registerManagement(ctx, { agent, route, preferences, schema, target, containerId, digest });
  route("GET", "/jobs/:id", ({ params }) =>
    agent("/updates/" + encodeURIComponent(params.id)),
  );

  ctx.registerAction({
    id: "check_updates",
    name: "检查镜像更新",
    description: "通过 Registry 检查 Compose 和独立容器的镜像。",
    risk: "read",
    timeout_seconds: 900,
    input_schema: schema({ targetKey: target, useProxy: { type: "boolean" } }),
    handler: async ({ input }, { signal, log }) => {
      try {
        const inventory = await agent("/inventory", { signal });
        const prefs = await preferences(inventory);
        const rows = inventory.filter(
          (row) => !input.targetKey || input.targetKey === row.targetKey,
        );
        const checkable = rows.filter((row) => !row.selfLocked);
        const results = [];
        for (let offset = 0; offset < checkable.length; offset += 56) {
          results.push(
            ...(await agent("/registry/check", {
              signal,
              timeout: 165000,
              body: {
                ...network(prefs, input),
                items: checkable
                  .slice(offset, offset + 56)
                  .map(({ targetKey }) => ({ targetKey })),
              },
            })),
          );
        }
        const byKey = new Map(results.map((row) => [row.targetKey, row]));
        const items = rows.map((row) =>
          decorate({ ...row, ...byKey.get(row.targetKey) }, prefs),
        );
        log("Checked " + checkable.length + " images");
        return { ok: true, summary: "checked", data: { items } };
      } catch (error) {
        return { ok: false, summary: error.message };
      }
    },
  });

  for (const [id, title, description, update] of [
    [
      "apply_update",
      "应用镜像更新",
      "更新 Compose 或独立容器，并保留旧镜像。",
      true,
    ],
    ["rollback_previous", "切回旧版", "手动恢复之前的镜像或旧容器。", false],
  ]) {
    ctx.registerAction({
      id,
      name: title,
      description,
      risk: "confirm",
      confirm_always: true,
      timeout_seconds: 3600,
      input_schema: update
        ? {
            oneOf: [
              schema(updateInput, ["targetKey"]),
              schema(
                {
                  items: {
                    type: "array",
                    minItems: 1,
                    maxItems: 50,
                    items: schema(updateInput, ["targetKey"]),
                  },
                },
                ["items"],
              ),
            ],
          }
        : schema({ targetKey: target }, ["targetKey"]),
      handler: async ({ run_id, input }, { signal, log }) => {
        async function execute(item, runId) {
          try {
            const rows = await agent("/inventory", { signal });
            const row = rows.find(
              ({ targetKey }) => targetKey === item.targetKey,
            );
            if (!row) throw new RemoteError("container_not_found", 404);
            const prefs = await preferences(rows);
            if (row.selfLocked) throw new RemoteError("host_self_lock", 403);
            if (prefs.protectedTargets.includes(row.targetKey))
              throw new RemoteError("service_protected", 403);
            let job = await agent(update ? "/updates" : "/rollback", {
              body: { ...item, ...(update && network(prefs, {})), runId },
              signal,
            });
            let previous;
            while (!terminal.has(job.phase)) {
              if (job.phase !== previous) log(job.phase);
              previous = job.phase;
              await delay(500, null, { signal });
              job = await agent("/updates/" + encodeURIComponent(runId), {
                signal,
              });
            }
            return job;
          } catch (error) {
            return {
              targetKey: item.targetKey,
              phase: "failed",
              error: error.message,
            };
          }
        }
        const results = [];
        const items = input.items ?? [input];
        for (const [index, item] of items.entries()) {
          if (signal.aborted) break;
          const result = await execute(
            item,
            input.items ? run_id + "-" + index.toString(16) : run_id,
          );
          log(result.error ?? result.phase, result.error ? "stderr" : "stdout");
          results.push(result);
        }
        const failures = results.filter(
          ({ phase }) => phase === "failed" || phase === "check_logs",
        );
        const single = results[0];
        return {
          ok: results.length === items.length && failures.length === 0,
          summary: input.items
            ? failures.length
              ? "batch_has_errors"
              : "batch_complete"
            : (single?.error ?? single?.phase ?? "cancelled"),
          data: input.items ? { items: results } : single,
        };
      },
    });
  }
}
