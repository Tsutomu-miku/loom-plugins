import { esc } from "./editor.js";

export const queryDraft = (template = {}) => ({
  path: template.path ?? "",
  query: template.defaultQuery ? JSON.stringify(template.defaultQuery, null, 2) : "",
  filter: template.exampleFilter ? JSON.stringify(template.exampleFilter, null, 2) : "",
  limit: template.exampleFilter ? "10" : "30",
});

export const writeDraft = () => ({ method: "POST", path: "", query: "", format: "body", payload: "" });
export const canMutate = row => row?.enabled && row.writeMode === "managed_writes";
export const previewDraft = () => ({
  ...writeDraft(),
  path: "/api/v1/plugin/PiAgentBridge/transfer_retry/preview",
  payload: JSON.stringify({ history_id: null, revision: "", identification: { source: "themoviedb", id: "", type: "" } }, null, 2),
});

const json = (value, space) => JSON.stringify(value, null, space) ?? "";
const item = value => value && typeof value === "object" && !Array.isArray(value);
const cell = value => {
  const text = value === null || value === undefined ? "—" : typeof value === "object" ? json(value) : String(value);
  return esc(text.length > 140 ? text.slice(0, 137) + "…" : text);
};

function resultRows(data) {
  if (Array.isArray(data?.connections)) return data.connections.map(row => ({
    rule: row.rule, download: row.download, upload: row.upload,
    network: row.metadata?.network,
    destination: row.metadata?.host || row.metadata?.destinationIP,
    start: typeof row.start === "string" ? row.start.slice(0, 19).replace("T", " ") : undefined,
  }));
  const arrays = [data, data?.data, data?.data?.list, data?.data?.items, data?.list,
    data?.items, data?.Items, data?.results, data?.rules];
  const rows = arrays.find(Array.isArray);
  if (rows) return rows.map(value => item(value) ? value : { value });
  const map = data?.proxies ?? data?.providers;
  return item(map) ? Object.entries(map).map(([name, value]) => ({ name,
    type: value?.type, now: value?.now, alive: value?.alive })) : undefined;
}

function resultView(t, result) {
  const rows = resultRows(result.data);
  const preferred = ["name", "title", "status", "errmsg", "failure_stage", "recovery_action", "src", "dest", "mode",
    "date", "type", "now", "alive", "rule", "rulePayload", "download", "upload", "chains", "metadata"];
  const keys = [...new Set(rows?.slice(0, 12).flatMap(Object.keys) ?? [])];
  const columns = [...preferred.filter(key => keys.includes(key)), ...keys.filter(key => !preferred.includes(key))].slice(0, 8);
  const count = result.returnedRows ?? rows?.length ?? "—";
  const table = rows?.length ? '<div class="lm-table-wrap"><table class="lm-table"><thead><tr>' +
    columns.map(key => '<th scope="col">' + esc(key) + "</th>").join("") + "</tr></thead><tbody>" +
    rows.slice(0, 12).map(row => "<tr>" + columns.map(key => "<td>" + cell(row[key]) + "</td>").join("") + "</tr>").join("") +
    "</tbody></table></div>" : rows ? '<p class="lm-subtitle">' +
    t("本次扫描没有命中记录。", "No matching rows in this scan.") + "</p>" :
    '<dl class="con-query-metadata">' + Object.entries(item(result.data) ? result.data : { value: result.data })
      .slice(0, 10).map(([key, value]) => "<div><dt>" + esc(key) + "</dt><dd>" + cell(value) + "</dd></div>").join("") + "</dl>";
  const scope = t("返回 " + count + " 条 · 扫描 " + result.scannedRows + " 条 / " + result.pagesScanned + " 页",
    count + " returned · " + result.scannedRows + " scanned / " + result.pagesScanned + " page(s)");
  return '<section class="con-query-result" aria-label="' + t("查询结果", "Query result") + '">' +
    '<p class="lm-banner ' + (result.truncated ? "is-warn" : "is-info") + '" role="status">' +
    esc(scope + " · " + result.latencyMs + " ms" + (result.truncated ?
      t(" · 结果有限，请缩小范围或继续分页。", " · Limited result. Narrow the query or advance the page.") : "")) + "</p>" +
    '<details class="con-query-json"><summary>' + t("完整脱敏 JSON", "Full redacted JSON") +
    '</summary><pre>' + esc(json(result, 2)) + "</pre></details>" +
    (rows?.length > 12 ? '<p class="lm-subtitle">' + t("表格预览前 12 条。", "Table preview shows the first 12 rows.") + "</p>" : "") +
    table + "</section>";
}

function writePanel(t, row, state, err) {
  const { draft, busy, error, result } = state;
  return '<h2>' + t("受控写操作", "Managed write") + "</h2>" +
    '<p class="lm-subtitle">' + t("请求会发送到上游服务，凭据由 Loom 附加。", "This sends a request to the upstream service using stored credentials.") + "</p>" +
    (row.driver === "moviepilot" ? '<div class="lm-actions"><button class="lm-btn lm-btn-sm" type="button" data-preview-template>' +
      t("PiAgentBridge 整理重试预览", "PiAgentBridge transfer retry preview") + "</button></div>" : "") +
    '<form data-write-form class="con-query-form"><div class="lm-grid-2">' +
    '<label class="lm-field"><span class="lm-label">' + t("方法", "Method") + '</span><select class="lm-select" name="method">' +
    ["POST", "PUT"].map(method => "<option" + (draft.method === method ? " selected" : "") + ">" + method + "</option>").join("") +
    '</select></label><label class="lm-field"><span class="lm-label">' + t("API 路径", "API path") +
    '</span><input class="lm-input" name="path" required maxlength="500" placeholder="/api/..." value="' + esc(draft.path) + '"></label>' +
    '<label class="lm-field"><span class="lm-label">' + t("查询参数 JSON", "Query parameters JSON") +
    '</span><textarea class="lm-textarea" rows="4" name="query">' + esc(draft.query) + "</textarea></label>" +
    '<div class="con-query-form"><label class="lm-field"><span class="lm-label">' + t("请求体格式", "Payload format") +
    '</span><select class="lm-select" name="format"><option value="body">' + t("JSON 请求体", "JSON body") +
    '</option><option value="form"' + (draft.format === "form" ? " selected" : "") + ">" +
    t("URL 编码表单（用 JSON 对象填写）", "URL-encoded form (enter a JSON object)") +
    '</option></select></label><label class="lm-field"><span class="lm-label">' + t("请求内容", "Payload") +
    '</span><textarea class="lm-textarea" rows="5" name="payload">' + esc(draft.payload) + "</textarea></label></div></div>" +
    '<div class="lm-actions"><button class="lm-btn lm-btn-primary" type="submit"' + (busy ? " disabled" : "") + ">" +
    (busy ? t("正在发送…", "Sending…") : t("试跑写操作", "Run write")) + "</button></div></form>" +
    (error ? '<p class="lm-banner is-error" role="alert">' + esc(err(error)) + "</p>" : "") +
    (result ? '<section class="con-query-result"><p class="lm-banner ' + (result.ok ? "is-info" : "is-error") + '" role="status">' +
      esc((result.ok ? t("上游已接受", "Accepted upstream") : t("上游操作未成功", "Upstream operation unsuccessful")) +
        " · HTTP " + result.status + " · " + result.latencyMs + " ms" +
        (result.truncated ? t(" · 响应已截断", " · Response truncated") : "")) +
      '</p><details class="con-query-json" open><summary>' + t("脱敏响应 JSON", "Redacted response JSON") +
      '</summary><pre>' + esc(json(result, 2)) + "</pre></details></section>" : "");
}

export function capabilityPanel(t, rows, selected, state, err) {
  const row = rows.find(item => item.id === selected) ?? rows.find(item => item.enabled) ?? rows[0];
  const shellLink = '<a class="lm-btn lm-btn-sm" data-capability-link href="/capabilities/connectors">' +
    t("打开宿主能力中心 ↗", "Open host capabilities ↗") + "</a>";
  if (!row) return '<div class="lm-card con-empty"><p>' + t("先添加连接器。", "Add a connector first.") + "</p>" + shellLink + "</div>";
  const switcher = '<div class="lm-card-head"><label class="lm-field"><span class="lm-label">' + t("连接器", "Connector") +
    '</span><select class="lm-select" data-connection-picker>' + rows.map(item => '<option value="' + esc(item.id) +
      '"' + (item.id === row.id ? " selected" : "") + ">" + esc(item.name) + "</option>").join("") + "</select></label>" +
    shellLink + "</div>";
  const status = row.enabled ? "" : '<p class="lm-banner is-warn">' + t("启用连接器后即可试跑。", "Enable this connector to run queries.") + "</p>";
  const templates = [...(row.apiCatalog ?? []), ...(row.endpoints ?? []).filter(endpoint => endpoint.risk === "read")
    .map(endpoint => ({ ...endpoint, en: endpoint.name, id: "declared:" + endpoint.id }))];
  const fields = [
    ["query", t("查询参数 JSON", "Query parameters JSON"), '{"page":1,"count":50}'],
    ["filter", t("筛选 JSON", "Filter JSON"), '{"field":"status","equals":false}'],
  ];
  const selectTemplates = '<div class="lm-actions con-templates">' + templates.map(template =>
    '<button type="button" class="lm-btn lm-btn-sm" data-template="' + esc(template.id) + '" title="' + esc(template.description) +
    '">' + esc(t(template.name, template.en)) + "</button>").join("") + "</div>";
  const form = '<form data-query-form class="con-query-form"><div class="con-query-path"><span class="lm-tag">GET</span>' +
    '<label class="lm-field"><span class="lm-label">' + t("API 路径", "API path") +
    '</span><input class="lm-input" name="path" required placeholder="/api/..." value="' + esc(state.draft.path) + '"></label>' +
    '<label class="lm-field"><span class="lm-label">' + t("最大条数", "Result limit") +
    '</span><input class="lm-input" name="limit" type="number" min="1" max="100" value="' + esc(state.draft.limit) + '"></label></div>' +
    '<div class="lm-grid-2">' + fields.map(([key, label, placeholder]) => '<label class="lm-field"><span class="lm-label">' +
      label + '</span><textarea class="lm-textarea" rows="4" name="' + key + '" placeholder="' + esc(placeholder) + '">' +
      esc(state.draft[key]) + "</textarea></label>").join("") + '</div><div class="lm-actions"><button class="lm-btn lm-btn-primary" type="submit"' +
    (!row.enabled || state.busy ? " disabled" : "") + ">" +
    (state.busy ? t("正在查询…", "Running…") : t("试跑查询", "Run query")) + "</button></div></form>";
  const managed = canMutate(row);
  const write = managed && state.mode === "write";
  const modePicker = managed ? '<div class="lm-segmented" aria-label="' + t("请求类型", "Request type") + '">' +
    [["query", t("只读查询", "Read-only query")], ["write", t("受控写操作", "Managed write")]].map(([key, label]) =>
      '<button type="button" data-request-mode="' + key + '" aria-pressed="' + ((key === "write") === write) + '">' + label + "</button>").join("") + "</div>" : "";
  const actions = (row.actions ?? []).map(action =>
    '<div class="lm-row"><div class="lm-row-main"><strong>' + esc(t(action.name, action.en)) +
    '</strong> <span class="lm-tag">' + esc(action.risk) + '</span><p class="lm-subtitle">' + esc(action.description) +
    '</p><p class="lm-subtitle mono">' + esc(action.id) + "</p>" +
    '<p class="con-parameters">' + action.parameters.map(({ key, type, required, values }) =>
      '<code title="' + esc(values?.join(", ") ?? "") + '">' + esc(key + (required ? "*" : "") + " · " + type) +
      "</code>").join(" ") + "</p></div>" +
    '<a class="lm-btn lm-btn-sm" data-capability-link href="/capabilities/connectors/' + esc(action.id.split(".").at(-1)) +
    '">' + t("去试跑 ↗", "Try in host ↗") + "</a></div>").join("") + (managed ? "" :
    '<div class="lm-row"><div class="lm-row-main"><strong>' + t("受控写操作", "Managed write") +
    '</strong> <span class="lm-tag">' + t("未启用", "Unavailable") +
    '</span><p class="lm-subtitle mono">connectors.mutate</p><p class="lm-subtitle">' +
    t("需启用连接器并选择「受控完整写」。", "Requires an enabled connector with Managed writes.") +
    '</p></div><a class="lm-btn lm-btn-sm" data-capability-link href="/capabilities/connectors/mutate">' +
    t("查看契约 ↗", "View contract ↗") + "</a></div>");
  const endpoints = row.endpoints ?? [];
  const queryPanel = '<h2>' + t("只读 API 查询", "Read-only API query") + "</h2>" + selectTemplates + form +
    (state.error ? '<p class="lm-banner is-error" role="alert">' + esc(err(state.error)) + "</p>" : "") +
    (state.result ? resultView(t, state.result) : "");
  return '<section class="lm-card con-workbench">' + switcher + status + modePicker +
    (write ? writePanel(t, row, state.write, err) : queryPanel) + '</section><section class="lm-card"><header class="lm-card-head"><h2>' +
    t("MCP 能力契约", "MCP action contracts") + "</h2></header>" + actions +
    '</section><section class="lm-card"><header class="lm-card-head"><h2>' + t("扩展端点", "Extension endpoints") +
    '</h2><button class="lm-btn lm-btn-sm" type="button" data-edit-current>' +
    t("管理扩展端点", "Manage endpoints") + "</button></header>" +
    endpoints.map(endpoint => '<div class="lm-row"><div class="lm-row-main"><strong>' + esc(endpoint.name) +
      '</strong><p class="lm-subtitle mono">' + esc(endpoint.method + " " + endpoint.path) + "</p></div></div>").join("") +
    (!endpoints.length ? '<p class="lm-subtitle">' + t("暂无扩展端点。", "No extension endpoints.") + "</p>" : "") + "</section>";
}
