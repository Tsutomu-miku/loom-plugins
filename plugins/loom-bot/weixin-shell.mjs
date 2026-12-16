import { randomBytes } from "node:crypto";

const decision = /^\/(ok|deny)\s+([a-f0-9]{8})$/i;
const ttl = 10 * 60_000;

// Only a message delivered by Channels to the currently paired private recipient
// can start a shell turn or resolve an outstanding Codex request.
export function weixinShell(ctx) {
  const pending = new Map();
  function owner(event) {
    return ctx.config?.weixinCodexShell === true && event?.platform === "weixin" &&
      ctx.getService?.("weixin-approvals")?.canAuthorize?.(event) === true;
  }
  function answer(event) {
    if (event.platform !== "weixin" || !/^\/(ok|deny)(?:\s|$)/i.test(event.text?.trim())) return false;
    const parsed = decision.exec(event.text.trim());
    if (!parsed || !owner(event)) return true;
    const item = pending.get(parsed[2].toLowerCase());
    if (item && item.channel === event.channelId && item.sender === event.senderId &&
        item.message !== event.messageId && Date.now() < item.expires) {
      item.finish(parsed[1].toLowerCase() === "ok");
    } else {
      void ctx.channels.send(event.channelId, { conversationId: event.conversationId, contextToken: event.contextToken,
        replyTo: event.messageId, text: "这条命令确认码已失效或不存在，未执行。" }).catch(() => {});
    }
    return true;
  }
  function ask(event, { command, cwd }, signal, activity) {
    if (signal.aborted || !owner(event) || !command?.trim() || !cwd) return false;
    const preview = cwd + "\n" + command;
    // Never ask the recipient to authorize a truncated, hidden or redacted command.
    if (preview.length > 3000 || /[\p{Cf}\p{Zl}\p{Zp}\u0000-\u0009\u000b-\u001f\u007f-\u009f]|loom_mcp_|Bearer\s|(?:password|token|api[_-]?key|cookie)\s*[:=]/iu.test(preview)) return false;
    const code = randomBytes(4).toString("hex");
    if (pending.has(code)) return false;
    const text = ["Codex 请求在只读沙箱外执行以下命令", preview, "",
      "仅本次有效，10 分钟后自动拒绝", "允许 /ok " + code, "拒绝 /deny " + code].join("\n");
    return new Promise(resolve => {
      const decline = () => finish(false);
      const timer = setTimeout(decline, ttl);
      const heartbeat = setInterval(activity, 30_000);
      function finish(accepted) {
        if (!pending.delete(code)) return;
        clearTimeout(timer);
        clearInterval(heartbeat);
        signal.removeEventListener("abort", decline);
        activity();
        resolve(accepted);
      }
      pending.set(code, { channel: event.channelId, sender: event.senderId, message: event.messageId,
        expires: Date.now() + ttl, finish });
      signal.addEventListener("abort", decline, { once: true });
      Promise.resolve().then(() => !signal.aborted && ctx.channels.send(event.channelId, {
        conversationId: event.conversationId, contextToken: event.contextToken, replyTo: event.messageId, text,
      })).then(result => { if (!result?.ok) decline(); }, decline);
    });
  }
  return { owner, ask, answer };
}
