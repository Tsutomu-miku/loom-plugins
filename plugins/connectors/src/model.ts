import { type Translate } from "../../../packages/plugin-ui/workbench";
export type Endpoint = {
  id: string;
  name: string;
  method: string;
  path: string;
  risk: string;
  description?: string;
};
export type Template = {
  id: string;
  name: string;
  en?: string;
  path: string;
  description?: string;
  exampleFilter?: unknown;
  defaultQuery?: unknown;
};
export type Check = { ok: boolean; error: string; version?: string; latencyMs?: number };
export type Connection = {
  id: string;
  name: string;
  baseUrl: string;
  webUrl: string;
  driver: string;
  writeMode: string;
  allowWrites: boolean;
  enabled: boolean;
  showInDashboard: boolean;
  alertOnOffline: boolean;
  useProxy: boolean;
  needsCredentials: boolean;
  lastCheck: Check | null;
  stored: string[];
  config: {
    endpoints: Endpoint[];
    authentication?: string;
    username?: string;
    defaultGroup?: string;
    headerName?: string;
    healthPath?: string;
  };
  apiCatalog: Template[];
  endpoints: Endpoint[];
  actions: {
    name: string;
    en: string;
    id: string;
    risk: string;
    description: string;
    parameters: { key: string; type: string; required: boolean; values?: string[] }[];
  }[];
};
export const kinds = ["qbittorrent", "jellyfin", "mihomo", "moviepilot", "custom-http"];
const names: Record<string, string> = {
  qbittorrent: "qBittorrent",
  jellyfin: "Jellyfin",
  mihomo: "Mihomo",
  moviepilot: "MoviePilot",
};
export const display = (t: Translate, driver: string) => names[driver] ?? t("通用 HTTP", "Custom HTTP");
export const writeModeLabel = (t: Translate, mode: string) =>
  (
    ({
      read_only: t("只读", "Read only"),
      safe_writes: t("白名单写", "Safe writes"),
      managed_writes: t("受控完整写", "Managed writes"),
    }) as Record<string, string>
  )[mode];
export const words = {
  invalid_url: [
    "请填写无内嵌凭据的 HTTP 或 HTTPS 地址。",
    "Use an HTTP or HTTPS URL without embedded credentials.",
  ],
  invalid_path: ["请求路径无效。请填写站内绝对路径。", "Enter an absolute path on the configured service."],
  blocked_address: [
    "该目标地址受限制。请使用服务的局域网或容器地址。",
    "The address is restricted. Use the service's LAN or container address.",
  ],
  dns_failed: [
    "无法解析服务地址。请检查主机名和容器 DNS。",
    "The service name did not resolve. Check the hostname and container DNS.",
  ],
  connection_timeout: [
    "连接超时。请检查 Loom 与服务的网段、网桥和端口。",
    "Connection timed out. Check network, bridge and port reachability from Loom.",
  ],
  connection_failed: [
    "服务不可达。请检查 API 地址和端口。",
    "Service unreachable. Check the API address and port.",
  ],
  authentication_failed: [
    "认证失败。请核对该工具的凭据。",
    "Authentication failed. Check this service's credentials.",
  ],
  credentials_required: ["该认证方式需要有效凭据。", "This authentication method requires credentials."],
  invalid_credentials: ["凭据格式无效。", "Invalid credentials."],
  invalid_header: ["请求头名称无效或受限制。", "The header name is invalid or restricted."],
  invalid_endpoints: ["请为每个端点填写唯一 ID 和名称。", "Give each endpoint a unique ID and name."],
  invalid_endpoint_risk: [
    "GET 用于查询，POST 或 PUT 用于写入。",
    "Use GET for reads and POST or PUT for writes.",
  ],
  endpoint_not_allowed: [
    "该端点超出了连接器允许的范围。",
    "That endpoint is outside the connector's allowed scope.",
  ],
  endpoint_unavailable: [
    "目标缺少所需的 API，请核对驱动和 API 地址。",
    "The service does not expose the expected API. Check the driver and API URL.",
  ],
  unexpected_response: [
    "响应与所选驱动不匹配。请检查 API 地址。",
    "The response does not match the driver. Check the API URL.",
  ],
  redirect_blocked: ["请填写重定向后的最终 API 地址。", "Use the final API URL returned by the redirect."],
  response_too_large: ["上游响应超过大小上限。", "The service response exceeded the size limit."],
  proxy_unconfigured: ["Loom 环境未配置该协议的代理。", "Loom has no environment proxy for this protocol."],
  tls_error: [
    "TLS 验证失败。请核对服务证书和主机名。",
    "TLS verification failed. Check the service certificate and hostname.",
  ],
  connector_limit: ["最多可保存 30 个连接器。", "Up to 30 connectors can be saved."],
  invalid_query: ["请检查查询 JSON 和分页参数。", "Check the query JSON and pagination parameters."],
  invalid_filter: [
    "筛选须包含 field 和 equals 或 contains。",
    "A filter needs field and equals or contains.",
  ],
  filter_requires_collection: [
    "这个端点未返回可筛选列表。",
    "This endpoint did not return a filterable collection.",
  ],
  connector_not_available: ["请先启用此连接器。", "Enable this connector first."],
  operation_rejected: ["上游拒绝了查询。", "The upstream service rejected the query."],
  managed_writes_required: [
    "需要启用连接器并选择「受控完整写」。",
    "Enable this connector and select Managed writes.",
  ],
  invalid_write_mode: ["请选择有效的写入权限。", "Select a valid write mode."],
  invalid_method: ["写操作只支持 POST 或 PUT。", "Write requests support POST or PUT."],
  invalid_mutate_payload: [
    "请检查请求 JSON 和字段。凭据由连接器附加。",
    "Check the request JSON and fields. The connector supplies credentials.",
  ],
  request_too_large: ["请求内容超过大小上限。", "The request exceeds the size limit."],
};

export function message(t: Translate, e: unknown) {
  const key = e instanceof Error ? e.message : String(e);
  return Object.hasOwn(words, key)
    ? t(key)
    : t("连接器请求失败，请稍后重试。", "The connector request failed. Try again.");
}
