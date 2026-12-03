const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const clean = value => String(value ?? "")
  .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, "[redacted]")
  .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
  .replace(/\b(?:token|secret|password|api[_-]?key|credential|cookie)\s*[:=]\s*[^\s,;]+/gi, "[redacted]");

function fields(value) {
  if (Array.isArray(value)) return value.length ? '<ol>' + value.map(row => "<li>" + fields(row) + "</li>").join("") + "</ol>" : "—";
  if (value !== null && typeof value === "object")
    return "<dl>" + Object.entries(value).map(([key, item]) => '<div><dt>' + escape(key) + '</dt><dd>' +
      fields(item) + "</dd></div>").join("") + "</dl>";
  return value === null ? "—" : escape(value);
}

export function snapshotMarkup(context, title, open) {
  return context ? '<details class="nc-snapshot" data-snapshot ' + (open ? "open" : "") + '><summary>' +
    escape(title) + "</summary>" + fields(context) + "</details>" : "";
}

export function openInvestigation(item) {
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  const transfer = {
    expiresAt: Date.now() + 120_000,
    title: clean(item.title).slice(0, 120), body: clean(item.body).slice(0, 3000),
    source: clean(item.source).slice(0, 128), context: item.context,
    ...(typeof item.url === "string" && /^\/(?!\/)/.test(item.url) && { url: clean(item.url).slice(0, 400) }),
  };
  sessionStorage.setItem("loom:investigate:" + id, JSON.stringify(transfer));
  globalThis.location.assign("/p/loom-bot?investigate=" + id);
}
