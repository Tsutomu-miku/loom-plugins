import { once } from "node:events";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { isIP } from "node:net";
import { checkServerIdentity, connect } from "node:tls";

const maxLiteral = 65536, maxResponse = 1024 * 1024;
const uidLimit = 0xffffffff;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fail = code => Error(code);
const quote = value => {
  if (typeof value !== "string" || /[\p{Cc}]/u.test(value)) throw fail("mail_invalid_account");
  return '"' + value.replace(/[\\"]/g, "\\$&") + '"';
};
const folderWire = value => value.replace(/[&]|[^\x20-\x7e]+/g, word =>
  word === "&" ? "&-" : "&" + Buffer.from(word, "utf16le").swap16().toString("base64").replace(/\//g, ",").replace(/=+$/, "") + "-");
const validUid = value => Number.isInteger(value) && value > 0 && value <= uidLimit;

function tunnel(proxy, host, port, signal) {
  return new Promise((resolve, reject) => {
    const url = new URL(proxy), send = url.protocol === "https:" ? https : http;
    const authority = (isIP(host) === 6 ? "[" + host + "]" : host) + ":" + port;
    const req = send(url, { method: "CONNECT", path: authority, headers: { Host: authority },
      agent: false, maxHeaderSize: 8192, signal });
    req.once("connect", (response, socket, head) => {
      if (response.statusCode === 200 && head.length === 0) resolve(socket);
      else { socket.destroy(); reject(fail("mail_proxy_failed")); }
    });
    req.once("response", response => { response.destroy(); reject(fail("mail_proxy_failed")); });
    req.once("error", () => reject(fail("mail_proxy_failed")));
    req.end();
  });
}

class Reader {
  constructor(socket) {
    this.iter = socket[Symbol.asyncIterator]();
    this.buffer = Buffer.alloc(0);
    this.received = 0;
  }
  async more() {
    const { value, done } = await this.iter.next();
    if (done) throw fail("mail_connection_closed");
    this.received += value.length;
    if (this.received > maxResponse) throw fail("mail_response_too_large");
    this.buffer = Buffer.concat([this.buffer, value]);
  }
  async take(bytes) {
    while (this.buffer.length < bytes) await this.more();
    const chunk = this.buffer.subarray(0, bytes);
    this.buffer = this.buffer.subarray(bytes);
    return chunk;
  }
  async line() {
    let end;
    while ((end = this.buffer.indexOf("\r\n")) < 0) await this.more();
    return (await this.take(end + 2)).subarray(0, end).toString("utf8");
  }
}

const searchUids = reply => [...new Set(reply.flatMap(({ line }) => /^\* SEARCH(?:\s|$)/i.test(line)
  ? line.slice(8).trim().split(/\s+/).map(Number).filter(validUid) : []))].sort((a, b) => a - b);

export async function readMailbox(config, previous = {}, { signal, ca, now = Date.now(), testOnly = false } = {}) {
  const deadline = AbortSignal.timeout(testOnly ? 12000 : 45000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const transport = config.proxy ? await tunnel(config.proxy, config.host, config.port, stop) : undefined;
  let socket;
  const abort = () => socket?.destroy(fail("mail_connection_timeout"));
  try {
    stop.throwIfAborted();
    socket = connect({ host: config.host, port: config.port, socket: transport, ca, rejectUnauthorized: true,
      servername: isIP(config.host) ? undefined : config.host,
      checkServerIdentity: (_name, cert) => checkServerIdentity(config.host, cert), minVersion: "TLSv1.2" });
    stop.addEventListener("abort", abort, { once: true });
    await once(socket, "secureConnect");
    const reader = new Reader(socket);
    const greeting = await reader.line();
    if (!/^\* (?:OK|PREAUTH)(?:\s|$)/i.test(greeting)) throw fail("mail_protocol_error");
    let counter = 0;
    async function command(wire, failure = "mail_command_failed") {
      const tag = "A" + ++counter;
      reader.received = reader.buffer.length;
      socket.write(tag + " " + wire + "\r\n");
      const rows = [];
      while (rows.length < 8000) {
        const line = await reader.line();
        if (line.startsWith(tag + " ")) {
          if (!/^OK(?:\s|$)/i.test(line.slice(tag.length + 1))) throw fail(failure);
          return [...rows, { line }];
        }
        if (/^\* BYE(?:\s|$)/i.test(line)) throw fail("mail_connection_closed");
        const literal = /\{(\d+)\}$/.exec(line);
        if (literal) {
          const size = Number(literal[1]);
          if (!Number.isSafeInteger(size) || size > maxLiteral) throw fail("mail_response_too_large");
          rows.push({ line, content: await reader.take(size), trailer: await reader.line() });
        } else rows.push({ line });
      }
      throw fail("mail_response_too_large");
    }
    if (!/^\* PREAUTH\b/i.test(greeting))
      await command("LOGIN " + quote(config.username) + " " + quote(config.password), "mail_login_failed");
    const mailbox = (await command("EXAMINE " + quote(folderWire(config.folder)), "mail_folder_unavailable")).map(row => row.line).join("\n");
    const validity = Number(/\[UIDVALIDITY\s+(\d+)\]/i.exec(mailbox)?.[1]);
    const uidNext = Number(/\[UIDNEXT\s+(\d+)\]/i.exec(mailbox)?.[1]);
    if (!validUid(validity) || /\[READ-WRITE\]/i.test(mailbox)) throw fail("mail_protocol_error");
    if (testOnly) return { uidValidity: validity };
    const first = previous.uidValidity !== validity;
    const last = first ? 0 : Math.min(previous.lastUid ?? 0, uidLimit);
    const date = new Date(now - 14 * 86400000);
    const since = [date.getUTCDate(), months[date.getUTCMonth()], date.getUTCFullYear()].join("-");
    const query = first ? "SINCE " + since : "UID " + (last + 1) + ":*";
    const available = last === uidLimit ? [] : searchUids(await command("UID SEARCH " + query)).filter(uid => uid > last);
    const selected = first ? available.slice(-100) : available.slice(0, 100);
    const messages = [];
    for (let offset = 0; offset < selected.length; offset += 10) {
      const batch = selected.slice(offset, offset + 10);
      const reply = await command("UID FETCH " + batch.join(",") + " (UID INTERNALDATE BODY.PEEK[]<0." + maxLiteral + ">)");
      for (const { line, content, trailer } of reply) {
        if (!content || !/^\* \d+ FETCH \(/i.test(line) || !/\bBODY\[\](?:<0>)? /i.test(line)) continue;
        const envelope = line + " " + trailer;
        const uid = Number(/\bUID\s+(\d+)\b/i.exec(envelope)?.[1]);
        if (!batch.includes(uid)) throw fail("mail_protocol_error");
        messages.push({ uid, content, internalDate: /\bINTERNALDATE\s+"([^"]+)"/i.exec(envelope)?.[1] });
      }
    }
    let lastUid = selected.at(-1) ?? last;
    if (first && validUid(uidNext)) lastUid = Math.max(lastUid, uidNext - 1);
    else if (first && !selected.length)
      lastUid = searchUids(await command("UID SEARCH UID *:*")).at(-1) ?? 0;
    return { uidValidity: validity, lastUid, messages: messages.sort((a, b) => a.uid - b.uid) };
  } catch (error) {
    if (/^mail_[a-z_]+$/.test(error?.message)) throw error;
    if (stop.aborted) throw fail("mail_connection_timeout");
    throw fail("mail_connection_failed");
  } finally {
    stop.removeEventListener("abort", abort);
    socket?.destroy();
    transport?.destroy();
  }
}
