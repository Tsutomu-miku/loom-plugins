const sensitive = /TOKEN|KEY|SECRET|PASSWORD|PASSWD|COOKIE|CREDENTIAL|AUTH|PRIVATE/i;
const tokenLike = /\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:sk|xox[baprs])[-_][\w-]{12,}|AKIA[A-Z0-9]{16})\b|\b[a-fA-F0-9]{32,}\b|(?<![\w/+-])(?=[\w+-]{24,})(?=[\w+-]*[A-Z])(?=[\w+-]*[a-z])(?=[\w+-]*\d)[\w+-]+/g;
const credentialUrl = /\b[a-z][\w+.-]*:\/\/[^\s"'<>/]+@[^\s"'<>]+/gi;
export const sensitiveKey = key => sensitive.test(key);

export function safeLog(value, secrets, { keepUrls = false } = {}) {
  let text = String(value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  for (const secret of secrets) {
    if (!secret) continue;
    if (secret.length > 3) text = text.replaceAll(secret, "[REDACTED]");
    else {
      const plain = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp("(?<![\\w])" + plain + "(?![\\w])", "g"), "[REDACTED]");
    }
  }
  text = text
    .replace(
      /\b(?:authorization|cookie|set-cookie)\s*[:=][^\r\n]*/gi,
      "[REDACTED HEADER]",
    )
    .replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer [REDACTED]")
    .replace(
      /\b[\w.-]*(?:token|password|passwd|secret|cookie|key|credential|auth|private)[\w.-]*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi,
      "[REDACTED]",
    )
    .replace(credentialUrl, "[REDACTED]")
    .replace(tokenLike, "[REDACTED]");
  if (!keepUrls) text = text.replace(/https?:\/\/[^\s"'<>]+/gi, "[URL]");
  return text.slice(0, 1000);
}

export function secretValues(container, token) {
  const values = new Set([token]);
  for (const entry of container.Config?.Env ?? []) {
    const index = entry.indexOf("=");
    if (index < 0) continue;
    const value = entry.slice(index + 1);
    if (value && (sensitiveKey(entry.slice(0, index)) || safeLog(value, [], { keepUrls: true }) !== value))
      values.add(value);
    if (/^[a-z][\w+.-]*:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        for (const part of [url.username, url.password]) {
          if (part) values.add(part);
          if (part.includes("%")) values.add(decodeURIComponent(part));
        }
        for (const [key, secret] of url.searchParams) if (sensitiveKey(key) && secret) values.add(secret);
      } catch { /* The full value is already masked when it resembles credentials. */ }
    }
  }
  for (const [key, value] of Object.entries(container.Config?.Labels ?? {})) {
    if (value && sensitiveKey(key)) values.add(value);
  }
  return [...values].filter(Boolean).sort((left, right) => right.length - left.length);
}
