import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { weixinBatchText } from "./weixin-batch-text.mjs";

const approvalTtl = 10 * 60_000;
const batchLimit = 24;
const queueLimit = 50;
const bindingKey = "weixin-approval:binding";
const runPrefix = "weixin-approval:run:";
const batches = "weixin-approval:batch:";
const processed = "weixin-approval:message:";
const batchDelay = 1500;
const sha = value => createHash("sha256").update(value).digest("hex");
const eq = (left, right) => typeof left === "string" && typeof right === "string" &&
  /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right) &&
  timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
const validRunId = /^run_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validAction = /^[a-z0-9_-]+\.[a-z0-9_.-]+$/;
const commandVerb = /^\/(?:approvals|approve|reject)(?=\s|$)/i;
const batchCommand = /^\/(approve|reject)(?:[ \t]+([1-9]\d{3}))?((?:[ \t]+[1-9]\d?){0,24})$/i;
const routeFor = (channelId, recipient) => sha(JSON.stringify([channelId, recipient, recipient]));
const statusText = { succeeded: "已成功", queued: "排队中", running: "运行中", rejected: "已拒绝", failed: "已失败", timed_out: "已超时" };
const safeName = value => typeof value === "string" && !/https?:|(?:token|secret|password|authorization)\s*[:=]|[?=&]/i.test(value)
  ? value.replace(/[\p{C}\x60*_#]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 64) : "";

function parse(text) {
  if (text.length > 100) return;
  if (text.toLowerCase() === "/approvals") return { list: true };
  const batch = batchCommand.exec(text);
  if (batch) return { code: batch[2], numbers: batch[3].trim().split(/[ \t]+/).filter(Boolean).map(Number),
    approve: batch[1].toLowerCase() === "approve" };
}

export function installWeixinApprovals(ctx, now = Date.now) {
  const supported = typeof ctx.runs?.listPending === "function" && typeof ctx.runs?.decideWeixinBatch === "function";
  const get = key => ctx.kv.get(key);
  const list = prefix => ctx.kv.list(prefix);
  function privateRecipient(id) {
    const channel = ctx.channels.get?.(id);
    if (channel?.platform === "weixin" && channel.pluginId === "channels" &&
      channel.capabilities.receive && channel.capabilities.send && channel.receiveEnabled !== false && channel.status === "ready")
      return ctx.channels.defaultWeixinRecipient?.(id);
  }
  function currentBinding() {
    const binding = get(bindingKey);
    if (!supported || !binding) return;
    const recipient = privateRecipient(binding.channelId);
    if (recipient && eq(binding.route, routeFor(binding.channelId, recipient))) return { ...binding, recipient };
  }
  let timer;
  let disposed = false;
  let sequence = 0;
  function status() {
    const saved = get(bindingKey), enabled = Boolean(saved), paired = currentBinding();
    return { supported, enabled, channelId: saved?.channelId, channelReady: Boolean(paired),
      channels: supported ? ctx.channels.list().filter(channel => privateRecipient(channel.id))
        .map(({ id, name }) => ({ id, name })) : [] };
  }
  function clearBatches() {
    clearTimeout(timer);
    for (const prefix of [runPrefix, batches, "weixin-approval:ticket:"])
      for (const row of list(prefix)) ctx.kv.delete(row.key);
    ctx.kv.delete("weixin-approval:pairing");
  }
  function configure({ enabled, channelId } = {}) {
    if (typeof enabled !== "boolean") throw Error("approval_invalid_setting");
    if (!enabled) {
      ctx.kv.delete(bindingKey);
      clearBatches();
      return status();
    }
    if (!supported) throw Error("approval_unavailable");
    const recipient = typeof channelId === "string" && privateRecipient(channelId);
    if (!recipient) throw Error("approval_channel_unavailable");
    if (currentBinding()?.channelId === channelId) return status();
    clearBatches();
    ctx.kv.set(bindingKey, { channelId, route: routeFor(channelId, recipient), generation: randomUUID(), createdAt: now() });
    return status();
  }

  function clean() {
    const at = now();
    for (const prefix of [runPrefix, batches, processed])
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
    return p.platform === "weixin" && p.isDefaultConversation === true &&
      typeof p.senderId === "string" && p.senderId === p.conversationId &&
      typeof p.messageId === "string" && p.messageId && Number.isFinite(age) && age >= -60_000 && age < approvalTtl &&
      privateRecipient(p.channelId) === p.senderId;
  }
  function bindingFor(p) {
    const binding = currentBinding();
    if (binding && p.platform === "weixin" && p.isDefaultConversation === true &&
      p.channelId === binding.channelId && p.senderId === binding.recipient && p.conversationId === binding.recipient) return binding;
  }
  function willHandle(p) {
    if (p.platform !== "weixin" || typeof p.text !== "string") return false;
    return commandVerb.test(p.text.trim());
  }
  function canAuthorize(p) {
    const binding = bindingFor(p);
    return Boolean(binding && privateMessage(p) && Date.parse(p.timestamp) + 1000 >= binding.createdAt);
  }
  function activeBatches(binding) {
    return list(batches).map(row => row.value).filter(batch =>
      batch.generation === binding.generation && batch.expires > now() && batch.items.some(item => !item.closed));
  }
  const reply = (event, text) => ctx.channels.send(event.channelId, {
    conversationId: event.conversationId, contextToken: event.contextToken, replyTo: event.messageId, text,
  }).catch(() => {});
  async function receive({ source, payload: p }) {
    if (source !== "channels" || !willHandle(p) || !privateMessage(p)) return;
    clean();
    const key = processed + sha(JSON.stringify([p.channelId, p.senderId, p.messageId]));
    if (get(key) || !allowedAttempt(p.channelId)) return;
    ctx.kv.set(key, { expires: Date.parse(p.timestamp) + approvalTtl });
    const binding = bindingFor(p), command = parse(p.text.trim());
    if (!binding || Date.parse(p.timestamp) + 1000 < binding.createdAt)
      return reply(p, "微信快捷审批未在此私聊启用。请在 Loom「通知中心 → 路由与规则 → 微信快捷审批」检查设置。");
    if (!command) return reply(p, "请用 /approvals 查看待审批，或用 /approve <批次码> 和 /reject <批次码> 处理。");
    if (command.list) return replyWithQueue(p, binding);
    return decide(p, binding, command);
  }

  async function decide(p, binding, command) {
    const active = activeBatches(binding);
    const eligible = active.filter(batch => batch.createdAt <= Date.parse(p.timestamp) + 1000);
    if (!command.code && active.length > 1)
      return reply(p, "有多个待审批批次：" + active.map(batch => batch.code + "（" +
        batch.items.filter(item => !item.closed).length + " 项）").join("、") + "。请用 /approvals 查看，或在命令后附上批次码。");
    const batch = eligible.find(item => !command.code || item.code === command.code);
    if (!batch) return reply(p, "没有匹配的有效批次。请发 /approvals 查看当前待审批项。");
    const numbers = [...new Set(command.numbers)];
    const selected = numbers.length ? numbers.map(number => batch.items[number - 1]) : batch.items.filter(item => !item.closed);
    if (selected.some(item => !item)) return reply(p, "该批次的序号范围为 1–" + batch.items.length + "，请核对后重试。");
    const pending = selected.filter(item => !item.closed);
    let results = [];
    if (pending.length) {
      for (const item of pending) item.closed = true;
      ctx.kv.set(batches + batch.code, batch);
      try { results = ctx.runs.decideWeixinBatch(pending.map(item => item.runId), command.approve); }
      catch { /* A new queue request can recover still-pending items. */ }
    }
    if (command.approve) await settle(results);
    if (disposed || currentBinding()?.generation !== binding.generation) return;
    const receipts = selected.map(item => {
      const result = results.find(entry => entry.id === item.runId);
      const outcome = result?.status ? statusText[result.status] ?? "已提交" :
        result?.error === "not_pending" || !pending.includes(item) ? "已有决定" : "未提交，请查看 Loom";
      return item.number + ". " + outcome;
    });
    const count = results.filter(result => result.status).length;
    return reply(p, (command.approve ? "已通过 " : "已拒绝 ") + count + " 项：" + receipts.join(" · "));
  }

  async function settle(results) {
    if (typeof ctx.runs.getWeixinStatus !== "function") return;
    const waiting = results.filter(result => result.status === "queued" || result.status === "running");
    const deadline = performance.now() + 3000;
    while (waiting.length && !disposed) {
      for (let index = waiting.length - 1; index >= 0; index--) {
        const result = waiting[index];
        try {
          const status = ctx.runs.getWeixinStatus(result.id);
          if (status) result.status = status;
        } catch { /* Keep the most recent audited state. */ }
        if (!["queued", "running"].includes(result.status)) waiting.splice(index, 1);
      }
      const remaining = deadline - performance.now();
      if (!waiting.length || remaining <= 0) break;
      await pause(Math.min(150, remaining));
    }
    for (const result of waiting) result.status = "running";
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
  function allocationRow(payload, binding, dueAt) {
    const at = now(), key = runPrefix + payload.run_id;
    return { key, value: { createdAt: at, sequence: sequence++, dueAt, generation: binding.generation, expires: at + approvalTtl,
      item: { runId: payload.run_id, ...labelFor(payload) } } };
  }
  function allocate(rows, binding) {
    const start = randomInt(9000);
    for (let offset = 0; offset < 9000; offset++) {
      const code = String(1000 + ((start + offset) % 9000));
      if (get(batches + code)) continue;
      const batch = { code, generation: binding.generation, createdAt: now(), expires: now() + approvalTtl,
        items: rows.map((row, index) => ({ ...row.value.item, number: index + 1 })) };
      ctx.kv.set(batches + code, batch);
      for (const { key, value } of rows) ctx.kv.set(key, { ...value, code, expires: batch.expires });
      return batch;
    }
  }
  const partition = rows => Array.from({ length: Math.ceil(rows.length / batchLimit) },
    (_, index) => rows.slice(index * batchLimit, (index + 1) * batchLimit));
  const formatBatch = batch => weixinBatchText(batch, now());
  const queued = generation => list(runPrefix).filter(({ value }) =>
    value.item && !value.code && !value.closed && value.generation === generation)
    .sort((left, right) => left.value.createdAt - right.value.createdAt || left.value.sequence - right.value.sequence);

  async function replyWithQueue(p, binding) {
    let pending;
    try { pending = ctx.runs.listPending(); }
    catch { return reply(p, "暂时无法读取审批队列，请稍后发送 /approvals。"); }
    if (!pending.length) return reply(p, "当前没有待审批项。");

    const pendingIds = new Set(pending.map(run => run.run_id));
    const listed = new Set(), visible = [];
    for (const batch of activeBatches(binding)) {
      const copy = { ...batch, scoped: batch.items.some(item => !item.closed && !pendingIds.has(item.runId)),
        items: batch.items.map(item => pendingIds.has(item.runId) ? item : { ...item, closed: true }) };
      if (!copy.items.some(item => !item.closed)) continue;
      ctx.kv.set(batches + batch.code, { ...batch, listed: true });
      for (const item of copy.items) if (!item.closed) listed.add(item.runId);
      visible.push(copy);
    }
    const rows = pending.filter(run => validRunId.test(run.run_id) && validAction.test(run.action) && !listed.has(run.run_id))
      .map(run => {
        const key = runPrefix + run.run_id, value = get(key);
        return value?.item && value.generation === binding.generation && !value.closed && !value.code ?
          { key, value } : allocationRow(run, binding, now());
      });
    visible.push(...partition(rows).map(group => allocate(group, binding)).filter(Boolean));
    schedule();
    if (!visible.length) return reply(p, "暂时无法生成审批批次，请在 Loom 审批队列中查看。");
    const blocks = visible.map(formatBatch);
    if (pending.length === queueLimit) blocks.push("最多列出最近 50 项。完整队列请到 Loom「审批队列」查看。");
    if (blocks.join("\n\n").length <= 4000) return reply(p, blocks.join("\n\n"));
    for (const block of blocks) {
      if (currentBinding()?.generation !== binding.generation) return;
      await reply(p, block);
    }
  }

  function schedule() {
    clearTimeout(timer);
    const binding = currentBinding();
    if (disposed || !binding) return;
    clean();
    const due = Math.min(...queued(binding.generation).map(row => row.value.dueAt));
    if (!Number.isFinite(due)) return;
    timer = setTimeout(flush, Math.max(0, due - now()));
    timer.unref?.();
  }
  function flush() {
    const binding = currentBinding();
    if (disposed || !binding) return;
    clean();
    const rows = queued(binding.generation).filter(row => row.value.dueAt <= now());
    for (const group of partition(rows)) {
      const batch = allocate(group, binding);
      if (batch) void deliverBatch(batch, binding, group);
    }
    schedule();
  }
  async function deliverBatch(batch, binding, rows) {
    try {
      if (currentBinding()?.generation === binding.generation) {
        const result = await ctx.channels.send(binding.channelId, { conversationId: binding.recipient,
          title: "Loom 待审批", text: formatBatch(batch), url: "/approvals" });
        if (result.ok) return;
      }
    } catch { /* The pending runs remain visible via /approvals. */ }
    const stored = get(batches + batch.code);
    if (disposed || stored?.generation !== batch.generation || stored.listed) return;
    ctx.kv.delete(batches + batch.code);
    for (const { key } of rows) {
      const value = get(key);
      if (value?.code === batch.code) ctx.kv.set(key, { ...value, code: undefined, dueAt: value.expires });
    }
    schedule();
  }
  function activeCodes(ids) {
    const binding = currentBinding();
    if (!binding) return {};
    const wanted = new Set(ids);
    return Object.fromEntries(activeBatches(binding).flatMap(batch => {
      const pending = batch.items.filter(item => !item.closed);
      return pending.filter(item => wanted.has(item.runId))
        .map(item => [item.runId, { code: batch.code, number: item.number, pendingCount: pending.length }]);
    }));
  }
  function prepare(payload) {
    const binding = currentBinding();
    if (!binding || !validRunId.test(payload.run_id) || !validAction.test(payload.action)) return false;
    clean();
    const key = runPrefix + payload.run_id;
    if (get(key)?.item) return true;
    if (list(runPrefix).length >= 100) return false;
    const at = now();
    const existing = queued(binding.generation).find(({ value }) =>
      value.dueAt > at && value.dueAt <= at + batchDelay && value.dueAt < value.expires);
    const row = allocationRow(payload, binding, existing?.value.dueAt ?? at + batchDelay);
    ctx.kv.set(row.key, row.value);
    schedule();
    return true;
  }
  ctx.onActivate?.(() => {
    const binding = currentBinding();
    if (binding) for (const { key, value } of queued(binding.generation)) {
      if (value.mode === "bot" && value.dueAt < value.expires && value.dueAt > now() + batchDelay)
        ctx.kv.set(key, { ...value, dueAt: now() + batchDelay });
    }
    schedule();
  });
  ctx.onDispose?.(() => { disposed = true; clearTimeout(timer); });
  ctx.events.on("channel.message.received", receive);
  ctx.events.on("core.approval.decided", ({ source, payload }) => {
    if (source !== "core" || !validRunId.test(payload.run_id)) return;
    const key = runPrefix + payload.run_id, entry = get(key);
    if (!entry?.item) return;
    ctx.kv.set(key, { ...entry, closed: true });
    const batch = entry.code && get(batches + entry.code);
    const item = batch?.items.find(candidate => candidate.runId === payload.run_id);
    if (item) { item.closed = true; ctx.kv.set(batches + entry.code, batch); }
  });
  ctx.registerRoute({ method: "GET", path: "/weixin-approvals", auth: "admin", handler: () => ({ body: status() }) });
  ctx.registerRoute({ method: "PUT", path: "/weixin-approvals", auth: "admin", handler({ body }) {
    try { return { body: configure(body) }; }
    catch (error) {
      return { status: error.message === "approval_invalid_setting" ? 422 : 409,
        body: { error: /^approval_/.test(error.message) ? error.message : "approval_unavailable" } };
    }
  } });
  return { prepare, service: { willHandle, canAuthorize, status, enabledFor: p => Boolean(bindingFor(p)), activeCodes } };
}
