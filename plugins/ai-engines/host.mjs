import { engineEnvironment, runEngine } from "./runner.mjs";
import { readCodexModels } from "./codex-models.mjs";
import { discoverDsh } from "./dsh-models.mjs";
import { createToolchain, tools } from "./toolchain.mjs";

export async function apply(ctx) {
  const env = engineEnvironment(process.env, ctx.dataDir);
  const toolchain = createToolchain(ctx);
  await toolchain.initialize();
  ctx.onActivate(toolchain.activate);
  ctx.onDispose(toolchain.close);
  const version = toolchain.version;
  const provider = {
    codex: async (_, binary) => ({ models: await readCodexModels(ctx.dataDir, undefined, env, binary) }),
    dsh: async (signal, binary) => discoverDsh(ctx.dataDir, env, signal, binary),
  };
  for (const [engine, load] of Object.entries(provider)) {
    let cached, pending, lastError, credentialError;
    async function discover(options = {}) {
      const { command, fingerprint } = toolchain.locate(engine);
      const binary = command ?? engine;
      if (!options.refresh && cached?.binary === binary && cached.fingerprint === fingerprint && cached.expires > Date.now()) return cached.data;
      if (pending?.binary === binary && pending.fingerprint === fingerprint) return pending.task;
      const task = load(options.signal, binary).then(data => {
        lastError = undefined;
        if (pending?.task === task) cached = { data, binary, fingerprint, expires: Date.now() + 15000 };
        return data;
      }, error => { lastError = "engine_models_unavailable"; throw error; }).finally(() => {
        if (pending?.task === task) pending = undefined;
      });
      pending = { task, binary, fingerprint };
      return task;
    }
    ctx.registerEngine({
      id: engine, name: engine === "codex" ? "Codex" : "DSH",
      supportsResume: true, supportsMcp: true,
      capabilities: { workspaceWrite: true, fullAccess: true, streaming: true, images: engine === "codex", customMcp: true },
      secrets: [env.OPENAI_API_KEY, env.DEEPSEEK_API_KEY].filter(Boolean),
      getStatus() {
        return { status: !version(engine) ? "unavailable" : credentialError ? "unconfigured" : lastError ? "error" : "ready",
          statusDetail: credentialError ?? lastError, defaultModel: cached?.data.models.find(model => model.isDefault)?.id };
      },
      async listModels(options) { return (await discover(options)).models; },
      async run(request) {
        const binary = toolchain.resolve(engine);
        let disabled;
        if (engine === "dsh") disabled = (await discover({ signal: request.signal, binary })).disabled;
        const outcome = await runEngine({
          root: ctx.dataDir, workdir: request.workdir, engine, binary, prompt: request.prompt, model: request.model,
          reasoningEffort: request.reasoningEffort, nativeId: request.nativeSessionId, bridge: request.mcpBridge,
          disabled, signal: request.signal, callbacks: request,
          sandbox: request.sandbox, webSearch: request.webSearch, mcpServers: request.mcpServers, attachments: request.attachments,
        });
        if (!outcome.error) credentialError = undefined;
        else if (/(?:credential_required|authentication_required)$/.test(outcome.error)) credentialError = outcome.error;
        return { ok: !outcome.error, text: outcome.text, tools: outcome.tools,
          nativeSessionId: outcome.nativeId, errorCode: outcome.error,
          model: outcome.model ?? request.model ?? cached?.data.models.find(model => model.isDefault)?.id };
      },
    });
  }
  const list = () => ctx.engines.list().map(engine => ({ ...engine, version: version(engine.id) }));
  const schema = { type: "string", pattern: "^[a-z][a-z0-9._-]{1,31}$" };
  ctx.registerAction({ id: "list", name: "列出 AI 引擎", description: "列出已注册引擎及其状态。", risk: "read",
    input_schema: { type: "object", additionalProperties: false }, handler: () => ({ ok: true, summary: "engines", data: { engines: list() } }),
  });
  ctx.registerAction({ id: "list_models", name: "列出引擎模型", description: "查询引擎本机配置可用的模型。", risk: "read",
    input_schema: { type: "object", additionalProperties: false, required: ["engine"], properties: { engine: schema, refresh: { type: "boolean" } } },
    async handler({ input }, { signal }) {
      return { ok: true, summary: "engine_models", data: { models: await ctx.engines.listModels(input.engine, { refresh: input.refresh, signal }) } };
    },
  });
  ctx.registerRoute({ method: "GET", path: "/engines", handler: () => ({ body: { engines: list() } }) });
  ctx.registerRoute({ method: "GET", path: "/engines/:id/models", async handler({ params, query, signal }) {
    try { return { body: { models: await ctx.engines.listModels(params.id, { refresh: query?.refresh === "true", signal }) } }; }
    catch { return { status: 502, body: { error: "engine_models_unavailable" } }; }
  } });
  const route = (method, path, handle) => ctx.registerRoute({ method, path, auth: "admin", async handler(request) {
    try { return { body: await handle(request) }; }
    catch (error) { return { status: error.statusCode ?? 503, body: { error: error.statusCode ? error.message : "toolchain_unavailable" } }; }
  } });
  route("GET", "/toolchain", async () => ({ tools: await toolchain.rows() }));
  route("POST", "/toolchain/check", async () => ({ tools: await toolchain.check() }));
  const inputSchema = { type: "object", additionalProperties: false, required: ["tool", "version"], properties: {
    tool: { type: "string", enum: Object.keys(tools) }, version: { type: "string", minLength: 5, maxLength: 80 },
  } };
  for (const [operation, name] of [["upgrade", "升级 AI 工具"], ["rollback", "回滚 AI 工具"]]) {
    route("POST", "/toolchain/:id/" + operation, ({ params, body }) => {
      if (body?.confirmed !== true) throw Object.assign(new Error("toolchain_confirmation_required"), { statusCode: 409 });
      return ctx.actions.invoke({ fqn: "ai-engines.toolchain_" + operation, node_id: "local",
        input: { tool: params.id, version: body.version }, allowWrite: true });
    });
    ctx.registerAction({ id: "toolchain_" + operation, name, description: "Change the default CLI installation and verify its active version.",
      risk: "confirm", confirm_always: true, concurrency_key: "ai-engines:toolchain", timeout_seconds: 1020, input_schema: inputSchema, async handler({ input }) {
        try { return { ok: true, summary: "toolchain_" + operation, data: await toolchain[operation](input.tool, input.version) }; }
        catch (error) { return { ok: false, summary: error.statusCode ? error.message : "toolchain_unavailable" }; }
      } });
  }
  ctx.registerAction({ id: "toolchain_check", name: "检查 AI 工具版本", description: "Compare local and vendor versions.",
    risk: "read", timeout_seconds: 180, input_schema: { type: "object", additionalProperties: false },
    async handler() { return { ok: true, summary: "toolchain_versions", data: { tools: await toolchain.check() } }; },
  });
}
