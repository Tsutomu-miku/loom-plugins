const blocked = /^(?:__proto__|constructor|prototype|env|environment|cmdline|argv|commandline)$|(?:token|secret|password|passwd|cookie|credential|authorization|api.?key|private.?key)/i;
export function cleanContextText(value) {
  return value.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\b(?:Bearer|Basic)\s+[a-z0-9+/_=.-]+/gi, "[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\b[\w.-]*(?:password|passwd|secret|token|api[_-]?key|cookie|credential)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&#]+)/gi, "[redacted]")
    .replace(/\b(?:gh[pousr]_|sk-|loom_mcp_)[a-z0-9_-]{15,}|\b[a-f0-9]{48,}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/gi, "[redacted]");
}

export function noticeContext(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const limit = 8192;
  let budget = limit - 64, truncated = false;
  function take(cost) {
    if (budget < cost) { truncated = true; return false; }
    budget -= cost;
    return true;
  }
  const cost = value => Buffer.byteLength(JSON.stringify(value)) + 2;
  function scrub(item, depth) {
    if (depth > 5) { truncated = true; return; }
    if (typeof item === "string") {
      const clean = cleanContextText(item.slice(0, 8192)).slice(0, 600);
      return take(cost(clean)) ? clean : undefined;
    }
    if (item === null || typeof item === "boolean" || Number.isFinite(item))
      return take(cost(item)) ? item : undefined;
    if (!item || typeof item !== "object" || !take(2)) return;
    if (Array.isArray(item)) {
      if (item.length > 24) truncated = true;
      return item.slice(0, 24).map(value => scrub(value, depth + 1)).filter(value => value !== undefined);
    }
    const entries = Object.entries(item);
    if (entries.length > 30) truncated = true;
    return Object.fromEntries(entries.slice(0, 30).flatMap(([key, value]) => {
      const name = cleanContextText(key).trim().slice(0, 60);
      if (!name || blocked.test(name) || !take(cost(name))) return [];
      const clean = scrub(value, depth + 1);
      return clean === undefined ? [] : [[name, clean]];
    }));
  }
  const data = scrub(input, 0);
  if (truncated) data.truncated = true;
  return Object.keys(data).length ? data : undefined;
}
