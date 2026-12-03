import { randomUUID } from "node:crypto";
import { installWeixinApprovals } from "./weixin-approvals.mjs";
import { installWebhooks } from "./webhooks.mjs";
import { noticeContext } from "./context.mjs";

const defaults = {
  runFailed: true, approvalRequested: true, desktop: false, quietStart: "", quietEnd: "", cooldown: 60, rules: [],
};
const levels = ["info", "warn", "error"];
const entryPrefix = "notice:";
const maxItems = 500;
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
    const key = notice.groupKey && JSON.stringify([notice.category, notice.groupKey]);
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
      !Array.isArray(rule.channels) || rule.channels.length > 90 || !rule.channels.every(validChannel)) throw new Error("invalid_rules");
    return { category: rule.category, minimum: rule.minimum, channels: [...new Set(rule.channels)] };
  });
  return values;
}

export function installNotificationCenter(ctx, now = Date.now) {
  const weixinApprovals = installWeixinApprovals(ctx, now);
  const settings = () => ({ ...defaults, ...ctx.kv.get("settings") });
  const rows = () => ctx.kv.list(entryPrefix).reverse();
  const keyOf = notice => entryPrefix + notice.key;
  const info = () => rows().map(({ value }) => value);
  const unreadOnly = () => info().filter(item => item.status === "unread");
  ctx.registerSummary?.({ id: "inbox", order: 20, collect({ locale }) {
    const en = locale === "en";
    const at = now(), today = new Date(at).setHours(0, 0, 0, 0);
    const notices = info(), unread = notices.filter(item => item.status === "unread");
    return { title: en ? "Notification center" : "通知中心", route: "/p/notification-center",
      status: unread.length ? "info" : "ok", updatedAt: new Date(at).toISOString(),
      metrics: [{ label: en ? "Unread" : "未读", value: String(unread.length) },
        { label: en ? "Today" : "今日", value: String(notices.filter(notice => notice.createdAt >= today).length) }],
      items: unread.slice(0, 2).map(notice => ({ label: notice.title })),
    };
  } });
  const inflight = new Set();
  let closed = false;
  ctx.onDispose(() => { closed = true; });

  function snapshot(filter = {}) {
    const all = info();
    const view = filter.status ?? "unread";
    const matching = all.filter(item =>
      (view === "all" ? item.status !== "archived" : item.status === view) &&
      (!filter.category || item.category === filter.category) &&
      (!filter.level || item.level === filter.level));
    return { unread: all.filter(item => item.status === "unread").length,
      categories: [...new Set([...categories, ...hooks.categories(), ...all.map(item => item.category)])],
      groups: groupNotices(matching),
    };
  }

  async function notify(input, { skipWeixin = false } = {}) {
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
      category: messageCategory(input), level: input.level ?? "info", source: input.source || input.topic,
      url: input.url, groupKey: input.groupKey, dedupKey: input.dedupKey, status: "unread", createdAt, deliveries: [],
      ...(context && { context }),
    };
    const policy = settings();
    const configured = ctx.channels.list().filter(item => item.capabilities.send);
    const selected = new Set(input.channels ?? policy.rules
      .filter(rule => (rule.category === "*" || rule.category === row.category) &&
        levels.indexOf(row.level) >= levels.indexOf(rule.minimum)).flatMap(rule => rule.channels));
    if ((row.level !== "error" && quiet(policy, new Date(createdAt))) ||
        (policy.legacyBoardMuted && input.topic?.startsWith("task.") && !input.channels)) selected.clear();

    const previous = info();
    const outgoing = configured.filter(channel => selected.has(channel.id) && !(skipWeixin && channel.platform === "weixin")).filter(channel => {
      if (!row.dedupKey || !policy.cooldown) return true;
      const key = JSON.stringify([row.dedupKey, channel.id]);
      return !inflight.has(key) && !previous.some(item => item.dedupKey === row.dedupKey &&
        item.createdAt > createdAt - policy.cooldown * 1000 &&
        item.deliveries.some(delivery => delivery.channelId === channel.id && (delivery.ok || delivery.pending)));
    });
    row.deliveries = outgoing.map(channel => ({ channelId: channel.id, type: channel.platform, name: channel.name, pending: true }));
    ctx.kv.set(keyOf(row), row);
    for (const { key } of rows().slice(maxItems)) ctx.kv.delete(key);

    const delivered = await Promise.all(outgoing.map(async channel => {
      const lock = row.dedupKey && JSON.stringify([row.dedupKey, channel.id]);
      if (lock && policy.cooldown) inflight.add(lock);
      let result;
      try {
        result = await ctx.channels.send(channel.id, { title: row.title, text: row.body, url: row.url });
      } catch {
        result = { ok: false, error: "channel_send_failed", latencyMs: 0 };
      } finally { if (lock) inflight.delete(lock); }
      const receipt = { channelId: channel.id, type: channel.platform, name: channel.name, ...result };
      if (!closed) {
        const current = ctx.kv.get(keyOf(row));
        if (current) {
          current.deliveries = current.deliveries.map(item => item.channelId === channel.id ? receipt : item);
          ctx.kv.set(keyOf(row), current);
        }
      }
      return receipt;
    }));
    return { ok: delivered.every(item => item.ok), delivered, id };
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
        const message = /^(?:invalid_[a-z]+|notice_not_found)$/.test(error.message) ? error.message : "notification_operation_failed";
        return { status: message === "notice_not_found" ? 404 : message.startsWith("invalid_") ? 422 : 500, body: { error: message } };
      }
    } });
  }

  ctx.onActivate(() => {
    for (const { key, value } of rows()) {
      if (!value.deliveries.some(delivery => delivery.pending)) continue;
      value.deliveries = value.deliveries.map(item => item.pending ? {
        ...item, pending: false, ok: false, error: "delivery_interrupted", latencyMs: 0,
      } : item);
      ctx.kv.set(key,value);
    }
  });
  ctx.provideService("notify", { send: notify });
  ctx.provideService("weixin-approvals", weixinApprovals.service);
  for (const [event, flag, title, category, level, url] of [
    ["core.run.failed", "runFailed", "Loom 运行失败", "ops", "error", "/runs"],
    ["core.approval.requested", "approvalRequested", "Loom 有待审批运行", "approval", "warn", "/approvals"],
  ]) {
    ctx.events.on(event, ({ source, payload }) => {
      if (source !== "core") return;
      const approval = event === "core.approval.requested";
      const reserved = approval && weixinApprovals.prepare(payload);
      if (!settings()[flag] || /^(notification-center|channels|channel-[^.]+)\./.test(String(payload.action))) return;
      const href = !approval && /^run_[a-f0-9-]{36}$/.test(payload.run_id) ? "/runs/" + payload.run_id : url;
      const context = approval ? undefined : { runId: payload.run_id, action: payload.action,
        summary: payload.summary ?? payload.status, error: payload.error ?? null };
      return notify({ title, body: String(payload.action ?? "").slice(0, 100), category, level, topic: event,
        groupKey: String(payload.action ?? "").slice(0, 100), dedupKey: payload.run_id, source: "Loom", url: href, context },
      { skipWeixin: reserved });
    });
  }

  route("GET", "/inbox", ({ query }) => snapshot(query));
  route("GET", "/unread", () => {
    const unread = unreadOnly();
    return { count: unread.length, items: unread.slice(0, 5), desktop: settings().desktop };
  });
  route("PATCH", "/inbox/:id", ({ params, body }) => {
    if (!["read","archived"].includes(body?.status)) throw new Error("invalid_status");
    if (!state(params.id, body.status)) throw new Error("notice_not_found");
    return { ok: true };
  });
  route("POST", "/read-all", () => {
    for (const { key, value } of rows()) if (value.status === "unread") {
      value.status = "read";
      ctx.kv.set(key,value);
    }
    return { ok: true };
  });
  // The sample action is confined to the web inbox, including when delivery rules are configured.
  route("POST", "/test", () => notify({ title: "Loom 测试通知", body: "网页收件箱与顶栏铃铛已就绪。",
    level: "info", category: "system", source: "Loom", channels: [] }));
  route("GET", "/preferences", () => ({ settings: settings(), channels: ctx.channels.list(), categories: snapshot().categories }));
  route("PUT", "/preferences", ({ body }) => {
    const updated = parseSettings(body);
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
    id: "list", name: "读取通知", description: "查询收件箱通知与投递结果", risk: "read", timeout_seconds: 10,
    input_schema: { type: "object", additionalProperties: false, properties: {
      status: { enum: ["unread","all","archived"] }, limit: { type: "integer", minimum: 1, maximum: 100 },
    } }, handler({ input }) {
      const view = snapshot(input);
      return { ok: true, summary: "notification_list", data: {
        unread: view.unread, items: view.groups.flatMap(group => group.items).slice(0,input.limit ?? 20),
      } };
    },
  });
}

export function apply(ctx) { installNotificationCenter(ctx); }
