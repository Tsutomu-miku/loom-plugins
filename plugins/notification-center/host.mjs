import { randomUUID } from "node:crypto";
import { installWeixinApprovals } from "./weixin-approvals.mjs";
import { installWebhooks } from "./webhooks.mjs";
import { noticeContext } from "./context.mjs";
import { deliveryDedup } from "./delivery-dedup.mjs";
import { addMute, triageNotice } from "./triage.mjs";
import { createDigest } from "./digest.mjs";
import { digestSchedule } from "./digest-schedule.mjs";

const defaults = {
  runFailed: true, approvalRequested: true, desktop: false, quietStart: "", quietEnd: "", cooldown: 60, rules: [], mutes: [],
};
const levels = ["info", "warn", "error"];
const entryPrefix = "notice:";
const groupWindow = 30 * 60000;
const categories = ["ops","ai","billing","approval","system","media"];
const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
const validCategory = value => typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value);
const validChannel = value => typeof value === "string" && /^[a-z][a-z0-9._:-]{1,64}$/.test(value);
const allowedUrl = value => typeof value === "string" && value.length <= 400 &&
  !/[\u0000-\u0020\\]/.test(value) && (/^\/(?!\/)/.test(value) || /^https:\/\//i.test(value));

function quiet(settings, date) {
  const minute = new Intl.DateTimeFormat("en-GB", { timeZone: settings.quietZone ?? "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  const { quietStart: start, quietEnd: end } = settings;
  if (!start || !end || start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function messageCategory(message) {
  if (validCategory(message.category)) return message.category.toLowerCase();
  const topic = typeof message.topic === "string" ? message.topic.toLowerCase() : "";
  const prefix = topic.split(".")[0];
  if (topic.startsWith("core.approval.") || prefix === "approval") return "approval";
  if (prefix === "docker" || prefix === "ops" || topic.startsWith("core.run.")) return "ops";
  if (prefix === "task" || prefix === "ai") return "ai";
  if (prefix === "subscriptions" || prefix === "billing") return "billing";
  return validCategory(topic) ? topic : "system";
}

export function groupNotices(notices) {
  const groups = [], latest = new Map();
  for (const notice of notices) {
    const key = notice.groupKey && JSON.stringify([notice.triage, notice.category, notice.groupKey]);
    const previous = key && latest.get(key);
    if (previous && previous.newest.createdAt - notice.createdAt <= groupWindow) {
      previous.items.push(notice);
    } else {
      const group = { id: notice.id, newest: notice, items: [notice] };
      groups.push(group);
      if (key) latest.set(key, group);
    }
  }
  return groups;
}

function parseSettings(input) {
  if (!isObject(input)) throw new Error("invalid_settings");
  const values = {};
  for (const key of ["desktop","runFailed","approvalRequested"]) {
    if (typeof input[key] !== "boolean") throw new Error("invalid_settings");
    values[key] = input[key];
  }
  for (const key of ["quietStart","quietEnd"]) {
    if (typeof input[key] !== "string" || !/^(?:(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(input[key])) throw new Error("invalid_settings");
    values[key] = input[key];
  }
  if (!Number.isInteger(input.cooldown) || input.cooldown < 0 || input.cooldown > 3600) throw new Error("invalid_settings");
  if (!Array.isArray(input.rules) || input.rules.length > 32) throw new Error("invalid_rules");
  if (input.quietZone !== undefined) {
    if (typeof input.quietZone !== "string" || input.quietZone.length > 80) throw new Error("invalid_settings");
    try { values.quietZone = new Intl.DateTimeFormat("en", { timeZone: input.quietZone }).resolvedOptions().timeZone; }
    catch { throw new Error("invalid_settings"); }
  }
  values.cooldown = input.cooldown;
  values.rules = input.rules.map(rule => {
    if (!isObject(rule) || (rule.category !== "*" && !validCategory(rule.category)) || !levels.includes(rule.minimum) ||
      !Array.isArray(rule.channels) || rule.channels.length > 90 || !rule.channels.every(validChannel) ||
      (rule.mode !== undefined && !["instant", "digest"].includes(rule.mode))) throw new Error("invalid_rules");
    return { category: rule.category, minimum: rule.minimum, channels: [...new Set(rule.channels)],
      ...(rule.mode && { mode: rule.mode }) };
  });
  return values;
}

export function installNotificationCenter(ctx, now = Date.now, digestOptions) {
  const weixinApprovals = installWeixinApprovals(ctx, now);
  const settings = () => ({ ...defaults, ...ctx.kv.get("settings") });
  const rows = () => ctx.kv.list(entryPrefix).reverse();
  const keyOf = notice => entryPrefix + notice.key;
  const info = () => rows().map(({ value }) => value);
  const withTriage = () => {
    const { mutes } = settings();
    return info().map(row => ({ ...row, ...triageNotice(row, mutes) }));
  };
  const unreadOnly = (items = withTriage()) => items.filter(item => item.status === "unread" && item.triage !== "noise");
  const setMutes = mutes => ctx.kv.set("settings", { ...settings(), mutes });
  ctx.registerSummary?.({ id: "inbox", order: 20, collect({ locale }) {
    const en = locale === "en";
    const at = now(), today = new Date(at).setHours(0, 0, 0, 0);
    const notices = withTriage(), unread = unreadOnly(notices);
    return { title: en ? "Notification center" : "通知中心", route: "/p/notification-center",
      status: unread.length ? "info" : "ok", updatedAt: new Date(at).toISOString(),
      metrics: [{ label: en ? "Unread" : "未读", value: String(unread.length) },
        { label: en ? "Today" : "今日", value: String(notices.filter(notice => notice.createdAt >= today).length) }],
      items: unread.slice(0, 2).map(notice => ({ label: notice.title })),
    };
  } });
  const dedup = deliveryDedup(ctx.kv, now);
  const digest = createDigest(ctx, settings, dedup, now, digestOptions);
  const schedule = digestSchedule(ctx);
  let closed = false;
  ctx.onDispose(() => { closed = true; });

  function snapshot(filter = {}, defaultLimit = 100) {
    const all = withTriage();
    const view = filter.status ?? "unread";
    const matching = all.filter(item =>
      (view === "all" ? item.status !== "archived" : item.status === view) &&
      (!filter.category || item.category === filter.category) &&
      (!filter.level || item.level === filter.level));
    const offset = Math.max(0, Number(filter.offset) || 0), limit = Math.max(1, Math.min(100, Number(filter.limit) || defaultLimit));
    const page = [];
    let bytes = 0;
    for (const item of matching.slice(offset, offset + limit)) {
      bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
      if (bytes > 240 * 1024) break;
      page.push(item);
    }
    return { unread: unreadOnly(all).length, nextOffset: offset + page.length < matching.length ? offset + page.length : null,
      categories: [...new Set([...categories, ...hooks.categories(), ...all.map(item => item.category)])],
      groups: groupNotices(page),
    };
  }

  async function notify(input, { skipWeixin = false, retry = false } = {}) {
    if (closed) return { ok: false, delivered: [] };
    if (!isObject(input) || typeof input.title !== "string" || !input.title.trim() || input.title.length > 120 ||
        typeof input.body !== "string" || input.body.length > 4000 ||
        (input.level !== undefined && !levels.includes(input.level)) ||
        (input.channels !== undefined && (!Array.isArray(input.channels) || input.channels.length > 90 || !input.channels.every(validChannel))) ||
        (input.url !== undefined && !allowedUrl(input.url)) ||
        ![input.groupKey, input.dedupKey, input.source, input.topic].every(value => value === undefined ||
          (typeof value === "string" && value.length <= 128))) throw new Error("invalid_message");
    const createdAt = now(), id = randomUUID();
    const context = noticeContext(input.context);
    const row = { id, key: String(createdAt).padStart(13, "0") + ":" + id, title: input.title.trim(), body: input.body,
      category: messageCategory(input), level: input.level ?? "info", topic: input.topic, source: input.source || input.topic,
      url: input.url, groupKey: input.groupKey, dedupKey: input.dedupKey, status: "unread", createdAt, deliveries: [],
      ...(context && { context }),
    };
    const policy = settings();
    const requested = input.channels && new Set(input.channels);
    const rules = policy.rules.filter(rule => (rule.category === "*" || rule.category === row.category) &&
      levels.indexOf(row.level) >= levels.indexOf(rule.minimum));
    const silence = row.level !== "error" && quiet(policy, new Date(createdAt));
    const legacyMute = policy.legacyBoardMuted && input.topic?.startsWith("task.") && !requested;
    const instant = [], deferred = [];
    if (triageNotice(row, policy.mutes).triage !== "noise" && !legacyMute) {
      for (const channel of ctx.channels.list()) {
        if (!channel.capabilities.send || (skipWeixin && channel.platform === "weixin")) continue;
        const matched = rules.filter(rule => rule.channels.includes(channel.id));
        if (requested ? !requested.has(channel.id) : !matched.length) continue;
        if (retry && !matched.length) continue;
        if (!requested && row.level !== "error" && matched.every(rule => rule.mode === "digest")) deferred.push(channel);
        else if (!silence) instant.push(channel);
      }
    }

    const { channels: outgoing, skipped, suppressed } = dedup.claim(row, instant, policy.cooldown);
    const receiptFor = channel => ({ channelId: channel.id, type: channel.platform, name: channel.name });
    const queued = digest.enqueue(row, deferred);
    const capacity = [
      ...skipped.map(channel => ({ ...receiptFor(channel), ok: false, error: "delivery_dedup_capacity" })),
      ...(queued ? [] : deferred.map(channel => ({ ...receiptFor(channel), ok: false, error: "digest_queue_capacity" }))),
    ];
    row.deliveries = [...capacity, ...outgoing.map(channel => ({ ...receiptFor(channel), pending: true }))];
    ctx.kv.set(keyOf(row), row);

    const delivered = await Promise.all(outgoing.map(async channel => {
      let result;
      try {
        result = await ctx.channels.send(channel.id, { title: row.title, text: row.body, url: row.url });
      } catch {
        result = { ok: false, error: "channel_send_failed", latencyMs: 0 };
      }
      const receipt = { ...receiptFor(channel), ...result };
      if (!closed) {
        if (result.ok) dedup.delivered(row, channel.id, policy.cooldown);
        else if (/^(timeout|network_error|channel_send_failed|channel_operation_failed|response_too_large|weixin_delivery_unconfirmed|HTTP 5\d\d)$/.test(result.error)) {
          receipt.unconfirmed = true;
        } else dedup.release(row, channel.id);
        const current = ctx.kv.get(keyOf(row));
        if (current) {
          current.deliveries = current.deliveries.map(item => item.channelId === channel.id ? receipt : item);
          ctx.kv.set(keyOf(row), current);
        }
      }
      return receipt;
    }));
    return { ok: !capacity.length && !suppressed.some(item => item.reason === "unconfirmed") && delivered.every(item => item.ok),
      ...(suppressed.length && { suppressed }), delivered: [...delivered, ...capacity], id,
      ...(queued && deferred.length && { deferred: deferred.map(channel => channel.id) }) };
  }

  const hooks = installWebhooks(ctx, { now, notify, allowedUrl, validCategory });

  function state(id, value) {
    const record = rows().find(({ value }) => value.id === id);
    if (!record) return false;
    record.value.status = value;
    ctx.kv.set(record.key, record.value);
    return true;
  }

  function route(method, path, handler) {
    ctx.registerRoute({ method, path, async handler(request) {
      try { return { body: await handler(request) }; }
      catch (error) {
        const message = /^(?:invalid_[a-z]+|notice_not_found|scheduler_unavailable|schedule_busy)$/.test(error.message)
          ? error.message : "notification_operation_failed";
        const status = { notice_not_found: 404, scheduler_unavailable: 503, schedule_busy: 409 }[message] ??
          (message.startsWith("invalid_") ? 422 : 500);
        return { status, body: { error: message } };
      }
    } });
  }

  ctx.onActivate(() => {
    dedup.migrate(info(), settings().cooldown);
    for (const { key, value } of rows()) {
      if (!value.deliveries.some(delivery => delivery.pending)) continue;
      value.deliveries = value.deliveries.map(item => item.pending ? {
        ...item, pending: false, ok: false, unconfirmed: true, error: "delivery_interrupted", latencyMs: 0,
      } : item);
      ctx.kv.set(key,value);
    }
  });
  // Use the stored, already redacted message. Successful destinations stay
  // excluded even after the normal cooldown expires or the process restarts.
  const retrying = new Set();
  async function retryFailed(dedupKey, groupKey) {
    if (!dedupKey || !groupKey || retrying.has(dedupKey)) return false;
    const history = info().filter(row => row.dedupKey === dedupKey && row.groupKey === groupKey &&
      row.source === "Workflows");
    const receipts = history.flatMap(row => row.deliveries);
    const sent = new Set(receipts.filter(item => item.ok).map(item => item.channelId));
    const failed = new Set(receipts.filter(item => item.ok === false && !sent.has(item.channelId)).map(item => item.channelId));
    if (!failed.size || receipts.some(item => item.pending && failed.has(item.channelId))) return false;
    retrying.add(dedupKey);
    try {
      const { title, body, level, category, url, source } = history[0];
      const result = await notify({ title, body, level, category, url, source, groupKey, dedupKey,
        channels: [...failed] }, { retry: true });
      return result.ok && result.delivered.length === failed.size;
    } finally { retrying.delete(dedupKey); }
  }
  ctx.provideService("notify", { send: notify, retryFailed });
  ctx.provideService("weixin-approvals", weixinApprovals.service);
  for (const [event, flag, title, category, level, url] of [
    ["core.run.failed", "runFailed", "Loom 运行失败", "ops", "error", "/runs"],
    ["core.approval.requested", "approvalRequested", "Loom 有待审批运行", "approval", "warn", "/approvals"],
  ]) {
    ctx.events.on(event, ({ source, payload }) => {
      if (source !== "core") return;
      const approval = event === "core.approval.requested";
      const muted = triageNotice({ title, category, level, topic: event, source: "Loom" }, settings().mutes).triage === "noise";
      const reserved = approval && !muted && weixinApprovals.prepare(payload);
      if (!settings()[flag] || /^(notification-center|channels|channel-[^.]+)\./.test(String(payload.action))) return;
      const href = !approval && /^run_[a-f0-9-]{36}$/.test(payload.run_id) ? "/runs/" + payload.run_id : url;
      const context = approval ? undefined : { runId: payload.run_id, action: payload.action,
        summary: payload.summary ?? payload.status, error: payload.error ?? null };
      return notify({ title, body: String(payload.action ?? "").slice(0, 100), category, level, topic: event,
        groupKey: String(payload.action ?? "").slice(0, 100), dedupKey: event + ":" + payload.run_id, source: "Loom", url: href, context },
      { skipWeixin: reserved });
    });
  }

  route("GET", "/inbox", ({ query }) => snapshot(query));
  route("GET", "/unread", () => {
    const unread = unreadOnly();
    const action = unread.filter(item => item.triage === "action");
    const fyi = unread.filter(item => item.triage === "fyi");
    return { count: unread.length, needsAction: action.length, critical: action.some(item => item.level === "error"),
      items: [...action, ...fyi].slice(0, 5), desktop: settings().desktop };
  });
  route("PATCH", "/inbox/:id", ({ params, body }) => {
    if (!["read","archived"].includes(body?.status)) throw new Error("invalid_status");
    if (!state(params.id, body.status)) throw new Error("notice_not_found");
    return { ok: true };
  });
  route("POST", "/read-all", ({ body }) => {
    if (body?.triage !== undefined && body.triage !== "fyi") throw new Error("invalid_status");
    const { mutes } = settings();
    for (const { key, value } of rows()) if (value.status === "unread" &&
        (!body?.triage || triageNotice(value, mutes).triage === body.triage)) {
      value.status = "read";
      ctx.kv.set(key,value);
    }
    return { ok: true };
  });
  route("POST", "/inbox/:id/mute", ({ params }) => {
    const row = info().find(item => item.id === params.id);
    if (!row) throw new Error("notice_not_found");
    setMutes(addMute(settings().mutes, { ...(row.source && { source: row.source }), category: row.category }));
    return { ok: true };
  });
  route("POST", "/mutes", ({ body }) => {
    setMutes(addMute(settings().mutes, body));
    return { ok: true };
  });
  route("DELETE", "/mutes/:id", ({ params }) => {
    setMutes(settings().mutes.filter(rule => rule.id !== params.id));
    return { ok: true };
  });
  route("GET", "/digest/schedule", schedule.status);
  route("PUT", "/digest/schedule", ({ body }) => schedule.save(body));
  route("POST", "/digest", ({ body, signal }) => {
    if (!isObject(body)) throw new Error("invalid_digest");
    return digest.send(body, signal);
  });
  // The sample action is confined to the web inbox, including when delivery rules are configured.
  route("POST", "/test", () => notify({ title: "Loom 测试通知", body: "网页收件箱与顶栏铃铛已就绪。",
    level: "info", category: "system", source: "Loom", channels: [] }));
  route("GET", "/preferences", () => ({ settings: settings(), channels: ctx.channels.list(), categories: snapshot().categories }));
  route("PUT", "/preferences", ({ body }) => {
    const updated = parseSettings(body);
    updated.mutes = settings().mutes;
    if (settings().legacyBoardMuted) updated.legacyBoardMuted = true;
    ctx.kv.set("settings", updated);
    return { ok: true };
  });

  const short = { type: "string", maxLength: 128 };
  ctx.registerAction({
    id: "send", name: "发送通知", description: "在收件箱创建通知并执行匹配的渠道规则", risk: "write", timeout_seconds: 60,
    input_schema: { type: "object", additionalProperties: false, required: ["title","body"], properties: {
      title: { type: "string", maxLength: 120 }, body: { type: "string", maxLength: 4000 }, level: { enum: levels },
      category: { type: "string", maxLength: 64 }, topic: short, source: short, groupKey: short, dedupKey: short,
      context: { type: "object" },
      url: { type: "string", maxLength: 400 }, channels: { type: "array", maxItems: 90, items: { type: "string", maxLength: 65 } },
    } }, async handler({ input }) {
      try {
        const data = await notify(input);
        return { ok: data.ok, summary: data.ok ? "notification_saved" : "notification_saved_delivery_failed", data };
      } catch { return { ok: false, summary: "invalid_message" }; }
    },
  });
  ctx.registerAction({
    id: "send_digest", name: "发送通知汇总", description: "预览或投递尚未发送的渠道汇总", risk: "write",
    supports_dry_run: true, timeout_seconds: 60,
    input_schema: { type: "object", additionalProperties: false, properties: {
      hours: { type: "integer", minimum: 1, maximum: 168, default: 24 },
      channels: { type: "array", maxItems: 90, items: { type: "string", maxLength: 65 } },
      dryRun: { type: "boolean" }, useAi: { type: "boolean" },
    } },
    async handler({ input, dry_run }, { signal } = {}) {
      try {
        const data = await digest.send({ ...input, dryRun: Boolean(dry_run || input.dryRun) }, signal);
        return { ok: data.ok, summary: data.ok ? "notification_digest" : "digest_delivery_failed", data };
      } catch { return { ok: false, summary: "invalid_digest" }; }
    },
  });
  ctx.registerAction({
    id: "list", name: "读取通知", description: "查询收件箱通知与投递结果，用 nextOffset 续查。", risk: "read", timeout_seconds: 10,
    input_schema: { type: "object", additionalProperties: false, properties: {
      status: { enum: ["unread","all","archived"] }, limit: { type: "integer", minimum: 1, maximum: 100 },
      offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    } }, handler({ input }) {
      const view = snapshot(input, 20);
      return { ok: true, summary: "notification_list", data: {
        unread: view.unread, items: view.groups.flatMap(group => group.items), nextOffset: view.nextOffset,
      } };
    },
  });
}

export function apply(ctx) { installNotificationCenter(ctx); }
