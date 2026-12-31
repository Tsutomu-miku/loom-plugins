import { chatId, openId, connectFeishu } from "./feishu.mjs";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

export class DeliveryError extends Error {}

const qqApi = "https://api.sgroup.qq.com";
const qqToken = "https://bots.qq.com/app/getAppAccessToken";
export const ilinkBase = "https://ilinkai.weixin.qq.com";

async function read(fetcher, url, { signal, timeout = 15000, ...options } = {}) {
  const deadline = AbortSignal.timeout(timeout);
  let response;
  try {
    response = await fetcher(url, {
      ...options, redirect: "error",
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!response.ok) throw new DeliveryError(`HTTP ${response.status}`);
    const reader = response.body?.getReader();
    if (!reader) {
      return null;
    }
    const decoder = new TextDecoder();
    let text = "", size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2 * 1024 * 1024) throw new DeliveryError("response_too_large");
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    text += decoder.decode();
    if (!text.trim()) {
      return null;
    }
    try { return JSON.parse(text, (key, value, source) =>
      key === "message_id" && typeof value === "number" ? (source?.source ?? String(value)) : value); }
    catch {
      return null;
    }
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(deadline.aborted ? "timeout" : "network_error");
  }
}

function post(fetcher, url, body, options = {}) {
  return read(fetcher, url, {
    ...options, method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...options.headers },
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

export function trustedIlink(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
      !(parsed.hostname === "weixin.qq.com" || parsed.hostname.endsWith(".weixin.qq.com"))) {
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

export function createTransport({ fetcher = fetch, Socket = WebSocket, loadFeishu = () => import("@larksuiteoapi/node-sdk") } = {}) {
  const feishuBase = "https://open.feishu.cn/open-apis";
  async function feishuRequest(config, signal, path, body) {
    const auth = await post(fetcher, feishuBase + "/auth/v3/tenant_access_token/internal",
      { app_id: config.appId, app_secret: config.appSecret }, { signal, timeout: 8000 });
    if (auth?.code !== 0 || !auth.tenant_access_token) throw new DeliveryError("feishu_auth_failed");
    const options = { signal, headers: { Authorization: "Bearer " + auth.tenant_access_token } };
    const result = body ? await post(fetcher, feishuBase + path, body, options)
      : await read(fetcher, feishuBase + path, options);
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
    ...(token ? { Authorization: "Bearer " + token } : {}),
  });
  const ilinkPost = (endpoint, target, body, options = {}) =>
    post(fetcher, trustedIlink(target.baseUrl) + "/ilink/bot/" + endpoint, { ...body, base_info },
      { ...options, headers: ilinkHeaders(target.token) });
  async function weixinItem(config, message, item, options) {
    const target = message.conversationId || config.userId;
    const context = message.contextToken || (target === config.userId ? config.context : undefined);
    if (!config.token || !target || !context) throw new DeliveryError("weixin_activation_required");
    const value = await ilinkPost("sendmessage", config, { msg: {
      to_user_id: target, from_user_id: "", client_id: randomUUID(), message_type: 2, message_state: 2,
      context_token: context,
      item_list: [item],
    } }, options);
    if (value?.ret || value?.errcode) {
      // Preserve only signed integer codes. Upstream text may contain account data.
      const codes = ["ret", "errcode"].filter(key => /^-?\d{1,10}$/.test(String(value[key])) &&
        ["number", "string"].includes(typeof value[key]) && Number(value[key]) !== 0)
        .map(key => "_" + key + "_" + Number(value[key])).join("");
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

  async function listenQq(config, onMessage, signal, onReady = () => {}, { challenge } = {}) {
    const Authorization = await qqAuth(config, signal);
    const gateway = await read(fetcher, qqApi + "/gateway", { signal, headers: { Authorization } });
    const target = gateway?.url ? new URL(gateway.url) : undefined;
    if (!target || target.protocol !== "wss:" || target.username || target.password || target.port ||
        !(target.hostname === "qq.com" || target.hostname.endsWith(".qq.com"))) {
      throw new DeliveryError("qq_gateway_unavailable");
    }
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const socket = new Socket(target);
      let sequence = null, heartbeat, finished = false, acknowledged = true;
      const expiry = setTimeout(() => finish(new DeliveryError(challenge ? "qq_pairing_timeout" : "qq_gateway_timeout")), challenge ? 45000 : 20000);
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
        if (finished || typeof data !== "string" || data.length > 1000000) return;
        let event;
        try { event = JSON.parse(data); } catch { return; }
        if (event.s != null) sequence = event.s;
        if (event.op === 10 && !heartbeat && Number(event.d?.heartbeat_interval) >= 1000) {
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
        const type = event.t === "C2C_MESSAGE_CREATE" ? "user" :
          ["GROUP_AT_MESSAGE_CREATE", "GROUP_MESSAGE_CREATE"].includes(event.t) ? "group" : null;
        const sender = type === "user" ? event.d?.author?.user_openid : event.d?.author?.member_openid;
        const openid = type === "user" ? sender : type === "group" ? event.d?.group_openid : "";
        if (typeof openid !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(openid)) return;
        if (challenge) {
          if (String(event.d?.content ?? "").split(/\s+/).includes(challenge)) finish(undefined, { type, openid });
        } else if (sender && typeof event.d?.content === "string") {
          Promise.resolve(onMessage({ type, openid, sender, text: event.d.content,
            messageId: event.d.id, timestamp: event.d.timestamp })).catch(() => {});
        }
      });
      socket.addEventListener("error", () => finish(new DeliveryError("qq_gateway_unavailable")));
      socket.addEventListener("close", () => finish(new DeliveryError("qq_gateway_closed")));
    });
  }

  return {
    async startWeixin(channel, signal) {
      return check(await ilinkPost("get_bot_qrcode?bot_type=3", { baseUrl: ilinkBase },
        { local_token_list: channel?.token ? [channel.token] : [] }, { signal }),
        value => typeof value.qrcode === "string" && typeof value.qrcode_img_content === "string");
    },
    async pollWeixin({ baseUrl, qrcode }, code, signal) {
      const query = { qrcode, ...(code ? { verify_code: code } : {}) };
      return check(await read(fetcher, addQuery(trustedIlink(baseUrl), "ilink/bot/get_qrcode_status", query),
        { signal, timeout: 36000, headers: ilinkHeaders() }), value => typeof value.status === "string");
    },
    async receiveWeixin(target, signal) {
      const response = await ilinkPost("getupdates", target, { get_updates_buf: target.cursor ?? "" },
        { signal, timeout: 50000 });
      if (!response || response.ret || response.errcode) {
        const error = new DeliveryError("provider_rejected");
        const code = response?.errcode || response?.ret;
        if (Number.isSafeInteger(code)) error.providerCode = code;
        throw error;
      }
      return {
        cursor: typeof response.get_updates_buf === "string" ? response.get_updates_buf : target.cursor,
        messages: Array.isArray(response.msgs) ? response.msgs.filter(message =>
          message.message_type === 1 && typeof message.from_user_id === "string" && message.from_user_id) : [],
      };
    },
    async activateWeixin(target, signal) {
      const received = await this.receiveWeixin(target, signal);
      const inbound = received.messages.findLast(message => message.from_user_id === target.userId && message.context_token);
      return { cursor: received.cursor, context: inbound?.context_token };
    },
    listenFeishu,
    listenQq,
    bindQq: (config, challenge, signal) => listenQq(config, undefined, signal, undefined, { challenge }),
    async weixinTypingTicket(config, { conversationId, contextToken }, signal) {
      const value = await ilinkPost("getconfig", config, {
        ilink_user_id: conversationId, context_token: contextToken,
      }, { signal, timeout: 2500 });
      if (value?.ret !== 0 || typeof value.typing_ticket !== "string" || !value.typing_ticket) {
        throw new DeliveryError("weixin_typing_ticket_unavailable");
      }
      return value.typing_ticket;
    },
    async weixinTyping(config, conversationId, ticket, status, signal) {
      const value = await ilinkPost("sendtyping", config, {
        ilink_user_id: conversationId, typing_ticket: ticket, status,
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
          const [type, openid] = destination(message.conversationId, c.targetType, c.openid);
          if (!openid) throw new DeliveryError("qq_pairing_required");
          const Authorization = await qqAuth(c, signal);
          const scope = type === "group" ? "groups" : "users";
          try {
            const result = check(await post(fetcher, qqApi + "/v2/" + scope + "/" + encodeURIComponent(openid) + "/messages",
              { content: text, msg_type: 0, ...(message.replyTo ? { msg_id: message.replyTo } : {}) },
              { ...opts, headers: { Authorization } }), value => !!value.id);
            return String(result.id);
          } catch (error) {
            if (error.message === "HTTP 403") throw new DeliveryError("qq_proactive_denied");
            throw error;
          }
          return;
        }
        case "wxpusher":
          check(await post(fetcher, "https://wxpusher.zjiecode.com/api/send/message",
            { appToken: c.token, content: text, contentType: 1, uids: [c.target] }, opts), value => value.code === 1000);
          return;
        case "pushplus":
          check(await post(fetcher, "https://www.pushplus.plus/send",
            { token: c.token, title: message.title, content: text, template: "txt", topic: c.target || undefined }, opts),
          value => Number(value.code) === 200);
          return;
        case "serverchan":
          check(await post(fetcher, "https://sctapi.ftqq.com/" + encodeURIComponent(c.token) + ".send",
            { title: message.title, desp: text }, opts), value => value.code === 0);
          return;
        case "wecom-app": {
          const base = c.url || "https://qyapi.weixin.qq.com";
          const { access_token } = check(await read(fetcher, addQuery(base, "cgi-bin/gettoken",
            { corpid: c.corpId, corpsecret: c.token }), opts), value => value.errcode === 0 && !!value.access_token);
          check(await post(fetcher, addQuery(base, "cgi-bin/message/send", { access_token }),
            { touser: c.target, agentid: Number(c.agentId), msgtype: "text", text: { content: text } }, opts),
          value => value.errcode === 0 && !value.invaliduser);
          return;
        }
        case "qq-onebot": {
          const [type, target] = destination(message.conversationId, c.targetType, c.target);
          if (!/^[1-9]\d{0,14}$/.test(target ?? "")) throw new DeliveryError("invalid_target");
          const group = type === "group";
          const kind = group ? "group" : "private";
          const sent = check(await post(fetcher, addQuery(c.url, "send_" + kind + "_msg", {}),
            { [group ? "group_id" : "user_id"]: Number(target), message: text, auto_escape: true },
            { ...opts, headers: c.token ? { Authorization: "Bearer " + c.token } : {} }),
          value => value.retcode === 0);
          return sent.data?.message_id ? String(sent.data.message_id) : undefined;
        }
        case "feishu-bot": {
          const [kind, id] = destination(message.conversationId, chatId.test(c.target) ? "group" : "user", c.target);
          const group = kind === "group";
          if (!(group ? chatId : openId).test(id)) throw new DeliveryError("invalid_target");
          const result = await feishuRequest(c, signal, "/im/v1/messages?receive_id_type=" + (group ? "chat_id" : "open_id"),
            { receive_id: id, msg_type: "text", content: JSON.stringify({ text }) });
          if (!result.data?.message_id) throw new DeliveryError("feishu_rejected");
          return result.data.message_id;
        }
        case "feishu-webhook": {
          const timestamp = String(Math.floor(Date.now() / 1000));
          const sign = c.token ? createHmac("sha256", timestamp + "\n" + c.token).digest("base64") : undefined;
          check(await post(fetcher, c.url, { msg_type: "text", content: { text },
            ...(sign ? { timestamp, sign } : {}) }, opts), value => Number(value.code ?? value.StatusCode) === 0);
          return;
        }
        case "generic-webhook":
          await post(fetcher, c.url, { title: message.title, body: message.text ?? message.body,
            topic: message.topic, level: message.level, url: message.url },
          { ...opts, headers: c.token ? { Authorization: "Bearer " + c.token } : {} });
          return;
        default:
          throw new DeliveryError("unsupported_channel");
      }
    },
  };
}
