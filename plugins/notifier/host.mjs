import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createTransport, DeliveryError, ilinkBase, trustedIlink } from "./transport.mjs";

export const fields = {
  "weixin-ilink": {},
  "qq-bot": { appId: true, appSecret: true, openid: false, targetType: false },
  wxpusher: { token: true, target: true },
  pushplus: { token: true, target: false },
  serverchan: { token: true },
  "wecom-app": { corpId: true, agentId: true, token: true, target: true, url: false },
  "qq-onebot": { url: true, token: false, target: true, targetType: false },
  "feishu-webhook": { url: true, token: false },
  "generic-webhook": { url: true, token: false },
};
const sensitive = new Set(["appSecret", "token", "context", "url", "cursor"]);
const defaults = { runFailed: false, approvalRequested: false, boardRuns: false, quietStart: "", quietEnd: "", cooldown: 60 };
const actionSchema = {
  type: "object", additionalProperties: false, required: ["title", "body"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 120 },
    body: { type: "string", maxLength: 2000 },
    level: { enum: ["info", "warn", "error"] },
    topic: { type: "string", maxLength: 100 },
    channels: { type: "array", maxItems: 20, items: { type: "string" } },
    dedupKey: { type: "string", maxLength: 128 },
    url: { type: "string", maxLength: 400 },
  },
};

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function safeError(error) {
  return error instanceof DeliveryError && /^(?:[a-z0-9_]+|HTTP \d{3})$/.test(error.message)
    ? error.message : "delivery_failed";
}

function publicChannel({ config, ...channel }) {
  return {
    ...channel,
    config: Object.fromEntries(Object.entries(config).flatMap(([key, value]) =>
      sensitive.has(key) ? [] : key === "baseUrl" || key === "userId" ? [] : [[key, value]])),
    stored: Object.keys(config).filter(key => sensitive.has(key) && !!config[key]),
    bound: !!config.token && channel.type === "weixin-ilink",
    ready: channel.type === "weixin-ilink" ? !!config.context : channel.type === "qq-bot" ? !!config.openid : true,
  };
}

function cleanConfig(type, input, current) {
  if (!record(input)) throw new DeliveryError("invalid_channel");
  if (type === "weixin-ilink") return current;
  const result = {};
  for (const [key, required] of Object.entries(fields[type])) {
    const raw = input[key];
    let value = raw === undefined ? current[key] : raw;
    if (typeof value === "string") value = value.trim();
    if (value === undefined || value === "") {
      if (required) throw new DeliveryError("missing_" + key.toLowerCase());
      continue;
    }
    if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) throw new DeliveryError("invalid_field");
    if (key === "url") {
      let url;
      try { url = new URL(value); } catch { throw new DeliveryError("invalid_url"); }
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new DeliveryError("invalid_url");
      value = url.href.replace(/\/$/, "");
    }
    result[key] = value;
  }
  if (result.targetType && !["user", "group"].includes(result.targetType)) throw new DeliveryError("invalid_target");
  if (result.openid && !/^[a-zA-Z0-9_-]{1,128}$/.test(result.openid)) throw new DeliveryError("invalid_target");
  if ((type === "qq-onebot" && !/^[1-9]\d{0,14}$/.test(result.target)) ||
      (type === "wecom-app" && !/^\d{1,12}$/.test(result.agentId))) throw new DeliveryError("invalid_target");
  if (type === "qq-bot" && (result.appId !== current.appId || result.appSecret !== current.appSecret) &&
      input.openid === undefined) delete result.openid;
  return result;
}

function quiet(settings, date) {
  const minute = date.toISOString().slice(11, 16);
  const { quietStart: start, quietEnd: end } = settings;
  if (!start || !end || start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function installNotifier(ctx, transport, clock = Date.now) {
  const channels = () => ctx.kv.list("channel:").map(({ value }) => value);
  const read = id => ctx.kv.get("channel:" + id);
  const save = channel => ctx.kv.set("channel:" + channel.id, channel);
  const settings = () => ({ ...defaults, ...ctx.kv.get("settings") });
  const history = () => ctx.kv.get("history") ?? [];
  const shutdown = new AbortController();
  const qr = new Map(), pairing = new Set(), inFlight = new Set();
  for (const channel of channels()) {
    for (const [key,value] of Object.entries(channel.config)) {
      if (sensitive.has(key)) ctx.registerSecret(value);
    }
  }
  ctx.onDispose(() => {
    shutdown.abort();
    qr.clear();
  });
  const scopedSignal = signal => signal ? AbortSignal.any([signal, shutdown.signal]) : shutdown.signal;

  async function send(message, { test = false, signal } = {}) {
    if (!record(message) || typeof message.title !== "string" || !message.title.trim() ||
        message.title.length > 120 || typeof message.body !== "string" || message.body.length > 2000 ||
        (message.channels !== undefined && (!Array.isArray(message.channels) || message.channels.length > 20)) ||
        (message.url !== undefined && (typeof message.url !== "string" || message.url.length > 400 ||
          !/^(?:\/(?!\/)|https?:\/\/)/i.test(message.url)))) throw new DeliveryError("invalid_message");
    const policy = settings();
    if (!test && ((message.topic?.startsWith("task.") && !policy.boardRuns) || quiet(policy, new Date(clock())))) {
      return { ok: true, delivered: [], skipped: "muted" };
    }
    const targets = channels().filter(item => item.enabled && (!message.channels || message.channels.includes(item.id)));
    const delivered = (await Promise.all(targets.map(async target => {
      const started = clock();
      const key = createHash("sha256").update(JSON.stringify([target.id, message.dedupKey ?? [message.topic, message.title, message.body]])).digest("hex");
      if (!test && policy.cooldown && (inFlight.has(key) ||
          history().some(entry => entry.key === key && entry.ok && started - entry.at < policy.cooldown * 1000))) return null;
      if (!test) inFlight.add(key);
      let error;
      try {
        await transport.deliver(target, message, scopedSignal(signal));
      } catch (failure) {
        error = safeError(failure);
      } finally {
        if (!test) inFlight.delete(key);
      }
      const result = { channelId: target.id, type: target.type, ok: !error, latencyMs: clock() - started, ...(error ? { error } : {}) };
      if (!shutdown.signal.aborted) ctx.kv.set("history", [{ ...result, key: test ? undefined : key, at: clock(), name: target.name }, ...history()].slice(0, 100));
      return result;
    }))).filter(Boolean);
    return { ok: targets.length > 0 && delivered.every(item => item.ok), delivered,
      ...(!delivered.length ? { skipped: targets.length ? "duplicate" : "no_channels" } : {}) };
  }

  ctx.provideService("notify", { send: message => send(message) });
  for (const [event, option, title, level] of [
    ["core.run.failed", "runFailed", "Loom 运行失败", "error"],
    ["core.approval.requested", "approvalRequested", "Loom 有待审批运行", "warn"],
  ]) {
    ctx.events.on(event, ({ source, payload }) => {
      if (source !== "core" || !settings()[option] || String(payload.action).startsWith("notifier.")) return;
      return send({ title, body: payload.action, level, topic: event, dedupKey: payload.run_id,
        url: event === "core.approval.requested" ? "/approvals" : "/runs" });
    });
  }

  function route(method, path, handler) {
    ctx.registerRoute({ method, path, async handler(request) {
      try { return { body: await handler(request) }; }
      catch (error) { return { status: error instanceof DeliveryError ? 422 : 500, body: { error: safeError(error) } }; }
    } });
  }
  function channel(id, type) {
    const target = read(id);
    if (!target || (type && target.type !== type)) throw new DeliveryError("channel_not_found");
    return target;
  }
  function saveCurrent(original, config) {
    if (JSON.stringify(read(original.id)) !== JSON.stringify(original)) throw new DeliveryError("channel_changed");
    save({ ...original, config });
  }
  const test = (id, signal) => {
    const target = channel(id);
    if (!target.enabled) throw new DeliveryError("channel_disabled");
    return send({ title: "Loom", body: "This is a test notification from Loom.", channels: [id], topic: "notifier.test" },
      { test: true, signal });
  };

  route("GET", "/settings", () => ({
    channels: channels().map(publicChannel), settings: settings(),
    history: history().map(({ key: _, ...entry }) => entry),
  }));
  route("PUT", "/settings", ({ body }) => {
    if (!record(body)) throw new DeliveryError("invalid_settings");
    const next = {};
    for (const key of ["runFailed", "approvalRequested", "boardRuns"]) {
      if (typeof body[key] !== "boolean") throw new DeliveryError("invalid_settings");
      next[key] = body[key];
    }
    for (const key of ["quietStart", "quietEnd"]) {
      if (typeof body[key] !== "string" || (body[key] && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body[key]))) throw new DeliveryError("invalid_settings");
      next[key] = body[key];
    }
    if (!Number.isInteger(body.cooldown) || body.cooldown < 0 || body.cooldown > 3600) throw new DeliveryError("invalid_settings");
    ctx.kv.set("settings", { ...next, cooldown: body.cooldown });
    return { saved: true };
  });
  function edit(body, previous) {
    if (!record(body) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 80 ||
        typeof body.enabled !== "boolean" || !Object.hasOwn(fields, body.type) ||
        (previous && body.type !== previous.type)) throw new DeliveryError("invalid_channel");
    const next = { id: previous?.id ?? randomUUID(), name: body.name.trim(), type: body.type,
      enabled: body.enabled, config: cleanConfig(body.type, body.config ?? {}, previous?.config ?? {}) };
    save(next);
    return publicChannel(next);
  }
  route("POST", "/channels", ({ body }) => {
    if (channels().length >= 20) throw new DeliveryError("channel_limit");
    return edit(body);
  });
  route("PUT", "/channels/:id", ({ params, body }) => edit(body, channel(params.id)));
  route("DELETE", "/channels/:id", ({ params }) => {
    channel(params.id);
    ctx.kv.delete("channel:" + params.id);
    qr.delete(params.id);
    return { removed: true };
  });
  route("POST", "/channels/:id/test", ({ params, signal }) => test(params.id, signal));
  route("POST", "/weixin/:id/qr", async ({ params, signal }) => {
    const target = channel(params.id, "weixin-ilink");
    const value = await transport.startWeixin(target.config, scopedSignal(signal));
    if (JSON.stringify(read(target.id)) !== JSON.stringify(target)) throw new DeliveryError("channel_changed");
    qr.set(target.id, { qrcode: value.qrcode, baseUrl: ilinkBase, expires: clock() + 5 * 60000 });
    return { qr: value.qrcode_img_content };
  });
  route("POST", "/weixin/:id/status", async ({ params, body, signal }) => {
    const target = channel(params.id, "weixin-ilink");
    const flow = qr.get(target.id);
    if (!flow || flow.expires <= clock()) {
      qr.delete(target.id);
      return { status: "expired" };
    }
    if (flow.polling) return { status: "wait" };
    const code = body?.code;
    if (code !== undefined && !/^\d{4,8}$/.test(code)) throw new DeliveryError("invalid_weixin_code");
    flow.polling = true;
    try {
      let value;
      try { value = await transport.pollWeixin(flow, code, scopedSignal(signal)); }
      catch (error) {
        if (error.message === "timeout") return { status: "wait" };
        throw error;
      }
      if (qr.get(target.id) !== flow) return { status: "expired" };
      if (value.status === "scaned_but_redirect" && value.redirect_host) {
        flow.baseUrl = trustedIlink("https://" + value.redirect_host);
        return { status: "scaned" };
      }
      if (value.status === "confirmed") {
        if (!value.bot_token || !value.ilink_user_id) throw new DeliveryError("weixin_binding_incomplete");
        saveCurrent(target, { token: value.bot_token, userId: value.ilink_user_id, baseUrl: trustedIlink(value.baseurl || flow.baseUrl) });
        qr.delete(target.id);
      }
      if (value.status === "expired") qr.delete(target.id);
      return { status: value.status };
    } finally { flow.polling = false; }
  });
  route("POST", "/weixin/:id/activate", async ({ params, signal }) => {
    const target = channel(params.id, "weixin-ilink");
    if (!target.config.token) throw new DeliveryError("weixin_binding_incomplete");
    let value;
    try { value = await transport.activateWeixin(target.config, scopedSignal(signal)); }
    catch (error) {
      if (error.message === "timeout") return { ready: false };
      throw error;
    }
    saveCurrent(target, { ...target.config, cursor: value.cursor, context: value.context || target.config.context });
    return { ready: !!(value.context || target.config.context) };
  });
  route("POST", "/qq/:id/challenge", ({ params }) => {
    const target = channel(params.id, "qq-bot");
    const code = "LOOM-" + randomBytes(5).toString("hex");
    ctx.kv.set("qq-challenge:" + target.id, { code, expires: clock() + 90000 });
    return { code };
  });
  route("POST", "/qq/:id/bind", async ({ params, signal }) => {
    const target = channel(params.id, "qq-bot");
    const challenge = ctx.kv.get("qq-challenge:" + target.id);
    if (!challenge || challenge.expires <= clock() || pairing.has(target.id)) throw new DeliveryError("qq_pairing_expired");
    pairing.add(target.id);
    try {
      const destination = await transport.bindQq(target.config, challenge.code, scopedSignal(signal));
      saveCurrent(target, { ...target.config, openid: destination.openid, targetType: destination.type });
      return { bound: true };
    } finally {
      pairing.delete(target.id);
      if (!shutdown.signal.aborted && ctx.kv.get("qq-challenge:" + target.id)?.code === challenge.code) ctx.kv.delete("qq-challenge:" + target.id);
    }
  });

  for (const [id, name, schema, invoke] of [
    ["send", "发送通知", actionSchema, (input, signal) => send(input, { signal })],
    ["test_channel", "测试通知渠道", { type: "object", additionalProperties: false, required: ["channel_id"],
      properties: { channel_id: { type: "string", maxLength: 64 } } }, (input, signal) => test(input.channel_id, signal)],
  ]) {
    ctx.registerAction({ id, name, description: name, risk: "write", timeout_seconds: 30, input_schema: schema,
      async handler({ input }, { signal }) {
        try {
          const data = await invoke(input, signal);
          return { ok: data.ok, summary: data.ok ? "notification_sent" : "notification_delivery_failed", data };
        } catch (error) { return { ok: false, summary: safeError(error) }; }
      } });
  }
}

export function apply(ctx) {
  return installNotifier(ctx, createTransport());
}
