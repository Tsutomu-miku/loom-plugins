import { openId, chatId } from "./feishu.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createTransport, DeliveryError, ilinkBase, trustedIlink } from "./transport.mjs";
import { openWeixinTyping } from "./weixin-typing.mjs";
import { weixinInboundText } from "./weixin-text.mjs";

export const providers = {
  weixin: ["weixin-ilink"],
  feishu: ["feishu-bot"],
  qq: ["qq-bot", "qq-onebot"],
  webhook: ["wxpusher", "pushplus", "serverchan", "wecom-app", "feishu-webhook", "generic-webhook"],
};
const fields = {
  "weixin-ilink": {},
  "feishu-bot": { appId: true, appSecret: true, target: false },
  "qq-bot": { appId: true, appSecret: true, openid: false, targetType: false },
  "qq-onebot": { url: true, token: false, target: true, targetType: false, signingSecret: false },
  wxpusher: { token: true, target: true },
  pushplus: { token: true, target: false },
  serverchan: { token: true },
  "wecom-app": { corpId: true, agentId: true, token: true, target: true, url: false },
  "feishu-webhook": { url: true, token: false },
  "generic-webhook": { url: true, token: false },
};
const sensitive = new Set(["appSecret", "token", "signingSecret", "context", "url", "cursor"]);
const typingTicketTtl = 60 * 60 * 1000;
const dataKey = id => "channel:" + id;
const object = input => input && typeof input === "object" && !Array.isArray(input);
const sanitizeError = error => error instanceof DeliveryError && /^(?:[a-z0-9_]+|weixin_rejected(?:_(?:ret|errcode)_-?\d{1,10}){1,2}|HTTP \d{3})$/.test(error.message)
  ? error.message : "channel_operation_failed";
function timestamp(value) {
  const date = new Date(value ?? Date.now());
  return (Number.isFinite(date.getTime()) ? date : new Date()).toISOString();
}

function cleanConfig(type, input, current) {
  if (!object(input)) throw new DeliveryError("invalid_channel");
  if (type === "weixin-ilink") return current;
  const result = {};
  for (const [key, required] of Object.entries(fields[type])) {
    let value = input[key] === undefined ? current[key] : input[key];
    if (typeof value === "string") value = value.trim();
    if (value === undefined || value === "") {
      if (required) throw new DeliveryError("missing_" + key.toLowerCase());
      continue;
    }
    if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) throw new DeliveryError("invalid_field");
    if (key === "url") {
      let parsed;
      try { parsed = new URL(value); } catch { throw new DeliveryError("invalid_url"); }
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) throw new DeliveryError("invalid_url");
      value = parsed.href.replace(/\/$/, "");
    }
    result[key] = value;
  }
  if (type === "feishu-bot") {
    if (!/^cli_[a-fA-F0-9]{16}$/.test(result.appId)) throw new DeliveryError("invalid_feishu_app");
    if (result.target && !openId.test(result.target) && !chatId.test(result.target)) throw new DeliveryError("invalid_target");
    if (current.appId && current.appId !== result.appId) throw new DeliveryError("feishu_new_app_required");
  }
  if (result.targetType && !["user", "group"].includes(result.targetType)) throw new DeliveryError("invalid_target");
  if (result.openid && !/^[a-zA-Z0-9_-]{1,128}$/.test(result.openid)) throw new DeliveryError("invalid_target");
  if ((type === "qq-onebot" && !/^[1-9]\d{0,14}$/.test(result.target)) ||
      (type === "wecom-app" && !/^\d{1,12}$/.test(result.agentId))) throw new DeliveryError("invalid_target");
  if (type === "qq-bot" && (result.appId !== current.appId || result.appSecret !== current.appSecret) &&
    input.openid === undefined) delete result.openid;
  if (result.signingSecret !== undefined && result.signingSecret.length < 16) throw new DeliveryError("weak_signing_secret");
  return result;
}

export function installChannelProvider(ctx, platform, transport = createTransport(), prefix = "") {
  const platformTypes = providers[platform];
  const global = new AbortController();
  const accounts = () => ctx.kv.list("channel:").map(({ value }) => value).filter(account => platformTypes.includes(account.type));
  const read = id => ctx.kv.get(dataKey(id));
  const persist = account => ctx.kv.set(dataKey(account.id), account);
  const registrations = new Map(), workers = new Map(), qr = new Map(), pairings = new Map();
  const typing = new Map(), typingTickets = new Map(), typingSessions = new Map();
  const polls = new Set();
  const advertised = id => platform + ":" + id;
  let active = false;

  function get(id, type) {
    const account = read(id);
    if (!account || !platformTypes.includes(account.type) || (type && account.type !== type)) {
      throw new DeliveryError("channel_not_found");
    }
    return account;
  }
  function ready({ type, config }) {
    if (type === "weixin-ilink") return !!(config.token && config.context && config.userId);
    if (type === "feishu-bot") return !!config.target;
    if (type === "qq-bot") return !!config.openid;
    return true;
  }
  function publicAccount({ config, seen: _seen, contexts: _contexts, ...account }) {
    return {
      ...account, channelId: advertised(account.id),
      config: Object.fromEntries(Object.entries(config).filter(([key]) => Object.hasOwn(fields[account.type], key) && !sensitive.has(key))),
      stored: Object.keys(config).filter(key => sensitive.has(key) && !!config[key] && Object.hasOwn(fields[account.type],key)),
      ready: ready({ type: account.type, config }),
      bound: account.type === "weixin-ilink" && !!config.token,
      connection: workers.get(account.id)?.status,
      lastTyping: typing.get(account.id),
      receiveError: workers.get(account.id)?.error,
      polling: workers.get(account.id)?.polling,
      endpoint: account.type === "qq-onebot" && account.receive ? `/api/v1/p/${ctx.pluginId ?? "channel-qq"}${prefix}/events/${account.id}` : undefined,
    };
  }
  function scoped(signal) {
    return signal ? AbortSignal.any([signal, global.signal]) : global.signal;
  }
  function markTyping(id, phase, result) {
    if (!global.signal.aborted) typing.set(id, { ...typing.get(id), [phase]: { at: timestamp(), ...result } });
  }
  const typingKey = (id, conversationId) => id + "\0" + conversationId;
  function clearTyping(id) {
    typing.delete(id);
    for (const [key, stop] of typingSessions) {
      if (!key.startsWith(id + "\0")) continue;
      typingSessions.delete(key);
      void stop();
    }
    for (const key of typingTickets.keys()) {
      if (key.startsWith(id + "\0")) typingTickets.delete(key);
    }
  }
  function typingTicket(account, address) {
    const key = typingKey(account.id, address.conversationId);
    const { token, baseUrl } = account.config;
    const cached = typingTickets.get(key);
    if (cached?.token === token && cached.baseUrl === baseUrl && cached.expiresAt > Date.now()) {
      return { entry: cached, source: cached.pending ? "pending" : "cache" };
    }
    if (!cached && typingTickets.size >= 100) typingTickets.delete(typingTickets.keys().next().value);
    const started = performance.now();
    const entry = { token, baseUrl, pending: true, expiresAt: Date.now() + typingTicketTtl };
    entry.value = transport.weixinTypingTicket(account.config, address, global.signal).then(ticket => {
      entry.pending = false;
      if (typingTickets.get(key) === entry)
        markTyping(account.id, "ticket", { ok: true, elapsedMs: Math.round(performance.now() - started) });
      return ticket;
    }, error => {
      if (typingTickets.get(key) === entry) {
        typingTickets.delete(key);
        markTyping(account.id, "ticket", { ok: false, error: sanitizeError(error), elapsedMs: Math.round(performance.now() - started) });
      }
      throw error;
    });
    typingTickets.set(key, entry);
    return { entry, source: "request" };
  }
  function recordDelivery(account, next) {
    try {
      const current = read(account.id);
      if (!current || global.signal.aborted || current.config.token !== account.config.token) return;
      // Re-read after network I/O so concurrent deliveries and fresh inbound tokens survive.
      persist({ ...current, lastOutbound: next, recentOutbound: [next, ...(current.recentOutbound ?? [])].slice(0, 20) });
    } catch {
      // A failed diagnostic write must never turn a successful send into a retry.
      console.warn('{"event":"channel.history_write_failed"}');
    }
  }

  function synchronize(account) {
    registrations.get(account.id)?.();
    registrations.delete(account.id);
    if (account.enabled) registrations.set(account.id, ctx.registerChannel({
      id: advertised(account.id),
      platform,
      name: account.name,
      capabilities: { send: true, receive: platform !== "webhook", interactive: platform !== "webhook",
        ...(account.type === "weixin-ilink" && { typing: true }) },
      ...(account.type === "weixin-ilink" && {
        setTyping: update => setTyping(account.id, update),
        getDefaultPrivateRecipient() {
          const current = get(account.id, "weixin-ilink");
          return current.receive && ready(current) ? current.config.userId : undefined;
        },
      }),
      secrets: Object.entries(account.config).filter(([key]) => sensitive.has(key)).map(([, value]) => value),
      getStatus() {
        const current = get(account.id);
        const worker = workers.get(account.id);
        return {
          status: ready(current) ? "ready" : worker?.status === "connecting" ? "connecting" : "unconfigured",
          statusDetail: worker?.error,
          receiveEnabled: current.receive === true,
        };
      },
      async send(message) {
        const current = get(account.id);
        const options = { ...message };
        const started = performance.now();
        const deliveryId = randomUUID();
        const metadata = { deliveryId };
        if (current.type === "weixin-ilink") {
          const target = options.conversationId || current.config.userId;
          const stored = current.contexts?.find(item => item.id === target);
          if (!options.contextToken && options.conversationId) options.contextToken = stored?.token;
          const token = options.contextToken || (target === current.config.userId ? current.config.context : undefined);
          if (token && token === stored?.token && Number.isSafeInteger(stored.receivedAt) && stored.receivedAt > 0) {
            const age = Date.now() - stored.receivedAt;
            if (age >= 0) metadata.contextAgeSeconds = Math.floor(age / 1000);
          }
        }
        let result;
        try {
          const messageId = await transport.deliver(current, options, global.signal);
          result = { ok: true, messageId };
        } catch (error) {
          result = { ok: false, error: sanitizeError(error) };
        }
        const latencyMs = Math.round(performance.now() - started);
        const kind = message.replyTo || message.contextToken ? "reply" : message.conversationId ? "targeted" : "default";
        recordDelivery(current, { ...metadata, at: timestamp(), kind, latencyMs, ok: result.ok, error: result.error });
        return { ...result, ...metadata, latencyMs };
      },
    }));
  }

  function isDefault(account, input) {
    const { config, type } = account;
    if (type === "weixin-ilink") return input.senderId === config.userId && input.conversationId === input.senderId;
    if (config.targetType === "group") return false;
    const bound = type === "qq-bot" ? config.openid : config.target;
    return Boolean(bound && input.senderId === bound && input.conversationId === "user:" + bound);
  }

  async function receive(id, input) {
    const account = get(id);
    if (!account.enabled || !account.receive || !input.text?.trim() || global.signal.aborted) return;
    if (account.type === "feishu-bot" && /^LOOM-[A-F0-9]{12}$/i.test(input.text)) {
      const challenge = pairings.get(id);
      if (!account.config.target && challenge?.expires > Date.now() && challenge.code === input.text.toUpperCase() &&
          input.conversationId === "user:" + input.senderId && openId.test(input.senderId)) {
        pairings.delete(id);
        persist({ ...account, config: { ...account.config, target: input.senderId } });
      }
      return;
    }
    const seen = account.seen ?? [];
    if (input.messageId && seen.includes(input.messageId)) return;
    persist({
      ...account,
      seen: input.messageId ? [...seen, input.messageId].slice(-150) : seen,
      lastInbound: { at: input.timestamp, received: true },
    });
    await ctx.channels.emitInbound({ ...input, channelId: advertised(id), platform, isDefaultConversation: isDefault(account, input) });
  }

  async function weixinBatch(account, signal) {
    const batch = await transport.receiveWeixin(account.config, signal);
    signal.throwIfAborted();
    const currentAccount = () => {
      const current = get(account.id, "weixin-ilink");
      return current.config.token === account.config.token && current.config.cursor === account.config.cursor &&
        current.enabled && current.receive ? current : undefined;
    };
    let accepted = 0, duplicates = 0, withoutText = 0;
    for (const message of batch.messages) {
      signal.throwIfAborted();
      const current = currentAccount();
      if (!current) return;
      const conversationId = message.from_user_id;
      const contextToken = typeof message.context_token === "string" && message.context_token.length <= 4096
        ? message.context_token || undefined : undefined;
      const config = { ...current.config };
      const updated = { ...current, config };
      if (contextToken) {
        const previous = current.contexts?.find(value => value.id === conversationId);
        const receivedAt = previous?.token === contextToken ? previous.receivedAt : Date.now();
        updated.contexts = [...(current.contexts ?? []).filter(value => value.id !== conversationId),
          { id: conversationId, token: contextToken, receivedAt }].slice(-100);
        if (conversationId === config.userId) config.context = contextToken;
      }
      const text = weixinInboundText(message.item_list);
      const rawId = message.message_id == null ? "" : String(message.message_id);
      const messageId = rawId && rawId !== "0" ? rawId :
        typeof message.client_id === "string" && message.client_id.length <= 4096 ? message.client_id || undefined : undefined;
      const receipt = messageId && conversationId + "\0" + messageId;
      const seen = current.seen ?? [];
      if (contextToken) persist(updated);
      if (!text.trim()) { withoutText++; continue; }
      if (receipt && (seen.includes(receipt) || seen.includes(messageId))) { duplicates++; continue; }
      const time = timestamp(message.create_time_ms);
      const input = { senderId: conversationId, conversationId, text, contextToken, messageId, timestamp: time };
      await ctx.channels.emitInbound({ ...input, channelId: advertised(account.id), platform, isDefaultConversation: isDefault(updated, input) });
      const latest = currentAccount();
      if (!latest) return;
      persist({ ...latest, seen: receipt ? [...(latest.seen ?? []), receipt].slice(-150) : latest.seen,
        lastInbound: { at: time, received: true, acceptedAt: timestamp() } });
      accepted++;
    }
    const latest = currentAccount();
    if (latest && latest.config.cursor !== batch.cursor) persist({ ...latest, config: { ...latest.config, cursor: batch.cursor } });
    return { at: timestamp(), received: batch.messages.length, accepted, duplicates, withoutText };
  }


  function updateWorker(account) {
    if (platform === "feishu") pairings.delete(account.id);
    workers.get(account.id)?.controller.abort();
    workers.delete(account.id);
    if (!active || polls.has(account.id) || !account.enabled || !account.receive ||
        (account.type === "weixin-ilink" && !account.config.token) ||
        !["weixin-ilink", "qq-bot", "feishu-bot"].includes(account.type)) return;
    const worker = { controller: new AbortController(), status: "connecting" };
    workers.set(account.id, worker);
    const signal = scoped(worker.controller.signal);
    void (async () => {
      let backoff = 1000, nextTypingWarmup = 0;
      while (!signal.aborted) {
        try {
          const latest = get(account.id);
          if (latest.type === "weixin-ilink") {
            if (Date.now() >= nextTypingWarmup && ready(latest) && transport.weixinTypingTicket) {
              nextTypingWarmup = Date.now() + 60_000;
              const { userId, context } = latest.config;
              const { entry } = typingTicket(latest, { conversationId: userId, contextToken: context });
              void entry.value.catch(() => {});
            }
            const report = await weixinBatch(latest, signal);
            worker.polling = { ...worker.polling, lastSuccess: timestamp(), failures: 0,
              ...(report?.received && { lastBatch: report }) };
            worker.status = "ready";
            worker.error = undefined;
            backoff = 1000;
            await delay(400, undefined, { signal });
          } else {
            const listen = latest.type === "feishu-bot" ? transport.listenFeishu : transport.listenQq;
            await listen(latest.config, async event => {
              if (signal.aborted) return;
              const pairing = pairings.get(latest.id);
              if (pairing?.accept?.(event)) return;
              await receive(latest.id, {
                senderId: String(event.sender), conversationId: event.type + ":" + event.openid,
                messageId: event.messageId == null ? undefined : String(event.messageId),
                text: event.text.slice(0, 16000), timestamp: timestamp(event.timestamp),
              });
            }, signal, () => {
              worker.status = "ready";
              worker.error = undefined;
              backoff = 1000;
            }, () => { worker.status = "connecting"; });
          }
        } catch (error) {
          if (signal.aborted) return;
          worker.status = "connecting";
          worker.error = sanitizeError(error);
          if (account.type === "weixin-ilink") {
            worker.polling = { ...worker.polling, failures: (worker.polling?.failures ?? 0) + 1,
              lastFailure: { at: timestamp(), code: worker.error,
                ...(Number.isSafeInteger(error?.providerCode) && { providerCode: error.providerCode }) } };
            if (worker.error === "timeout") {
              backoff = 1000;
              await delay(400, undefined, { signal });
              continue;
            }
          }
          await delay(backoff, undefined, { signal });
          backoff = Math.min(backoff * 2, 60000);
        }
      }
    })().catch(() => {});
  }
  function write(account) {
    persist(account);
    synchronize(account);
    updateWorker(account);
    return publicAccount(account);
  }
  function route(method, path, handler) {
    ctx.registerRoute({ method, path: prefix + path, async handler(request) {
      try { return { body: await handler(request) }; }
      catch (error) { return { status: error instanceof DeliveryError ? 422 : 500, body: { error: sanitizeError(error) } }; }
    } });
  }
  ctx.onActivate(() => {
    active = true;
    for (const account of accounts()) updateWorker(account);
  });
  ctx.onDispose(() => {
    active = false;
    global.abort();
    qr.clear();
    typingTickets.clear();
    for (const stop of typingSessions.values()) void stop();
    typingSessions.clear();
  });
  for (const account of accounts()) synchronize(account);

  function edit(body, previous) {
    if (!object(body) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 80 ||
        typeof body.enabled !== "boolean" || !platformTypes.includes(body.type) ||
        (previous && previous.type !== body.type) ||
        (body.receive !== undefined && typeof body.receive !== "boolean")) throw new DeliveryError("invalid_channel");
    const receive = platform !== "webhook" && (body.receive ?? previous?.receive ?? (platform === "weixin"));
    const config = cleanConfig(body.type, body.config ?? {}, previous?.config ?? {});
    if (body.type === "feishu-bot") {
      if (body.enabled && !config.target && !receive && !previous?.receive) throw new DeliveryError("feishu_target_required");
      if (receive && body.enabled && accounts().some(other =>
        other.id !== previous?.id && other.enabled && other.receive && other.config.appId === config.appId
      )) throw new DeliveryError("duplicate_feishu_listener");
    }
    if (receive && body.type === "qq-onebot" && !config.signingSecret) throw new DeliveryError("signing_secret_required");
    if (receive && body.enabled && body.type === "qq-bot" && accounts().some(account =>
      account.id !== previous?.id && account.enabled && account.receive &&
      account.type === "qq-bot" && account.config.appId === config.appId
    )) throw new DeliveryError("duplicate_qq_listener");
    return write({ ...previous, id: previous?.id ?? randomUUID(), type: body.type, name: body.name.trim(), enabled: body.enabled, receive, config });
  }

  route("GET", "/settings", () => ({ channels: accounts().map(publicAccount) }));
  route("POST", "/channels", ({ body }) => {
    if (accounts().length >= 30) throw new DeliveryError("channel_limit");
    return edit(body);
  });
  route("PUT", "/channels/:id", ({ params, body }) => edit(body, get(params.id)));
  route("PATCH", "/channels/:id/receive", ({ params, body }) => {
    const current = get(params.id);
    if (typeof body?.receive !== "boolean" || platform === "webhook") throw new DeliveryError("invalid_channel");
    return edit({ type: current.type, name: current.name, enabled: current.enabled, receive: body.receive }, current);
  });
  route("DELETE", "/channels/:id", ({ params }) => {
    const account = get(params.id);
    qr.delete(account.id);
    if (platform === "feishu") pairings.delete(account.id);
    registrations.get(account.id)?.();
    registrations.delete(account.id);
    workers.get(account.id)?.controller.abort();
    workers.delete(account.id);
    clearTyping(account.id);
    ctx.kv.delete(dataKey(account.id));
    ctx.kv.delete("qq-challenge:" + account.id);
    return { removed: true };
  });
  const test = id => ctx.channels.send(advertised(get(id).id), { title: "Loom", text: "This is a test message from Loom." });
  route("POST", "/channels/:id/test", ({ params }) => test(params.id));

  if (platform === "weixin") {
    route("POST", "/weixin/:id/qr", async ({ params, signal }) => {
      const target = get(params.id, "weixin-ilink");
      const value = await transport.startWeixin(target.config, scoped(signal));
      get(target.id, "weixin-ilink");
      qr.set(target.id, { qrcode: value.qrcode, baseUrl: ilinkBase, expires: Date.now() + 5 * 60000 });
      return { qr: value.qrcode_img_content };
    });
    route("POST", "/weixin/:id/status", async ({ params, body, signal }) => {
      const target = get(params.id, "weixin-ilink");
      const flow = qr.get(target.id);
      if (!flow || flow.expires <= Date.now()) {
        qr.delete(target.id);
        return { status: "expired" };
      }
      if (flow.polling) return { status: "wait" };
      const code = body?.code;
      if (code !== undefined && !/^\d{4,8}$/.test(code)) throw new DeliveryError("invalid_weixin_code");
      flow.polling = true;
      try {
        let value;
        try { value = await transport.pollWeixin(flow, code, scoped(signal)); }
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
          const current = get(target.id, "weixin-ilink");
          write({ ...current, receive: true, contexts: [], seen: [], lastInbound: undefined, lastOutbound: undefined, recentOutbound: [],
            config: { token: value.bot_token, userId: value.ilink_user_id,
            baseUrl: trustedIlink(value.baseurl || flow.baseUrl) } });
          qr.delete(target.id);
        }
        if (value.status === "expired") qr.delete(target.id);
        return { status: value.status };
      } finally { flow.polling = false; }
    });
    route("POST", "/weixin/:id/activate", async ({ params, signal }) => {
      const target = get(params.id, "weixin-ilink");
      if (!target.config.token) throw new DeliveryError("weixin_binding_incomplete");
      if (!target.receive) write({ ...target, receive: true });
      if (workers.has(target.id) || polls.has(target.id)) return { ready: ready(target) };
      polls.add(target.id);
      try { await weixinBatch(get(target.id), scoped(signal)); }
      catch (error) {
        if (error.message === "timeout") return { ready: false };
        throw error;
      } finally {
        polls.delete(target.id);
        const current = read(target.id);
        if (current && !workers.has(target.id)) updateWorker(current);
      }
      return { ready: ready(get(target.id)) };
    });
    route("POST", "/weixin/:id/unbind", ({ params }) => {
      const target = get(params.id, "weixin-ilink");
      qr.delete(target.id);
      clearTyping(target.id);
      return write({ ...target, config: {}, contexts: [], seen: [], lastInbound: undefined, lastOutbound: undefined, recentOutbound: [] });
    });
  }

  if (platform === "feishu") {
    route("POST", "/channels/:id/pair", ({ params }) => {
      const account = get(params.id, "feishu-bot");
      if (account.config.target || workers.get(account.id)?.status !== "ready") throw new DeliveryError("feishu_not_ready");
      const challengeId = randomUUID();
      const code = "LOOM-" + randomBytes(6).toString("hex").toUpperCase();
      pairings.set(account.id, { challengeId, code, expires: Date.now() + 90000 });
      return { code, challengeId };
    });
    route("DELETE", "/channels/:id/pair/:challenge", ({ params }) => {
      if (pairings.get(params.id)?.challengeId === params.challenge) pairings.delete(params.id);
      return { ok: true };
    });
  }
  if (platform === "qq") {
    route("POST", "/qq/:id/challenge", ({ params }) => {
      const target = get(params.id, "qq-bot");
      const code = "LOOM-" + randomBytes(5).toString("hex");
      ctx.kv.set("qq-challenge:" + target.id, { code, expires: Date.now() + 90000 });
      return { code };
    });
    route("POST", "/qq/:id/bind", async ({ params, signal }) => {
      const target = get(params.id, "qq-bot");
      const challenge = ctx.kv.get("qq-challenge:" + target.id);
      if (!challenge || challenge.expires <= Date.now() || pairings.has(target.id)) throw new DeliveryError("qq_pairing_expired");
      const pairingSignal = scoped(signal);
      pairings.set(target.id, { accept: () => false });
      let destination;
      try {
        if (workers.has(target.id)) destination = await waitForPairing(target.id, challenge.code, pairingSignal, pairings);
        else destination = await transport.bindQq(target.config, challenge.code, pairingSignal);
        const current = get(target.id, "qq-bot");
        if (target.config.appSecret !== current.config.appSecret || target.config.appId !== current.config.appId) {
          throw new DeliveryError("channel_changed");
        }
        persist({ ...current, config: { ...current.config, openid: destination.openid, targetType: destination.type } });
        return { bound: true };
      } finally {
        pairings.delete(target.id);
        if (!global.signal.aborted && ctx.kv.get("qq-challenge:" + target.id)?.code === challenge.code) ctx.kv.delete("qq-challenge:" + target.id);
      }
    });
    ctx.registerRoute({
      method: "POST", path: prefix + "/events/:id",
      signedWebhook: ({ id }) => {
        const account = read(id);
        return account?.type === "qq-onebot" && account.enabled && account.receive ? account.config.signingSecret : undefined;
      },
      async handler({ params, body }) {
        if (body?.post_type !== "message" || body.self_id === body.user_id || !["private", "group"].includes(body.message_type)) {
          return { status: 204, body: undefined };
        }
        const group = body.message_type === "group";
        const sender = identifier(body.user_id);
        const conversation = identifier(group ? body.group_id : body.user_id);
        if (sender && conversation && typeof body.raw_message === "string") {
          await receive(params.id, {
            senderId: sender, conversationId: (group ? "group:" : "user:") + conversation,
            messageId: identifier(body.message_id, true), text: body.raw_message.slice(0, 16000),
            senderName: typeof body.sender?.nickname === "string" ? body.sender.nickname.slice(0, 160) : undefined,
            timestamp: timestamp(Number.isFinite(body.time) ? body.time * 1000 : undefined),
          });
        }
        return { status: 204, body: undefined };
      },
    });
  }

  if (!prefix) ctx.registerAction({ id: "send", name: "发送渠道消息", description: "通过独立通信渠道发送消息", risk: "write",
    timeout_seconds: 30, input_schema: {
      type: "object", additionalProperties: false, required: ["channelId", "text"],
      properties: { channelId: { type: "string", pattern: "^" + platform + ":[a-z0-9-]+$" },
        title: { type: "string", maxLength: 120 }, text: { type: "string", minLength: 1, maxLength: 4000 },
        conversationId: { type: "string", maxLength: 160 }, replyTo: { type: "string", maxLength: 160 },
        url: { type: "string", maxLength: 400 } },
    }, async handler({ input }) {
      const { channelId, ...message } = input;
      const data = await ctx.channels.send(channelId, message);
      return { ok: data.ok, summary: data.ok ? "channel_sent" : data.error || "channel_send_failed", data };
    },
  });
  async function setTyping(id, { conversationId, contextToken, active: showing }) {
      const key = typingKey(id, conversationId);
      const previous = typingSessions.get(key);
      if (!showing) {
        await previous?.();
        return;
      }
      if (previous) return;
      const account = read(id);
      if (account?.type !== "weixin-ilink" || !account.enabled || !account.receive || !account.config.token)
        throw new DeliveryError("channel_not_found");
      const stored = account.contexts?.find(item => item.id === conversationId)?.token ??
        (account.config.userId === conversationId ? account.config.context : undefined);
      if (!stored || contextToken && contextToken !== stored)
        throw new DeliveryError("channel_not_found");
      const stop = global.signal;
      const address = { conversationId, contextToken: stored };
      function currentConfig() {
        const current = read(id);
        if (!current?.enabled || !current.receive || current.config.token !== account.config.token)
          throw new DeliveryError("channel_not_found");
        return current.config;
      }
      const typingStarted = performance.now();
      let ticketEntry, ticketSource, startRecorded = false;
      const started = result => {
        if (startRecorded) return;
        startRecorded = true;
        markTyping(id, "start", { ...result, ticketSource, elapsedMs: Math.round(performance.now() - typingStarted) });
      };
      const stopTyping = openWeixinTyping(async active => {
        try {
          const cached = typingTicket({ id, config: currentConfig() }, address);
          ticketEntry = cached.entry;
          ticketSource = cached.source;
          return await ticketEntry.value;
        } catch (error) {
          if (!active.aborted) started({ ok: false, error: sanitizeError(error) });
          throw error;
        }
      }, async (ticket, status, active = AbortSignal.any([global.signal, AbortSignal.timeout(900)])) => {
        try {
          const ack = await transport.weixinTyping(currentConfig(), conversationId, ticket, status, active);
          if (!active.aborted) {
            if (status === 1) started({ ok: true, ack });
            else markTyping(id, "stop", { ok: true, ack });
          }
        } catch (error) {
          if (!active.aborted) {
            const code = sanitizeError(error);
            if (status === 1) started({ ok: false, error: code });
            else markTyping(id, "stop", { ok: false, error: code });
            const key = typingKey(id, conversationId);
            if (code === "weixin_typing_rejected" && typingTickets.get(key) === ticketEntry) typingTickets.delete(key);
          }
          throw error;
        }
      }, stop, { onClosed() {
        if (typingSessions.get(key) === stopTyping) typingSessions.delete(key);
      } });
      typingSessions.set(key, stopTyping);
  }
  return {
    list() {
      return accounts().map(account => {
        const id = advertised(account.id);
        const channel = ctx.channels.list().find(item => item.id === id);
        return channel ? { ...channel, enabled: true } : {
          id, platform, name: account.name, enabled: false, status: "disabled", receiveEnabled: false,
          capabilities: { send: true, receive: platform !== "webhook", interactive: platform !== "webhook" },
        };
      });
    },
  };
}

function identifier(value, signed = false) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return undefined;
  return (signed ? /^-?\d{1,18}$/ : /^\d{1,18}$/).test(String(value)) ? String(value) : undefined;
}

function waitForPairing(id, code, signal, pairings) {
  return new Promise((resolve, reject) => {
    const expiry = setTimeout(() => finish(new DeliveryError("qq_pairing_timeout")), 45000);
    const abort = () => finish(new DeliveryError("pairing_cancelled"));
    function finish(error, data) {
      clearTimeout(expiry);
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(data);
    }
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    pairings.set(id, { accept(event) {
      if (!event.text.split(/\s+/).includes(code)) return false;
      finish(undefined, { type: event.type, openid: event.openid });
      return true;
    } });
  });
}
