// src/channels/feishu.mjs
var openId = /^ou_[a-zA-Z0-9_-]{1,110}$/;
var chatId = /^oc_[a-zA-Z0-9_-]{1,110}$/;
function parseFeishuEvent(event, botId) {
  const sender = event?.sender;
  const id = sender?.sender_id?.open_id;
  const msg = event?.message;
  if (sender?.sender_type !== "user" || typeof id !== "string" || !openId.test(id) || id === botId || msg?.message_type !== "text" || typeof msg.message_id !== "string" || !msg.message_id) return;
  let text;
  try {
    text = JSON.parse(msg.content)?.text;
  } catch {
    return;
  }
  if (typeof text !== "string") return;
  const group = msg.chat_type === "group";
  if (group) {
    if (!chatId.test(msg.chat_id) || !Array.isArray(msg.mentions)) return;
    const mention = msg.mentions.find((item) => item?.id?.open_id === botId && item.key);
    if (!mention) return;
    text = text.replaceAll(mention.key, "");
  } else if (msg.chat_type !== "p2p") return;
  if (!text.trim()) return;
  return {
    type: group ? "group" : "user",
    openid: group ? msg.chat_id : id,
    sender: id,
    messageId: msg.message_id,
    text: text.trim(),
    timestamp: Number(msg.create_time) || Date.now()
  };
}
var logger = { error() {
}, warn() {
}, info() {
}, debug() {
}, trace() {
} };
async function connectFeishu(config, botId, receive, signal, ready, reconnecting, loadSdk) {
  const { WSClient, EventDispatcher } = await loadSdk();
  signal.throwIfAborted();
  const dispatcher = new EventDispatcher({ logger }).register({
    "im.message.receive_v1": async (event) => {
      if (signal.aborted) return;
      const message = parseFeishuEvent(event, botId);
      if (message) await receive(message);
    }
  });
  const session = Promise.withResolvers();
  const client = new WSClient({
    appId: config.appId,
    appSecret: config.appSecret,
    logger,
    handshakeTimeoutMs: 15e3,
    onReady: ready,
    onReconnected: ready,
    onReconnecting: reconnecting,
    onError: () => session.reject(new Error("feishu_connection_failed"))
  });
  const stop = () => session.resolve();
  signal.addEventListener("abort", stop, { once: true });
  try {
    client.start({ eventDispatcher: dispatcher }).catch(session.reject);
    await session.promise;
  } finally {
    signal.removeEventListener("abort", stop);
    client.close({ force: true });
  }
}

// src/channels/channel-host.mjs
import { randomBytes as randomBytes2, randomUUID as randomUUID2 } from "node:crypto";
import { setTimeout as delay2 } from "node:timers/promises";

// src/channels/transport.mjs
import { createHmac, randomBytes, randomUUID } from "node:crypto";
var DeliveryError = class extends Error {
};
var qqApi = "https://api.sgroup.qq.com";
var qqToken = "https://bots.qq.com/app/getAppAccessToken";
var ilinkBase = "https://ilinkai.weixin.qq.com";
async function read(fetcher, url, { signal, timeout = 15e3, ...options } = {}) {
  const deadline = AbortSignal.timeout(timeout);
  let response;
  try {
    response = await fetcher(url, {
      ...options,
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline
    });
    if (!response.ok) throw new DeliveryError(`HTTP ${response.status}`);
    const reader = response.body?.getReader();
    if (!reader) {
      return null;
    }
    const decoder = new TextDecoder();
    let text = "", size = 0;
    try {
      for (; ; ) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2 * 1024 * 1024) throw new DeliveryError("response_too_large");
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {
      });
    }
    text += decoder.decode();
    if (!text.trim()) {
      return null;
    }
    try {
      return JSON.parse(text, (key, value, source) => key === "message_id" && typeof value === "number" ? source?.source ?? String(value) : value);
    } catch {
      return null;
    }
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(deadline.aborted ? "timeout" : "network_error");
  }
}
function post(fetcher, url, body, options = {}) {
  return read(fetcher, url, {
    ...options,
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...options.headers }
  });
}
function check(value, ok) {
  if (!value || !ok(value)) throw new DeliveryError("provider_rejected");
  return value;
}
function addQuery(base, path, query) {
  const url = new URL(path, base + "/");
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url;
}
function trustedIlink(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || !(parsed.hostname === "weixin.qq.com" || parsed.hostname.endsWith(".weixin.qq.com"))) {
    throw new DeliveryError("invalid_weixin_server");
  }
  return parsed.origin;
}
function destination(conversation, defaultType, defaultId) {
  if (!conversation) return [defaultType ?? "user", defaultId];
  const parsed = /^(user|group):([a-zA-Z0-9_-]{1,128})$/.exec(conversation);
  if (!parsed) throw new DeliveryError("invalid_target");
  return [parsed[1], parsed[2]];
}
function createTransport({ fetcher = fetch, Socket = WebSocket, loadFeishu = () => import("./generated-feishu.mjs") } = {}) {
  const feishuBase = "https://open.feishu.cn/open-apis";
  async function feishuRequest(config, signal, path, body) {
    const auth = await post(
      fetcher,
      feishuBase + "/auth/v3/tenant_access_token/internal",
      { app_id: config.appId, app_secret: config.appSecret },
      { signal, timeout: 8e3 }
    );
    if (auth?.code !== 0 || !auth.tenant_access_token) throw new DeliveryError("feishu_auth_failed");
    const options = { signal, headers: { Authorization: "Bearer " + auth.tenant_access_token } };
    const result = body ? await post(fetcher, feishuBase + path, body, options) : await read(fetcher, feishuBase + path, options);
    if (result?.code !== 0) throw new DeliveryError("feishu_rejected");
    return result;
  }
  async function listenFeishu(config, receive, signal, ready, reconnecting) {
    const info = await feishuRequest(config, signal, "/bot/v3/info");
    if (!openId.test(info.bot?.open_id)) throw new DeliveryError("feishu_bot_unavailable");
    try {
      await connectFeishu(config, info.bot.open_id, receive, signal, ready, reconnecting, loadFeishu);
    } catch {
      throw new DeliveryError("feishu_connection_failed");
    }
  }
  const base_info = { channel_version: "2.4.10", bot_agent: "Loom" };
  const ilinkHeaders = (token) => ({
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": Buffer.from(String(randomBytes(4).readUInt32BE())).toString("base64"),
    "iLink-App-Id": "bot",
    "iLink-App-ClientVersion": "132106",
    ...token ? { Authorization: "Bearer " + token } : {}
  });
  const ilinkPost = (endpoint, target, body, options = {}) => post(
    fetcher,
    trustedIlink(target.baseUrl) + "/ilink/bot/" + endpoint,
    { ...body, base_info },
    { ...options, headers: ilinkHeaders(target.token) }
  );
  async function weixinItem(config, message, item, options) {
    const target = message.conversationId || config.userId;
    const context = message.contextToken || (target === config.userId ? config.context : void 0);
    if (!config.token || !target || !context) throw new DeliveryError("weixin_activation_required");
    const value = await ilinkPost("sendmessage", config, { msg: {
      to_user_id: target,
      from_user_id: "",
      client_id: randomUUID(),
      message_type: 2,
      message_state: 2,
      context_token: context,
      item_list: [item]
    } }, options);
    if (value?.ret || value?.errcode) {
      const codes = ["ret", "errcode"].filter((key) => /^-?\d{1,10}$/.test(String(value[key])) && ["number", "string"].includes(typeof value[key]) && Number(value[key]) !== 0).map((key) => "_" + key + "_" + Number(value[key])).join("");
      throw new DeliveryError("weixin_rejected" + codes);
    }
    if (!value?.message_id) throw new DeliveryError("weixin_delivery_unconfirmed");
    return String(value.message_id);
  }
  async function qqAuth(config, signal) {
    const result = await post(fetcher, qqToken, { appId: config.appId, clientSecret: config.appSecret }, { signal });
    if (!result?.access_token) throw new DeliveryError("qq_auth_failed");
    return "QQBot " + result.access_token;
  }
  async function listenQq(config, onMessage, signal, onReady = () => {
  }, { challenge } = {}) {
    const Authorization = await qqAuth(config, signal);
    const gateway = await read(fetcher, qqApi + "/gateway", { signal, headers: { Authorization } });
    const target = gateway?.url ? new URL(gateway.url) : void 0;
    if (!target || target.protocol !== "wss:" || target.username || target.password || target.port || !(target.hostname === "qq.com" || target.hostname.endsWith(".qq.com"))) {
      throw new DeliveryError("qq_gateway_unavailable");
    }
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const socket = new Socket(target);
      let sequence = null, heartbeat, finished = false, acknowledged = true;
      const expiry = setTimeout(() => finish(new DeliveryError(challenge ? "qq_pairing_timeout" : "qq_gateway_timeout")), challenge ? 45e3 : 2e4);
      function finish(error, value) {
        if (finished) return;
        finished = true;
        clearInterval(heartbeat);
        clearTimeout(expiry);
        signal?.removeEventListener("abort", abort);
        socket.close();
        if (error) reject(error);
        else resolve(value);
      }
      const abort = () => finish(new DeliveryError("pairing_cancelled"));
      signal?.addEventListener("abort", abort, { once: true });
      const send = (op, d) => {
        if (socket.readyState === 1) socket.send(JSON.stringify({ op, d }));
      };
      const beat = () => {
        if (!acknowledged) return finish(new DeliveryError("qq_gateway_timeout"));
        acknowledged = false;
        send(1, sequence);
      };
      socket.addEventListener("message", ({ data }) => {
        if (finished || typeof data !== "string" || data.length > 1e6) return;
        let event;
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }
        if (event.s != null) sequence = event.s;
        if (event.op === 10 && !heartbeat && Number(event.d?.heartbeat_interval) >= 1e3) {
          heartbeat = setInterval(beat, event.d.heartbeat_interval);
          send(2, { token: Authorization, intents: 1 << 25, shard: [0, 1] });
        }
        if (event.op === 1) send(1, sequence);
        if (event.op === 11) acknowledged = true;
        if (event.op === 7 || event.op === 9) return finish(new DeliveryError("qq_gateway_reconnect"));
        if (event.op !== 0) return;
        if (event.t === "READY") {
          if (!challenge) clearTimeout(expiry);
          onReady();
          return;
        }
        const type = event.t === "C2C_MESSAGE_CREATE" ? "user" : ["GROUP_AT_MESSAGE_CREATE", "GROUP_MESSAGE_CREATE"].includes(event.t) ? "group" : null;
        const sender = type === "user" ? event.d?.author?.user_openid : event.d?.author?.member_openid;
        const openid = type === "user" ? sender : type === "group" ? event.d?.group_openid : "";
        if (typeof openid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(openid)) return;
        if (challenge) {
          if (String(event.d?.content ?? "").split(/\s+/).includes(challenge)) finish(void 0, { type, openid });
        } else if (sender && typeof event.d?.content === "string") {
          Promise.resolve(onMessage({
            type,
            openid,
            sender,
            text: event.d.content,
            messageId: event.d.id,
            timestamp: event.d.timestamp
          })).catch(() => {
          });
        }
      });
      socket.addEventListener("error", () => finish(new DeliveryError("qq_gateway_unavailable")));
      socket.addEventListener("close", () => finish(new DeliveryError("qq_gateway_closed")));
    });
  }
  return {
    async startWeixin(channel, signal) {
      return check(
        await ilinkPost(
          "get_bot_qrcode?bot_type=3",
          { baseUrl: ilinkBase },
          { local_token_list: channel?.token ? [channel.token] : [] },
          { signal }
        ),
        (value) => typeof value.qrcode === "string" && typeof value.qrcode_img_content === "string"
      );
    },
    async pollWeixin({ baseUrl, qrcode }, code, signal) {
      const query = { qrcode, ...code ? { verify_code: code } : {} };
      return check(await read(
        fetcher,
        addQuery(trustedIlink(baseUrl), "ilink/bot/get_qrcode_status", query),
        { signal, timeout: 36e3, headers: ilinkHeaders() }
      ), (value) => typeof value.status === "string");
    },
    async receiveWeixin(target, signal) {
      const response = await ilinkPost(
        "getupdates",
        target,
        { get_updates_buf: target.cursor ?? "" },
        { signal, timeout: 5e4 }
      );
      if (!response || response.ret || response.errcode) {
        const error = new DeliveryError("provider_rejected");
        const code = response?.errcode || response?.ret;
        if (Number.isSafeInteger(code)) error.providerCode = code;
        throw error;
      }
      return {
        cursor: typeof response.get_updates_buf === "string" ? response.get_updates_buf : target.cursor,
        messages: Array.isArray(response.msgs) ? response.msgs.filter((message) => message.message_type === 1 && typeof message.from_user_id === "string" && message.from_user_id) : []
      };
    },
    async activateWeixin(target, signal) {
      const received = await this.receiveWeixin(target, signal);
      const inbound = received.messages.findLast((message) => message.from_user_id === target.userId && message.context_token);
      return { cursor: received.cursor, context: inbound?.context_token };
    },
    listenFeishu,
    listenQq,
    bindQq: (config, challenge, signal) => listenQq(config, void 0, signal, void 0, { challenge }),
    async weixinTypingTicket(config, { conversationId, contextToken }, signal) {
      const value = await ilinkPost("getconfig", config, {
        ilink_user_id: conversationId,
        context_token: contextToken
      }, { signal, timeout: 2500 });
      if (value?.ret !== 0 || typeof value.typing_ticket !== "string" || !value.typing_ticket) {
        throw new DeliveryError("weixin_typing_ticket_unavailable");
      }
      return value.typing_ticket;
    },
    async weixinTyping(config, conversationId, ticket, status, signal) {
      const value = await ilinkPost("sendtyping", config, {
        ilink_user_id: conversationId,
        typing_ticket: ticket,
        status
      }, { signal, timeout: 2500 });
      if (value?.ret || value?.errcode) throw new DeliveryError("weixin_typing_rejected");
      return value?.ret === 0 ? "ret_0" : "http_ok";
    },
    async deliver({ type, config: c }, message, signal) {
      const opts = { signal };
      const text = [message.title, message.markdown || message.text || message.body, message.url].filter(Boolean).join("\n");
      switch (type) {
        case "weixin-ilink":
          return weixinItem(c, message, { type: 1, text_item: { text } }, opts);
        case "qq-bot": {
          const [type2, openid] = destination(message.conversationId, c.targetType, c.openid);
          if (!openid) throw new DeliveryError("qq_pairing_required");
          const Authorization = await qqAuth(c, signal);
          const scope = type2 === "group" ? "groups" : "users";
          try {
            const result = check(await post(
              fetcher,
              qqApi + "/v2/" + scope + "/" + encodeURIComponent(openid) + "/messages",
              { content: text, msg_type: 0, ...message.replyTo ? { msg_id: message.replyTo } : {} },
              { ...opts, headers: { Authorization } }
            ), (value) => !!value.id);
            return String(result.id);
          } catch (error) {
            if (error.message === "HTTP 403") throw new DeliveryError("qq_proactive_denied");
            throw error;
          }
          return;
        }
        case "wxpusher":
          check(await post(
            fetcher,
            "https://wxpusher.zjiecode.com/api/send/message",
            { appToken: c.token, content: text, contentType: 1, uids: [c.target] },
            opts
          ), (value) => value.code === 1e3);
          return;
        case "pushplus":
          check(
            await post(
              fetcher,
              "https://www.pushplus.plus/send",
              { token: c.token, title: message.title, content: text, template: "txt", topic: c.target || void 0 },
              opts
            ),
            (value) => Number(value.code) === 200
          );
          return;
        case "serverchan":
          check(await post(
            fetcher,
            "https://sctapi.ftqq.com/" + encodeURIComponent(c.token) + ".send",
            { title: message.title, desp: text },
            opts
          ), (value) => value.code === 0);
          return;
        case "wecom-app": {
          const base = c.url || "https://qyapi.weixin.qq.com";
          const { access_token } = check(await read(fetcher, addQuery(
            base,
            "cgi-bin/gettoken",
            { corpid: c.corpId, corpsecret: c.token }
          ), opts), (value) => value.errcode === 0 && !!value.access_token);
          check(
            await post(
              fetcher,
              addQuery(base, "cgi-bin/message/send", { access_token }),
              { touser: c.target, agentid: Number(c.agentId), msgtype: "text", text: { content: text } },
              opts
            ),
            (value) => value.errcode === 0 && !value.invaliduser
          );
          return;
        }
        case "qq-onebot": {
          const [type2, target] = destination(message.conversationId, c.targetType, c.target);
          if (!/^[1-9]\d{0,14}$/.test(target ?? "")) throw new DeliveryError("invalid_target");
          const group = type2 === "group";
          const kind = group ? "group" : "private";
          const sent = check(
            await post(
              fetcher,
              addQuery(c.url, "send_" + kind + "_msg", {}),
              { [group ? "group_id" : "user_id"]: Number(target), message: text, auto_escape: true },
              { ...opts, headers: c.token ? { Authorization: "Bearer " + c.token } : {} }
            ),
            (value) => value.retcode === 0
          );
          return sent.data?.message_id ? String(sent.data.message_id) : void 0;
        }
        case "feishu-bot": {
          const [kind, id] = destination(message.conversationId, chatId.test(c.target) ? "group" : "user", c.target);
          const group = kind === "group";
          if (!(group ? chatId : openId).test(id)) throw new DeliveryError("invalid_target");
          const result = await feishuRequest(
            c,
            signal,
            "/im/v1/messages?receive_id_type=" + (group ? "chat_id" : "open_id"),
            { receive_id: id, msg_type: "text", content: JSON.stringify({ text }) }
          );
          if (!result.data?.message_id) throw new DeliveryError("feishu_rejected");
          return result.data.message_id;
        }
        case "feishu-webhook": {
          const timestamp2 = String(Math.floor(Date.now() / 1e3));
          const sign = c.token ? createHmac("sha256", timestamp2 + "\n" + c.token).digest("base64") : void 0;
          check(await post(fetcher, c.url, {
            msg_type: "text",
            content: { text },
            ...sign ? { timestamp: timestamp2, sign } : {}
          }, opts), (value) => Number(value.code ?? value.StatusCode) === 0);
          return;
        }
        case "generic-webhook":
          await post(
            fetcher,
            c.url,
            {
              title: message.title,
              body: message.text ?? message.body,
              topic: message.topic,
              level: message.level,
              url: message.url
            },
            { ...opts, headers: c.token ? { Authorization: "Bearer " + c.token } : {} }
          );
          return;
        default:
          throw new DeliveryError("unsupported_channel");
      }
    }
  };
}

// src/channels/weixin-typing.mjs
import { setTimeout as delay } from "node:timers/promises";
function openWeixinTyping(getTicket, send, signal, { maxDuration = 5 * 6e4, onClosed } = {}) {
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(maxDuration)]);
  const running = Promise.resolve().then(async () => {
    let ticket, attempted = false;
    let abortTicket;
    try {
      active.throwIfAborted();
      const cancelled = new Promise((_, reject) => {
        abortTicket = () => reject(active.reason);
        active.addEventListener("abort", abortTicket, { once: true });
      });
      try {
        ticket = await Promise.race([getTicket(active), cancelled]);
      } finally {
        active.removeEventListener("abort", abortTicket);
      }
      active.throwIfAborted();
      for (; ; ) {
        attempted = true;
        await send(ticket, 1, active);
        await delay(5e3, void 0, { signal: active, ref: false });
      }
    } catch {
    } finally {
      try {
        if (attempted) await send(ticket, 2);
      } catch {
      }
      onClosed?.();
    }
  });
  return () => {
    controller.abort();
    return running;
  };
}

// src/context/external-text.mjs
function externalText(value, limit, secrets = []) {
  if (typeof value !== "string") return "";
  let text = value.slice(0, Math.max(limit * 4, 16384)).normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, (char) => "\n	".includes(char) ? char : "");
  for (const secret of secrets) if (secret) text = text.replaceAll(secret, "[redacted]");
  return [...text.replace(/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[^]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|$)/g, "[redacted]").replace(/\b(?:Bearer|Basic)\s+[a-z0-9+/_=.-]+/gi, "[redacted]").replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[redacted]@").replace(/\b[\w.-]*(?:token|password|passwd|secret|cookie|credential|authorization|api[_-]?key)[\w.-]*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi, "[redacted]").replace(/\b(?:gh[pousr]_|github_pat_|sk-|loom_mcp_|AKIA)[a-z0-9_-]{12,}|\b[a-f0-9]{48,}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/gi, "[redacted]").replace(/^<!-- loom-memory /gm, "&lt;!-- loom-memory ").trim()].slice(0, limit).join("");
}

// src/channels/weixin-text.mjs
function safeLink(value) {
  if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    return url.username || url.password ? "" : externalText(url.href, 2048);
  } catch {
    return "";
  }
}
function readItem(item, depth = 0) {
  if (!item || typeof item !== "object" || depth > 2) return "";
  const direct = item.type === 1 ? item.text_item?.text : void 0;
  const link = item.link_item;
  const structuredLink = link && safeLink(link.url ?? link.link);
  const reference = item.ref_msg;
  const quote = reference && (readItem(reference.message_item, depth + 1) || externalText(reference.title, 500));
  const forwarded = Array.isArray(item.forward_item?.item_list) ? item.forward_item.item_list.slice(0, 12).map((child) => readItem(child, depth + 1)).filter(Boolean).join("\n") : "";
  const text = depth ? externalText(direct, 16e3) : typeof direct === "string" ? direct.slice(0, 16e3).replace(/[\p{Cc}\p{Cf}]/gu, (char) => "	\n\r".includes(char) ? char : "").trim() : "";
  return [
    text,
    structuredLink && "[\u94FE\u63A5] " + [externalText(link.title, 200), structuredLink].filter(Boolean).join(" "),
    quote && "[\u5F15\u7528] " + quote,
    forwarded && "[\u8F6C\u53D1] " + forwarded
  ].filter(Boolean).join("\n").slice(0, 16e3);
}
function weixinInboundText(items) {
  return (Array.isArray(items) ? items.slice(0, 64) : []).map((item) => readItem(item)).filter(Boolean).join("\n").slice(0, 16e3);
}

// src/channels/channel-host.mjs
var providers = {
  weixin: ["weixin-ilink"],
  feishu: ["feishu-bot"],
  qq: ["qq-bot", "qq-onebot"],
  webhook: ["wxpusher", "pushplus", "serverchan", "wecom-app", "feishu-webhook", "generic-webhook"]
};
var fields = {
  "weixin-ilink": {},
  "feishu-bot": { appId: true, appSecret: true, target: false },
  "qq-bot": { appId: true, appSecret: true, openid: false, targetType: false },
  "qq-onebot": { url: true, token: false, target: true, targetType: false, signingSecret: false },
  wxpusher: { token: true, target: true },
  pushplus: { token: true, target: false },
  serverchan: { token: true },
  "wecom-app": { corpId: true, agentId: true, token: true, target: true, url: false },
  "feishu-webhook": { url: true, token: false },
  "generic-webhook": { url: true, token: false }
};
var sensitive = /* @__PURE__ */ new Set(["appSecret", "token", "signingSecret", "context", "url", "cursor"]);
var typingTicketTtl = 60 * 60 * 1e3;
var dataKey = (id) => "channel:" + id;
var object = (input) => input && typeof input === "object" && !Array.isArray(input);
var sanitizeError = (error) => error instanceof DeliveryError && /^(?:[a-z0-9_]+|weixin_rejected(?:_(?:ret|errcode)_-?\d{1,10}){1,2}|HTTP \d{3})$/.test(error.message) ? error.message : "channel_operation_failed";
function timestamp(value) {
  const date = new Date(value ?? Date.now());
  return (Number.isFinite(date.getTime()) ? date : /* @__PURE__ */ new Date()).toISOString();
}
function cleanConfig(type, input, current) {
  if (!object(input)) throw new DeliveryError("invalid_channel");
  if (type === "weixin-ilink") return current;
  const result = {};
  for (const [key, required] of Object.entries(fields[type])) {
    let value = input[key] === void 0 ? current[key] : input[key];
    if (typeof value === "string") value = value.trim();
    if (value === void 0 || value === "") {
      if (required) throw new DeliveryError("missing_" + key.toLowerCase());
      continue;
    }
    if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) throw new DeliveryError("invalid_field");
    if (key === "url") {
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        throw new DeliveryError("invalid_url");
      }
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
  if (type === "qq-onebot" && !/^[1-9]\d{0,14}$/.test(result.target) || type === "wecom-app" && !/^\d{1,12}$/.test(result.agentId)) throw new DeliveryError("invalid_target");
  if (type === "qq-bot" && (result.appId !== current.appId || result.appSecret !== current.appSecret) && input.openid === void 0) delete result.openid;
  if (result.signingSecret !== void 0 && result.signingSecret.length < 16) throw new DeliveryError("weak_signing_secret");
  return result;
}
function installChannelProvider(ctx, platform, transport = createTransport(), prefix = "") {
  const platformTypes = providers[platform];
  const global = new AbortController();
  const accounts = () => ctx.kv.list("channel:").map(({ value }) => value).filter((account) => platformTypes.includes(account.type));
  const read2 = (id) => ctx.kv.get(dataKey(id));
  const persist = (account) => ctx.kv.set(dataKey(account.id), account);
  const registrations = /* @__PURE__ */ new Map(), workers = /* @__PURE__ */ new Map(), qr = /* @__PURE__ */ new Map(), pairings = /* @__PURE__ */ new Map();
  const typing = /* @__PURE__ */ new Map(), typingTickets = /* @__PURE__ */ new Map(), typingSessions = /* @__PURE__ */ new Map();
  const polls = /* @__PURE__ */ new Set();
  const advertised = (id) => platform + ":" + id;
  let active = false;
  function get(id, type) {
    const account = read2(id);
    if (!account || !platformTypes.includes(account.type) || type && account.type !== type) {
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
      ...account,
      channelId: advertised(account.id),
      config: Object.fromEntries(Object.entries(config).filter(([key]) => Object.hasOwn(fields[account.type], key) && !sensitive.has(key))),
      stored: Object.keys(config).filter((key) => sensitive.has(key) && !!config[key] && Object.hasOwn(fields[account.type], key)),
      ready: ready({ type: account.type, config }),
      bound: account.type === "weixin-ilink" && !!config.token,
      connection: workers.get(account.id)?.status,
      lastTyping: typing.get(account.id),
      receiveError: workers.get(account.id)?.error,
      polling: workers.get(account.id)?.polling,
      endpoint: account.type === "qq-onebot" && account.receive ? `/api/v1/p/${ctx.pluginId ?? "channel-qq"}${prefix}/events/${account.id}` : void 0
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
    entry.value = transport.weixinTypingTicket(account.config, address, global.signal).then((ticket) => {
      entry.pending = false;
      if (typingTickets.get(key) === entry)
        markTyping(account.id, "ticket", { ok: true, elapsedMs: Math.round(performance.now() - started) });
      return ticket;
    }, (error) => {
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
      const current = read2(account.id);
      if (!current || global.signal.aborted || current.config.token !== account.config.token) return;
      persist({ ...current, lastOutbound: next, recentOutbound: [next, ...current.recentOutbound ?? []].slice(0, 20) });
    } catch {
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
      capabilities: {
        send: true,
        receive: platform !== "webhook",
        interactive: platform !== "webhook",
        ...account.type === "weixin-ilink" && { typing: true }
      },
      ...account.type === "weixin-ilink" && {
        setTyping: (update) => setTyping(account.id, update),
        getDefaultPrivateRecipient() {
          const current = get(account.id, "weixin-ilink");
          return current.receive && ready(current) ? current.config.userId : void 0;
        }
      },
      secrets: Object.entries(account.config).filter(([key]) => sensitive.has(key)).map(([, value]) => value),
      getStatus() {
        const current = get(account.id);
        const worker = workers.get(account.id);
        return {
          status: ready(current) ? "ready" : worker?.status === "connecting" ? "connecting" : "unconfigured",
          statusDetail: worker?.error,
          receiveEnabled: current.receive === true
        };
      },
      async send(message) {
        const current = get(account.id);
        const options = { ...message };
        const started = performance.now();
        const deliveryId = randomUUID2();
        const metadata = { deliveryId };
        if (current.type === "weixin-ilink") {
          const target = options.conversationId || current.config.userId;
          const stored = current.contexts?.find((item) => item.id === target);
          if (!options.contextToken && options.conversationId) options.contextToken = stored?.token;
          const token = options.contextToken || (target === current.config.userId ? current.config.context : void 0);
          if (token && token === stored?.token && Number.isSafeInteger(stored.receivedAt) && stored.receivedAt > 0) {
            const age = Date.now() - stored.receivedAt;
            if (age >= 0) metadata.contextAgeSeconds = Math.floor(age / 1e3);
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
      }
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
      if (!account.config.target && challenge?.expires > Date.now() && challenge.code === input.text.toUpperCase() && input.conversationId === "user:" + input.senderId && openId.test(input.senderId)) {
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
      lastInbound: { at: input.timestamp, received: true }
    });
    await ctx.channels.emitInbound({ ...input, channelId: advertised(id), platform, isDefaultConversation: isDefault(account, input) });
  }
  async function weixinBatch(account, signal) {
    const batch = await transport.receiveWeixin(account.config, signal);
    signal.throwIfAborted();
    const currentAccount = () => {
      const current = get(account.id, "weixin-ilink");
      return current.config.token === account.config.token && current.config.cursor === account.config.cursor && current.enabled && current.receive ? current : void 0;
    };
    let accepted = 0, duplicates = 0, withoutText = 0;
    for (const message of batch.messages) {
      signal.throwIfAborted();
      const current = currentAccount();
      if (!current) return;
      const conversationId = message.from_user_id;
      const contextToken = typeof message.context_token === "string" && message.context_token.length <= 4096 ? message.context_token || void 0 : void 0;
      const config = { ...current.config };
      const updated = { ...current, config };
      if (contextToken) {
        const previous = current.contexts?.find((value) => value.id === conversationId);
        const receivedAt = previous?.token === contextToken ? previous.receivedAt : Date.now();
        updated.contexts = [
          ...(current.contexts ?? []).filter((value) => value.id !== conversationId),
          { id: conversationId, token: contextToken, receivedAt }
        ].slice(-100);
        if (conversationId === config.userId) config.context = contextToken;
      }
      const text = weixinInboundText(message.item_list);
      const rawId = message.message_id == null ? "" : String(message.message_id);
      const messageId = rawId && rawId !== "0" ? rawId : typeof message.client_id === "string" && message.client_id.length <= 4096 ? message.client_id || void 0 : void 0;
      const receipt = messageId && conversationId + "\0" + messageId;
      const seen = current.seen ?? [];
      if (contextToken) persist(updated);
      if (!text.trim()) {
        withoutText++;
        continue;
      }
      if (receipt && (seen.includes(receipt) || seen.includes(messageId))) {
        duplicates++;
        continue;
      }
      const time = timestamp(message.create_time_ms);
      const input = { senderId: conversationId, conversationId, text, contextToken, messageId, timestamp: time };
      await ctx.channels.emitInbound({ ...input, channelId: advertised(account.id), platform, isDefaultConversation: isDefault(updated, input) });
      const latest2 = currentAccount();
      if (!latest2) return;
      persist({
        ...latest2,
        seen: receipt ? [...latest2.seen ?? [], receipt].slice(-150) : latest2.seen,
        lastInbound: { at: time, received: true, acceptedAt: timestamp() }
      });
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
    if (!active || polls.has(account.id) || !account.enabled || !account.receive || account.type === "weixin-ilink" && !account.config.token || !["weixin-ilink", "qq-bot", "feishu-bot"].includes(account.type)) return;
    const worker = { controller: new AbortController(), status: "connecting" };
    workers.set(account.id, worker);
    const signal = scoped(worker.controller.signal);
    void (async () => {
      let backoff = 1e3, nextTypingWarmup = 0;
      while (!signal.aborted) {
        try {
          const latest = get(account.id);
          if (latest.type === "weixin-ilink") {
            if (Date.now() >= nextTypingWarmup && ready(latest) && transport.weixinTypingTicket) {
              nextTypingWarmup = Date.now() + 6e4;
              const { userId, context } = latest.config;
              const { entry } = typingTicket(latest, { conversationId: userId, contextToken: context });
              void entry.value.catch(() => {
              });
            }
            const report = await weixinBatch(latest, signal);
            worker.polling = {
              ...worker.polling,
              lastSuccess: timestamp(),
              failures: 0,
              ...report?.received && { lastBatch: report }
            };
            worker.status = "ready";
            worker.error = void 0;
            backoff = 1e3;
            await delay2(400, void 0, { signal });
          } else {
            const listen = latest.type === "feishu-bot" ? transport.listenFeishu : transport.listenQq;
            await listen(latest.config, async (event) => {
              if (signal.aborted) return;
              const pairing = pairings.get(latest.id);
              if (pairing?.accept?.(event)) return;
              await receive(latest.id, {
                senderId: String(event.sender),
                conversationId: event.type + ":" + event.openid,
                messageId: event.messageId == null ? void 0 : String(event.messageId),
                text: event.text.slice(0, 16e3),
                timestamp: timestamp(event.timestamp)
              });
            }, signal, () => {
              worker.status = "ready";
              worker.error = void 0;
              backoff = 1e3;
            }, () => {
              worker.status = "connecting";
            });
          }
        } catch (error) {
          if (signal.aborted) return;
          worker.status = "connecting";
          worker.error = sanitizeError(error);
          if (account.type === "weixin-ilink") {
            worker.polling = {
              ...worker.polling,
              failures: (worker.polling?.failures ?? 0) + 1,
              lastFailure: {
                at: timestamp(),
                code: worker.error,
                ...Number.isSafeInteger(error?.providerCode) && { providerCode: error.providerCode }
              }
            };
            if (worker.error === "timeout") {
              backoff = 1e3;
              await delay2(400, void 0, { signal });
              continue;
            }
          }
          await delay2(backoff, void 0, { signal });
          backoff = Math.min(backoff * 2, 6e4);
        }
      }
    })().catch(() => {
    });
  }
  function write(account) {
    persist(account);
    synchronize(account);
    updateWorker(account);
    return publicAccount(account);
  }
  function route(method, path, handler) {
    ctx.registerRoute({ method, path: prefix + path, async handler(request) {
      try {
        return { body: await handler(request) };
      } catch (error) {
        return { status: error instanceof DeliveryError ? 422 : 500, body: { error: sanitizeError(error) } };
      }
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
    if (!object(body) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 80 || typeof body.enabled !== "boolean" || !platformTypes.includes(body.type) || previous && previous.type !== body.type || body.receive !== void 0 && typeof body.receive !== "boolean") throw new DeliveryError("invalid_channel");
    const receive2 = platform !== "webhook" && (body.receive ?? previous?.receive ?? platform === "weixin");
    const config = cleanConfig(body.type, body.config ?? {}, previous?.config ?? {});
    if (body.type === "feishu-bot") {
      if (body.enabled && !config.target && !receive2 && !previous?.receive) throw new DeliveryError("feishu_target_required");
      if (receive2 && body.enabled && accounts().some(
        (other) => other.id !== previous?.id && other.enabled && other.receive && other.config.appId === config.appId
      )) throw new DeliveryError("duplicate_feishu_listener");
    }
    if (receive2 && body.type === "qq-onebot" && !config.signingSecret) throw new DeliveryError("signing_secret_required");
    if (receive2 && body.enabled && body.type === "qq-bot" && accounts().some(
      (account) => account.id !== previous?.id && account.enabled && account.receive && account.type === "qq-bot" && account.config.appId === config.appId
    )) throw new DeliveryError("duplicate_qq_listener");
    return write({ ...previous, id: previous?.id ?? randomUUID2(), type: body.type, name: body.name.trim(), enabled: body.enabled, receive: receive2, config });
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
  const test = (id) => ctx.channels.send(advertised(get(id).id), { title: "Loom", text: "This is a test message from Loom." });
  route("POST", "/channels/:id/test", ({ params }) => test(params.id));
  if (platform === "weixin") {
    route("POST", "/weixin/:id/qr", async ({ params, signal }) => {
      const target = get(params.id, "weixin-ilink");
      const value = await transport.startWeixin(target.config, scoped(signal));
      get(target.id, "weixin-ilink");
      qr.set(target.id, { qrcode: value.qrcode, baseUrl: ilinkBase, expires: Date.now() + 5 * 6e4 });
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
      if (code !== void 0 && !/^\d{4,8}$/.test(code)) throw new DeliveryError("invalid_weixin_code");
      flow.polling = true;
      try {
        let value;
        try {
          value = await transport.pollWeixin(flow, code, scoped(signal));
        } catch (error) {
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
          write({
            ...current,
            receive: true,
            contexts: [],
            seen: [],
            lastInbound: void 0,
            lastOutbound: void 0,
            recentOutbound: [],
            config: {
              token: value.bot_token,
              userId: value.ilink_user_id,
              baseUrl: trustedIlink(value.baseurl || flow.baseUrl)
            }
          });
          qr.delete(target.id);
        }
        if (value.status === "expired") qr.delete(target.id);
        return { status: value.status };
      } finally {
        flow.polling = false;
      }
    });
    route("POST", "/weixin/:id/activate", async ({ params, signal }) => {
      const target = get(params.id, "weixin-ilink");
      if (!target.config.token) throw new DeliveryError("weixin_binding_incomplete");
      if (!target.receive) write({ ...target, receive: true });
      if (workers.has(target.id) || polls.has(target.id)) return { ready: ready(target) };
      polls.add(target.id);
      try {
        await weixinBatch(get(target.id), scoped(signal));
      } catch (error) {
        if (error.message === "timeout") return { ready: false };
        throw error;
      } finally {
        polls.delete(target.id);
        const current = read2(target.id);
        if (current && !workers.has(target.id)) updateWorker(current);
      }
      return { ready: ready(get(target.id)) };
    });
    route("POST", "/weixin/:id/unbind", ({ params }) => {
      const target = get(params.id, "weixin-ilink");
      qr.delete(target.id);
      clearTyping(target.id);
      return write({ ...target, config: {}, contexts: [], seen: [], lastInbound: void 0, lastOutbound: void 0, recentOutbound: [] });
    });
  }
  if (platform === "feishu") {
    route("POST", "/channels/:id/pair", ({ params }) => {
      const account = get(params.id, "feishu-bot");
      if (account.config.target || workers.get(account.id)?.status !== "ready") throw new DeliveryError("feishu_not_ready");
      const challengeId = randomUUID2();
      const code = "LOOM-" + randomBytes2(6).toString("hex").toUpperCase();
      pairings.set(account.id, { challengeId, code, expires: Date.now() + 9e4 });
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
      const code = "LOOM-" + randomBytes2(5).toString("hex");
      ctx.kv.set("qq-challenge:" + target.id, { code, expires: Date.now() + 9e4 });
      return { code };
    });
    route("POST", "/qq/:id/bind", async ({ params, signal }) => {
      const target = get(params.id, "qq-bot");
      const challenge = ctx.kv.get("qq-challenge:" + target.id);
      if (!challenge || challenge.expires <= Date.now() || pairings.has(target.id)) throw new DeliveryError("qq_pairing_expired");
      const pairingSignal = scoped(signal);
      pairings.set(target.id, { accept: () => false });
      let destination2;
      try {
        if (workers.has(target.id)) destination2 = await waitForPairing(target.id, challenge.code, pairingSignal, pairings);
        else destination2 = await transport.bindQq(target.config, challenge.code, pairingSignal);
        const current = get(target.id, "qq-bot");
        if (target.config.appSecret !== current.config.appSecret || target.config.appId !== current.config.appId) {
          throw new DeliveryError("channel_changed");
        }
        persist({ ...current, config: { ...current.config, openid: destination2.openid, targetType: destination2.type } });
        return { bound: true };
      } finally {
        pairings.delete(target.id);
        if (!global.signal.aborted && ctx.kv.get("qq-challenge:" + target.id)?.code === challenge.code) ctx.kv.delete("qq-challenge:" + target.id);
      }
    });
    ctx.registerRoute({
      method: "POST",
      path: prefix + "/events/:id",
      signedWebhook: ({ id }) => {
        const account = read2(id);
        return account?.type === "qq-onebot" && account.enabled && account.receive ? account.config.signingSecret : void 0;
      },
      async handler({ params, body }) {
        if (body?.post_type !== "message" || body.self_id === body.user_id || !["private", "group"].includes(body.message_type)) {
          return { status: 204, body: void 0 };
        }
        const group = body.message_type === "group";
        const sender = identifier(body.user_id);
        const conversation = identifier(group ? body.group_id : body.user_id);
        if (sender && conversation && typeof body.raw_message === "string") {
          await receive(params.id, {
            senderId: sender,
            conversationId: (group ? "group:" : "user:") + conversation,
            messageId: identifier(body.message_id, true),
            text: body.raw_message.slice(0, 16e3),
            senderName: typeof body.sender?.nickname === "string" ? body.sender.nickname.slice(0, 160) : void 0,
            timestamp: timestamp(Number.isFinite(body.time) ? body.time * 1e3 : void 0)
          });
        }
        return { status: 204, body: void 0 };
      }
    });
  }
  if (!prefix) ctx.registerAction({
    id: "send",
    name: "\u53D1\u9001\u6E20\u9053\u6D88\u606F",
    description: "\u901A\u8FC7\u72EC\u7ACB\u901A\u4FE1\u6E20\u9053\u53D1\u9001\u6D88\u606F",
    risk: "write",
    timeout_seconds: 30,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["channelId", "text"],
      properties: {
        channelId: { type: "string", pattern: "^" + platform + ":[a-z0-9-]+$" },
        title: { type: "string", maxLength: 120 },
        text: { type: "string", minLength: 1, maxLength: 4e3 },
        conversationId: { type: "string", maxLength: 160 },
        replyTo: { type: "string", maxLength: 160 },
        url: { type: "string", maxLength: 400 }
      }
    },
    async handler({ input }) {
      const { channelId, ...message } = input;
      const data = await ctx.channels.send(channelId, message);
      return { ok: data.ok, summary: data.ok ? "channel_sent" : data.error || "channel_send_failed", data };
    }
  });
  async function setTyping(id, { conversationId, contextToken, active: showing }) {
    const key = typingKey(id, conversationId);
    const previous = typingSessions.get(key);
    if (!showing) {
      await previous?.();
      return;
    }
    if (previous) return;
    const account = read2(id);
    if (account?.type !== "weixin-ilink" || !account.enabled || !account.receive || !account.config.token)
      throw new DeliveryError("channel_not_found");
    const stored = account.contexts?.find((item) => item.id === conversationId)?.token ?? (account.config.userId === conversationId ? account.config.context : void 0);
    if (!stored || contextToken && contextToken !== stored)
      throw new DeliveryError("channel_not_found");
    const stop = global.signal;
    const address = { conversationId, contextToken: stored };
    function currentConfig() {
      const current = read2(id);
      if (!current?.enabled || !current.receive || current.config.token !== account.config.token)
        throw new DeliveryError("channel_not_found");
      return current.config;
    }
    const typingStarted = performance.now();
    let ticketEntry, ticketSource, startRecorded = false;
    const started = (result) => {
      if (startRecorded) return;
      startRecorded = true;
      markTyping(id, "start", { ...result, ticketSource, elapsedMs: Math.round(performance.now() - typingStarted) });
    };
    const stopTyping = openWeixinTyping(async (active2) => {
      try {
        const cached = typingTicket({ id, config: currentConfig() }, address);
        ticketEntry = cached.entry;
        ticketSource = cached.source;
        return await ticketEntry.value;
      } catch (error) {
        if (!active2.aborted) started({ ok: false, error: sanitizeError(error) });
        throw error;
      }
    }, async (ticket, status, active2 = AbortSignal.any([global.signal, AbortSignal.timeout(900)])) => {
      try {
        const ack = await transport.weixinTyping(currentConfig(), conversationId, ticket, status, active2);
        if (!active2.aborted) {
          if (status === 1) started({ ok: true, ack });
          else markTyping(id, "stop", { ok: true, ack });
        }
      } catch (error) {
        if (!active2.aborted) {
          const code = sanitizeError(error);
          if (status === 1) started({ ok: false, error: code });
          else markTyping(id, "stop", { ok: false, error: code });
          const key2 = typingKey(id, conversationId);
          if (code === "weixin_typing_rejected" && typingTickets.get(key2) === ticketEntry) typingTickets.delete(key2);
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
      return accounts().map((account) => {
        const id = advertised(account.id);
        const channel = ctx.channels.list().find((item) => item.id === id);
        return channel ? { ...channel, enabled: true } : {
          id,
          platform,
          name: account.name,
          enabled: false,
          status: "disabled",
          receiveEnabled: false,
          capabilities: { send: true, receive: platform !== "webhook", interactive: platform !== "webhook" }
        };
      });
    }
  };
}
function identifier(value, signed = false) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return void 0;
  return (signed ? /^-?\d{1,18}$/ : /^\d{1,18}$/).test(String(value)) ? String(value) : void 0;
}
function waitForPairing(id, code, signal, pairings) {
  return new Promise((resolve, reject) => {
    const expiry = setTimeout(() => finish(new DeliveryError("qq_pairing_timeout")), 45e3);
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
      finish(void 0, { type: event.type, openid: event.openid });
      return true;
    } });
  });
}

// src/channels/entry.mjs
function apply(ctx) {
  installChannels(ctx);
}
function installChannels(ctx, transport) {
  const platforms = new Map(Object.keys(providers).map((platform) => [
    platform,
    installChannelProvider(ctx, platform, transport, "/" + platform)
  ]));
  const channel = { type: "string", pattern: "^(weixin|qq|feishu|webhook):[a-z0-9-]+$" };
  const schema = (properties, required = []) => ({
    type: "object",
    additionalProperties: false,
    properties,
    required
  });
  const actions = [
    ["list", "\u5217\u51FA\u901A\u4FE1\u6E20\u9053", "read", schema({}), () => ({
      ok: true,
      summary: "channels",
      data: { channels: [...platforms.values()].flatMap((provider) => provider.list()) }
    })],
    ["send", "\u53D1\u9001\u6E20\u9053\u6D88\u606F", "write", schema({
      channelId: channel,
      title: { type: "string", maxLength: 120 },
      text: { type: "string", minLength: 1, maxLength: 4e3 },
      url: { type: "string", maxLength: 400 },
      conversationId: { type: "string", maxLength: 160 },
      replyTo: { type: "string", maxLength: 160 }
    }, ["channelId", "text"]), deliver],
    [
      "test",
      "\u6D4B\u8BD5\u6E20\u9053\u6295\u9012",
      "write",
      schema({ channelId: channel }, ["channelId"]),
      ({ channelId }) => deliver({ channelId, title: "Loom", text: "This is a test message from Loom." })
    ]
  ];
  async function deliver({ channelId, ...message }) {
    const data = await ctx.channels.send(channelId, message);
    return { ok: data.ok, summary: data.ok ? "channel_sent" : data.error ?? "channel_send_failed", data };
  }
  for (const [id, name, risk, input_schema, handler] of actions) {
    ctx.registerAction({
      id,
      name,
      description: name,
      risk,
      timeout_seconds: 30,
      input_schema,
      handler: ({ input }) => handler(input)
    });
  }
}
export {
  apply,
  installChannels
};
