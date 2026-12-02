import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const pairTtl = 5 * 60_000;
const approvalTtl = 10 * 60_000;
const bindingKey = "weixin-approval:binding";
const pairingKey = "weixin-approval:pairing";
const tickets = "weixin-approval:ticket:";
const runPrefix = "weixin-approval:run:";
const sha = value => createHash("sha256").update(value).digest("hex");
const shortCode = length => [...randomBytes(length)].map(byte => alphabet[byte & 31]).join("");
const eq = (left, right) => typeof left === "string" && typeof right === "string" &&
  /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right) &&
  timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
const runId = /^run_[a-f0-9-]{36}$/;

export function installWeixinApprovals(ctx, now = Date.now) {
  const supported = typeof ctx.runs?.decideWeixin === "function";
  const binding = () => ctx.kv.get(bindingKey);
  const channelInfo = id => {
    const channel = ctx.channels.get?.(id);
    return channel?.platform === "weixin" && channel.pluginId === "channels" &&
      channel.capabilities.receive && channel.capabilities.send && channel.receiveEnabled !== false &&
      channel.status === "ready" ? channel : undefined;
  };
  const clear = () => {
    for (const prefix of [tickets, runPrefix]) for (const row of ctx.kv.list(prefix)) ctx.kv.delete(row.key);
  };
  function status() {
    const paired = binding(), pending = ctx.kv.get(pairingKey);
    return { supported, paired: Boolean(paired), channelId: paired?.channelId, pairedAt: paired?.createdAt,
      channelReady: Boolean(paired && channelInfo(paired.channelId)),
      pairingExpiresAt: pending && pending.expires > now() ? pending.expires : undefined,
      channels: supported ? ctx.channels.list().filter(channel => channelInfo(channel.id))
        .map(({ id, name }) => ({ id, name })) : [] };
  }
  function pair(channelId) {
    if (!supported) throw Error("approval_pairing_unavailable");
    if (typeof channelId !== "string" || !channelInfo(channelId)) throw Error("approval_channel_unavailable");
    const pending = ctx.kv.get(pairingKey);
    if (pending?.issuedAt + 3000 > now()) throw Error("approval_pairing_busy");
    const code = shortCode(12), expires = now() + pairTtl;
    ctx.kv.set(pairingKey, { channelId, hash: sha(code), issuedAt: now(), expires });
    return { command: "绑定审批 " + code, expiresAt: expires };
  }
  function revoke() {
    ctx.kv.delete(bindingKey);
    ctx.kv.delete(pairingKey);
    clear();
    return { ok: true };
  }
  const reply = (event, text) => ctx.channels.send(event.channelId, {
    conversationId: event.conversationId, contextToken: event.contextToken, replyTo: event.messageId, text,
  }).catch(() => {});
  function clean() {
    const at = now();
    for (const { key, value } of ctx.kv.list(tickets)) if (value.expires <= at) ctx.kv.delete(key);
    for (const { key, value } of ctx.kv.list(runPrefix)) if (value.expires <= at) ctx.kv.delete(key);
  }
  const tries = new Map();
  function allowedAttempt(p) {
    const id = p.channelId, at = now();
    const entry = tries.get(id);
    if (!entry || entry.expires <= at) {
      for (const [key, value] of tries) if (value.expires <= at) tries.delete(key);
      if (tries.size >= 100) return false;
      tries.set(id, { expires: at + 60_000, count: 1 });
      return true;
    }
    return ++entry.count <= 10;
  }
  async function receive({ source, payload: p }) {
    const at = Date.parse(p.timestamp), age = now() - at;
    if (!supported || source !== "channels" || p.platform !== "weixin" ||
      p.isDefaultConversation !== true || p.senderId !== p.conversationId || typeof p.senderId !== "string" ||
      !p.messageId || !Number.isFinite(age) || age < -60000 || age > approvalTtl ||
      !channelInfo(p.channelId) || typeof p.text !== "string") return;
    const text = p.text.trim();
    const pairing = /^(?:绑定审批|pair-approval)\s+([A-Z2-7]{12})$/i.exec(text);
    const decision = /^(同意|拒绝|approve|reject)\s+([A-Z2-7]{8})$/i.exec(text);
    if (!pairing && !decision || !allowedAttempt(p)) return;
    const route = sha(JSON.stringify([p.channelId, p.senderId, p.conversationId]));
    if (pairing) {
      const pending = ctx.kv.get(pairingKey);
      if (!pending || pending.channelId !== p.channelId || pending.expires <= now() ||
        !eq(pending.hash, sha(pairing[1].toUpperCase()))) return;
      ctx.kv.delete(pairingKey);
      clear();
      ctx.kv.set(bindingKey, { channelId: p.channelId, route, generation: randomUUID(), createdAt: now() });
      await reply(p, "微信审批已绑定。每条审批短码仅可使用一次，10 分钟内有效。");
      return;
    }
    const paired = binding();
    if (!paired || paired.channelId !== p.channelId || !eq(paired.route, route)) return;
    const key = tickets + sha(decision[2].toUpperCase());
    const ticket = ctx.kv.get(key);
    if (!ticket || ticket.expires <= now() || ticket.generation !== paired.generation)
      return reply(p, "短码已失效，请在 Loom 审批队列查看。");
    ctx.kv.delete(key);
    const approve = /^(同意|approve)$/i.test(decision[1]);
    let run;
    try { run = ctx.runs.decideWeixin(ticket.runId, approve); }
    catch { return reply(p, "操作未提交。请在 Loom 审批队列核对最新状态。"); }
    await reply(p, approve ? "已通过审批。运行状态：" + ({ succeeded: "成功", queued: "排队中", running: "运行中" }[run.status] ?? "请查看 Loom") :
      "已拒绝此项审批。");
  }

  async function prepare(payload) {
    const paired = binding();
    if (!supported || !paired || !channelInfo(paired.channelId) || !runId.test(payload.run_id) ||
      !/^[a-z0-9_-]+\.[a-z0-9_.-]+$/.test(payload.action)) return;
    clean();
    const key = runPrefix + payload.run_id;
    if (ctx.kv.get(key) || ctx.kv.list(tickets).length >= 100) return;
    const code = shortCode(8), digest = sha(code), expires = now() + approvalTtl;
    ctx.kv.set(key, { digest, expires });
    ctx.kv.set(tickets + digest, { runId: payload.run_id, generation: paired.generation, expires });
    try {
      const result = await ctx.channels.send(paired.channelId, {
        title: "Loom 待审批", text: payload.action + " · " + payload.run_id.slice(-8) +
          "\n请先核对 Loom 审批详情。回复「同意 " + code + "」或「拒绝 " + code + "」。短码 10 分钟内有效。",
        url: "/approvals",
      });
      if (result?.ok) return;
    } catch { /* Preserve normal web approval on delivery failure. */ }
    ctx.kv.delete(tickets + digest);
    ctx.kv.delete(key);
  }
  ctx.events.on("channel.message.received", receive);
  ctx.events.on("core.approval.decided", ({ source, payload }) => {
    if (source !== "core" || !runId.test(payload.run_id)) return;
    const key = runPrefix + payload.run_id;
    const entry = ctx.kv.get(key);
    if (entry) ctx.kv.delete(tickets + entry.digest);
    ctx.kv.delete(key);
  });
  for (const [method, path, handler] of [
    ["GET", "/weixin-approvals", status],
    ["POST", "/weixin-approvals/pair", request => pair(request.body?.channelId)],
    ["DELETE", "/weixin-approvals", revoke],
  ]) ctx.registerRoute({
    method, path, auth: "admin", handler(request) {
      try { return { body: handler(request) }; }
      catch (error) { return { status: 409, body: { error: /^approval_/.test(error.message) ? error.message : "approval_pairing_unavailable" } }; }
    },
  });
  return { prepare };
}
