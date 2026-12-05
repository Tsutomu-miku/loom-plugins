import { createDecipheriv, createHash, randomUUID } from "node:crypto";
import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { domainToASCII } from "node:url";
import { externalText } from "./external-text.mjs";
import { readMailbox } from "./imap.mjs";
import { parseMail } from "./mime.mjs";

const minute = 60000, day = 1440 * minute;
const accountPrefix = "imap-account:", statePrefix = "imap-state:", itemPrefix = "imap-item:";
const credentialPrefix = "imap-credential:";
const tagNames = new Set(["billing", "ops", "delivery", "mail"]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = value => createHash("sha256").update(value).digest("hex");
const object = value => value && typeof value === "object" && !Array.isArray(value);
const sourceId = id => "mail:" + id;
const itemsAt = id => itemPrefix + id + ":";
const code = error => /^mail_[a-z_]+$/.test(error?.message) ? error.message : "mail_sync_failed";
const identity = ({ host, port, username, folder }) => JSON.stringify([host, port, username, folder]);

class MailError extends Error {
  constructor(message, status = 422) { super(message); this.status = status; }
}
function bounded(value, maximum) {
  if (typeof value !== "string" || value.length > maximum || /[\p{Cc}\p{Cf}]/u.test(value)) throw new MailError("mail_invalid_account");
  return value.trim();
}
function settings(body, old = {}) {
  if (!object(body)) throw new MailError("mail_invalid_account");
  const entry = { enabled: false, port: 993, folder: "INBOX", interval: 15, retentionDays: 365, proxy: "",
    notify: false, noticeTags: [], keyword: "", ...old, ...body };
  const label = bounded(entry.label, 80), username = bounded(entry.username, 160), folder = bounded(entry.folder, 200);
  const rawHost = bounded(entry.host, 253).replace(/^\[|\]$/g, "");
  const host = isIP(rawHost) ? rawHost : domainToASCII(rawHost);
  if (!label || !username || !folder || !host || (!isIP(host) && !/^(?:[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/i.test(host)) ||
    !Number.isInteger(entry.port) || entry.port < 1 || entry.port > 65535 || typeof entry.enabled !== "boolean" ||
    !Number.isInteger(entry.interval) || entry.interval < 5 || entry.interval > 60 ||
    !Number.isInteger(entry.retentionDays) || entry.retentionDays < 7 || entry.retentionDays > 365 ||
    typeof entry.notify !== "boolean" || !Array.isArray(entry.noticeTags) || entry.noticeTags.length > 4 ||
    entry.noticeTags.some(tag => !tagNames.has(tag))) throw new MailError("mail_invalid_account");
  const keyword = bounded(entry.keyword, 120);
  const proxy = bounded(entry.proxy, 500);
  if (proxy) {
    let parsed;
    try { parsed = new URL(proxy); } catch { throw new MailError("mail_invalid_proxy"); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password ||
      parsed.pathname !== "/" || parsed.search || parsed.hash) throw new MailError("mail_invalid_proxy");
  }
  return { label, host: host.toLowerCase(), username, folder, port: entry.port, enabled: entry.enabled,
    interval: entry.interval, retentionDays: entry.retentionDays, proxy, notify: entry.notify,
    noticeTags: [...new Set(entry.noticeTags)], keyword };
}

function readLegacyCredential(directory, id, value) {
  try {
    const handle = openSync(join(directory, "imap-key.bin"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(handle);
      if (!stat.isFile() || (stat.mode & 0o077) || stat.size !== 32) throw Error();
      const [iv, tag, bytes] = value.split(".").map(part => Buffer.from(part, "base64url"));
      const cipher = createDecipheriv("aes-256-gcm", readFileSync(handle), iv);
      cipher.setAAD(Buffer.from(id));
      cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(bytes), cipher.final()]).toString("utf8");
    } finally { closeSync(handle); }
  } catch { throw new MailError("mail_credentials_unavailable"); }
}

export function apply(ctx, { connectMailbox = readMailbox, now = Date.now } = {}) {
  const { kv } = ctx;
  const accounts = () => kv.list(accountPrefix).map(row => row.value);
  const secrets = new Map(), inFlight = new Map(), controller = new AbortController();
  const purging = new Set();
  let timer;
  function account(id) {
    const value = uuid.test(id ?? "") && kv.get(accountPrefix + id);
    if (!value) throw new MailError("mail_account_not_found", 404);
    return value;
  }
  const state = id => kv.get(statePrefix + id) ?? {};
  function register(id, password) {
    const release = ctx.registerSecret(password);
    secrets.get(id)?.();
    secrets.set(id, release ?? (() => {}));
  }
  const passwordFor = entry => {
    const { passwordCipher, ...clean } = entry;
    const key = credentialPrefix + entry.id;
    let password = kv.get(key);
    if (!password && passwordCipher) {
      password = readLegacyCredential(ctx.dataDir, entry.id, passwordCipher);
      kv.set(key, password);
      kv.set(accountPrefix + entry.id, clean);
    }
    if (!password) throw new MailError("mail_credentials_unavailable");
    if (!secrets.has(entry.id)) register(entry.id, password);
    return password;
  };
  function view({ passwordCipher, ...entry }) {
    const { status, lastSyncAt, durationMs } = state(entry.id);
    return { ...entry, hasPassword: Boolean(passwordCipher || kv.get(credentialPrefix + entry.id)), status, lastSyncAt, durationMs,
      busy: inFlight.has(entry.id) || purging.has(entry.id) };
  }
  function editable(id, body) {
    const old = id ? account(id) : undefined;
    if (inFlight.has(id) || purging.has(id)) throw new MailError("mail_sync_busy", 409);
    if (!old && accounts().length >= 8) throw new MailError("mail_account_limit", 409);
    const next = { ...settings(body, old), id: old?.id ?? randomUUID() };
    const key = credentialPrefix + next.id;
    let password = kv.get(key);
    if (body.password !== undefined && body.password !== "") {
      if (typeof body.password !== "string" || !body.password.length || body.password.length > 512 ||
        /[\p{Cc}\p{Cf}]/u.test(body.password)) throw new MailError("mail_invalid_password");
      password = body.password;
      register(next.id, password);
      kv.set(key, password);
    }
    if (!password && !old?.passwordCipher) throw new MailError("mail_invalid_password");
    const stored = { ...next, ...(!password && { passwordCipher: old.passwordCipher }) };
    kv.set(accountPrefix + next.id, stored);
    if (old && identity(old) !== identity(next)) kv.delete(statePrefix + old.id);
    return view(stored);
  }
  const recent = entry => kv.list(itemsAt(entry.id)).map(row => row.value).filter(row =>
    Date.parse(row.occurredAt) >= now() - entry.retentionDays * day).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  function trim(entry) {
    const cutoff = now() - entry.retentionDays * day;
    for (const row of kv.list(itemsAt(entry.id)))
      if (Date.parse(row.value.occurredAt) < cutoff) kv.delete(row.key);
  }
  function query(input) {
    if (input.accountId) account(input.accountId);
    const scope = accounts().filter(entry => !input.accountId || entry.id === input.accountId);
    const q = (typeof input.q === "string" ? input.q : "").slice(0, 280).toLowerCase();
    const sender = (typeof input.sender === "string" ? input.sender : "").slice(0, 160).toLowerCase();
    const tags = Array.isArray(input.tags) ? input.tags.slice(0, 4) : [];
    const limit = Math.max(1, Math.min(100, Number(input.limit) || 50));
    const offset = Math.max(0, Number(input.offset) || 0);
    const matches = scope.flatMap(recent).filter(row =>
      (!q || (row.title + "\n" + row.content).toLowerCase().includes(q)) &&
      (!sender || row.sender.toLowerCase().includes(sender)) && tags.every(tag => row.tags.includes(tag)))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.dedupKey.localeCompare(b.dedupKey));
    const items = [];
    let bytes = 0;
    for (const { archived, ...row } of matches.slice(offset, offset + limit)) {
      bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (bytes > 240 * 1024) break;
      items.push(row);
    }
    return { items, nextOffset: offset + items.length < matches.length ? offset + items.length : null };
  }
  async function publish(entry, row) {
    if (controller.signal.aborted) return;
    await ctx.events.emit("mail.message.received", { accountId: entry.id, title: row.title, body: row.content,
      sender: row.sender, occurredAt: row.occurredAt, category: row.tags[0], source: sourceId(entry.id) });
    const notification = ctx.getService("notify");
    if (entry.notify && typeof notification?.send === "function" &&
      (!entry.noticeTags.length || row.tags.some(tag => entry.noticeTags.includes(tag))) &&
      (!entry.keyword || (row.title + "\n" + row.sender + "\n" + row.content).toLowerCase().includes(entry.keyword.toLowerCase())))
      await notification.send({ title: row.title, body: row.content, source: "Mail", category: row.tags[0],
        level: "info", dedupKey: "mail:" + row.dedupKey, url: "/p/mail-source" });
  }
  function sync(id, requestSignal) {
    if (controller.signal.aborted) throw new MailError("mail_sync_unavailable", 503);
    if (purging.has(id)) throw new MailError("mail_sync_busy", 409);
    if (inFlight.has(id)) return inFlight.get(id);
    const entry = account(id);
    const previous = state(id);
    const started = now();
    kv.set(statePrefix + id, { ...previous, lastAttemptAt: started });
    const signal = requestSignal ? AbortSignal.any([controller.signal, requestSignal]) : controller.signal;
    const work = (async () => {
      try {
        const password = passwordFor(entry);
        const result = await connectMailbox({ ...entry, password }, previous, { signal, now: started });
        signal.throwIfAborted();
        const rows = result.messages.map(({ uid, content, internalDate }) => {
          const item = parseMail(content, internalDate, started, [password]);
          return { title: item.subject || "(No subject)", content: item.content, sender: item.sender,
            tags: item.tags, occurredAt: item.occurredAt, accountId: id,
            dedupKey: digest(identity(entry) + "\0" + result.uidValidity + "\0" + uid), archived: false };
        });
        const memory = ctx.getService("memory");
        let archiveAvailable = typeof memory?.ingest === "function";
        if (archiveAvailable) {
          const batch = new Map([...recent(entry).filter(row => !row.archived), ...rows].map(row => [row.dedupKey, row]));
          const pending = [...batch.values()];
          try {
            for (let start = 0; start < Math.max(1, pending.length); start += 100) {
              const page = pending.slice(start, start + 100);
              await memory.ingest(sourceId(id), page.map(row => ({
                dedupKey: row.dedupKey, title: row.title, content: row.content || row.title, tags: row.tags,
                occurredAt: row.occurredAt, meta: { sender: row.sender, kind: "mail" },
              })), { retentionDays: entry.retentionDays });
              for (const row of page) {
                row.archived = true;
                kv.set(itemsAt(id) + row.dedupKey, row);
              }
            }
          } catch {
            archiveAvailable = false;
          }
        }
        signal.throwIfAborted();
        for (const row of rows) if (!row.archived) kv.set(itemsAt(id) + row.dedupKey, row);
        trim(entry);
        kv.set(statePrefix + id, { uidValidity: result.uidValidity, lastUid: result.lastUid,
          lastAttemptAt: started, lastSyncAt: new Date(now()).toISOString(), durationMs: Math.max(0, now() - started), status: "mail_synced" });
        for (let offset = 0; offset < rows.length; offset += 5)
          await Promise.allSettled(rows.slice(offset, offset + 5).map(row => publish(entry, row)));
        return { imported: rows.length, archiveAvailable, status: "mail_synced" };
      } catch (error) {
        const errorCode = code(error);
        kv.set(statePrefix + id, { ...previous, lastAttemptAt: started, status: errorCode });
        throw new MailError(errorCode, 502);
      }
    })().finally(() => inFlight.delete(id));
    inFlight.set(id, work);
    return work;
  }
  function tick() {
    for (const entry of accounts()) {
      trim(entry);
      if (entry.enabled && !inFlight.has(entry.id) && !purging.has(entry.id) && now() - (state(entry.id).lastAttemptAt ?? 0) >= entry.interval * minute)
        void sync(entry.id).catch(() => {});
    }
  }
  ctx.onActivate(() => {
    for (const entry of accounts()) try { passwordFor(entry); } catch { /* An account can be repaired independently. */ }
    timer = setInterval(() => { try { tick(); } catch { /* Retry a temporarily unavailable store on the next tick. */ } }, 30_000).unref();
  });
  ctx.onDispose(async () => {
    clearInterval(timer);
    controller.abort();
    await Promise.allSettled(inFlight.values());
    for (const release of secrets.values()) release();
  });
  const route = (method, path, handler) => ctx.registerRoute({ method, path, auth: "admin", async handler(request) {
    try { return { body: await handler(request) }; }
    catch (error) { return { status: error instanceof MailError ? error.status : 503, body: { error: code(error) } }; }
  } });
  route("GET", "/accounts", () => ({ accounts: accounts().map(view), archiveAvailable: typeof ctx.getService("memory")?.ingest === "function" }));
  route("POST", "/accounts", ({ body }) => editable(undefined, body));
  route("PUT", "/accounts/:id", ({ params, body }) => editable(params.id, body));
  route("POST", "/accounts/:id/test", async ({ params, signal }) => {
    const entry = account(params.id);
    try {
      await connectMailbox({ ...entry, password: passwordFor(entry) }, {}, { signal, testOnly: true, now: now() });
      return { ok: true };
    } catch (error) { throw new MailError(code(error), 502); }
  });
  route("POST", "/accounts/:id/sync", ({ params, signal }) => sync(params.id, signal));
  route("DELETE", "/accounts/:id/archive", async ({ params }) => {
    const entry = account(params.id);
    if (inFlight.has(entry.id) || purging.has(entry.id)) throw new MailError("mail_sync_busy", 409);
    purging.add(entry.id);
    try {
      const memory = ctx.getService("memory");
      if (typeof memory?.purgeSource === "function") await memory.purgeSource(sourceId(entry.id));
      for (const { key } of kv.list(itemsAt(entry.id))) kv.delete(key);
      return { cleared: true, archiveAvailable: typeof memory?.purgeSource === "function" };
    } finally { purging.delete(entry.id); }
  });
  route("GET", "/messages", ({ query: filters = {} }) =>
    query({ ...filters, tags: typeof filters.tags === "string" ? filters.tags.split(",").filter(Boolean) : [] }));
  const scope = { accountId: { type: "string", pattern: uuid.source } };
  const listFields = { ...scope, limit: { type: "integer", minimum: 1, maximum: 100 },
    offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } };
  const searchFields = { ...listFields, q: { type: "string", maxLength: 280 }, sender: { type: "string", maxLength: 160 },
    tags: { type: "array", maxItems: 4, items: { enum: [...tagNames] } } };
  for (const [id, name, fields, required, run] of [
    ["list", "查看最近邮件摘要", listFields, [], query], ["search", "检索邮件摘要", searchFields, [], query],
    ["sync", "同步只读邮件摘要", scope, ["accountId"], (input, signal) => sync(input.accountId, signal)],
  ]) ctx.registerAction({ id, name, description: id === "sync" ? name : name + "。以 nextOffset 继续读取。",
    risk: "read", timeout_seconds: id === "sync" ? 120 : 10,
    input_schema: { type: "object", additionalProperties: false, properties: fields, required },
    async handler({ input }, { signal } = {}) {
      try { return { ok: true, summary: name, data: await run(input, signal) }; }
      catch (error) { return { ok: false, summary: code(error) }; }
    },
  });
}
