import { validateHeaderName, validateHeaderValue } from "node:http";
import { ConnectorError, checkPath, urlFor } from "./client.mjs";
import { assertion, object, string } from "./drivers/common.mjs";
import { queryPath } from "./query.mjs";

export const kinds = ["qbittorrent", "jellyfin", "mihomo", "moviepilot", "custom-http"];
export const writeModes = ["read_only", "safe_writes", "managed_writes"];
export function effectiveWriteMode(record) {
  if (record.writeMode !== undefined) return writeModes.includes(record.writeMode) ? record.writeMode : "read_only";
  return record.allowWrites === false ? "read_only" : "safe_writes";
}
export const credentialFields = {
  qbittorrent: ["password"], jellyfin: ["apiKey"], mihomo: ["secret"],
  moviepilot: ["apiToken", "password"], "custom-http": ["token", "password"],
};
const unsafeHeader = /^(?:cookie2?|set-cookie2?|host|forwarded|x-forwarded-.*|proxy-.*|connection|keep-alive|upgrade|expect|trailer|te|transfer-encoding|content-.*|origin|referer|accept.*|x-http-method.*)$/i;
const unsafeEndpoint = /^(?:delete|destroy|remove|purge|wipe|clear|truncate|reset|restore|shutdown|restart|reboot|config(?:uration|s)?|settings|preferences|exec|command|shell|rpc)(?:$|[-_.A-Z])/i;
const endpointId = /^[a-z][a-z0-9_-]{0,39}$/;

function endpointPath(path) {
  const decoded = checkPath(path);
  if (decoded.split("/").some(part => unsafeEndpoint.test(part)))
    throw new ConnectorError("endpoint_not_allowed");
  return path;
}

function customConfig(raw) {
  const authentication = raw.authentication ?? "none";
  assertion(["none", "bearer", "header", "basic"].includes(authentication), "invalid_authentication");
  const headerName = string(raw.headerName, 80);
  if (authentication === "header") {
    try { validateHeaderName(headerName); } catch { throw new ConnectorError("invalid_header"); }
    assertion(!unsafeHeader.test(headerName), "invalid_header");
  }
  return { authentication, ...(authentication === "header" && { headerName }),
    ...(authentication === "basic" && { username: string(raw.username, 120) }),
    healthPath: raw.healthPath ? endpointPath(raw.healthPath) : "" };
}

function configuredEndpoints(raw, kind, base) {
  const endpoints = raw ?? [];
  assertion(Array.isArray(endpoints) && endpoints.length <= 20, "invalid_endpoints");
  const ids = new Set();
  return endpoints.map(row => {
    assertion(object(row) && typeof row.id === "string" && endpointId.test(row.id) &&
      !ids.has(row.id) && string(row.name, 80), "invalid_endpoints");
    ids.add(row.id);
    const { method, risk } = row;
    assertion(method === "GET" && risk === "read" || ["POST", "PUT"].includes(method) && risk === "write", "invalid_endpoint_risk");
    return { id: row.id, name: string(row.name, 80), description: string(row.description, 320),
      method, risk, path: queryPath(endpointPath(row.path), kind, risk === "write", base.pathname) };
  });
}

function configuration(kind, raw) {
  if (kind === "custom-http") return customConfig(raw);
  if (kind === "mihomo") return { defaultGroup: string(raw.defaultGroup, 150) };
  if (kind === "moviepilot") {
    const authentication = raw.authentication ?? "token";
    assertion(["token", "login"].includes(authentication), "invalid_authentication");
    return { authentication, ...(authentication === "login" && { username: string(raw.username, 120) }) };
  }
  if (kind === "qbittorrent") return { username: string(raw.username, 120) };
  return {};
}

function allowedSecrets(kind, config) {
  if (kind === "moviepilot") return config.authentication === "token" ? ["apiToken"] : ["password"];
  if (kind === "custom-http") return config.authentication === "basic" ? ["password"] :
    ["bearer", "header"].includes(config.authentication) ? ["token"] : [];
  if (kind === "qbittorrent" && !config.username) return [];
  return credentialFields[kind];
}

export function credentialsMissing({ driver, config, secrets }) {
  const requiresUser = driver === "moviepilot" && config.authentication === "login" ||
    driver === "custom-http" && config.authentication === "basic";
  return (requiresUser && !config.username) ||
    (driver !== "mihomo" && allowedSecrets(driver, config).some(key => !secrets[key]));
}

function parseSecrets(body, old, base, kind, config) {
  const changes = body.secrets ?? {};
  const clear = body.clearSecrets ?? [];
  assertion(object(changes) && Array.isArray(clear) && clear.every(key => credentialFields[kind].includes(key)) &&
    Object.keys(changes).every(key => credentialFields[kind].includes(key)), "invalid_credentials");
  const usable = allowedSecrets(kind, config);
  const previous = old?.driver === kind && new URL(old.baseUrl).origin === base.origin ? old.secrets : {};
  const secrets = {};
  for (const key of usable) {
    const input = changes[key];
    assertion(input === undefined || typeof input === "string" && input.length <= 4096 &&
      !/[\u0000-\u001f\u007f]/.test(input), "invalid_credentials");
    if (clear.includes(key)) continue;
    const value = input || previous[key];
    if (!value) continue;
    if (key !== "password") {
      try { validateHeaderValue(key, value); } catch { throw new ConnectorError("invalid_credentials"); }
      if (kind === "jellyfin") assertion(!/["\\]/.test(value), "invalid_credentials");
    }
    secrets[key] = value;
  }
  assertion(kind !== "custom-http" || config.authentication !== "basic" || !config.username?.includes(":"), "invalid_credentials");
  return secrets;
}

export function cleanRecord(id, body, old) {
  assertion(object(body) && kinds.includes(body.driver) && string(body.name, 80), "invalid_connector");
  const bool = (key, fallback) => {
    const value = body[key] ?? old?.[key] ?? fallback;
    assertion(typeof value === "boolean", "invalid_connector");
    return value;
  };
  const base = urlFor(body.baseUrl);
  const webUrl = body.webUrl ? urlFor(body.webUrl, { web: true }).href : undefined;
  const raw = object(body.config) ? body.config : {};
  const config = { ...configuration(body.driver, raw), endpoints: configuredEndpoints(raw.endpoints, body.driver, base) };
  if (Object.hasOwn(body, "writeMode")) assertion(writeModes.includes(body.writeMode), "invalid_write_mode");
  else if (Object.hasOwn(body, "allowWrites")) assertion(typeof body.allowWrites === "boolean", "invalid_write_mode");
  const writeMode = Object.hasOwn(body, "writeMode") || Object.hasOwn(body, "allowWrites") ?
    effectiveWriteMode(body) : effectiveWriteMode(old ?? {});
  const record = {
    id, name: string(body.name, 80), driver: body.driver, baseUrl: base.href, webUrl,
    enabled: bool("enabled", true), showInDashboard: bool("showInDashboard", true),
    alertOnOffline: bool("alertOnOffline", false), useProxy: bool("useProxy", false),
    writeMode, allowWrites: writeMode !== "read_only", config, secrets: parseSecrets(body, old, base, body.driver, config),
  };
  assertion(!record.enabled || !credentialsMissing(record), "credentials_required");
  return record;
}
