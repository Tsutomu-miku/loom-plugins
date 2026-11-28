export function safeLog(value, secrets) {
  let text = String(value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  for (const secret of secrets)
    if (secret?.length >= 4) text = text.replaceAll(secret, "[REDACTED]");
  return text
    .replace(
      /\b(?:authorization|cookie|set-cookie)\s*[:=][^\r\n]*/gi,
      "[REDACTED HEADER]",
    )
    .replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer [REDACTED]")
    .replace(
      /\b[\w.-]*(?:token|password|passwd|secret|cookie|api[_-]?key|credential)[\w.-]*\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi,
      "[REDACTED]",
    )
    .replace(
      /\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g,
      "[REDACTED]",
    )
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL]")
    .slice(0, 1000);
}
export function secretValues(container, token) {
  const values = [token];
  for (const entry of container.Config?.Env ?? []) {
    const index = entry.indexOf("=");
    if (
      index >= 0 &&
      /token|password|passwd|secret|cookie|api[_-]?key|credential/i.test(
        entry.slice(0, index),
      )
    )
      values.push(entry.slice(index + 1));
  }
  return values.sort((left, right) => right.length - left.length);
}
