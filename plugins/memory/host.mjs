import { openMemory } from "./store.mjs";

const text = maxLength => ({ type: "string", maxLength });
const number = (maximum, minimum = 1) => ({ type: "integer", minimum, maximum });
const tags = { type: "array", maxItems: 16, items: text(40) };
const write = {
  content: { ...text(4000), minLength: 1 }, target: { enum: ["daily", "memory", "user"] },
  kind: { enum: ["daily", "fact"] }, title: text(100), tags, source: text(80), dedupKey: text(200),
};

export function apply(ctx) {
  let store;
  const memory = () => store ??= openMemory(ctx.dataDir);
  const service = {
    readCore: () => memory().readCore(),
    search: (query, options) => memory().search(query, options),
    remember: input => memory().remember(input),
    recentDaily: (days, limit) => memory().recentDaily(days, limit),
    ingest: (source, items, options) => memory().ingest(source, items, options),
    listSources: () => memory().listSources(),
    purgeSource: source => memory().purgeSource(source),
  };
  ctx.provideService("memory", service);
  ctx.onDispose(() => store?.close());

  const actions = [
    ["read_core", "读取核心记忆", "read", { maxChars: number(150000) }, [], async ({ maxChars }) => {
      const data = await service.readCore();
      return { ...data, user: data.user.slice(0, maxChars ?? 24000), memory: data.memory.slice(0, maxChars ?? 24000) };
    }],
    ["search", "检索长期记忆", "read", { query: text(280), source: text(80), tags, limit: number(30) },
      ["query"], async input => ({ items: await service.search(input.query, input) })],
    ["remember", "写入记忆", "write", write, ["content"], service.remember],
    ["list_daily", "读取情景日志", "read", { days: number(366), limit: number(250) },
      [], async input => ({ items: await service.recentDaily(input.days, input.limit) })],
    ["forget", "删除记忆条目", "write", { id: { ...text(80), minLength: 1 } },
      ["id"], ({ id }) => memory().forget(id)],
  ];
  for (const [id, name, risk, properties, required, run] of actions) {
    ctx.registerAction({ id, name, description: name, risk, timeout_seconds: 15,
      input_schema: { type: "object", additionalProperties: false, properties, required },
      async handler({ input }) { return { ok: true, summary: name, data: await run(input) }; },
    });
  }

  const routes = [
    ["GET", "/core", () => service.readCore()],
    ["PUT", "/core", ({ body }) => memory().saveCore(body?.target, body?.content)],
    ["GET", "/daily", async ({ query }) => ({ items: await service.recentDaily(query.days, query.limit) })],
    ["POST", "/entries", ({ body }) => service.remember(body ?? {})],
    ["DELETE", "/entries/:id", ({ params }) => memory().forget(params.id)],
    ["GET", "/sources", async () => ({ sources: await service.listSources() })],
    ["GET", "/sources/:sourceId", async ({ params, query }) => ({ items: await memory().browseSource(params.sourceId, query.limit) })],
    ["DELETE", "/sources/:sourceId", ({ params }) => service.purgeSource(params.sourceId)],
    ["GET", "/search", async ({ query }) => ({
      items: await service.search(query.q, { source: query.source, tags: String(query.tags ?? "").split(",").map(tag => tag.trim()).filter(Boolean) }),
    })],
  ];
  for (const [method, path, run] of routes) ctx.registerRoute({
    method, path, maxBodyBytes: method === "PUT" ? 3 * 1024 * 1024 : undefined,
    async handler(request) {
      try { return { body: await run(request) }; }
      catch (error) {
        const key = String(error?.message ?? "");
        if (/^(invalid_memory_|empty_memory$|memory_document_too_large$)/.test(key)) return { status: 422, body: { error: key } };
        throw error;
      }
    },
  });
}
