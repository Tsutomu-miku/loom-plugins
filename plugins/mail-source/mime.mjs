import { externalText, plainHtml } from "./external-text.mjs";

function decode(buffer, charset = "utf-8") {
  try { return new TextDecoder(charset).decode(buffer); }
  catch { return buffer.toString("utf8"); }
}

function quoted(value, header = false) {
  const input = (header ? value.replaceAll("_", " ") : value).replace(/=\r?\n/g, "");
  return Buffer.from(input.replace(/=([0-9a-f]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16))), "latin1");
}

export function decodeHeader(value = "") {
  const input = value.replace(/\?=\s+(?==\?)/g, "?=");
  const utf8 = text => decode(Buffer.from(text, "latin1"));
  let offset = 0, result = "";
  for (const match of input.matchAll(/=\?([^?\s]{1,40})\?([bq])\?([^?]{1,4096})\?=/gi)) {
    const [, charset, encoding, raw] = match;
    result += utf8(input.slice(offset, match.index)) +
      decode(encoding.toLowerCase() === "b" ? Buffer.from(raw, "base64") : quoted(raw, true), charset);
    offset = match.index + match[0].length;
  }
  return result + utf8(input.slice(offset));
}

const parameter = (raw, name) => new RegExp("(?:^|;)\\s*" + name + '\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))', "i").exec(raw)?.slice(1).find(Boolean);

function entity(wire) {
  const split = /\r?\n\r?\n/.exec(wire);
  const header = (split ? wire.slice(0, split.index) : wire).replace(/\r?\n[ \t]+/g, " ");
  const headers = new Map();
  for (const line of header.split(/\r?\n/).slice(0, 140)) {
    const pair = /^([a-z0-9-]+):\s*(.*)$/i.exec(line);
    if (pair && !headers.has(pair[1].toLowerCase())) headers.set(pair[1].toLowerCase(), pair[2].slice(0, 8192));
  }
  return { headers, body: split ? wire.slice(split.index + split[0].length) : "" };
}

function bodyText({ headers, body }, depth = 0) {
  if (depth > 4 || !body) return;
  const type = headers.get("content-type") ?? "text/plain";
  const disposition = headers.get("content-disposition") ?? "";
  if (/^attachment\b/i.test(disposition) || parameter(disposition, "filename")) return;
  if (/^multipart\//i.test(type)) {
    const boundary = parameter(type, "boundary");
    if (!boundary || !/^[\x20-\x7e]{1,100}$/.test(boundary)) return;
    const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = body.split(new RegExp("(?:^|\\r?\\n)--" + escaped + "(?:--)?[ \\t]*(?:\\r?\\n|$)")).slice(1, 21);
    let html;
    for (const part of parts) {
      const text = bodyText(entity(part), depth + 1);
      if (text?.plain) return text;
      if (text?.content && !html) html = text;
    }
    return html;
  }
  if (!/^text\/(plain|html)(?:;|$)/i.test(type)) return;
  const transfer = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
  const bytes = transfer === "base64" ? Buffer.from(body, "base64")
    : transfer === "quoted-printable" ? quoted(body) : Buffer.from(body, "latin1");
  const plain = /^text\/plain/i.test(type);
  const text = decode(bytes, parameter(type, "charset"));
  return { plain, content: plain ? text : plainHtml(text) };
}

export function parseMail(buffer, internalDate, now = Date.now(), secrets = []) {
  const root = entity(buffer.toString("latin1"));
  const header = (key, max) => externalText(decodeHeader(root.headers.get(key)), max, secrets);
  const subject = header("subject", 100);
  const sender = header("from", 160);
  const content = externalText(bodyText(root)?.content, 2000, secrets);
  const date = Date.parse(internalDate) || Date.parse(root.headers.get("date")) || now;
  const occurredAt = new Date(Math.min(date, now)).toISOString();
  const classifier = subject + " " + content.slice(0, 360);
  const tags = [];
  if (/invoice|receipt|billing|renewal|账单|发票|续费|扣款/i.test(classifier)) tags.push("billing");
  if (/alert|security|monitor|incident|告警|异常|安全提醒/i.test(classifier)) tags.push("ops");
  if (/delivery|shipment|tracking|order|快递|物流|订单/i.test(classifier)) tags.push("delivery");
  if (!tags.length) tags.push("mail");
  return { subject, sender, content, occurredAt, tags };
}
