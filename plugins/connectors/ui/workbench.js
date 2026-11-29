import { esc } from "./editor.js";

export const queryDraft = (template = {}) => ({
  path: template.path ?? "",
  query: template.defaultQuery ? JSON.stringify(template.defaultQuery, null, 2) : "",
  filter: template.exampleFilter ? JSON.stringify(template.exampleFilter, null, 2) : "",
  limit: template.exampleFilter ? "10" : "30",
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
  const actions = (row.actions ?? []).map(action =>
    '<div class="lm-row"><div class="lm-row-main"><strong>' + esc(t(action.name, action.en)) +
    '</strong> <span class="lm-tag">' + esc(action.risk) + '</span><p class="lm-subtitle">' + esc(action.description) +
    '</p><p class="lm-subtitle mono">' + esc(action.id) + "</p>" +
    '<p class="con-parameters">' + action.parameters.map(({ key, type, required, values }) =>
      '<code title="' + esc(values?.join(", ") ?? "") + '">' + esc(key + (required ? "*" : "") + " · " + type) +
      "</code>").join(" ") + "</p></div>" +
    '<a class="lm-btn lm-btn-sm" data-capability-link href="/capabilities/connectors/' + esc(action.id.split(".").at(-1)) +
    '">' + t("去试跑 ↗", "Try in host ↗") + "</a></div>").join("");
  const endpoints = row.endpoints ?? [];
  return '<section class="lm-card con-workbench">' + switcher + status +
    '<h2>' + t("只读 API 查询", "Read-only API query") + "</h2>" + selectTemplates + form +
    (state.error ? '<p class="lm-banner is-error" role="alert">' + esc(err(state.error)) + "</p>" : "") +
    (state.result ? resultView(t, state.result) : "") + '</section><section class="lm-card"><header class="lm-card-head"><h2>' +
    t("MCP 能力契约", "MCP action contracts") + "</h2></header>" + actions +
    '</section><section class="lm-card"><header class="lm-card-head"><h2>' + t("扩展端点", "Extension endpoints") +
    '</h2><button class="lm-btn lm-btn-sm" type="button" data-edit-current>' +
    t("管理扩展端点", "Manage endpoints") + "</button></header>" +
    endpoints.map(endpoint => '<div class="lm-row"><div class="lm-row-main"><strong>' + esc(endpoint.name) +
      '</strong><p class="lm-subtitle mono">' + esc(endpoint.method + " " + endpoint.path) + "</p></div></div>").join("") +
    (!endpoints.length ? '<p class="lm-subtitle">' + t("暂无扩展端点。", "No extension endpoints.") + "</p>" : "") + "</section>";
}
