import { randomBytes } from "node:crypto";
import { reviewable, waitForDecision } from "./command-approval.mjs";

const decisionPattern = /^\/(ok|deny)\s+([a-f0-9]{8})$/i;

// Only a message delivered by Channels to the currently paired private recipient
// can start a shell turn or resolve an outstanding Codex request.
export function weixinShell(ctx) {
  const pending = new Map();
  function owner(event) {
    return ctx.config?.weixinCodexShell === true && event?.platform === "weixin" &&
      ctx.getService?.("weixin-approvals")?.canAuthorize?.(event) === true;
  }
  // Capture the binding generation at intake. Recheck it, not the age of
  // the original message, when the engine requests a decision later.
  function authorize(event) {
    if (!owner(event)) return;
    const service = ctx.getService("weixin-approvals");
    return service.authorizeTurn?.(event) ?? (() => owner(event));
  }
  function answer(event) {
    if (event.platform !== "weixin" || !/^\/(ok|deny)(?:\s|$)/i.test(event.text?.trim())) return false;
    const parsed = decisionPattern.exec(event.text.trim());
    if (!parsed || !owner(event)) return true;
    const item = pending.get(parsed[2].toLowerCase());
    if (item && item.channel === event.channelId && item.sender === event.senderId &&
        item.message !== event.messageId && Date.now() < item.expires) {
      item.finish(item.valid() && parsed[1].toLowerCase() === "ok");
    } else {
      void ctx.channels.send(event.channelId, { conversationId: event.conversationId, contextToken: event.contextToken,
        replyTo: event.messageId, text: "这条命令确认码已失效或不存在，未执行。" }).catch(() => {});
    }
    return true;
  }
  function ask(event, request, signal, activity, valid = authorize(event)) {
    if (!valid?.() || signal.aborted || !reviewable(request)) return false;
    const code = randomBytes(4).toString("hex");
    const decision = waitForDecision(pending, code, { channel: event.channelId, sender: event.senderId,
      message: event.messageId, valid }, signal, activity);
    if (!decision) return false;
    const text = ["Codex 请求在只读沙箱外执行以下命令", request.cwd, request.command, "",
      "仅本次有效，10 分钟后自动拒绝", "允许 /ok " + code, "拒绝 /deny " + code].join("\n");
    const item = pending.get(code);
    Promise.resolve().then(() => !signal.aborted && valid() && ctx.channels.send(event.channelId, {
      conversationId: event.conversationId, contextToken: event.contextToken, replyTo: event.messageId, text,
    })).then(result => { if (!result?.ok) item.finish(false); }, () => item.finish(false));
    return decision;
  }
  return { owner, authorize, ask, answer };
}
