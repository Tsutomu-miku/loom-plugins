import { createHash, randomUUID } from "node:crypto";
import { definitions } from "./actions.mjs";
import { rssWatch } from "./rss-watch.mjs";
import { mikanLibrary } from "./mikan-library.mjs";
import { ConnectorError, createClient, redactor } from "./client.mjs";
import { cleanRecord, credentialsMissing, effectiveWriteMode } from "./records.mjs";
import { runEndpoint, runQuery } from "./query.mjs";
import { runMutate } from "./mutation.mjs";
import { qbittorrent, apiCatalog as qbitCatalog } from "./drivers/qbittorrent.mjs";
import { jellyfin, apiCatalog as jellyfinCatalog } from "./drivers/jellyfin.mjs";
import { mihomo, apiCatalog as mihomoCatalog } from "./drivers/mihomo.mjs";
import { moviepilot, apiCatalog as movieCatalog } from "./drivers/moviepilot.mjs";
import { customHttp, apiCatalog as customCatalog } from "./drivers/custom-http.mjs";

const drivers = { qbittorrent, jellyfin, mihomo, moviepilot, "custom-http": customHttp };
const catalogs = { qbittorrent: qbitCatalog, jellyfin: jellyfinCatalog, mihomo: mihomoCatalog, moviepilot: movieCatalog };
const basePath = "/p/connectors";
const prefix = "connector:";
const safeCode = error => error instanceof ConnectorError ? error.code : "connector_failed";
const nowIso = time => new Date(time).toISOString();

function capabilities(record) {
  return definitions.filter(action => (!action.driver || action.driver === record.driver) &&
    (record.allowWrites || action.risk === "read") &&
    (action.id !== "mutate" || record.writeMode === "managed_writes") &&
    (!["http_read", "http_write"].includes(action.id) ||
      (record.config.endpoints ?? []).some(endpoint => endpoint.risk === action.risk)))
    .map(({ id, risk, name, en, description, input_schema }) => ({
      id: "connectors." + id, risk, name, en,
      description, parameters: Object.entries(input_schema.properties).map(([key, schema]) => ({
        key, type: schema.type ?? "JSON", required: input_schema.required.includes(key), values: schema.enum,
      })),
    }));
}

function view(entry, admin) {
  const { id, name, driver, enabled, showInDashboard, alertOnOffline, allowWrites, writeMode, baseUrl, webUrl, useProxy, config, secrets } = entry.record;
  return { id, name, driver, enabled, showInDashboard, allowWrites, writeMode, webUrl: webUrl ?? baseUrl,
    lastCheck: entry.lastCheck ?? null, actions: enabled ? capabilities(entry.record).map(action =>
      admin ? action : { id: action.id, risk: action.risk, name: action.name }) : [],
    apiCatalog: catalogs[driver] ?? customCatalog(entry.record),
    endpoints: (config.endpoints ?? []).filter(row => admin || allowWrites || row.risk === "read")
      .map(({ id, name, method, risk, description, path }) => ({ id, name, method, risk, description, ...(admin && { path }) })),
    ...(admin && { baseUrl, webUrl, useProxy, alertOnOffline, config, stored: Object.keys(secrets),
      needsCredentials: credentialsMissing(entry.record) }),
  };
}

export function apply(ctx, { clock = Date.now, makeClient = createClient, pollMs = 30000 } = {}) {
  const pool = new Map();
  const watch = rssWatch(ctx, clock);
  const anime = mikanLibrary(ctx, clock);
  const lifetime = new AbortController();
  let interval, activated = false;
  const sanitize = (data, extra, upstream = false) => redactor([...pool.values(), ...(extra ? [extra] : [])].flatMap(entry =>
    [...Object.values(entry.record.secrets), ...entry.runtimeSecrets]), { upstream })(data);
  const storeKey = id => prefix + id;
  function torrentCache(record) {
    const origin = createHash("sha256").update(record.baseUrl).digest("hex");
    const scope = "torrent:" + record.id + ":" + origin + ":";
    return {
      get: id => ctx.kv.get(scope + id),
      set: (id, value) => ctx.kv.set(scope + id, value),
      delete: id => ctx.kv.delete(scope + id),
      entries: () => ctx.kv.list(scope).map(({ key, value }) => [key.slice(scope.length), value]),
    };
  }
  function pruneTorrents() {
    const at = clock();
    for (const { key, value } of ctx.kv.list("torrent:"))
      if (value.expires <= at) ctx.kv.delete(key);
  }

  function hydrate(record) {
    const runtimeSecrets = new Set(), client = makeClient(record);
    const remember = secret => {
      if (runtimeSecrets.size >= 12) runtimeSecrets.delete(runtimeSecrets.values().next().value);
      runtimeSecrets.add(secret);
    };
    try {
      const options = record.driver === "moviepilot" ? { results: torrentCache(record), clock } : undefined;
      return { record, client, runtimeSecrets, driver: drivers[record.driver](record, client, remember, options),
        lastCheck: record.lastCheck, lastAlert: record.lastAlert, failures: 0 };
    } catch (error) { client.close(); throw error; }
  }

  function recordCheck(entry, state, persist = false) {
    const safe = sanitize({ ...state, at: nowIso(clock()) }, entry);
    if (lifetime.signal.aborted || pool.get(entry.record.id) !== entry) return safe;
    entry.lastCheck = safe;
    if (persist) {
      entry.record.lastCheck = entry.lastCheck;
      ctx.kv.set(storeKey(entry.record.id), entry.record);
    }
    return entry.lastCheck;
  }

  async function check(entry, persist = false) {
    if (credentialsMissing(entry.record)) return recordCheck(entry, { ok: false, error: "credentials_required" }, persist);
    if (!entry.checking) {
      entry.checking = entry.driver.check(lifetime.signal).then(info => ({ ok: true, ...info }),
        error => ({ ok: false, error: safeCode(error) })).finally(() => { entry.checking = undefined; });
    }
    return recordCheck(entry, await entry.checking, persist);
  }

  async function summary(entry, locale) {
    const age = entry.record.driver === "jellyfin" || entry.record.driver === "moviepilot" ? 30000 : 15000;
    if (!entry.card || clock() - entry.card.time >= age) {
      entry.summarizing ??= entry.driver.summary(lifetime.signal).then(result => {
        recordCheck(entry, { ...entry.lastCheck, ok: true, version: result.subtitle ?? entry.lastCheck?.version, error: undefined });
        return { time: clock(), result };
      }, error => {
        const code = safeCode(error);
        recordCheck(entry, { ok: false, error: code });
        return { time: clock(), result: { status: "warn", metrics: [], offline: true } };
      }).then(card => { entry.card = card; return card; }).finally(() => { entry.summarizing = undefined; });
      await entry.summarizing;
    }
    const { time, result } = entry.card;
    return sanitize({
      title: entry.record.name, route: basePath, status: result.status, updatedAt: nowIso(time),
      subtitle: result.offline ? (locale === "en" ? "Connection failed" : "连接异常") : result.subtitle,
      metrics: result.metrics.filter(row => row.value !== undefined && row.value !== null)
        .map(row => ({ label: locale === "en" ? row.en : row.zh, value: String(row.value) })),
      items: result.items,
    }, entry);
  }

  function register(entry) {
    if (!entry.record.enabled || !entry.record.showInDashboard) return;
    entry.withdraw = ctx.registerSummary({ id: "service-" + entry.record.id, order: 110,
      collect: ({ locale }) => summary(entry, locale) });
  }
  function disconnect(entry) {
    entry.withdraw?.();
    entry.client.close();
  }
  for (const { value } of ctx.kv.list(prefix)) {
    const writeMode = effectiveWriteMode(value);
    const entry = hydrate({ ...value, writeMode, allowWrites: writeMode !== "read_only" });
    pool.set(value.id, entry);
    register(entry);
  }

  async function poll(entry) {
    if (entry.polling || !entry.record.enabled || !entry.record.alertOnOffline) return;
    entry.polling = true;
    try {
      const status = await check(entry);
      if (lifetime.signal.aborted || pool.get(entry.record.id) !== entry) return;
      entry.failures = status.ok ? 0 : Math.min(2, entry.failures + 1);
      if (entry.failures < 2 || (entry.lastAlert !== undefined && clock() - entry.lastAlert < 30 * 60000)) return;
      const sent = await ctx.getService("notify")?.send(sanitize({
        title: "外部连接器离线", body: entry.record.name + " · " + status.error,
        category: "ops", level: "warn", groupKey: "connector:" + entry.record.id, url: basePath,
      }));
      if (sent?.ok && pool.get(entry.record.id) === entry && !lifetime.signal.aborted) {
        entry.lastAlert = clock();
        entry.record.lastAlert = entry.lastAlert;
        ctx.kv.set(storeKey(entry.record.id), entry.record);
      }
    } catch {
      // A failed notification delivery can retry on the next scheduled check.
    } finally { entry.polling = false; }
  }
  ctx.onActivate(() => {
    activated = true;
    ctx.kv.delete("media-notifications");
    for (const { key } of ctx.kv.list("media-cursor:")) ctx.kv.delete(key);
    pruneTorrents();
    interval = setInterval(() => {
      for (const entry of pool.values()) void poll(entry);
      try { pruneTorrents(); } catch { /* Retry cleanup on the next tick. */ }
    }, pollMs);
    interval.unref();
  });
  ctx.onDispose(() => {
    lifetime.abort();
    clearInterval(interval);
    for (const entry of pool.values()) disconnect(entry);
  });

  function save(id, body, old) {
    const record = cleanRecord(id, body, old?.record);
    const sameTarget = old && old.record.driver === record.driver && old.record.baseUrl === record.baseUrl;
    const next = hydrate({ ...record, ...(sameTarget && { lastCheck: old.lastCheck, lastAlert: old.lastAlert }) });
    // Replace the registry entry and persistent record together. Re-register the old
    // instance if saving fails, so the UI and dashboard still describe the same set.
    old?.withdraw?.();
    try { register(next); ctx.kv.set(storeKey(id), next.record); }
    catch (error) {
      disconnect(next);
      if (old) register(old);
      throw error;
    }
    pool.set(id, next);
    if (old) disconnect(old);
    if (activated) void poll(next);
    return sanitize(view(next, true));
  }

  function get(id) {
    const entry = pool.get(id);
    if (!entry) throw new ConnectorError("connector_not_found", 404);
    return entry;
  }
  function choose(driver, id, risk, endpointId) {
    if (id) {
      const entry = get(id);
      if (!entry.record.enabled || driver && entry.record.driver !== driver) throw new ConnectorError("connector_not_available");
      if (risk !== "read" && !entry.record.allowWrites) throw new ConnectorError("write_disabled");
      return entry;
    }
    const choices = [...pool.values()].filter(entry => entry.record.enabled &&
      (!driver || entry.record.driver === driver) &&
      (!endpointId || (entry.record.config.endpoints ?? []).some(endpoint => endpoint.id === endpointId && endpoint.risk === risk)));
    if (!choices.length) throw new ConnectorError("connector_not_available");
    if (choices.length > 1) throw new ConnectorError("connector_id_required", undefined,
      choices.map(({ record }) => ({ id: record.id, name: record.name })));
    if (risk !== "read" && !choices[0].record.allowWrites) throw new ConnectorError("write_disabled");
    return choices[0];
  }

  async function mutate(id, input, signal) {
    if (typeof id !== "string") throw new ConnectorError("invalid_mutate_payload");
    const entry = get(id);
    if (!entry.record.enabled || entry.record.writeMode !== "managed_writes") throw new ConnectorError("managed_writes_required");
    const stop = AbortSignal.any([lifetime.signal, ...(signal ? [signal] : [])]);
    try { return await runMutate(entry, input, stop, data => sanitize(data, entry, true)); }
    finally { entry.card = undefined; }
  }

  const all = admin => sanitize([...pool.values()].filter(entry => admin || entry.record.enabled).map(entry => view(entry, admin)));
  ctx.registerAction({
    id: "list", name: "列出外部连接器", description: "发现已启用的连接器、连接状态、只读与写入能力。",
    risk: "read", input_schema: { type: "object", additionalProperties: false },
    handler() { return { ok: true, summary: "connectors_list", data: { connectors: all(false) } }; },
  });
  for (const { id, driver, risk, name, description, input_schema, timeout_seconds, supports_dry_run } of definitions) ctx.registerAction({
    id, risk, name, description, input_schema, supports_dry_run,
    timeout_seconds: timeout_seconds ?? (["mihomo_test_delay", "query"].includes(id) ? 20 : 15),
    async handler({ input, dry_run }, { signal }) {
      try {
        if (id === "mutate") {
          const data = await mutate(input.connectorId, input, signal);
          return { ok: data.ok, summary: data.ok ? "mutate" : "operation_rejected", data };
        }
        if (id === "query" && typeof input.connectorId !== "string") throw new ConnectorError("invalid_query");
        const entry = choose(driver, input.connectorId, risk, input.endpointId);
        const stop = AbortSignal.any([lifetime.signal, ...(signal ? [signal] : [])]);
        if (id.startsWith("mikan_")) {
          const data = await anime(id, entry, input, stop, dry_run);
          return { ok: !data.failures?.length, summary: data.failures?.length ? "mikan_partial" : id, data: sanitize(data,entry,true) };
        }
        if (id === "moviepilot_rss_watch") {
          const data = await watch(entry, input, stop, dry_run);
          return { ok: !data.deliveryFailed, summary: data.deliveryFailed ? "rss_delivery_failed" : "rss_" + data.state, data };
        }
        const scrub = data => sanitize(data, entry, true);
        const data = id === "query" ? await runQuery(entry, input, stop, scrub) :
          ["http_read", "http_write"].includes(id) ? await runEndpoint(entry, risk, input, stop, scrub) :
          scrub(await entry.driver.actions[id](input, stop, { dryRun: dry_run }));
        if (risk !== "read" && !dry_run) entry.card = undefined;
        return { ok: true, summary: id, data };
      } catch (error) {
        return { ok: false, summary: safeCode(error), data: sanitize({ candidates: error instanceof ConnectorError ? error.details : undefined }) };
      }
    },
  });

  const route = (method, path, handle) => ctx.registerRoute({
    method, path, auth: "admin",
    async handler(request) {
      try { return { body: await handle(request) }; }
      catch (error) { return { status: error instanceof ConnectorError && error.status === 404 ? 404 :
        error instanceof ConnectorError ? 422 : 500, body: { error: safeCode(error) } }; }
    },
  });
  route("GET", "/connections", () => ({ connections: all(true) }));
  route("POST", "/connections", ({ body }) => {
    if (pool.size >= 30) throw new ConnectorError("connector_limit");
    return save(randomUUID(), body);
  });
  route("PUT", "/connections/:id", ({ params, body }) => save(params.id, body, get(params.id)));
  route("DELETE", "/connections/:id", ({ params }) => {
    const entry = get(params.id);
    for (const { key } of ctx.kv.list("torrent:" + params.id + ":")) ctx.kv.delete(key);
    ctx.kv.delete("rss-watch:" + params.id);
    ctx.kv.delete("mikan:" + params.id);
    ctx.kv.delete(storeKey(params.id));
    pool.delete(params.id);
    disconnect(entry);
    return { removed: true };
  });
  route("POST", "/connections/:id/test", async ({ params }) => {
    const entry = get(params.id);
    const result = await check(entry, true);
    entry.card = undefined;
    return result;
  });
  route("POST", "/connections/:id/query", ({ params, body, signal }) => {
    const entry = choose(null, params.id, "read");
    return runQuery(entry, body, AbortSignal.any([lifetime.signal, ...(signal ? [signal] : [])]),
      data => sanitize(data, entry, true));
  });
  route("POST", "/connections/:id/mutate", ({ params, body, signal }) => mutate(params.id, body, signal));
}
