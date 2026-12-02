export function approvalText(text) {
  return String(text ?? "")
    .replace(/\s*待人工审批 \/ Pending approval(?:\r?\n[^\r\n]* · run_[a-f0-9-]{36})+\s*$/i, "")
    .replace(/(?: · )?\brun_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi, "")
    .trim();
}

export function weixinText(text, footer = "") {
  let fenced = false;
  const body = approvalText(text).split(/\r?\n/).map(line => {
    if (/^\s*\x60{3}/.test(line)) { fenced = !fenced; return line; }
    return fenced ? line : line.replace(/^\s*#{1,6}\s+/, "").replace(/\*\*|__+/g, "").replaceAll("_", "＿");
  }).join("\n");
  const remaining = Math.max(0, 4000 - footer.length - (footer && body ? 2 : 0));
  let bounded = body.slice(0, remaining).trimEnd();
  if ((bounded.match(/^\s*\x60{3}/gm)?.length ?? 0) % 2 !== 0) {
    bounded = bounded.slice(0, bounded.lastIndexOf("\x60\x60\x60")).trimEnd();
  }
  return [bounded, footer].filter(Boolean).join("\n\n");
}
