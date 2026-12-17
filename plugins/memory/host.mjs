import { isolatedFactory } from "./isolated.mjs";
import { openMemory } from "./store.mjs";
import { createOrganizer } from "./organize.mjs";

const text = maxLength => ({ type: "string", maxLength });
const number = (maximum, minimum = 1) => ({ type: "integer", minimum, maximum });
const tags = { type: "array", maxItems: 16, items: text(40) };
const layer = { enum: ["core", "wiki", "daily", "external"] };
const pathField = { ...text(160), minLength: 1 };
const bool = { type: "boolean" };
const pageContent = text(512000);
const metadata = { title: text(120), category: text(64), tags, summary: text(360),
  sources: { type: "array", maxItems: 30, items: text(300) } };
const organizeInput = { force: bool, dryRun: bool };
const actorName = actor => typeof actor === "string" ? actor : actor?.actor;
const write = {
  content: { ...text(4000), minLength: 1 }, target: { enum: ["daily", "memory", "user"] },
  kind: { enum: ["daily", "fact"] }, title: text(100), tags, source: text(80), dedupKey: text(200),
};

export function apply(ctx) {
  let store;
  const memory = () => store ??= openMemory(ctx.dataDir);
  const organizer = createOrganizer(ctx, memory);
  const isolated = isolatedFactory(ctx.dataDir);
  const service = {
    openIsolated: isolated.openIsolated,
    readCore: () => memory().readCore(),
    getIndex: () => memory().getIndex(),
    listPages: options => memory().listPages(options),
    readPage: path => memory().readPage(path),
    search: (query, options) => memory().search(query, options),
    remember: input => memory().remember(input, "plugin:memory-service"),
    recentDaily: (days, limit) => memory().recentDaily(days, limit),
    ingest: (source, items, options) => memory().ingest(source, items, options),
    listSources: () => memory().listSources(),
    purgeSource: source => memory().purgeSource(source),
  };
  ctx.provideService("memory", service);
  ctx.onDispose(() => { isolated.close(); store?.close(); });

  const actions = [
    ["read_core", "读取核心记忆", "read", { maxChars: number(150000) }, [], async ({ maxChars }) => {
      const data = await service.readCore();
      return { ...data, user: data.user.slice(0, maxChars ?? 24000), memory: data.memory.slice(0, maxChars ?? 24000) };
    }],
    ["search", "检索长期记忆", "read", { query: text(280), layer, category: text(64), source: text(80), tags,
      includeArchived: bool, limit: number(30) },
      ["query"], async input => ({ items: await service.search(input.query, input) })],
    ["list_pages", "列出核心和 Wiki 页的目录，不读取正文", "read",
      { layer: { enum: ["core", "wiki"] }, category: text(64), tag: text(40), updatedSince: text(40), includeArchived: bool },
      [], input => ({ pages: service.listPages(input) })],
    ["read_page", "读取一页 Wiki 的正文、元数据和反向链接", "read", { path: pathField }, ["path"], ({ path }) => service.readPage(path)],
    ["write_page", "创建或覆盖核心页或 wiki/<category>/<slug>.md", "write",
      { path: pathField, content: pageContent, ...metadata }, ["path", "content"], (input, actor) => memory().writePage(input, actor)],
    ["edit_page", "用已读取的原文精确替换一段 Wiki 内容", "write",
      { path: pathField, oldText: pageContent, newText: pageContent, replaceAll: bool, ...metadata },
      ["path", "oldText", "newText"], (input, actor) => memory().editPage(input, actor)],
    ["reorganize", "移动、合并、归档或恢复 Wiki 页面", "write",
      { action: { enum: ["move", "merge", "archive", "restore"] }, from: pathField, to: pathField,
        paths: { type: "array", items: pathField, minItems: 2, maxItems: 30 }, ...metadata },
      ["action"], (input, actor) => memory().reorganize(input, actor)],
    ["list_revisions", "查询记忆变更和脱敏差异", "read",
      { path: pathField, before: number(Number.MAX_SAFE_INTEGER), limit: number(60) }, [],
      input => memory().history(input)],
    ["rollback", "回滚一次记忆变更并保留回滚记录", "write", { id: number(Number.MAX_SAFE_INTEGER) },
      ["id"], ({ id }, actor) => memory().rollback(id, actor)],
    ["organize", "整理 Wiki 中新增的素材，支持只读预演", "write", organizeInput, [],
      (input, _actor, signal) => organizer.run(input, signal), 180],
    ["remember", "写入记忆", "write", write, ["content"], (input, actor) => memory().remember(input, actor)],
    ["list_daily", "读取情景日志", "read", { days: number(366), limit: number(250) },
      [], async input => ({ items: await service.recentDaily(input.days, input.limit) })],
    ["forget", "删除记忆条目", "write", { id: { ...text(80), minLength: 1 } },
      ["id"], ({ id }, actor) => memory().forget(id, actor)],
  ];
  for (const [id, name, risk, properties, required, run, timeout = 15] of actions) {
    ctx.registerAction({ id, name, description: name, risk, timeout_seconds: timeout,
      input_schema: { type: "object", additionalProperties: false, properties, required },
      async handler({ input, actor }, { signal } = {}) {
        try {
          const data = await run(input ?? {}, actorName(actor), signal);
          return { ok: id !== "organize" || data.status !== "failed", summary: data.reason ?? name, data };
        } catch (error) {
          if (!knownError(error)) throw error;
          return { ok: false, summary: error.message };
        }
      },
    });
  }

  const truth = value => value === true || value === "true";
  const knownError = error => /^(?:invalid_memory_\w+|empty_memory|memory_(?:document_too_large|text_not_found|text_ambiguous|revision_conflict|page_exists)|scheduler_unavailable|organize_busy)$/.test(error?.message);
  const routes = [
    ["GET", "/core", () => service.readCore()],
    ["PUT", "/core", ({ body, actor }) => memory().saveCore(body?.target, body?.content, actorName(actor))],
    ["GET", "/daily", async ({ query }) => ({ items: await service.recentDaily(query.days, query.limit) })],
    ["POST", "/entries", ({ body, actor }) => memory().remember(body ?? {}, actorName(actor))],
    ["DELETE", "/entries/:id", ({ params, actor }) => memory().forget(params.id, actorName(actor))],
    ["GET", "/sources", async () => ({ sources: await service.listSources() })],
    ["GET", "/sources/:sourceId", async ({ params, query }) => ({ items: await memory().browseSource(params.sourceId, query.limit) })],
    ["DELETE", "/sources/:sourceId", ({ params, actor }) => memory().purgeSource(params.sourceId, actorName(actor))],
    ["GET", "/pages", ({ query }) => ({ pages: service.listPages({ ...query, includeArchived: truth(query?.includeArchived) }) })],
    ["GET", "/page", ({ query }) => service.readPage(query?.path)],
    ["PUT", "/page", ({ body, actor }) => memory().writePage(body ?? {}, actorName(actor))],
    ["POST", "/pages/reorganize", ({ body, actor }) => memory().reorganize(body ?? {}, actorName(actor))],
    ["GET", "/revisions", ({ query }) => memory().history(query)],
    ["POST", "/revisions/:id/rollback", ({ params, actor }) => memory().rollback(Number(params.id), actorName(actor))],
    ["GET", "/organize", () => organizer.status()],
    ["PUT", "/organize/preferences", ({ body }) => organizer.savePreferences(body)],
    ["GET", "/organize/schedule", () => organizer.schedule()],
    ["PUT", "/organize/schedule", ({ body }) => organizer.saveSchedule(body)],
    ["POST", "/organize/run", ({ body, signal }) => {
      if (Object.keys(body ?? {}).some(key => !Object.hasOwn(organizeInput, key) || typeof body[key] !== "boolean"))
        throw new Error("invalid_memory_organize");
      return organizer.run(body ?? {}, signal);
    }],
    ["GET", "/search", async ({ query }) => ({
      items: await service.search(query.q, { source: query.source, layer: query.layer, category: query.category,
        includeArchived: truth(query.includeArchived), tags: String(query.tags ?? "").split(",").map(tag => tag.trim()).filter(Boolean) }),
    })],
  ];
  for (const [method, path, run] of routes) ctx.registerRoute({
    method, path, maxBodyBytes: method === "PUT" ? 3 * 1024 * 1024 : undefined,
    async handler(request) {
      try { return { body: await run(request) }; }
      catch (error) {
        const key = String(error?.message ?? "");
        if (knownError(error)) return { status: /_conflict$|_busy$|_exists$/.test(key) ? 409 : 422, body: { error: key } };
        throw error;
      }
    },
  });
}
