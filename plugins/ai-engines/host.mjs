import { engineEnvironment, runEngine } from "./runner.mjs";
import { readCodexModels } from "./codex-models.mjs";
import { cliVersion, discoverDsh } from "./dsh-models.mjs";

export async function apply(ctx) {
  const env = engineEnvironment(process.env, ctx.dataDir);
  const versions = new Map();
  const provider = {
    codex: async () => ({ models: await readCodexModels(ctx.dataDir, undefined, env) }),
    dsh: async signal => discoverDsh(ctx.dataDir, env, signal),
  };
  for (const engine of Object.keys(provider)) await cliVersion(engine, ctx.dataDir, env).then(version => versions.set(engine, version));
  for (const [engine, load] of Object.entries(provider)) {
    let cached, pending, lastError, credentialError;
    async function discover(options = {}) {
      if (!options.refresh && cached?.expires > Date.now()) return cached.data;
      if (pending) return pending;
      pending = load(options.signal).then(data => {
        lastError = undefined;
        cached = { data, expires: Date.now() + 15000 };
        return data;
      }, error => { lastError = "engine_models_unavailable"; throw error; }).finally(() => { pending = undefined; });
      return pending;
    }
    ctx.registerEngine({
      id: engine, name: engine === "codex" ? "Codex" : "DSH",
      supportsResume: true, supportsMcp: true,
      capabilities: { workspaceWrite: true, fullAccess: true, streaming: true, images: engine === "codex", customMcp: true },
      secrets: [env.OPENAI_API_KEY, env.DEEPSEEK_API_KEY].filter(Boolean),
      getStatus() {
        return { status: !versions.get(engine) ? "unavailable" : credentialError ? "unconfigured" : lastError ? "error" : "ready",
          statusDetail: credentialError ?? lastError, defaultModel: cached?.data.models.find(model => model.isDefault)?.id };
      },
      async listModels(options) { return (await discover(options)).models; },
      async run(request) {
        let disabled;
        if (engine === "dsh") disabled = (await discover({ signal: request.signal })).disabled;
        const outcome = await runEngine({
          root: ctx.dataDir, workdir: request.workdir, engine, prompt: request.prompt, model: request.model,
          reasoningEffort: request.reasoningEffort, nativeId: request.nativeSessionId, bridge: request.mcpBridge,
          disabled, signal: request.signal, callbacks: request,
          sandbox: request.sandbox, mcpServers: request.mcpServers, attachments: request.attachments,
        });
        if (!outcome.error) credentialError = undefined;
        else if (/(?:credential_required|authentication_required)$/.test(outcome.error)) credentialError = outcome.error;
        return { ok: !outcome.error, text: outcome.text, tools: outcome.tools,
          nativeSessionId: outcome.nativeId, errorCode: outcome.error,
          model: outcome.model ?? request.model ?? cached?.data.models.find(model => model.isDefault)?.id };
      },
    });
  }
  const list = () => ctx.engines.list().map(engine => ({ ...engine, version: versions.get(engine.id) }));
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
}
