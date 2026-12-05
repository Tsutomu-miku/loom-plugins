import { checkPath, ConnectorError, sensitiveKey } from "./client.mjs";
import { assertion, object } from "./drivers/common.mjs";

const sensitiveSegment = /^(?:login|logout|auth(?:enticate|orization)?|env(?:ironment)?|tokens?|secrets?|passwords?|credentials?|keys?|(?:private|api)[-_]?keys?|preferences|backup(?:s)?|settings|mfa|webhook|mcp|export)(?:$|[._-])/i;
const configSegment = /^config(?:uration|s)?(?:$|[._-])/i;
const destructiveSegment = /^(?:delete|destroy|remove|purge|wipe|clear|truncate|empty|reset|restore|restart|shutdown|reboot|factoryreset|exec|execute|command|shell|rpc|uninstall)/i;
const protectedWriteRoute = /^(?:users?|accounts?|runtime|storage|filesystem|console|administration|docker|terminal|debug|credentials?|privatekeys?|apikeys?|routes?reload)$/i;
const mutationSegment = /^(?:start|stop|pause|resume|toggle|set|enable|disable|reload|refresh|reannounce|recheck|runscheduler|trigger|install|uninstall|update|upgrade|add|edit|upload|rename|move|ban|fileprio|increaseprio|decreaseprio|topprio|bottomprio)/i;
const safeParam = /^[a-z0-9_.-]{1,64}$/i;
const maxResultBytes = 32 * 1024;
const maxResponseBytes = 512 * 1024;
const maxScanPages = 5;

export function queryPath(path, driver, write = false, prefix = "") {
  const decoded = checkPath(path);
  const full = (prefix ? checkPath(prefix).replace(/\/$/, "") : "") + decoded;
  const route = full.toLowerCase().replace(/\/$/, "");
  const segments = full.split("/");
  if (/[;\u0000-\u001f]/.test(full) || segments.some(part => sensitiveSegment.test(part) ||
    destructiveSegment.test(part) || !write && mutationSegment.test(part) ||
    write && (sensitiveKey.test(part) || protectedWriteRoute.test(part) ||
      part.replace(/([a-z0-9])([A-Z])/g, "$1-$2").split(/[._-]/).some(token => destructiveSegment.test(token)))) ||
    segments.some(part => configSegment.test(part)) && !(driver === "mihomo" && !write && route === "/configs"))
    throw new ConnectorError("endpoint_not_allowed");
  if (driver === "moviepilot" && (
    /^\/api\/v1\/(?:settings|user|auth|authorization|agent|openai|anthropic|llm|webhook)(?:\/|$)/.test(route) ||
    /^\/api\/v1\/system(?:\/|$)/.test(route) && !["/api/v1/system/ping", "/api/v1/system/version"].includes(route) ||
    /^\/api\/v1\/(?:transfer\/now|plugin\/run|site\/(?:cookie|test))(?:\/|$)/.test(route) ||
    !write && /^\/api\/v1\/site\/checkin(?:\/|$)/.test(route)
  )) throw new ConnectorError("endpoint_not_allowed");
  if (driver === "mihomo" && (route.startsWith("/configs/") || write && route === "/configs"))
    throw new ConnectorError("endpoint_not_allowed");
  return path;
}

export function safeQuery(input) {
  if (input === undefined) return undefined;
  assertion(object(input) && Object.keys(input).length <= 24, "invalid_query");
  for (const [key, value] of Object.entries(input)) {
    assertion(safeParam.test(key) && !sensitiveKey.test(key) &&
      !/^(?:[_-]+)?(?:method|action|cmd|command|url|uri|path|redirect|proxy|includeSecrets|export)$/i.test(key) &&
      ["string", "number", "boolean"].includes(typeof value) && String(value).length <= 600, "invalid_query");
  }
  return input;
}

function matchFilter(filter) {
  if (filter === undefined) return () => true;
  assertion(object(filter) && Object.keys(filter).every(key => ["field", "equals", "contains"].includes(key)) &&
    typeof filter.field === "string" && safeParam.test(filter.field) && !sensitiveKey.test(filter.field),
  "invalid_filter");
  const equals = Object.hasOwn(filter, "equals"), contains = Object.hasOwn(filter, "contains");
  assertion(equals || contains, "invalid_filter");
  if (equals) assertion(["string", "number", "boolean"].includes(typeof filter.equals) &&
    String(filter.equals).length <= 500, "invalid_filter");
  if (contains) assertion(typeof filter.contains === "string" && filter.contains.length > 0 &&
    filter.contains.length <= 500, "invalid_filter");
  const keys = filter.field.split(".");
  return row => {
    const value = keys.reduce((current, key) => object(current) && Object.hasOwn(current, key) ?
      current[key] : undefined, row);
    return (!equals || value === filter.equals) &&
      (!contains || typeof value === "string" && value.toLowerCase().includes(filter.contains.toLowerCase()));
  };
}

export function collection(body) {
  if (Array.isArray(body)) return { rows: body, replace: rows => rows };
  if (!object(body)) return undefined;
  for (const key of ["list", "items", "Items", "data", "connections", "rules", "results", "Results"]) {
    if (Array.isArray(body[key])) return { rows: body[key], replace: rows => ({ ...body, [key]: rows }) };
  }
  for (const key of ["data", "result"]) {
    if (!object(body[key])) continue;
    for (const inner of ["list", "items", "Items", "results", "Results", "records", "files"]) {
      if (Array.isArray(body[key][inner])) return { rows: body[key][inner],
        replace: rows => ({ ...body, [key]: { ...body[key], [inner]: rows } }) };
    }
  }
  for (const key of ["proxies", "providers"]) {
    if (object(body[key])) return { rows: Object.entries(body[key]), mapped: true,
      replace: rows => ({ ...body, [key]: Object.fromEntries(rows) }) };
  }
}

function upstreamCount(body) {
  const value = body?.data?.total ?? body?.total ?? body?.TotalRecordCount;
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function bounded(result, source, rows, maxBytes = maxResultBytes) {
  if (Buffer.byteLength(JSON.stringify(result)) <= maxBytes) return result;
  const reduced = { ...result, truncated: true };
  if (source && rows.length) {
    let start = 0, end = rows.length - 1;
    while (start < end) {
      const size = Math.ceil((start + end) / 2);
      const test = { ...reduced, data: source.replace(rows.slice(0, size)), returnedRows: size };
      if (Buffer.byteLength(JSON.stringify(test)) <= maxBytes) start = size;
      else end = size - 1;
    }
    reduced.data = source.replace(rows.slice(0, start));
    reduced.returnedRows = start;
    if (Buffer.byteLength(JSON.stringify(reduced)) <= maxBytes) return reduced;
  }
  return { ...reduced, data: null, returnedRows: 0, detail: "response_exceeds_output_limit" };
}

export async function runQuery(entry, input, signal, scrub) {
  assertion(object(input) && Object.keys(input).every(key => ["connectorId", "path", "query", "filter", "limit", "cursor"].includes(key)),
    "invalid_query");
  const { path, filter, cursor, limit = 30 } = input;
  assertion(Number.isSafeInteger(limit) && limit >= 1, "invalid_query");
  if (cursor !== undefined) assertion(object(cursor) && Object.keys(cursor).length === 2 &&
    Number.isSafeInteger(cursor.page) && cursor.page > 0 && Number.isSafeInteger(cursor.offset) && cursor.offset >= 0, "invalid_query");
  queryPath(path, entry.record.driver, false, new URL(entry.record.baseUrl).pathname);
  const params = safeQuery(input.query), matches = matchFilter(filter);
  const paginated = entry.record.driver === "moviepilot" && /^\/api\/v1\/history\/transfer\/?$/i.test(path);
  const scan = paginated && filter !== undefined;
  const first = paginated ? cursor?.page ?? Number(params?.page ?? 1) : 1, count = Number(params?.count ?? 50);
  if (scan || cursor && paginated) assertion(Number.isSafeInteger(first) && first > 0 &&
    Number.isSafeInteger(count) && count > 0 && count <= 100, "invalid_query");
  if (cursor && !paginated) assertion(cursor.page === 1, "invalid_query");
  const started = Date.now();
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(17000)]);
  let body, source, pagesScanned = 0, scannedRows = 0, scanComplete = false, upstreamTotal, status, nextPage;
  const matched = [];
  for (let index = 0; index < (scan ? maxScanPages : 1); index++) {
    const page = first + index;
    const reply = await entry.driver.request(path, {
      method: "GET", query: scan ? { ...params, page, count } : cursor && paginated ? { ...params, page } : params,
      signal: timeout, responseLimit: maxResponseBytes,
    });
    status = reply.status;
    if (object(reply.body) && reply.body.success === false)
      throw new ConnectorError("operation_rejected");
    body = scrub(reply.body);
    const current = collection(body);
    source ??= current;
    upstreamTotal ??= upstreamCount(body);
    pagesScanned++;
    if (filter && !current) throw new ConnectorError("filter_requires_collection");
    const rows = current?.rows ?? [];
    scannedRows += rows.length;
    for (let offset = index === 0 ? cursor?.offset ?? 0 : 0; offset < rows.length; offset++) {
      if (matches(current?.mapped ? rows[offset][1] : rows[offset]))
        matched.push({ row: rows[offset], page, offset });
    }
    const perPage = Number(params?.count ?? (scan ? count : rows.length));
    const offset = paginated ? Math.max(0, first - 1) * perPage : 0;
    scanComplete = !rows.length || (upstreamTotal !== undefined ? offset + scannedRows >= upstreamTotal :
      !scan || rows.length < count);
    nextPage = paginated && !scanComplete ? { page: page + 1, offset: 0 } : null;
    if (scanComplete || !rows.length || matched.length >= limit) break;
  }
  const selected = matched.slice(0, limit).map(item => item.row);
  const output = bounded({ status, latencyMs: Date.now() - started, data: source ? source.replace(selected) : body,
    returnedRows: source ? selected.length : undefined, totalMatched: source ? matched.length : undefined,
    pagesScanned, scannedRows, scanComplete, upstreamTotal,
    truncated: matched.length > limit || !scanComplete }, source, selected, 240 * 1024);
  const remaining = matched[output.returnedRows];
  if (remaining && !output.returnedRows) throw new ConnectorError("response_exceeds_output_limit");
  output.nextCursor = remaining ? { page: remaining.page, offset: remaining.offset } : nextPage ?? null;
  return output;
}

export async function runEndpoint(entry, risk, input, signal, scrub) {
  const endpoint = (entry.record.config.endpoints ?? []).find(row => row.id === input.endpointId && row.risk === risk);
  if (!endpoint) throw new ConnectorError("endpoint_not_allowed");
  queryPath(endpoint.path, entry.record.driver, risk === "write", new URL(entry.record.baseUrl).pathname);
  const { status, body } = await entry.driver.request(endpoint.path,
    { method: endpoint.method, query: safeQuery(input.query), json: risk === "write" ? input.body : undefined, signal });
  const data = scrub(body), source = collection(data);
  const max = Math.min(100, source?.rows.length ?? 0);
  const { data: result, ...meta } = bounded({ endpointId: endpoint.id, status,
    data: source ? source.replace(source.rows.slice(0, max)) : data,
    truncated: (source?.rows.length ?? 0) > max }, source, source?.rows.slice(0, max) ?? []);
  return { ...meta, body: result };
}
