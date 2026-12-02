import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { weixinBatchText } from "./weixin-batch-text.mjs";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const pairTtl = 5 * 60_000;
const approvalTtl = 10 * 60_000;
const batchLimit = 24;
const bindingKey = "weixin-approval:binding";
const pairingKey = "weixin-approval:pairing";
const tickets = "weixin-approval:ticket:";
const runPrefix = "weixin-approval:run:";
const batches = "weixin-approval:batch:";
const processed = "weixin-approval:message:";
const botActor = "agent:plugin:loom-bot";
const sha = value => createHash("sha256").update(value).digest("hex");
const shortCode = length => [...randomBytes(length)].map(byte => alphabet[byte & 31]).join("");
const eq = (left, right) => typeof left === "string" && typeof right === "string" &&
  /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right) &&
  timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
const runId = /^run_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const pairingCommand = /^(?:绑定审批|pair-approval)\s+([A-Z2-7]{12})$/i;
const legacyCommand = /^(同意|拒绝|approve|reject)\s+([A-Z2-7]{8})$/i;
const batchCommand = /^(全部同意|全部拒绝|同意|拒绝|approve(?:[ \t]+all)?|reject(?:[ \t]+all)?)(?:[ \t]+([1-9]\d{3}))?((?:[ \t]+[1-9]\d?){0,24})$/i;
const isApproval = verb => /^(同意|全部同意|approve)/i.test(verb);
const routeFor = (channelId, conversationId) => sha(JSON.stringify([channelId, conversationId, conversationId]));
const statusText = { succeeded: "已成功", queued: "排队中", running: "运行中", rejected: "已拒绝", failed: "已失败", cancelled: "已取消" };
const safeName = value => typeof value === "string" && !/https?:|(?:token|secret|password|authorization)\s*[:=]|[?=&]/i.test(value)
  ? value.replace(/[\p{C}`*_#]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 64) : "";

function parse(text) {
  if (typeof text !== "string" || text.length > 100) return {};
  const command = text.trim();
  const pair = pairingCommand.exec(command);
  if (pair) return { pair: pair[1].toUpperCase() };
  const legacy = legacyCommand.exec(command);
  if (legacy) return { legacy: legacy[2].toUpperCase(), approve: isApproval(legacy[1]) };
  const batch = batchCommand.exec(command);
  if (!batch) return {};
  return { batch: true, code: batch[2], numbers: batch[3].trim().split(/[ \t]+/).filter(Boolean).map(Number), approve: isApproval(batch[1]) };
}

export function installWeixinApprovals(ctx, now = Date.now) {
  const supported = typeof ctx.runs?.decideWeixin === "function";
  const batchSupported = typeof ctx.runs?.decideWeixinBatch === "function";
  const binding = () => ctx.kv.get(bindingKey);
  const get = key => ctx.kv.get(key);
  const list = prefix => ctx.kv.list(prefix);
  const channelInfo = id => {
    const channel = ctx.channels.get?.(id);
    return channel?.platform === "weixin" && channel.pluginId === "channels" &&
      channel.capabilities.receive && channel.capabilities.send && channel.receiveEnabled !== false &&
      channel.status === "ready" ? channel : undefined;
  };
  let timer;
  let disposed = false;
  let sequence = 0;
  function clear() {
    clearTimeout(timer);
    for (const prefix of [tickets, runPrefix, batches, processed]) for (const row of list(prefix)) ctx.kv.delete(row.key);
  }
  function status() {
    const paired = binding(), pending = get(pairingKey);
    return { supported, batchSupported, paired: Boolean(paired), channelId: paired?.channelId, pairedAt: paired?.createdAt,
      channelReady: Boolean(paired && channelInfo(paired.channelId)),
      pairingExpiresAt: pending && pending.expires > now() ? pending.expires : undefined,
      channels: supported ? ctx.channels.list().filter(channel => channelInfo(channel.id))
        .map(({ id, name }) => ({ id, name })) : [] };
  }
  function pair(channelId) {
    if (!supported) throw Error("approval_pairing_unavailable");
    if (typeof channelId !== "string" || !channelInfo(channelId)) throw Error("approval_channel_unavailable");
    const pending = get(pairingKey);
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
    for (const prefix of [tickets, runPrefix, batches, processed])
      for (const { key, value } of list(prefix)) if (value.expires <= at) ctx.kv.delete(key);
  }
  const tries = new Map();
  function allowedAttempt(id) {
    const at = now(), entry = tries.get(id);
    if (!entry || entry.expires <= at) {
      for (const [key, value] of tries) if (value.expires <= at) tries.delete(key);
      if (tries.size >= 100) return false;
      tries.set(id, { expires: at + 60_000, count: 1 });
      return true;
    }
    return ++entry.count <= 10;
  }

  function privateMessage(p) {
    const age = now() - Date.parse(p.timestamp);
    return supported && p.platform === "weixin" && p.isDefaultConversation === true &&
      typeof p.senderId === "string" && p.senderId === p.conversationId &&
      typeof p.messageId === "string" && p.messageId && Number.isFinite(age) && age >= -60_000 && age < approvalTtl &&
      channelInfo(p.channelId);
  }
  function boundTo(channelId, conversationId) {
    const paired = binding();
    return paired?.channelId === channelId && typeof conversationId === "string" &&
      eq(paired.route, routeFor(channelId, conversationId)) ? paired : undefined;
  }
  const messageKey = (p, paired) => processed + sha(JSON.stringify([paired.generation, p.messageId]));
  function activeBatches(paired) {
    const at = now();
    return list(batches).map(row => row.value).filter(batch =>
      batch.generation === paired.generation && batch.expires > at && batch.items.some(item => !item.closed));
  }
  function willHandle(p) {
    if (!privateMessage(p)) return false;
    const command = parse(p.text);
    if (command.pair) {
      const pending = get(pairingKey);
      return pending?.channelId === p.channelId && pending.expires > now();
    }
    const paired = boundTo(p.channelId, p.conversationId);
    if (!paired) return false;
    if (command.legacy) return true;
    if (!batchSupported || !command.batch) return false;
    return Boolean(command.code || get(messageKey(p, paired))?.expires > now() || activeBatches(paired).length);
  }

  async function receive({ source, payload: p }) {
    if (source !== "channels" || !privateMessage(p)) return;
    const current = boundTo(p.channelId, p.conversationId);
    if (current && !current.conversationId)
      ctx.kv.set(bindingKey, { ...current, conversationId: p.conversationId });
    if (!willHandle(p)) return;
    const command = parse(p.text);
    if (command.pair) {
      if (!allowedAttempt(p.channelId)) return;
      const pending = get(pairingKey);
      if (!eq(pending.hash, sha(command.pair))) return;
      ctx.kv.delete(pairingKey);
      clear();
      ctx.kv.set(bindingKey, { channelId: p.channelId, conversationId: p.conversationId,
        route: routeFor(p.channelId, p.conversationId), generation: randomUUID(), createdAt: now() });
      return reply(p, batchSupported ? "微信审批已绑定。审批批次 10 分钟内有效，每项只能处理一次。" :
        "微信审批已绑定。每条审批短码仅可使用一次，10 分钟内有效。");
    }
    const paired = boundTo(p.channelId, p.conversationId);
    if (command.legacy) {
      if (!allowedAttempt(p.channelId)) return;
      const key = tickets + sha(command.legacy), ticket = get(key);
      if (!ticket || ticket.expires <= now() || ticket.generation !== paired.generation)
        return reply(p, "短码已失效，请在 Loom 审批队列查看。");
      ctx.kv.delete(key);
      let run;
      try { run = ctx.runs.decideWeixin(ticket.runId, command.approve); }
      catch { return reply(p, "操作未提交。请在 Loom 审批队列核对最新状态。"); }
      return reply(p, command.approve ? "已通过审批。运行状态：" + (statusText[run.status] ?? "请查看 Loom") : "已拒绝此项审批。");
    }
    clean();
    const key = messageKey(p, paired);
    if (get(key)) return;
    if (!allowedAttempt(p.channelId)) return;
    ctx.kv.set(key, { expires: Date.parse(p.timestamp) + approvalTtl });
    const active = activeBatches(paired);
    // A delayed message must not decide a batch that was created after it was sent.
    const eligible = active.filter(batch => batch.createdAt <= Date.parse(p.timestamp) + 1000);
    if (!command.code && active.length > 1)
      return reply(p, "有多个待审批批次：" + active.map(batch => batch.code + "（" +
        batch.items.filter(item => !item.closed).length + " 项）").join("、") + "。请回复「同意 批次码」或「拒绝 批次码」。");
    const batch = eligible.find(item => !command.code || item.code === command.code);
    if (!batch) return reply(p, "批次码已失效或本批已处理，请在 Loom 审批队列查看。");
    const numbers = [...new Set(command.numbers)];
    const selected = numbers.length ? numbers.map(number => batch.items[number - 1]) : batch.items.filter(item => !item.closed);
    if (selected.some(item => !item)) return reply(p, "该批次的序号范围为 1–" + batch.items.length + "，请核对后重试。");
    const pending = selected.filter(item => !item.closed);
    let results = [];
    if (pending.length) {
      for (const item of pending) item.closed = true;
      ctx.kv.set(batches + batch.code, batch);
      try { results = ctx.runs.decideWeixinBatch(pending.map(item => item.runId), command.approve); }
      catch { /* The existing Loom approval queue remains available after a failed submission. */ }
    }
    const receipts = selected.map(item => {
      const result = results.find(entry => entry.id === item.runId);
      const outcome = result?.status ? statusText[result.status] ?? "已提交" :
        result?.error === "not_pending" || !pending.includes(item) ? "已有决定" : "未提交，请查看 Loom";
      return item.number + ". " + outcome;
    });
    const count = results.filter(result => result.status).length;
    return reply(p, (command.approve ? "已放行 " : "已拒绝 ") + count + " 项：" + receipts.join(" · "));
  }

  function labelFor(payload) {
    let label;
    try {
      for (const tool of ctx.actions?.catalog({ enabled: true }) ?? []) {
        if (!payload.action.startsWith(tool.id + ".")) continue;
        const action = tool.actions.find(candidate => payload.action === tool.id + "." + candidate.id);
        if (action) { label = action.name?.["zh-CN"] ?? action.name?.zh ?? action.name; break; }
      }
    } catch { /* The action ID is sufficient when catalog lookup is unavailable. */ }
    const input = payload.input;
    const identifier = payload.action === "connectors.moviepilot_add_download" &&
      typeof input?.resourceId === "string" && /^[a-f0-9-]{36}$/.test(input.resourceId) ? "资源 " + input.resourceId.slice(-8) : "";
    const detail = payload.action === "connectors.moviepilot_add_download" ?
      safeName(input?.title ?? input?.name) || identifier : "";
    return { label: safeName(label) || payload.action, detail: detail || undefined };
  }
  function allocate(rows, paired) {
    const start = randomInt(9000);
    for (let i = 0; i < 9000; i++) {
      const code = String(1000 + ((start + i) % 9000));
      if (get(batches + code)) continue;
      const batch = { code, generation: paired.generation, createdAt: now(), expires: now() + approvalTtl,
        items: rows.map((row, index) => ({ ...row.value.item, number: index + 1 })) };
      ctx.kv.set(batches + code, batch);
      for (const { key, value } of rows) ctx.kv.set(key, { ...value, code, expires: batch.expires });
      return batch;
    }
  }
  const queued = generation => list(runPrefix).filter(({ value }) =>
    value.item && !value.code && !value.closed && value.generation === generation)
    .sort((left, right) => left.value.createdAt - right.value.createdAt || left.value.sequence - right.value.sequence);
  function schedule() {
    clearTimeout(timer);
    const paired = binding();
    if (disposed || !paired) return;
    clean();
    const due = Math.min(...queued(paired.generation).map(row => row.value.dueAt));
    if (!Number.isFinite(due)) return;
    timer = setTimeout(flush, Math.max(0, due - now()));
    timer.unref?.();
  }
  const partition = rows => Array.from({ length: Math.ceil(rows.length / batchLimit) },
    (_, index) => rows.slice(index * batchLimit, (index + 1) * batchLimit));
  function flush() {
    const paired = binding();
    if (disposed || !paired) return;
    clean();
    const rows = queued(paired.generation).filter(row => row.value.dueAt <= now());
    for (const mode of ["bot", "other"]) for (const group of partition(rows.filter(row => row.value.mode === mode))) {
      const batch = allocate(group, paired);
      if (!batch) continue;
      void deliverBatch(batch, paired, group);
    }
    schedule();
  }
  async function deliverBatch(batch, paired, rows) {
    try {
      if (paired.conversationId) {
        const result = await ctx.channels.send(paired.channelId, { conversationId: paired.conversationId,
          title: "Loom 待审批", text: weixinBatchText(batch), url: "/approvals" });
        if (result.ok) return;
      }
    } catch { /* Keep any undelivered approvals accessible in Loom. */ }
    if (disposed || get(batches + batch.code)?.generation !== batch.generation) return;
    ctx.kv.delete(batches + batch.code);
    for (const { key } of rows) {
      const value = get(key);
      if (value?.code === batch.code) ctx.kv.set(key, { ...value, code: undefined, dueAt: value.expires });
    }
    schedule();
  }
  function claimForRuns(ids, { channelId, conversationId } = {}) {
    const paired = boundTo(channelId, conversationId);
    if (!batchSupported || !paired || !channelInfo(channelId)) return { batches: [], covered: [] };
    clean();
    const covered = [], rows = [];
    for (const id of new Set(Array.isArray(ids) ? ids.slice(0, 100) : [])) {
      if (typeof id !== "string" || !runId.test(id)) continue;
      const key = runPrefix + id, value = get(key);
      if (value?.mode !== "bot" || value.generation !== paired.generation) continue;
      if (value.code || value.closed) covered.push(id);
      else rows.push({ key, value });
    }
    const claimed = partition(rows).map(group => allocate(group, paired)).filter(Boolean);
    schedule();
    return { batches: claimed, covered: covered.concat(claimed.flatMap(batch => batch.items.map(item => item.runId))) };
  }

  async function legacy(payload, paired, key) {
    if (list(tickets).length >= 100) return;
    const code = shortCode(8), digest = sha(code), expires = now() + approvalTtl;
    ctx.kv.set(key, { digest, expires });
    ctx.kv.set(tickets + digest, { runId: payload.run_id, generation: paired.generation, expires });
    try {
      const result = await ctx.channels.send(paired.channelId, {
        conversationId: paired.conversationId, title: "Loom 待审批", text: payload.action + " · " + payload.run_id.slice(-8) +
          "\n请先核对 Loom 审批详情。回复「同意 " + code + "」或「拒绝 " + code + "」。短码 10 分钟内有效。",
        url: "/approvals",
      });
      if (result?.ok) return;
    } catch { /* Preserve normal web approval on delivery failure. */ }
    ctx.kv.delete(tickets + digest);
    ctx.kv.delete(key);
  }
  function prepare(payload) {
    const paired = binding();
    if (!supported || !paired || !channelInfo(paired.channelId) || !runId.test(payload.run_id) ||
      !/^[a-z0-9_-]+\.[a-z0-9_.-]+$/.test(payload.action)) return false;
    clean();
    const key = runPrefix + payload.run_id;
    if (get(key)) return true;
    if (!batchSupported) { void legacy(payload, paired, key); return true; }
    if (list(runPrefix).length >= 100) return false;
    const mode = payload.actor === botActor ? "bot" : "other";
    const at = now();
    const existing = mode === "other" && queued(paired.generation).find(row => row.value.mode === mode && row.value.dueAt > at);
    ctx.kv.set(key, { mode, createdAt: at, sequence: sequence++, dueAt: existing?.value?.dueAt ?? at + (mode === "bot" ? 15_000 : 1500),
      generation: paired.generation, expires: at + approvalTtl,
      item: { runId: payload.run_id, ...labelFor(payload) } });
    schedule();
    return true;
  }
  ctx.onActivate?.(schedule);
  ctx.onDispose?.(() => { disposed = true; clearTimeout(timer); });
  ctx.events.on("channel.message.received", receive);
  ctx.events.on("core.approval.decided", ({ source, payload }) => {
    if (source !== "core" || !runId.test(payload.run_id)) return;
    const key = runPrefix + payload.run_id, entry = get(key);
    if (entry?.item) {
      ctx.kv.set(key, { ...entry, closed: true });
      const batch = entry.code && get(batches + entry.code);
      if (!batch) return;
      const item = batch.items.find(candidate => candidate.runId === payload.run_id);
      if (item) { item.closed = true; ctx.kv.set(batches + entry.code, batch); }
    } else if (entry) {
      ctx.kv.delete(tickets + entry.digest);
      ctx.kv.delete(key);
    }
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
  return { prepare, service: { claimForRuns, willHandle, status, formatBatch: weixinBatchText } };
}
