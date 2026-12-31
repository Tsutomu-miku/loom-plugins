// Public Feishu identifiers are scoped to one self-built app.
export const openId = /^ou_[a-zA-Z0-9_-]{1,110}$/;
export const chatId = /^oc_[a-zA-Z0-9_-]{1,110}$/;

export function parseFeishuEvent(event, botId) {
  const sender = event?.sender;
  const id = sender?.sender_id?.open_id;
  const msg = event?.message;
  if (sender?.sender_type !== "user" || typeof id !== "string" || !openId.test(id) || id === botId ||
      msg?.message_type !== "text" || typeof msg.message_id !== "string" || !msg.message_id) return;
  let text;
  try { text = JSON.parse(msg.content)?.text; } catch { return; }
  if (typeof text !== "string") return;
  const group = msg.chat_type === "group";
  if (group) {
    if (!chatId.test(msg.chat_id) || !Array.isArray(msg.mentions)) return;
    const mention = msg.mentions.find(item => item?.id?.open_id === botId && item.key);
    if (!mention) return;
    text = text.replaceAll(mention.key, "");
  } else if (msg.chat_type !== "p2p") return;
  if (!text.trim()) return;
  return { type: group ? "group" : "user", openid: group ? msg.chat_id : id,
    sender: id, messageId: msg.message_id, text: text.trim(), timestamp: Number(msg.create_time) || Date.now() };
}

// Never forward SDK diagnostics (which can include connection URLs / payloads).
const logger = { error() {}, warn() {}, info() {}, debug() {}, trace() {} };
export async function connectFeishu(config, botId, receive, signal, ready, reconnecting, loadSdk) {
  const { WSClient, EventDispatcher } = await loadSdk();
  signal.throwIfAborted();
  const dispatcher = new EventDispatcher({ logger }).register({
    "im.message.receive_v1": async event => {
      if (signal.aborted) return;
      const message = parseFeishuEvent(event, botId);
      if (message) await receive(message);
    },
  });
  const session = Promise.withResolvers();
  const client = new WSClient({
    appId: config.appId, appSecret: config.appSecret, logger, handshakeTimeoutMs: 15000,
    onReady: ready, onReconnected: ready, onReconnecting: reconnecting,
    onError: () => session.reject(new Error("feishu_connection_failed")),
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
