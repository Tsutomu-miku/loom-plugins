import { lookup } from "node:dns/promises";
import { Agent as HttpAgent, request as requestHttp } from "node:http";
import { Agent as HttpsAgent, request as requestHttps } from "node:https";
import { BlockList, isIP } from "node:net";

export class ConnectorError extends Error {
  constructor(code, status, details) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const sensitiveKey = /authorization|authentication|cookie|password|passwd|secret|(?:api|private)[-_]?key|token|passkey|credential|jwt|sessionId/i;
const maxBody = 2 * 1024 * 1024;
const blocked = new BlockList(), privateNetworks = new BlockList(), routable6 = new BlockList();
for (const [ip, prefix] of [["0.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["224.0.0.0", 3], ["100.64.0.0", 10]])
  blocked.addSubnet(ip, prefix);
blocked.addAddress("168.63.129.16");
blocked.addAddress("fd00:ec2::254", "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("2001::", 32, "ipv6");
for (const [ip, prefix] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]]) privateNetworks.addSubnet(ip, prefix);
privateNetworks.addSubnet("fc00::", 7, "ipv6");
routable6.addSubnet("2000::", 3, "ipv6");
routable6.addSubnet("fc00::", 7, "ipv6");

const loopback = name => ["localhost", "127.0.0.1", "::1"].includes(name);
const localAddress = ip => ip === "127.0.0.1" || ip === "::1";
export const hostOf = url => url.hostname.replace(/^\[|\]$/g, "");
export function addressAllowed(ip, publicOnly = false) {
  const version = isIP(ip);
  if (!version) return false;
  const kind = version === 6 ? "ipv6" : "ipv4";
  return (version === 4 || routable6.check(ip, "ipv6")) && !blocked.check(ip, kind) &&
    (!publicOnly || !privateNetworks.check(ip, kind));
}

export function urlFor(value, { web = false } = {}) {
  if (typeof value !== "string" || value.length > 2048 ||
      !/^https?:\/\//i.test(value) || /[\u0000-\u0020\\]/.test(value)) throw new ConnectorError("invalid_url");
  let url;
  try { url = new URL(value); } catch { throw new ConnectorError("invalid_url"); }
  const rawPath = value.match(/^https?:\/\/[^/?#]+([^?#]*)/i)?.[1] || "/";
  if (!web) checkPath(rawPath);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (!web && (url.search || url.hash)) || [...url.searchParams.keys()].some(key => sensitiveKey.test(key)))
    throw new ConnectorError("invalid_url");
  const host = hostOf(url);
  if (!web && host === "127.0.0.1" && !/^https?:\/\/127\.0\.0\.1(?=[:/?#]|$)/i.test(value))
    throw new ConnectorError("blocked_address");
  if (!web && ((!loopback(host) && ((isIP(host) && !addressAllowed(host)) || /^(?:localhost|metadata)(?:\.|$)/i.test(host))) ||
      ["2375", "2376"].includes(url.port))) throw new ConnectorError("blocked_address");
  return url;
}

export function checkPath(path) {
  if (typeof path !== "string" || path.length > 500 || !path.startsWith("/") || /[?#\\\s\u0000-\u001f]/.test(path))
    throw new ConnectorError("invalid_path");
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { throw new ConnectorError("invalid_path"); }
  if (path.includes("//") || /%2f/i.test(path) || /[%?#\\\u0000-\u001f\u007f]/.test(decoded) ||
      decoded.split("/").some(part => part === "." || part === ".."))
    throw new ConnectorError("invalid_path");
  return decoded;
}

export function pathPart(value) {
  if (typeof value !== "string" || !value || value.length > 180 || /[/%\\?#\u0000-\u001f\u007f]/.test(value) ||
      value === "." || value === "..") throw new ConnectorError("invalid_name");
  return encodeURIComponent(value);
}

function withAbort(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function permittedHost(host, signal, resolve, publicOnly) {
  const rows = isIP(host) ? [{ address: host, family: isIP(host) }] :
    await withAbort(resolve(host, { all: true }), signal);
  const allowed = !publicOnly && loopback(host) ? localAddress : ip => addressAllowed(ip, publicOnly);
  if (!rows.length || rows.some(({ address }) => !allowed(address)))
    throw new ConnectorError("blocked_address");
  return (rows.find(row => row.family === 4) ?? rows[0]).address;
}

// An upstream may resolve independently. Only ordinary public targets are
// accepted for the two actions that pass an HTTP URL to another service.
export async function checkPublicTarget(value, signal, resolve = lookup) {
  const url = urlFor(value, { web: true });
  const stop = AbortSignal.any([AbortSignal.timeout(2500), ...(signal ? [signal] : [])]);
  try { await permittedHost(hostOf(url), stop, resolve, true); }
  catch (error) { throw classify(error, stop); }
  return url.href;
}

function classify(error, timeout) {
  if (error instanceof ConnectorError) return error;
  if (timeout.aborted || error?.code === "ETIMEDOUT") return new ConnectorError("connection_timeout");
  if (["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL"].includes(error?.code)) return new ConnectorError("dns_failed");
  if (/CERT|TLS|SSL/.test(error?.code ?? "")) return new ConnectorError("tls_error");
  if (error?.name === "AbortError") return new ConnectorError("cancelled");
  return new ConnectorError("connection_failed");
}

export function createClient(record, { resolve = lookup, env = process.env } = {}) {
  const base = urlFor(record.baseUrl);
  const makeAgent = (Agent, proxy) => new Agent({ keepAlive: false,
    proxyEnv: proxy ? { http_proxy: proxy, https_proxy: proxy } : {} });
  const proxied = record.useProxy && !loopback(hostOf(base));
  const proxy = proxied ? (base.protocol === "https:" ?
    env.https_proxy || env.HTTPS_PROXY : env.http_proxy || env.HTTP_PROXY) : undefined;
  const transport = base.protocol === "https:" ? requestHttps : requestHttp;
  const agent = makeAgent(base.protocol === "https:" ? HttpsAgent : HttpAgent, proxy);
  const stop = new AbortController();
  async function request(path, { method = "GET", query, json, form, headers, signal, timeoutMs = 4500,
    responseLimit = maxBody, captureErrors = false } = {}) {
    checkPath(path);
    if (!["GET", "POST", "PUT"].includes(method)) throw new ConnectorError("invalid_method");
    if (proxied && !proxy) throw new ConnectorError("proxy_unconfigured");
    const url = new URL(base.origin + base.pathname.replace(/\/$/, "") + path);
    if (query) for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null)
      url.searchParams.set(key, String(value));
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = AbortSignal.any([timeout, stop.signal, ...(signal ? [signal] : [])]);
    try {
      const name = hostOf(url);
      const target = await permittedHost(name, combined, resolve);
      const body = json === undefined ? form === undefined ? undefined : new URLSearchParams(form).toString() : JSON.stringify(json);
      if (body && Buffer.byteLength(body) > 128 * 1024) throw new ConnectorError("request_too_large");
      const started = performance.now();
      return await new Promise((resolveReply, reject) => {
        const req = transport(url, {
          hostname: target, servername: !isIP(name) ? name : undefined, method, agent, signal: combined,
          headers: { accept: "application/json, text/plain, */*",
            "accept-encoding": "identity", ...headers, host: url.host,
            ...(body !== undefined && { "content-type": json === undefined ?
              "application/x-www-form-urlencoded" : "application/json", "content-length": Buffer.byteLength(body) }) },
        }, res => {
          const status = res.statusCode;
          if (status >= 300 && status < 400) { reject(new ConnectorError("redirect_blocked", status)); res.destroy(); return; }
          if ((status < 200 || status >= 300) && (!captureErrors || status === 401 || status === 403)) {
            reject(new ConnectorError(status === 401 || status === 403 ? "authentication_failed" :
              status === 404 ? "endpoint_unavailable" : "upstream_http", status)); res.destroy(); return;
          }
          const data = [];
          let received = 0;
          res.on("error", reject);
          res.on("aborted", () => reject(new ConnectorError("connection_failed")));
          res.on("data", chunk => {
            received += chunk.length;
            if (received > responseLimit) { reject(new ConnectorError("response_too_large")); res.destroy(); return; }
            data.push(chunk);
          });
          res.on("end", () => {
            const text = Buffer.concat(data).toString("utf8");
            let body;
            try { body = JSON.parse(text); } catch { body = text || null; }
            resolveReply({ body, headers: res.headers, status, latencyMs: Math.max(1, Math.round(performance.now() - started)) });
          });
        });
        req.on("error", reject);
        req.end(body);
      });
    } catch (error) { throw classify(error, timeout); }
  }
  return { request, close() { stop.abort(); agent.destroy(); } };
}

const inlineSecret = /\b(Bearer |Basic )[^\s"',;]+|\b((?:[\w-]*)(?:password|passwd|token|secret|(?:api|private)[-_]?key|passkey|cookie|jwt)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi;
export function redactor(values, { upstream = false } = {}) {
  const known = [...new Set(values.filter(Boolean).flatMap(value =>
    [value, encodeURIComponent(value), new URLSearchParams({ x: value }).toString().slice(2)]))].sort((a, b) => b.length - a.length);
  const text = raw => {
    let cleaned = raw;
    for (const value of known) cleaned = cleaned.replaceAll(value, "[REDACTED]");
    return cleaned.replace(inlineSecret, (_, scheme, key) => (scheme || key) + "[REDACTED]");
  };
  function redact(input, depth = 0) {
    if (typeof input === "string") return text(input);
    if (!input || typeof input !== "object") return input;
    if (depth >= 30) return null;
    if (Array.isArray(input)) return input.map(item => redact(item, depth + 1));
    return Object.fromEntries(Object.entries(input).map(([key, value]) => [text(key),
      sensitiveKey.test(key) && (upstream || !["needsCredentials", "authentication"].includes(key)) ?
        "[REDACTED]" : redact(value, depth + 1)]));
  }
  return redact;
}
