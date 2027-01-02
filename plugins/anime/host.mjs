import { library } from "./library.mjs";
import { UserError } from "./mikan.mjs";

const id = { type: "integer", minimum: 1 },
  str = { type: "string", minLength: 1, maxLength: 180 };
const wait = { type: "integer", minimum: 0, maximum: 72 };
const exclusions = { type: "array", items: str, maxItems: 80 };
const rule = {
  preferredGroups: { type: "array", items: id },
  blockedGroups: { type: "array", items: id },
  resolution: { type: "string", enum: ["1080p", "2160p"] },
  minScore: { type: "number", minimum: 0, maximum: 10 },
  minVotes: { type: "integer", minimum: 0 },
  excludeTags: exclusions,
  excludeTypes: exclusions,
  wait,
};
const message = (e) => (e instanceof UserError ? e.message : "读取失败，请检查数据源或稍后重试");
export function apply(ctx) {
  const abort = new AbortController();
  let instance, timer;
  const get = () => (instance ??= library(ctx, abort.signal));
  const defs = [
    [
      "browse_season",
      "浏览蜜柑季度新番",
      { year: id, season: { type: "string", enum: ["winter", "spring", "summer", "autumn"] } },
      [],
      (l, x) => l.season(x),
    ],
    ["search", "搜索蜜柑番剧", { keyword: str }, ["keyword"], (l, x) => l.search(x)],
    ["get_detail", "查看番剧、各集择优及发布记录", { id }, ["id"], (l, x) => l.detail(x)],
    [
      "list_subgroup",
      "查看番剧参与字幕组",
      { id },
      ["id"],
      async (l, x) => ({ items: (await l.info(x.id)).groups }),
    ],
    ["list_subscriptions", "查看在追与防复订名单", {}, [], (l) => l.listing()],
    [
      "subscribe",
      "追番并自动写入已登录蜜柑，空数组为跨组择优",
      { id, groups: { type: "array", items: id }, wait },
      ["id"],
      (l, x) => l.subscribe(x),
      "write",
    ],
    ["unsubscribe", "退订并防止规则重新订阅", { id }, ["id"], (l, x) => l.unsubscribe(x), "write"],
    [
      "sync_mikan",
      "蜜柑同步，默认预览，确认差异后传 revision 执行",
      {
        direction: { type: "string", enum: ["pull", "push", "both", "chs"] },
        revision: str,
        ids: { type: "array", items: id, uniqueItems: true, minItems: 1 },
      },
      [],
      (l, x) => l.sync.mikan(x),
      "write",
    ],
    ["preview_bangumi_rules", "预览本季高分新番匹配", rule, [], (l, x) => l.preview(x)],
    [
      "configure_bangumi_rules",
      "设置 Bangumi 追番规则",
      { ...rule, enabled: { type: "boolean" } },
      [],
      (l, x) => l.configure(x),
      "write",
    ],
  ];
  function route(method, path, fn) {
    ctx.registerRoute({
      method,
      path,
      auth: "admin",
      maxBodyBytes: 16384,
      async handler(req) {
        try {
          return { body: await fn(get(), req.body ?? {}, req) };
        } catch (e) {
          return { status: 422, body: { error: message(e) } };
        }
      },
    });
  }
  for (const [key, name, properties, required, run, risk = "read"] of defs) {
    route("POST", "/" + key, key === "subscribe" ? (l, x) => l.panel(x) : run);
    ctx.registerAction({
      id: key,
      name,
      description: name,
      risk,
      timeout_seconds: 120,
      supports_dry_run: risk === "write",
      input_schema: { type: "object", additionalProperties: false, properties, required },
      async handler({ input = {}, dry_run }) {
        try {
          const l = get();
          let data;
          if (dry_run && risk === "write") {
            if (key === "sync_mikan") data = await l.sync.mikan({ direction: input.direction });
            else if (key === "configure_bangumi_rules") data = await l.preview(input);
            else data = { id: input.id, preview: true };
          } else data = await run(l, input);
          return {
            ok: true,
            summary:
              key === "subscribe" && !dry_run ? (data.delivery?.message ?? "已在追，未改动蜜柑") : name,
            data,
          };
        } catch (e) {
          return { ok: false, summary: message(e) };
        }
      },
    });
  }
  route("POST", "/group_coverage", (l, x) => l.groupCoverage(x));
  route("POST", "/preference", (l, x) => l.preference(x));
  route("GET", "/following", (l) => l.following());
  route("GET", "/status", (l) => l.status());
  ctx.registerRoute({
    method: "GET",
    path: "/poster/:id",
    auth: "admin",
    async handler({ params }) {
      try {
        return await get().poster(Number(params.id));
      } catch {
        return { status: 404, body: { error: "海报暂不可用" } };
      }
    },
  });
  route("POST", "/retry", (l, x) => l.retryPanel(x));
  route("POST", "/lock", (l, x) => l.lock(x, true));
  route("POST", "/unblock", (l, x) => l.unblock(x));
  route("POST", "/account", (l, x) => l.sync.account(x));
  route("POST", "/refresh", (l) => {
    void l.index().catch(() => {});
    return { started: true };
  });

  ctx.onActivate(() => {
    timer = setInterval(() => {
      void get()
        .tick()
        .catch(() => {});
    }, 30 * 60000);
    timer.unref();
  });
  ctx.onDispose(async () => {
    clearInterval(timer);
    abort.abort();
    await instance?.close();
  });
}
