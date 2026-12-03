import { createHash } from "node:crypto";
import { lookup } from "node:dns";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { BlockList, isIP } from "node:net";
import { externalText, plainHtml } from "./external-text.mjs";

const maximum = 256 * 1024;
const prohibited = new BlockList();
for (const [address, width] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4]]) prohibited.addSubnet(address, width);
prohibited.addAddress("168.63.129.16");
for (const [address, width] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]])
  prohibited.addSubnet(address, width, "ipv6");
const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");
const hostOf = url => url.hostname.replace(/^\[|\]$/g, "");
const fail = code => Error(code);

export function publicAddress(address) {
  const ip = isIP(address);
  return ip === 4 ? !prohibited.check(address) :
    ip === 6 && globalUnicast.check(address, "ipv6") && !prohibited.check(address, "ipv6");
}

function publicUrl(raw, base) {
  const url = new URL(raw, base);
  const host = hostOf(url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2048 ||
    url.hostname.endsWith(".") || /^(?:localhost|metadata)(?:\.|$)|\.(?:local|localhost|internal)$/i.test(host) ||
    (isIP(host) && !publicAddress(host)) ||
    [...url.searchParams.keys()].some(key => /token|secret|password|credential|auth|api.?key|signature/i.test(key)))
    throw fail("clip_url_blocked");
  url.hash = "";
  return url;
}

function readPage(url, signal, resolve, send) {
  return new Promise((done, reject) => {
    const req = (send ?? (url.protocol === "https:" ? https : http))(url, {
      agent: false, autoSelectFamily: false, signal, maxHeaderSize: 16 * 1024,
      headers: { accept: "text/html, text/plain;q=0.9", "accept-encoding": "identity", "user-agent": "Loom/clip" },
      lookup(name, options, callback) {
        resolve(name, { all: true }, (error, addresses) => {
          if (error) return callback(error);
          if (!Array.isArray(addresses) || !addresses.length ||
            addresses.some(({ address, family }) => isIP(address) !== family || !publicAddress(address)))
            return callback(fail("clip_url_blocked"));
          const selected = addresses.find(row => row.family === 4) ?? addresses[0];
          return options.all ? callback(null, [selected]) : callback(null, selected.address, selected.family);
        });
      },
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && typeof res.headers.location === "string") {
        res.destroy();
        return done({ location: res.headers.location });
      }
      const type = String(res.headers["content-type"] ?? "");
      if (res.statusCode !== 200 || !/^text\/(?:html|plain)(?:[; ]|$)/i.test(type) ||
        Number(res.headers["content-length"]) > maximum ||
        !["", "identity"].includes(String(res.headers["content-encoding"] ?? "").toLowerCase())) {
        res.destroy();
        return reject(fail("clip_page_unavailable"));
      }
      const chunks = [];
      let length = 0;
      res.on("error", reject);
      res.on("aborted", () => reject(fail("clip_page_unavailable")));
      res.on("data", chunk => {
        length += chunk.length;
        if (length > maximum) res.destroy(fail("clip_page_too_large"));
        else chunks.push(chunk);
      });
      res.on("end", () => done({ html: /^text\/html/i.test(type), body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

export async function fetchClip(raw, { signal, resolve = lookup, request } = {}) {
  const deadline = AbortSignal.timeout(8000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let url = publicUrl(raw);
  for (let redirects = 0; redirects <= 3; redirects++) {
    stop.throwIfAborted();
    const result = await readPage(url, stop, resolve, request);
    if (result.location) { url = publicUrl(result.location, url); continue; }
    const title = result.html ? plainHtml(/<title\b[^>]*>([^]*?)<\/title\s*>/i.exec(result.body)?.[1] ?? "") : "";
    return { title: externalText(title, 100), summary: externalText(result.html ? plainHtml(result.body) : result.body, 1000) };
  }
  throw fail("clip_redirect_limit");
}

export async function saveClip(memory, source, value, { signal, fetchPage = fetchClip } = {}) {
  const tags = new Set();
  const content = externalText(value.replace(/(^|\s)#([\p{L}\p{N}_.:-]{1,40})(?=\s|$)/gu, (_, space, name) => {
    if (tags.size < 16) tags.add(name);
    return space;
  }), 4000);
  if (!content) return;
  const link = /https?:\/\/[^\s<>"'，。！？]+/i.exec(content)?.[0]?.replace(/[\])},.!?]+$/, "");
  const page = link && !link.includes("[redacted") && await fetchPage(link, { signal }).catch(() => undefined);
  signal?.throwIfAborted();
  const title = page?.title || content.split("\n", 1)[0].slice(0, 100);
  const note = page?.summary ? content.slice(0, 2800) + "\n\n" + page.summary : content;
  const dedupKey = createHash("sha256").update(content).digest("hex");
  const safeTags = [...tags].map(tag => externalText(tag, 40));
  const result = await memory.ingest(source, [{ title, content: note, tags: safeTags, dedupKey,
    meta: { kind: link ? "link" : "text", ...(link && { url: link }) } }]);
  return { title, tags: safeTags, snippet: (page?.summary || content).slice(0, 100), duplicate: result.duplicates > 0 };
}
