const clean = (value: unknown) =>
  String(value ?? "")
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, "[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\b(?:token|secret|password|api[_-]?key|credential|cookie)\s*[:=]\s*[^\s,;]+/gi, "[redacted]");
export function openInvestigation(item: {
  title: string;
  body: string;
  source?: string;
  url?: string;
  context?: unknown;
}) {
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const transfer = {
    expiresAt: Date.now() + 120_000,
    title: clean(item.title).slice(0, 120),
    body: clean(item.body).slice(0, 3000),
    source: clean(item.source).slice(0, 128),
    context: item.context,
    ...(typeof item.url === "string" && /^\/(?!\/)/.test(item.url) && { url: clean(item.url).slice(0, 400) }),
  };
  sessionStorage.setItem("loom:investigate:" + id, JSON.stringify(transfer));
  globalThis.location.assign("/p/loom-bot?investigate=" + id);
}
