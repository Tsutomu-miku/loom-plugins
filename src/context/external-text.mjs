const sensitive = /token|password|passwd|secret|credential|cookie|authorization|api.?key|private.?key/i;

export function externalText(value, limit, secrets = []) {
  if (typeof value !== "string") return "";
  let text = value.slice(0, Math.max(limit * 4, 16384)).normalize("NFC")
    .replace(/\r\n?/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, char => "\n\t".includes(char) ? char : "");
  for (const secret of secrets) if (secret) text = text.replaceAll(secret, "[redacted]");
  return [...text
    .replace(/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[^]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|$)/g, "[redacted]")
    .replace(/\b(?:Bearer|Basic)\s+[a-z0-9+/_=.-]+/gi, "[redacted]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\b[\w.-]*(?:token|password|passwd|secret|cookie|credential|authorization|api[_-]?key)[\w.-]*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi, "[redacted]")
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-|loom_mcp_|AKIA)[a-z0-9_-]{12,}|\b[a-f0-9]{48,}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/gi, "[redacted]")
    .replace(/^<!-- loom-memory /gm, "&lt;!-- loom-memory ").trim()].slice(0, limit).join("");
}

export function externalMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, 16).flatMap(([key, item]) => {
    if (!/^[a-z][\w.-]{0,39}$/i.test(key) || sensitive.test(key) || ["constructor", "prototype"].includes(key)) return [];
    if (typeof item === "string") return [[key, externalText(item, 500)]];
    return Number.isFinite(item) || typeof item === "boolean" ? [[key, item]] : [];
  }));
}

export function plainHtml(value) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return value.replace(/<!--[^]*?(?:-->|$)/g, " ").replace(/<(script|style|head|template)\b[^>]*>[^]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?[a-z][^>]{0,4000}>/gi, " ").replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/gi, (full, token) => {
      if (token[0] !== "#") return entities[token.toLowerCase()] ?? full;
      const number = token[1].toLowerCase() === "x" ? parseInt(token.slice(2), 16) : Number(token.slice(1));
      return number > 0 && number <= 0x10ffff && (number < 0xd800 || number > 0xdfff) ? String.fromCodePoint(number) : "";
    }).replace(/\s+/g, " ").trim();
}
