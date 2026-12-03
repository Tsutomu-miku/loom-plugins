import { fail, object, redact } from "./model.mjs";

const webhook = "notification.webhook.received";
const failure = "core.run.failed";
const fields = {
  [webhook]: ["hookId", "hookName", "category", "eventType", "title", "body", "level", "source", "url"],
  [failure]: ["run_id", "action", "status", "trigger", "summary", "error"],
  "nas.alert.triggered": ["key", "title", "body", "level", "category", "source", "url"],
  "mail.message.received": ["accountId", "title", "body", "sender", "occurredAt", "category", "source"],
};
export const topics = Object.keys(fields);
export const matchFields = Object.fromEntries(topics.map(topic => [topic, ["text", ...fields[topic]]]));

export function parseTriggers(input) {
  if (!Array.isArray(input) || input.length > 8) fail("invalid_triggers");
  return input.map(rule => {
    if (!object(rule)) fail("invalid_triggers");
    const { type, enabled = true, cooldownSeconds = 60, match } = rule;
    const topic = type === "webhook" ? webhook : rule.event;
    const target = type === "webhook" ? "hookId" : "event";
    if (!["webhook", "event"].includes(type) || !topics.includes(topic) ||
      Object.keys(rule).some(key => !["type", target, "enabled", "cooldownSeconds", "match"].includes(key)) ||
      typeof enabled !== "boolean" || !Number.isInteger(cooldownSeconds) || cooldownSeconds < 10 || cooldownSeconds > 86400 ||
      (type === "webhook" && (typeof rule.hookId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(rule.hookId))))
      fail("invalid_triggers");
    if (match !== undefined && (!object(match) ||
      Object.keys(match).some(key => !["field", "mode", "value"].includes(key)) ||
      !["text", ...fields[topic]].includes(match.field) ||
      !["contains", "equals"].includes(match.mode) ||
      typeof match.value !== "string" || !match.value.trim() || match.value.length > 160))
      fail("invalid_triggers");
    return { type, [target]: rule[target], enabled, cooldownSeconds,
      ...(match && { match: { field: match.field, mode: match.mode, value: match.value.trim() } }) };
  });
}

export function eventInputs(event, pluginId) {
  if (!topics.includes(event.type) || !object(event.payload) ||
    (event.type === failure && (event.source !== "core" ||
      event.payload.actor === "agent:plugin:" + pluginId))) return;
  return Object.fromEntries(fields[event.type].flatMap(key => {
    const value = event.payload[key];
    if (typeof value !== "string") return [];
    return [[key, redact(value).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
      .replace(/\b(?:token|password|passwd|secret|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "[redacted]")
      .slice(0, key === "body" ? 1500 : 200)]];
  }));
}

export function matching(rule, topic, inputs) {
  if (!rule.enabled || (rule.type === "webhook"
    ? topic !== webhook || rule.hookId !== inputs.hookId
    : rule.event !== topic)) return false;
  if (!rule.match) return true;
  const { field, mode, value } = rule.match;
  const candidate = field === "text"
    ? [inputs.title, inputs.body, inputs.summary, inputs.error].filter(Boolean).join("\n")
    : inputs[field];
  if (!candidate) return false;
  return mode === "equals" ? candidate === value : candidate.toLowerCase().includes(value.toLowerCase());
}
