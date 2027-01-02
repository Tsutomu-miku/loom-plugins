import type { Json } from "@loom/plugin-ui";
import type { Translate } from "../../../packages/plugin-ui/workbench";
export type Rule = {
  type: string;
  event?: string;
  hookId?: string;
  cooldownSeconds: number;
  enabled: boolean;
  match?: { value: string; field: string; mode: string };
};
export type Action = { fqn: string; nodeId: string; nodeName?: string; name: string; risk: string };
export type Schema = {
  type?: string;
  additionalProperties?: boolean;
  properties?: Record<
    string,
    { type?: string; enum?: unknown[]; title?: string; description?: string; default?: unknown }
  >;
  required?: string[];
};
export type Contract = { description?: string; schema: Schema; examples?: { input: Json }[] };
export type Schedule = { name: string; id: string; cron: string; timezone: string; enabled: boolean };
export type Timing = {
  startedAt?: number;
  finishedAt?: number;
  status?: string;
  error?: string;
  reason?: string;
};
export type Step = Timing & {
  id: string;
  label?: string;
  labelEn?: string;
  type: "action" | "condition" | "notify";
  fqn?: string;
  nodeId?: string;
  input?: Json;
  timeoutSeconds?: number;
  op?: string;
  left?: unknown;
  right?: unknown;
  onFalse?: string;
  onError?: string;
  title?: string;
  notifyTitle?: string;
  level?: string;
  category?: string;
  body?: string;
  risk?: string;
  data?: Json;
  dataTruncated?: boolean;
  childRunId?: string;
  summary?: string;
};
export type Draft = {
  name: string;
  description: string;
  enabled: boolean;
  inputsSchema: Schema;
  steps: Step[];
  triggers: Rule[];
};
export type Flow = Draft & {
  id: string;
  revision: string;
  schedules: Schedule[];
  schedulerAvailable: boolean;
};
export type Run = Timing & {
  id: string;
  workflowId: string;
  steps: Step[];
  status: string;
  dryRun?: boolean;
  trigger: string;
  failures?: { id: string; label: string; error: string; retryable: boolean; resentAt?: number }[];
};
export type Summary = Omit<Flow, "steps" | "inputsSchema"> & {
  stepCount: number;
  stepPreviews: Step[];
  lastRun?: Run;
};
export const blank: Draft = {
  name: "",
  description: "",
  enabled: false,
  inputsSchema: { type: "object", additionalProperties: false },
  steps: [],
  triggers: [],
};
export function editable(flow: Draft): Draft {
  return Object.fromEntries(
    Object.entries(blank).map(([key, v]) => [key, flow[key as keyof Draft] ?? v]),
  ) as Draft;
}
export const active = new Set(["running", "pending_approval", "submitting"]);
export const unary = new Set(["exists", "truthy", "falsy"]);
export const defaults = {
  action: { fqn: "", nodeId: "local", input: {}, timeoutSeconds: 90 },
  condition: { op: "exists", left: "", onFalse: "stop_ok" },
  notify: { title: "", body: "", level: "info", category: "ops" },
};
export const json = (v: unknown) => JSON.stringify(v, null, 2) ?? "";
export function readJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("invalid_json");
  }
}
export const elapsed = ({ startedAt, finishedAt }: Timing) =>
  startedAt != null && finishedAt != null ? ((finishedAt - startedAt) / 1000).toFixed(1) + " s" : "—";
export const stamp = (value?: number) =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(value) : "—";
export const pick = (s: Step, actions: Action[]) =>
  actions.find((a) => a.fqn === s.fqn && a.nodeId === (s.nodeId ?? "local")) ??
  actions.find((a) => a.fqn === s.fqn);
export const nameOf = (s: Step, actions: Action[], t: Translate) =>
  s.label ||
  (s.type === "action"
    ? pick(s, actions)?.name.split(" · ").at(-1) || s.fqn
    : s.type === "notify"
      ? s.notifyTitle || s.title
      : "") ||
  t(s.fqn ? s.id : s.type);
export const triggers = (d: Pick<Draft, "triggers">, t: Translate, schedules?: Schedule[]) =>
  [
    ...new Set([
      ...(schedules?.length ? [t("scheduleTitle")] : []),
      ...(d.triggers ?? [])
        .filter((r) => r.enabled !== false)
        .map((r) => t(r.type === "webhook" ? "webhook" : (r.event ?? "event"))),
    ]),
  ].join(" · ");
const STEP_PATH = /^[a-z][a-z0-9_-]*$/i;
const reserved = new Set(["__proto__", "prototype", "constructor"]);
const commonOutputs: Record<string, string[]> = {
  "nas-dashboard.overview": ["metrics.cpu.pct", "metrics.memory.pct", "metrics.volumes.0.pct"],
  "reverse-proxy.cloud_traffic": ["usedBytes", "quotaBytes"],
  "docker-manager.check_updates": ["items.status"],
  "connectors.list": ["connectors.name", "connectors.lastCheck.ok"],
};

export function operandText(value: unknown) {
  if (typeof value !== "string") return json(value);
  if (!value || value.trim() !== value) return json(value);
  try {
    JSON.parse(value);
    return json(value);
  } catch {
    return value;
  }
}
export function parseOperand(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function paths(data: unknown, prefix = "", depth = 0): string[] {
  if (!data || typeof data !== "object" || depth >= 3) return prefix ? [prefix] : [];
  if (Array.isArray(data))
    return data.length ? [prefix, ...paths(data[0], prefix ? prefix + ".0" : "0", depth + 1)] : [prefix];
  return Object.entries(data)
    .slice(0, 12)
    .flatMap(([key, value]) =>
      STEP_PATH.test(key) && !reserved.has(key)
        ? paths(value, prefix ? prefix + "." + key : key, depth + 1)
        : [],
    );
}
export function variablePaths(steps: Step[], index: number, schema: Schema, recent?: Run) {
  const result: { path: string; step?: Step }[] = Object.keys(schema?.properties ?? {})
    .filter((key) => STEP_PATH.test(key) && !reserved.has(key))
    .map((key) => ({ path: "inputs." + key }));
  for (const step of steps.slice(0, index)) {
    if (!STEP_PATH.test(step.id) || reserved.has(step.id)) continue;
    const data = recent?.steps.find((item) => item.id === step.id)?.data;
    const prefix = "steps." + step.id + ".data";
    const defaults =
      step.type === "condition"
        ? ["matched"]
        : step.fqn && Object.hasOwn(commonOutputs, step.fqn)
          ? commonOutputs[step.fqn]
          : [];
    const keys = data === undefined ? defaults : [...new Set([...paths(data), ...defaults])].slice(0, 8);
    result.push({ path: prefix, step });
    for (const key of new Set(keys.filter(Boolean))) result.push({ path: prefix + "." + key, step });
  }
  return result;
}

export function replaySteps(run: Run, definition: Step[]) {
  return run.steps.map((step, index) => {
    const current = definition.find((row) => row.id === step.id && row.type === step.type);
    const next = run.steps[index + 1];
    const inferred =
      next?.reason === "stop_ok" ? "stop_ok" : next?.reason === "condition" ? "skip_next" : undefined;
    return {
      ...step,
      ...(step.type === "condition" && { onFalse: step.onFalse ?? inferred ?? current?.onFalse }),
      ...(step.type === "notify" && { notifyTitle: step.notifyTitle ?? current?.title }),
    };
  });
}

export function setSchemaValue(
  input: Json,
  schema: Schema,
  field: string,
  kind: string,
  value: boolean | string,
) {
  const next = { ...input };
  const numeric = kind === "number" || kind === "integer";
  if ((numeric || kind === "enum") && value === "") {
    delete next[field];
    return next;
  }
  const parsed = numeric
    ? Number(value)
    : kind === "enum"
      ? schema.properties?.[field].enum?.[Number(value)]
      : value;
  Object.defineProperty(next, field, { value: parsed, writable: true, enumerable: true, configurable: true });
  return next;
}
