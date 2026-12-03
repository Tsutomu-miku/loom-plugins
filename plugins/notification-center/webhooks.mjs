import { createHash, randomBytes, randomUUID } from "node:crypto";

const prefix = "inbound-hook:";
const bodyLimit = 128 * 1024;
const minute = 60_000;
const levels = ["info", "warn", "error"];
const object = value => value && typeof value === "object" && !Array.isArray(value);
const clean = (value, max) => typeof value === "string" ? value
  .replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, "")
  .trim().slice(0, max) : "";
const inline = (value, max) => clean(value, max).replace(/\s+/g, " ");
const digest = value => createHash("sha256").update(value).digest("hex");
const fault = (status, error) => ({ status, body: { error } });
const view = ({ secret: _secret, ...hook }) => hook;

function robotMessage(payload) {
  if (payload?.msgtype === "markdown" && object(payload.markdown)) return payload.markdown;
  if (payload?.msgtype === "text" && typeof payload.text?.content === "string") return payload.text;
}

function message(hook, payload, robot, allowedUrl, redact) {
  if (!object(payload)) return undefined;
  const nested = robot ?? (object(payload.data) ? payload.data : {});
  const fields = (...names) => [nested, payload].flatMap(record => names.map(name => record[name]))
    .find(value => typeof value === "string" && value.trim());
  const title = inline(redact(fields("title")), 120);
  const body = clean(redact(fields("body", "text", "message", "content")), 4000);
  if (!title && !body) return undefined;
  const rawLevel = inline(fields("level"), 12).toLowerCase();
  const level = levels.includes(rawLevel) ? rawLevel : hook.defaultLevel;
  const candidateUrl = fields("url", "link");
  const url = allowedUrl(candidateUrl) && redact(candidateUrl) === candidateUrl ? candidateUrl : hook.defaultUrl;
  const key = inline(redact(fields("dedupKey")), 128) || JSON.stringify([title, body, level, url]);
  return { title: title || hook.name, body, level, url, category: hook.category, source: hook.sourceLabel || hook.name,
    dedupKey: "webhook:" + hook.id + ":" + digest(key) };
}

export function installWebhooks(ctx, { now, notify, allowedUrl, validCategory }) {
  const list = () => ctx.kv.list(prefix).map(({ value }) => value);
  const get = id => ctx.kv.get(prefix + id);
  const save = hook => ctx.kv.set(prefix + hook.id, hook);
  const secrets = new Map(), hits = new Map();
  function track(hook) {
    secrets.get(hook.id)?.();
    secrets.set(hook.id, ctx.registerSecret(hook.secret));
  }
  for (const hook of list()) track(hook);
  const redact = value => {
    if (typeof value !== "string") return value;
    for (const { secret } of list()) value = value.replaceAll(secret, "[REDACTED]");
    return value;
  };
  ctx.provideService?.("webhook-directory", {
    list: () => list().filter(hook => hook.enabled).map(({ id, name }) => ({ id, name: redact(name) })),
  });

  function changes(input, existing = {}) {
    if (!object(input)) return undefined;
    const options = { ...existing, ...input };
    const name = inline(options.name, 80), category = inline(options.category ?? "media", 64).toLowerCase();
    const sourceLabel = inline(options.sourceLabel, 128), defaultLevel = options.defaultLevel ?? "info";
    const defaultUrl = typeof options.defaultUrl === "string" ? options.defaultUrl.trim() || undefined : undefined;
    const eventType = typeof options.eventType === "string" ? options.eventType.trim() : "";
    const enabled = options.enabled ?? true, allowPublic = options.allowPublic ?? false;
    if (!name || !validCategory(category) || !levels.includes(defaultLevel) ||
        (options.defaultUrl != null && typeof options.defaultUrl !== "string") ||
        (defaultUrl && (!allowedUrl(defaultUrl) || redact(defaultUrl) !== defaultUrl)) ||
        (options.eventType != null && typeof options.eventType !== "string") ||
        (eventType && !validCategory(eventType)) || typeof enabled !== "boolean" || typeof allowPublic !== "boolean") return undefined;
    return { name, category, sourceLabel, enabled, allowPublic, defaultLevel, defaultUrl, eventType };
  }
  function reveal(hook, status = 200) {
    // Deliberate one-time response from an administrator route. Ordinary route
    // responses go through Loom's redactor, including the management list.
    return { raw: Response.json({ hook: view(hook), secret: hook.secret }, {
      status, headers: { "Cache-Control": "no-store" },
    }) };
  }
  function status(hook, error) {
    const current = get(hook.id);
    if (current?.secret === hook.secret && current.triggerCount === hook.triggerCount) {
      save({ ...current, lastError: error });
    }
  }
  async function receive({ params, body, accessScope }) {
    const hook = get(params.id);
    if (!hook?.enabled || (!hook.allowPublic && accessScope !== "lan")) return fault(403, "webhook_unavailable");
    const robot = robotMessage(body);
    const acknowledge = accepted => robot
      ? { status: 200, body: { errcode: 0, errmsg: "ok", accepted } }
      : { status: 202, body: { accepted } };
    if (hook.eventType && body?.type !== hook.eventType) return acknowledge(false);
    const at = now();
    const recent = (hits.get(hook.id) ?? []).filter(time => time > at - minute);
    if (recent.length >= 30) {
      if (hook.lastError !== "rate_limited") status(hook, "rate_limited");
      return fault(429, "rate_limited");
    }
    hits.set(hook.id, [...recent, at]);
    hook.lastTriggeredAt = at;
    hook.triggerCount += 1;
    const input = message(hook, body, robot, allowedUrl, redact);
    hook.lastError = input ? null : "invalid_payload";
    save(hook);
    if (!input) return fault(422, "invalid_payload");
    try {
      const result = await notify(input);
      if (!result.id) throw new Error("notification unavailable");
      if (!result.ok) status(hook, "delivery_failed");
      const { title, body: text, level, source, category, url } = input;
      const scrub = value => redact(value)?.replace(/\b(?:Bearer|Basic)\s+[a-z0-9+/_=.-]+/gi, "[redacted]")
        .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
        .replace(/\b(?:token|password|passwd|secret|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "[redacted]");
      await ctx.events?.emit?.("notification.webhook.received", {
        hookId: hook.id, hookName: scrub(hook.name), category, eventType: scrub(inline(body?.type, 64)),
        title: scrub(title), body: scrub(text), level, source: scrub(source),
        ...(url && scrub(url) === url && { url }),
      });
      return acknowledge(true);
    } catch {
      status(hook, "notification_failed");
      return fault(503, "notification_failed");
    }
  }

  const admin = (method, path, handler) => ctx.registerRoute({ method, path, auth: "admin", handler });
  admin("GET", "/hooks", () => ({ body: { hooks: list().map(view) } }));
  admin("POST", "/hooks", ({ body }) => {
    const fields = changes(body);
    if (!fields) return fault(422, "invalid_hook");
    if (list().length >= 50) return fault(409, "hook_limit");
    const hook = { ...fields, id: randomUUID(), secret: randomBytes(32).toString("hex"),
      triggerCount: 0, lastTriggeredAt: null, lastError: null };
    save(hook);
    track(hook);
    return reveal(hook, 201);
  });
  admin("PUT", "/hooks/:id", ({ params, body }) => {
    const hook = get(params.id);
    if (!hook) return fault(404, "hook_not_found");
    const fields = changes(body, hook);
    if (!fields) return fault(422, "invalid_hook");
    const updated = { ...hook, ...fields };
    save(updated);
    return { body: view(updated) };
  });
  admin("DELETE", "/hooks/:id", ({ params }) => {
    if (!get(params.id)) return fault(404, "hook_not_found");
    ctx.kv.delete(prefix + params.id);
    secrets.get(params.id)?.();
    secrets.delete(params.id);
    hits.delete(params.id);
    return { body: { ok: true } };
  });
  admin("POST", "/hooks/:id/rotate", ({ params }) => {
    const hook = get(params.id);
    if (!hook) return fault(404, "hook_not_found");
    hook.secret = randomBytes(32).toString("hex");
    save(hook);
    track(hook);
    return reveal(hook);
  });
  admin("POST", "/hooks/:id/test", async ({ params }) => {
    const hook = get(params.id);
    if (!hook) return fault(404, "hook_not_found");
    await notify({ title: "Webhook · " + hook.name, body: "", source: hook.sourceLabel || hook.name,
      category: hook.category, level: hook.defaultLevel, url: hook.defaultUrl, channels: [] });
    return { body: { ok: true } };
  });
  for (const path of ["/hooks/:id", "/hooks/:id/:secret"]) {
    ctx.registerRoute({ method: "POST", path, maxBodyBytes: bodyLimit, webhookToken: ({ id }) => get(id)?.secret, handler: receive });
  }
  return { categories: () => list().map(hook => hook.category) };
}
