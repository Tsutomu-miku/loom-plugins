import assert from "node:assert/strict";
import { createServer, setGlobalProxyFromEnv } from "node:http";
import { networkInterfaces } from "node:os";
import { setImmediate as flush } from "node:timers/promises";
import test from "node:test";
import { addressAllowed, checkPath, ConnectorError, createClient, redactor, urlFor } from "../plugins/connectors/client.mjs";
import { cleanRecord } from "../plugins/connectors/records.mjs";
import { apply } from "../plugins/connectors/host.mjs";

async function server(t, reply) {
  const host = Object.values(networkInterfaces()).flat().find(row => row.family === "IPv4" && !row.internal)?.address;
  assert.ok(host, "HTTP fixture requires a non-loopback interface");
  const http = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const data = await reply(req, new URL(req.url, "http://fixture"), body);
    if (!data) { res.writeHead(404); res.end(); return; }
    res.writeHead(data.status ?? 200, data.headers ?? {});
    res.end(typeof data.body === "string" ? data.body : data.body === undefined ? "" : JSON.stringify(data.body));
  });
  await new Promise(resolve => http.listen(0, host, resolve));
  t.after(async () => { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); });
  return "http://" + host + ":" + http.address().port;
}

function harness(t, options = {}) {
  const actions = new Map(), routes = new Map(), summaries = new Map(), storage = new Map(), sent = [];
  let activate, dispose;
  apply({
    kv: { get: key => storage.get(key), set: (key, value) => storage.set(key, structuredClone(value)), delete: key => storage.delete(key),
      list: prefix => [...storage.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })) },
    registerAction: action => actions.set(action.id, action),
    registerRoute: route => routes.set(route.method + " " + route.path, route),
    registerSummary({ id, collect }) { assert.ok(!summaries.has(id)); summaries.set(id, collect); return () => summaries.delete(id); },
    getService: () => ({ async send(notice) { sent.push(notice); return { ok: true }; } }),
    onActivate(fn) { activate = fn; },
    onDispose(fn) { dispose = fn; },
  }, options);
  t.after(() => dispose());
  const call = (id, input = {}) => actions.get(id).handler({ input }, {});
  const route = (method, path, body, id) => {
    assert.equal(routes.get(method + " " + path).auth, "admin");
    return routes.get(method + " " + path).handler({ params: { id }, body });
  };
  const add = async (driver, baseUrl, fields = {}) => {
    const response = await route("POST", "/connections", { driver, baseUrl, name: driver, ...fields });
    assert.ok(response.body.id, JSON.stringify(response.body));
    return response.body;
  };
  return { actions, summaries, storage, sent, activate, call, route, add };
}

test("HTTP uses a direct agent by default and the environment proxy only when selected", async t => {
  let calls = 0, proxyCalls = 0;
  const origin = await server(t, (req, url) => { calls++; return { body: { target: url.pathname, host: req.headers.host } }; });
  const proxy = await server(t, (_req, url) => { proxyCalls++; return { body: { via: "proxy", path: url.pathname } }; });
  const restore = setGlobalProxyFromEnv({ http_proxy: proxy });
  t.after(restore);
  const direct = createClient({ baseUrl: origin + "/prefix" }), opted = createClient({ baseUrl: origin, useProxy: true }, { env: { HTTP_PROXY: proxy } });
  t.after(() => { direct.close(); opted.close(); });
  assert.deepEqual((await direct.request("/version")).body, { target: "/prefix/version", host: new URL(origin).host });
  assert.deepEqual((await opted.request("/version")).body, { via: "proxy", path: "/version" });
  assert.deepEqual([calls, proxyCalls], [1, 1]);
});

test("URL, DNS, redirects, response bounds and credential redaction are enforced", async t => {
  for (const url of ["file:///tmp/test", "https://name:pass@example.test", "http://127.1", "http://169.254.169.254", "http://service:2375", "http://service/a/../b"])
    assert.throws(() => urlFor(url), ConnectorError);
  for (const path of ["//other", "/%2e%2e/admin", "/%252e%252e/admin", "/a%2fb", "/a?query=1", "/a/%5cfile"])
    assert.throws(() => checkPath(path), ConnectorError);
  assert.equal(addressAllowed("192.168.1.9"), true);
  assert.equal(addressAllowed("192.168.1.9", true), false);
  const target = await server(t, (_req, url) => url.pathname === "/redirect" ?
    { status: 302, headers: { location: "http://127.0.0.1/blocked" } } : { body: "X".repeat(2000) });
  const direct = createClient({ baseUrl: target });
  const spoofed = createClient({ baseUrl: "http://tool.invalid" }, { resolve: async () => [{ address: "169.254.169.254", family: 4 }] });
  t.after(() => { direct.close(); spoofed.close(); });
  await assert.rejects(direct.request("/redirect"), { code: "redirect_blocked" });
  await assert.rejects(direct.request("/large", { responseLimit: 512 }), { code: "response_too_large" });
  await assert.rejects(spoofed.request("/version"), { code: "blocked_address" });
  const scrub = redactor(["phrase+fixture"]);
  const clean = scrub({ token: "never-log", text: "Bearer volatile phrase%2Bfixture", shadow: "phrase+fixture" });
  assert.doesNotMatch(JSON.stringify(clean), /never-log|volatile|phrase/);
});

test("qBittorrent renews its SID once and sends only approved control/add requests", async t => {
  let logins = 0, stop = 0, add = 0;
  const base = await server(t, (req, url, body) => {
    assert.equal(req.headers.origin, "http://" + req.headers.host);
    assert.equal(req.headers.referer, req.headers.origin + "/");
    if (url.pathname.endsWith("/auth/login")) {
      assert.equal(new URLSearchParams(body).get("password"), "qbit-fixture-password");
      return { body: "Ok.", headers: { "set-cookie": "SID=fixture-qbit-sid" + ++logins + "; HttpOnly" } };
    }
    if (req.headers.cookie === "SID=fixture-qbit-sid1") return { status: 403, body: "bad" };
    assert.equal(req.headers.cookie, "SID=fixture-qbit-sid2");
    if (url.pathname.endsWith("/app/version")) return { body: "v5.1.2" };
    if (url.pathname.endsWith("/transfer/info")) return { body: { dl_info_speed: 1024, up_info_speed: 512 } };
    if (url.pathname.endsWith("/torrents/info")) return { body: [{ name: "fixture-qbit-sid2", state: "downloading", progress: .3 }] };
    if (url.pathname.endsWith("/torrents/stop")) { stop++; assert.equal(req.method, "POST"); return { body: "" }; }
    if (url.pathname.endsWith("/torrents/add")) { add++; assert.match(new URLSearchParams(body).get("urls"), /^magnet:/); return { body: "Ok." }; }
    assert.fail(url.pathname);
  });
  const f = harness(t);
  const record = await f.add("qbittorrent", base, { config: { username: "admin" }, secrets: { password: "qbit-fixture-password" } });
  const result = await f.call("qbit_status");
  assert.equal(result.ok, true);
  assert.equal(result.data.tasks[0].name, "[REDACTED]");
  assert.equal((await f.call("qbit_control", { operation: "pause", hashes: ["a".repeat(40)] })).ok, true);
  assert.equal((await f.call("qbit_add", { urls: ["magnet:?xt=urn:btih:" + "a".repeat(40)], paused: true })).ok, true);
  assert.equal((await f.call("qbit_control", { operation: "delete" })).ok, false);
  assert.deepEqual([logins, stop, add], [2, 1, 1]);
  assert.doesNotMatch(JSON.stringify(record), /qbit-fixture-password/);
  assert.equal(f.actions.get("qbit_add").risk, "write");
});

test("Jellyfin reads version, counts, playback and recent items before a mock scan", async t => {
  let scans = 0;
  const base = await server(t, (req, url) => {
    assert.equal(req.headers["x-emby-token"], "jellyfin-fixture");
    if (url.pathname === "/System/Info") return { body: { Version: "10.11.0" } };
    if (url.pathname === "/Items/Counts") return { body: { MovieCount: 4, SeriesCount: 2 } };
    if (url.pathname === "/Sessions") return { body: [{ UserName: "Viewer", NowPlayingItem: { Name: "Movie" } }] };
    if (url.pathname === "/Items") return { body: { Items: [{ Name: "New media", Type: "Movie" }] } };
    if (url.pathname === "/Library/Refresh") { assert.equal(req.method, "POST"); scans++; return { status: 204 }; }
    assert.fail(url.pathname);
  });
  const f = harness(t); await f.add("jellyfin", base, { secrets: { apiKey: "jellyfin-fixture" } });
  const status = (await f.call("jellyfin_status")).data;
  assert.deepEqual([status.counts.movies, status.playingCount, status.recent[0].name], [4, 1, "New media"]);
  assert.equal((await f.call("jellyfin_scan")).ok, true);
  assert.equal(scans, 1);
});

test("credential-less records can be saved before setup and do not query the service", async t => {
  const fixture = harness(t);
  const baseUrl = "http://jellyfin:8096";
  const draft = await fixture.add("jellyfin", baseUrl, { enabled: false });
  assert.equal(draft.needsCredentials, true);
  assert.equal(fixture.summaries.size, 0);
  assert.equal((await fixture.route("POST", "/connections/:id/test", {}, draft.id)).body.error, "credentials_required");
  assert.deepEqual((await fixture.call("list")).data.connectors, []);
  const invalid = await fixture.route("PUT", "/connections/:id", { ...draft, enabled: true }, draft.id);
  assert.equal(invalid.body.error, "credentials_required");
  const completed = await fixture.route("PUT", "/connections/:id", {
    ...draft, enabled: true, secrets: { apiKey: "fixture-jellyfin-key" },
  }, draft.id);
  assert.equal(completed.body.needsCredentials, false);
  assert.equal(fixture.summaries.size, 1);
  assert.doesNotMatch(JSON.stringify(completed.body), /fixture-jellyfin-key/);
});

test("Mihomo probes and only switches an existing Selector member in mock", async t => {
  let switches = 0;
  const proxies = { Pick: { type: "Selector", now: "A", all: ["A", "B"] }, Auto: { type: "URLTest", all: ["A"], now: "A" }, A: { type: "Trojan" } };
  const base = await server(t, (req, url, raw) => {
    assert.equal(req.headers.authorization, "Bearer mihomo-fixture");
    if (url.pathname === "/version") return { body: { version: "1.19.0" } };
    if (url.pathname === "/configs") return { body: { mode: "rule", secret: "must-not-return" } };
    if (url.pathname === "/proxies") return { body: { proxies } };
    if (url.pathname === "/connections") return { body: { connections: [{ id: "1" }] } };
    if (url.pathname === "/proxies/A/delay") return { body: { delay: 61 } };
    if (url.pathname === "/group/Auto/delay") return { body: { A: 64 } };
    if (url.pathname === "/proxies/Pick") { assert.equal(req.method, "PUT"); assert.equal(JSON.parse(raw).name, "B"); switches++; return { status: 204 }; }
    assert.fail(url.pathname);
  });
  const f = harness(t);
  await f.add("mihomo", base, { secrets: { secret: "mihomo-fixture" }, config: { defaultGroup: "Pick" } });
  const status = await f.call("mihomo_proxies");
  assert.equal(status.data.selected, "A");
  assert.equal(status.data.connections, 1);
  assert.doesNotMatch(JSON.stringify(status), /must-not-return|mihomo-fixture/);
  assert.equal((await f.call("mihomo_test_delay", { name: "A" })).data.delay, 61);
  assert.deepEqual((await f.call("mihomo_test_delay", { group: "Auto" })).data.delay, { A: 64 });
  for (const [group, name] of [["Auto", "A"], ["Pick", "outsider"]])
    assert.equal((await f.call("mihomo_switch", { group, name })).ok, false);
  assert.equal((await f.call("mihomo_switch", { group: "Pick", name: "B" })).ok, true);
  assert.equal(switches, 1);
});

test("MoviePilot supports header token and JWT renewal with optional endpoint fallback", async t => {
  let logins = 0, subscriptions = 0;
  const base = await server(t, (req, url, raw) => {
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/login/access-token") return { body: { access_token: "jwt-fixture-" + ++logins } };
    if (req.headers["x-api-key"] === "movie-fixture-token") {
      if (path === "/subscribe/list") return { body: { success: true, data: { items: [{ name: "Token subscription" }], total: 1 } } };
      if (path === "/history/transfer") return { body: { success: true, data: { list: [{ title: "Imported fixture" }], total: 40 } } };
      return { status: 401 };
    }
    if (req.headers.authorization === "Bearer jwt-fixture-1") return { status: 401 };
    assert.equal(req.headers.authorization, "Bearer jwt-fixture-2");
    if (path === "/system/version") return { body: { version: "v3" } };
    if (path === "/subscribe/" && req.method === "GET") return { body: [{ name: "JWT subscription", tmdbid: 11 }] };
    if (path === "/subscribe/" && req.method === "POST") { assert.equal(JSON.parse(raw).tmdbid, 11); subscriptions++; return { body: { success: true, data: { id: 9 } } }; }
    if (path === "/media/search") return { body: { results: [{ title: url.searchParams.get("title") }] } };
    if (path === "/history/transfer/") return { body: { data: [{ title: "Imported" }] } };
    return { status: 404 };
  });
  const f = harness(t);
  const api = await f.add("moviepilot", base, { config: { authentication: "token" }, secrets: { apiToken: "movie-fixture-token" } });
  const jwt = await f.add("moviepilot", base, { config: { authentication: "login", username: "fixture" }, secrets: { password: "fixture-password" } });
  assert.equal((await f.call("moviepilot_status")).summary, "connector_id_required");
  const tokenStatus = (await f.call("moviepilot_status", { connectorId: api.id })).data;
  assert.equal(tokenStatus.subscriptions[0].name, "Token subscription");
  assert.equal(tokenStatus.transfers[0].name, "Imported fixture");
  assert.equal(tokenStatus.totals.transfers, 40);
  const status = (await f.call("moviepilot_status", { connectorId: jwt.id })).data;
  assert.equal(status.transfers[0].name, "Imported");
  assert.equal(status.totals.downloading, undefined);
  assert.equal((await f.call("moviepilot_search", { connectorId: jwt.id, keyword: "Example" })).data.items[0].name, "Example");
  assert.equal((await f.call("moviepilot_subscribe", { connectorId: jwt.id, name: "Example", type: "movie", tmdbid: 11 })).data.id, 9);
  assert.deepEqual([logins, subscriptions], [2, 1]);
});

test("Custom HTTP enforces declared methods, retains only same-origin credentials and conceals secrets", async t => {
  let puts = 0;
  const base = await server(t, (req, url) => {
    assert.equal(req.headers["x-fixture-key"], "custom-fixture-key");
    if (url.pathname === "/health") return { body: { ok: true } };
    if (url.pathname === "/read") return { body: { detail: "custom-fixture-key", cookie: "unexpected" } };
    if (url.pathname === "/submit") { assert.equal(req.method, "PUT"); puts++; return { body: { done: true } }; }
    assert.fail(url.pathname);
  });
  const config = { authentication: "header", headerName: "X-Fixture-Key", healthPath: "/health", endpoints: [
    { id: "query", name: "Read fixture", method: "GET", risk: "read", path: "/read" },
    { id: "submit", name: "Submit fixture", method: "PUT", risk: "write", path: "/submit" },
  ] };
  const f = harness(t);
  const custom = await f.add("custom-http", base, { config, secrets: { token: "custom-fixture-key" } });
  assert.deepEqual(custom.stored, ["token"]);
  assert.equal((await f.call("http_read", { endpointId: "query" })).data.body.detail, "[REDACTED]");
  assert.equal((await f.call("http_write", { endpointId: "query" })).ok, false);
  assert.equal((await f.call("http_write", { endpointId: "submit", body: { count: 1 } })).ok, true);
  const edited = await f.route("PUT", "/connections/:id", { ...custom, config, secrets: { token: "" }, allowWrites: false }, custom.id);
  assert.deepEqual(edited.body.stored, ["token"]);
  assert.equal((await f.call("http_write", { connectorId: custom.id, endpointId: "submit" })).summary, "write_disabled");
  assert.equal(puts, 1);
  for (const row of [{ method: "DELETE", path: "/read", risk: "write" }, { method: "POST", path: "/purge", risk: "write" },
    { method: "GET", path: "/%2e%2e/admin", risk: "read" }])
    assert.throws(() => cleanRecord(custom.id, { ...custom, config: { ...config, endpoints: [{ id: "one", name: "X", ...row }] },
      secrets: { token: "custom-fixture-key" } }), ConnectorError);
  const stored = f.storage.get("connector:" + custom.id);
  assert.throws(() => cleanRecord(custom.id, { ...custom, baseUrl: "https://other.example", config }, stored),
    { code: "credentials_required" });
  assert.doesNotMatch(JSON.stringify(await f.call("list")), /custom-fixture-key/);
});

test("raw and declared reads reuse all five managed transports", async t => {
  const mock = harness(t);
  const scenarios = [
    ["qbittorrent", "/api/v2/torrents/trackers", [{ url: "https://tracker.example/announce", status: 4, msg: "Not registered" }],
      { config: { username: "fixture" }, secrets: { password: "qbit-fixture" } }, "cookie", "SID=fixture-session"],
    ["jellyfin", "/Items", { Items: [{ Name: "Fixture", Path: "/library/a", MediaStreams: [{ Type: "Subtitle" }] }], TotalRecordCount: 1 },
      { secrets: { apiKey: "jelly-fixture" } }, "authorization", 'MediaBrowser Token="jelly-fixture"'],
    ["moviepilot", "/api/v1/history/transfer", { success: true, message: "", data: { total: 1, list: [transfer(false)] } },
      { config: { authentication: "token" }, secrets: { apiToken: "movie-fixture" } }, "x-api-key", "movie-fixture"],
    ["mihomo", "/connections", { downloadTotal: 2048, uploadTotal: 128,
      connections: [{ metadata: { host: "service.example" }, chains: ["DIRECT"], rule: "Domain", rulePayload: "service.example" }] },
      { secrets: { secret: "mihomo-fixture" } }, "authorization", "Bearer mihomo-fixture"],
    ["custom-http", "/health", { ok: true },
      { config: { authentication: "header", headerName: "X-Fixture" }, secrets: { token: "http-fixture" } }, "x-fixture", "http-fixture"],
  ];
  for (const [driver, path, body, fields, header, expected] of scenarios) {
    let released = 0;
    const base = await server(t, (req, url) => {
      if (url.pathname === "/api/v2/auth/login" && driver === "qbittorrent") {
        assert.equal(req.method, "POST");
        return { body: "Ok.", headers: { "set-cookie": "SID=fixture-session; HttpOnly" } };
      }
      assert.equal(req.method, "GET");
      assert.equal(url.pathname, path);
      assert.equal(req.headers[header], expected);
      released++;
      return { body };
    });
    const row = await mock.add(driver, base, { ...fields, allowWrites: false, config: {
      ...fields.config, endpoints: [{ id: "diag", name: "Diagnostics", path, risk: "read", method: "GET" }],
    } });
    const raw = (await mock.call("query", { connectorId: row.id, path })).data;
    const declared = await mock.call("http_read", { connectorId: row.id, endpointId: "diag" });
    assert.deepEqual(raw.data, body);
    assert.deepEqual(declared.data.body, body);
    assert.equal(released, 2);
    assert.equal(row.actions.find(action => action.id === "connectors.query").risk, "read");
    assert.equal(row.actions.some(action => action.id === "connectors.http_write"), false);
  }
});

// MoviePilot v3 /history/transfer schema confirmed by a read-only QNAP probe.
// Replace private titles, paths, and error text with examples, keeping field types.
function transfer(status) {
  return { id: status ? 2 : 1, title: "Fixture title", status,
    src: "/downloads/fixture.mkv", dest: status ? "/library/fixture.mkv" : null,
    type: "电影", mode: "link", date: "2026-11-29 12:10:00",
    errmsg: status ? "" : "Cannot create hard link", failure_stage: status ? null : "transfer",
    recovery_action: status ? null : "retry", retry_count: 0, retry_exhausted: false, auto_paused: false };
}

test("filtered MoviePilot queries scan real-shaped envelopes without losing false or diagnostic fields", async t => {
  let pages = [];
  const base = await server(t, (req, url) => {
    const path = url.pathname;
    if (path === "/api/v1/subscribe/list") return { body: { success: true, message: "", data: [] } };
    if (path !== "/api/v1/history/transfer") return { status: 404 };
    const page = Number(url.searchParams.get("page") ?? 1);
    pages.push(page);
    const row = transfer(page === 1);
    if (!row.status) row.errmsg += " (api_key=runtime-fixture)";
    const list = [{ ...row, debug: { privateKey: "never-return", password: "never-return" } }];
    return { body: { success: true, message: "", data: { total: 30, list } } };
  });
  const f = harness(t);
  const record = await f.add("moviepilot", base, { secrets: { apiToken: "runtime-fixture" } });
  const common = { connectorId: record.id, path: "/api/v1/history/transfer", query: { page: 1, count: 1 }, limit: 2 };
  const filters = { field: "status", equals: false };
  // Loom expands `x-secret` across every query value. Removing credentials
  // by key must not mask pagination values and unrelated upstream diagnostics.
  assert.equal(f.actions.get("query").input_schema.properties.query["x-secret"], undefined);
  const { data } = await f.call("query", { ...common, filter: filters });
  assert.deepEqual(pages, [1, 2, 3]);
  assert.deepEqual([data.pagesScanned, data.scannedRows, data.returnedRows, data.upstreamTotal, data.scanComplete],
    [3, 3, 2, 30, false]);
  assert.equal(data.data.data.list[0].failure_stage, "transfer");
  assert.deepEqual(data.data.data.list.map(row => [row.status, row.src, row.dest]),
    [[false, "/downloads/fixture.mkv", null], [false, "/downloads/fixture.mkv", null]]);
  assert.match(data.data.data.list[0].errmsg, /Cannot create hard link/);
  assert.doesNotMatch(JSON.stringify(data), /never-return|runtime-fixture/);
  assert.deepEqual(data.data.data.list[0].debug, { privateKey: "[REDACTED]", password: "[REDACTED]" });
  pages = [];
  const noHits = await f.call("query", { ...common, filter: { field: "errmsg", contains: "does not match" } });
  assert.equal(noHits.data.returnedRows, 0);
  assert.deepEqual(pages, [1, 2, 3, 4, 5]);
  const route = await f.route("POST", "/connections/:id/query", { ...common, filter: filters }, record.id);
  assert.equal(route.body.data.data.list[0].status, false);
  pages = [];
  const summary = (await f.call("moviepilot_status", { connectorId: record.id })).data;
  assert.equal(summary.transfers[0].status, true);
  assert.equal(summary.totals.transfers, 30);
});

test("raw GET guard rejects sensitive, mutating and traversing endpoints and limits intact records", async t => {
  let calls = 0;
  const base = await server(t, (req, url) => {
    calls++;
    assert.equal(req.method, "GET");
    assert.equal(url.pathname, "/connections");
    return { body: { downloadTotal: 2048, connections: Array.from({ length: 50 }, (_, id) =>
      ({ id: String(id), metadata: { host: "a".repeat(1500) }, rule: "Match" })) } };
  });
  const f = harness(t);
  const row = await f.add("mihomo", base);
  const request = (path, params = {}) => f.call("query", { connectorId: row.id, path, ...params });
  for (const path of ["//other", "/%2e%2e/admin", "/%2561uth/login", "/%61uth/token",
    "/api/v2/app/preferences", "/%63onfigs/secrets", "/connections;method=DELETE", "/filePrio", "/renameFile"])
    assert.equal((await request(path)).ok, false, path);
  assert.equal((await request("/connections", { method: "POST" })).ok, false);
  assert.equal((await request("/connections", { query: { _method: "DELETE" } })).ok, false);
  assert.equal((await request("/connections", { filter: { field: "token", equals: false } })).ok, false);
  assert.equal(calls, 0);
  const { data } = await request("/connections", { limit: 50 });
  assert.ok(data.truncated && data.returnedRows > 0 && data.returnedRows < 50);
  assert.equal(data.totalMatched, 50);
  assert.equal(data.data.connections[0].metadata.host.length, 1500);
  assert.ok(Buffer.byteLength(JSON.stringify(data)) <= 32 * 1024);
});

test("runtime cards toggle immediately, cache reads and alert only after two offline polls", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = 10000, down = false, checked = 0;
  const f = harness(t, { clock: () => clock, pollMs: 20, makeClient() {
    return { async request() {
      checked++;
      if (down) throw new ConnectorError("connection_timeout");
      return { body: null, latencyMs: 10 };
    }, close() {} };
  } });
  const base = "http://my-tool.test";
  const saved = await f.add("custom-http", base, { alertOnOffline: true });
  assert.equal(f.summaries.size, 1);
  const read = () => [...f.summaries.values()][0]({ locale: "en" });
  assert.equal((await read()).status, "ok");
  assert.equal((await read()).metrics[0].value, "10 ms");
  assert.equal(checked, 1);
  await f.route("PUT", "/connections/:id", { ...saved, enabled: false }, saved.id);
  assert.equal(f.summaries.size, 0);
  await f.route("PUT", "/connections/:id", { ...saved, enabled: true }, saved.id);
  assert.equal(f.summaries.size, 1);
  f.activate();
  down = true;
  const tick = async () => { t.mock.timers.tick(20); await flush(); };
  await tick(); assert.equal(f.sent.length, 0);
  await tick(); assert.equal(f.sent.length, 1);
  await tick(); assert.equal(f.sent.length, 1);
  clock += 30 * 60000;
  await tick(); assert.equal(f.sent.length, 2);
  await f.route("DELETE", "/connections/:id", undefined, saved.id);
  assert.equal(f.summaries.size, 0);
});
