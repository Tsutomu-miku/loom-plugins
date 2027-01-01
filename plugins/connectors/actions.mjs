import { mutateSchema } from "./mutation.mjs";

const string = maxLength => ({ type: "string", minLength: 1, maxLength });
const int = (minimum, maximum) => ({ type: "integer", minimum, maximum });
const enumeration = (...values) => ({ type: "string", enum: values });
const connectorId = { type: "string", format: "uuid" };
const query = { type: "object", maxProperties: 24,
  additionalProperties: { anyOf: ["string", "number", "boolean"].map(type => ({ type })) } };
const endpointId = { type: "string", pattern: "^[a-z][a-z0-9_-]{0,39}$" };
const scalar = { anyOf: [{ type: "boolean" }, { type: "number" }, { type: "string", maxLength: 500 }] };
const filter = { type: "object", additionalProperties: false, required: ["field"],
  properties: { field: string(64), equals: scalar, contains: string(500) } };

const row = (driver, id, risk, name, en, description, properties = {}, required = []) => ({
  driver, id, risk, name, en, description,
  input_schema: { type: "object", additionalProperties: false, properties: { connectorId, ...properties }, required },
});

export const definitions = [
  { driver: null, id: "mutate", risk: "write", name: "受控写操作", en: "Managed write",
    description: "通过开启受控完整写的连接器发送 POST 或 PUT。此动作会实际提交请求。JSON body 和 form 二选一，查看能力说明书了解安全预览流程。",
    input_schema: mutateSchema, timeout_seconds: 120 },
  row(null, "query", "read", "试跑连接器只读查询", "Run read-only connector query",
    "复用已启用连接器的认证执行 GET。MoviePilot 整理失败查询用 /api/v1/history/transfer，filter={field:'status',equals:false}。保持条件不变，用 nextCursor 作为下次的 cursor；空页也可能有续查位置。",
    { path: string(500), query, filter, limit: int(1, Number.MAX_SAFE_INTEGER),
      cursor: { type: "object", additionalProperties: false, required: ["page", "offset"],
        properties: { page: int(1, Number.MAX_SAFE_INTEGER), offset: int(0, Number.MAX_SAFE_INTEGER) } } }, ["connectorId", "path"]),
  row("qbittorrent", "qbit_status", "read", "查询 qBittorrent", "Read qBittorrent status", "查询传输速率、限速与任务列表。",
    { filter: enumeration("all", "downloading", "seeding", "paused", "active", "errored"), limit: int(1, 50) }),
  row("qbittorrent", "qbit_control", "write", "控制 qBittorrent", "Control qBittorrent", "暂停、恢复、设定限速或切换备用限速。暂停和恢复需提供任务哈希，全部任务使用单个 all。",
    { operation: enumeration("pause", "resume", "set_download_limit", "set_upload_limit", "toggle_alt_speed"),
      hashes: { type: "array", minItems: 1, maxItems: 50, items: { type: "string", pattern: "^(?:[0-9A-Fa-f]{40}|[0-9A-Fa-f]{64}|all)$" } },
      limitBytesPerSec: int(0, 2147483647) }, ["operation"]),
  row("qbittorrent", "qbit_add", "write", "添加 qBittorrent 任务", "Add qBittorrent tasks", "添加磁力链接或公开 HTTP(S) 种子链接。",
    { urls: { type: "array", minItems: 1, maxItems: 10, items: string(2048), "x-secret": true },
      category: string(80), savepath: string(500), paused: { type: "boolean" } }, ["urls"]),
  row("jellyfin", "jellyfin_status", "read", "查询 Jellyfin", "Read Jellyfin status", "查询版本、媒体库计数、播放会话与最近入库。",
    { limit: int(1, 30) }),
  row("jellyfin", "jellyfin_scan", "write", "扫描 Jellyfin 媒体库", "Scan Jellyfin library", "请求 Jellyfin 开始扫描媒体库。"),
  row("mihomo", "mihomo_proxies", "read", "查询 Mihomo 代理", "Read Mihomo proxies", "查询默认代理组、选中节点和运行模式，可按代理组筛选。",
    { group: string(150), limit: int(1, 15) }),
  row("mihomo", "mihomo_test_delay", "read", "测量 Mihomo 延迟", "Measure Mihomo delay", "提供 name 测量单个节点，或提供 group 测量代理组。可指定公开测试 URL。",
    { name: string(150), group: string(150), testUrl: string(500), timeoutMs: int(1000, 10000) }),
  row("mihomo", "mihomo_switch", "write", "切换 Mihomo 节点", "Switch Mihomo proxy", "仅将指定 Selector 代理组切换至现有成员。",
    { group: string(150), name: string(150) }, ["group", "name"]),
  { ...row("moviepilot", "moviepilot_rss_watch", "write", "蜜柑追番巡检与告警", "Monitor 115 RSS",
    "只读检查 CloudAutoSearch，异常与恢复时发送媒体通知。默认按北京时间，65 分钟无任务告警。",
    { maxAgeMinutes: int(5, 10080), utcOffsetMinutes: int(-720, 840) }, ["connectorId"]),
    supports_dry_run: true, timeout_seconds: 75 },
  row("moviepilot", "moviepilot_status", "read", "查询 MoviePilot", "Read MoviePilot status", "查询订阅、下载和近期整理活动。",
    { limit: int(1, 30) }),
  row("moviepilot", "moviepilot_search", "read", "搜索 MoviePilot 媒体", "Search MoviePilot", "按关键词搜索影视媒体元数据。",
    { keyword: string(160), limit: int(1, 25) }, ["keyword"]),
  { ...row("moviepilot", "moviepilot_search_torrents", "read", "搜索 MoviePilot 种子", "Search MoviePilot torrents",
    "按关键词搜索 MoviePilot 已配置站点的种子。使用返回的 resourceId 查看详情或添加下载。",
    { keyword: string(160), type: enumeration("movie", "tv", "music"), page: int(0, 100), limit: int(1, 25),
      sites: { type: "array", maxItems: 30, items: int(1, 2147483647) } }, ["keyword"]), timeout_seconds: 65 },
  row("moviepilot", "moviepilot_torrent_details", "read", "查看 MoviePilot 种子", "View MoviePilot torrent",
    "查看本次搜索中指定 resourceId 的标题、站点、大小、做种数、促销和匹配状态。结果保留 30 分钟。",
    { resourceId: { type: "string", format: "uuid" } }, ["resourceId"]),
  { ...row("moviepilot", "moviepilot_add_download", "confirm", "添加 MoviePilot 下载", "Add MoviePilot download",
    "添加明确选中的种子。先用 moviepilot_torrent_details 查看 resourceId 并确认，下载器和保存目录默认使用 MoviePilot 配置。",
    { resourceId: { type: "string", format: "uuid" }, downloader: string(100), savePath: string(500),
      allowUnrecognized: { type: "boolean" } }, ["resourceId"]), timeout_seconds: 65, supports_dry_run: true },
  row("moviepilot", "moviepilot_subscribe", "write", "添加 MoviePilot 订阅", "Add MoviePilot subscription", "新增影视订阅。",
    { name: string(160), year: int(1880, 2200), type: enumeration("movie", "tv"),
      tmdbid: int(1, 2147483647), doubanid: string(32) }, ["name"]),
  row(null, "http_read", "read", "调用声明式 HTTP 查询", "Call declared HTTP read", "仅调用连接器管理员已声明的 GET 端点。",
    { endpointId, query }, ["endpointId"]),
  row(null, "http_write", "write", "调用声明式 HTTP 写入", "Call declared HTTP write", "仅调用连接器管理员已声明的 POST 或 PUT 端点。",
    { endpointId, query, body: { "x-secret": true } }, ["endpointId"]),
];
