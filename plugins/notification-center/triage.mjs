import { randomUUID } from "node:crypto";

export const muteLimit = 50;
const fields = { source: 128, category: 64, titleContains: 120 };
const normalize = value => value?.trim().toLowerCase() ?? "";

export function muteRule(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_mute");
  const rule = {};
  for (const [field, max] of Object.entries(fields)) {
    if (!Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new Error("invalid_mute");
    if (value.trim()) rule[field] = value.trim();
  }
  if (!Object.keys(rule).length) throw new Error("invalid_mute");
  return rule;
}

export function addMute(mutes, input) {
  const rule = muteRule(input);
  if (mutes.some(item => Object.keys(fields).every(field => normalize(item[field]) === normalize(rule[field])))) return mutes;
  if (mutes.length >= muteLimit) throw new Error("invalid_mute");
  return [...mutes, { id: randomUUID(), ...rule }];
}

export function triageNotice(row, mutes = []) {
  const muteIds = mutes.filter(rule =>
    (!rule.source || normalize(rule.source) === normalize(row.source)) &&
    (!rule.category || normalize(rule.category) === normalize(row.category)) &&
    (!rule.titleContains || normalize(row.title).includes(normalize(rule.titleContains)))).map(rule => rule.id);
  if (muteIds.length || row.triage === "noise") return { triage: "noise", muteIds };
  if (row.triage === "action" || row.triage === "fyi") return { triage: row.triage, muteIds };
  return { triage: row.level === "error" || row.level === "warn" || row.category === "approval" ||
    (row.topic ?? row.source) === "core.run.failed" ? "action" : "fyi", muteIds };
}
