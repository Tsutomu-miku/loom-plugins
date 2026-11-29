import { ConnectorError } from "../client.mjs";

export const string = (value, limit = 120) => typeof value === "string" ? value.trim().slice(0, limit) : undefined;
export const number = value => typeof value === "number" && Number.isFinite(value) ? value : undefined;
export const list = value => Array.isArray(value) ? value : [];
export const object = value => value && typeof value === "object" && !Array.isArray(value);
export const metric = (zh, en, value) => ({ zh, en, value });
export const optional = async fn => {
  try { return await fn(); } catch (error) { if (error.status === 404 || error.status === 405) return undefined; throw error; }
};
export async function variants(request, paths, options) {
  let last;
  for (const path of paths) {
    try { return await request(path, options); }
    catch (error) {
      if (error.status !== 404 && error.status !== 405) throw error;
      last = error;
    }
  }
  throw last ?? new ConnectorError("endpoint_unavailable");
}
export function assertion(condition, code = "invalid_input") {
  if (!condition) throw new ConnectorError(code);
}
export const rate = value => !Number.isFinite(value) ? "—" : value < 1024 ?
  value + " B/s" : value < 1024 ** 2 ? (value / 1024).toFixed(1) + " KiB/s" : (value / 1024 ** 2).toFixed(1) + " MiB/s";

// One shared login per connector, with one refresh after an authenticated
// request is rejected. Authentication secrets never leave this closure.
export function authenticated(request, { login, header, refreshOn, remember }) {
  let token, pending;
  const acquire = signal => {
    if (token) return Promise.resolve(token);
    pending ??= login(signal).then(value => {
      if (!value) throw new ConnectorError("authentication_failed");
      remember(value);
      token = value;
      return value;
    }).finally(() => { pending = undefined; });
    return pending;
  };
  return async (path, options = {}) => {
    const used = await acquire(options.signal);
    const attempt = current => request(path, { ...options, headers: { ...options.headers, ...header(current) } });
    try { return await attempt(used); }
    catch (error) {
      if (!refreshOn.includes(error.status)) throw error;
      if (token === used) token = undefined;
      return attempt(await acquire(options.signal));
    }
  };
}
