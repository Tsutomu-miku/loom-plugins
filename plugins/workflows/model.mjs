import { isDeepStrictEqual } from "node:util";

export class WorkflowError extends Error {
  constructor(code, status = 422) { super(code); this.status = status; }
}

export const fail = (code, status) => { throw new WorkflowError(code, status); };
export const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const unsafe = new Set(["__proto__", "constructor", "prototype"]);
const risks = new Set(["read", "write", "confirm"]);
const stepId = /^[a-z][a-z0-9_-]{0,39}$/;
const actionId = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_.-]*$/;
const operators = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists", "truthy", "falsy"]);
const unary = new Set(["exists", "truthy", "falsy"]);
const pipes = new Set(["gb", "pct", "len", "join", "default"]);
const token = /\{\{\s*([^{}]+?)\s*\}\}/g;
const exact = /^\{\{\s*([^{}]+?)\s*\}\}$/;
const bytes = value => Buffer.byteLength(JSON.stringify(value) ?? "");
const secret = /^(?:authorization|cookie|set-cookie|token|.*(?:Token|_token|-token)|password|passwd|secret|.*(?:Secret|_secret|-secret)|api[_-]?key|credential[s]?|private[_-]?key)$/i;
const limits = { json: 64 * 1024, input: 16 * 1024, steps: 24, output: 32 * 1024 };
const trim = (value, limit) => typeof value === "string" && value.length <= limit ? value.trim() : "";
const keys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key));

export function redact(value, depth = 0) {
  if (depth > 12) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 160).map(item => redact(item, depth + 1));
  if (object(value)) return Object.fromEntries(Object.entries(value).slice(0, 100)
    .filter(([key]) => !unsafe.has(key)).map(([key, item]) => [key, secret.test(key) ? "[redacted]" : redact(item, depth + 1)]));
  if (typeof value === "string") return value
    .replace(/\b(?:Bearer|Basic)\s+[a-z0-9+/_=.-]+/gi, "[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/([?&](?:token|api[_-]?key|password|secret)=)[^&#\s]*/gi, "$1[redacted]")
    .replace(/\b(?:gh[pousr]_|sk-|loom_mcp_)[a-z0-9_-]{15,}/gi, "[redacted]").slice(0, 4000);
  return value;
}

export function outputData(value) {
  const data = redact(value);
  return bytes(data) <= limits.output ? data : { truncated: true };
}

function walk(value, visit, level = 0) {
  if (level > 20) fail("invalid_json");
  if (typeof value === "string") return visit(value);
  if (Array.isArray(value)) return value.map(item => walk(item, visit, level + 1));
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (unsafe.has(key)) fail("unsafe_path");
    return [key, walk(item, visit, level + 1)];
  }));
  if (value === null || typeof value === "boolean" || Number.isFinite(value)) return value;
  fail("invalid_json");
}

function expression(source, before) {
  const [ref, ...formatters] = source.split("|").map(part => part.trim());
  const path = ref.split(".");
  const root = path[0];
  if (path.slice(1).some(part => unsafe.has(part))) fail("unsafe_path");
  if (path.length > 14 || path.slice(1).some(part => !/^[a-zA-Z0-9_-]+$/.test(part)) ||
    !(root === "inputs" && path.length >= 2 ||
      root === "steps" && path.length >= 4 && path[2] === "data" && (!before || before.has(path[1]))))
    fail("invalid_template");
  return { path, formatters: formatters.map(raw => {
    const i = raw.indexOf(":");
    const name = i < 0 ? raw : raw.slice(0, i).trim();
    const arg = i < 0 ? undefined : raw.slice(i + 1).trim();
    if (!pipes.has(name) || arg?.length > 128 || (arg !== undefined && !["join", "default"].includes(name)))
      fail("invalid_template");
    return { name, arg };
  }) };
}

function lookup(value, parts) {
  if (!parts.length) return value;
  if (Array.isArray(value) && !/^\d+$/.test(parts[0]))
    return value.flatMap(item => {
      const field = lookup(item, parts);
      return field === undefined ? [] : [field];
    });
  if (value === null || typeof value !== "object" || !Object.hasOwn(value, parts[0])) return undefined;
  return lookup(value[parts[0]], parts.slice(1));
}

function evaluate(source, scope) {
  const { path, formatters } = expression(source);
  return formatters.reduce((value, { name, arg }) => {
    if (name === "default") return value === undefined || value === null || value === "" ? (arg ?? "—") : value;
    if (value === undefined || value === null) return value;
    if (name === "len") return typeof value === "string" || Array.isArray(value) ? value.length : object(value) ? Object.keys(value).length : undefined;
    if (name === "join") return Array.isArray(value) && value.every(item => item === null || typeof item !== "object") ? value.join(arg ?? ", ") : undefined;
    if (!Number.isFinite(value)) return undefined;
    return name === "gb" ? (value / 1e9).toFixed(2) + " GB" : value.toFixed(1) + "%";
  }, lookup(scope, path));
}

function templateFields(value, before) {
  walk(value, text => {
    const rest = text.replace(token, (_, source) => { expression(source, before); return ""; });
    if (rest.includes("{{") || rest.includes("}}")) fail("invalid_template");
    return text;
  });
  return value;
}

export function interpolate(value, scope, { allowMissing = false } = {}) {
  return walk(value, text => {
    const match = exact.exec(text);
    if (match) {
      const result = evaluate(match[1], scope);
      if (result === undefined && !allowMissing) fail("missing_template_value");
      return result;
    }
    return text.replace(token, (_, source) => {
      const result = evaluate(source, scope);
      if (result === undefined) fail("missing_template_value");
      return typeof result === "object" && result !== null ? JSON.stringify(result) : String(result ?? "");
    });
  });
}

export function compare(op, left, right) {
  switch (op) {
    case "eq": return isDeepStrictEqual(left, right);
    case "neq": return !isDeepStrictEqual(left, right);
    case "gt": case "gte": case "lt": case "lte":
      if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
      if (op === "gt") return left > right;
      if (op === "gte") return left >= right;
      if (op === "lt") return left < right;
      return left <= right;
    case "contains": return typeof left === "string" && typeof right === "string" ? left.includes(right) :
      Array.isArray(left) && left.some(value => isDeepStrictEqual(value, right));
    case "exists": return left !== undefined;
    case "truthy": return Boolean(left);
    case "falsy": return !left;
    default: fail("invalid_condition");
  }
}

const schemaFields = ["type", "description", "properties", "required", "additionalProperties", "items",
  "enum", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "default"];
const schemaTypes = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
function validSchema(schema, depth = 0) {
  if (depth > 10 || !object(schema) || !keys(schema, schemaFields) ||
    (schema.type !== undefined && !schemaTypes.has(schema.type))) fail("invalid_inputs_schema");
  if (schema.description !== undefined && typeof schema.description !== "string") fail("invalid_inputs_schema");
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length)) fail("invalid_inputs_schema");
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") fail("invalid_inputs_schema");
  if (schema.properties !== undefined && !object(schema.properties)) fail("invalid_inputs_schema");
  if (schema.required !== undefined && (!Array.isArray(schema.required) ||
    schema.required.some(name => typeof name !== "string" || !Object.hasOwn(schema.properties ?? {}, name))))
    fail("invalid_inputs_schema");
  for (const name of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (schema[name] !== undefined && (!Number.isInteger(schema[name]) || schema[name] < 0)) fail("invalid_inputs_schema");
  }
  for (const name of ["minimum", "maximum"]) {
    if (schema[name] !== undefined && !Number.isFinite(schema[name])) fail("invalid_inputs_schema");
  }
  for (const part of Object.values(schema.properties ?? {})) validSchema(part, depth + 1);
  if (schema.items !== undefined) validSchema(schema.items, depth + 1);
  if (schema.default !== undefined) checkInputs(schema, schema.default);
}

function checkInputs(schema, input) {
  const type = input === null ? "null" : Array.isArray(input) ? "array" : typeof input;
  if (schema.type && schema.type !== type && !(schema.type === "integer" && Number.isInteger(input)))
    fail("invalid_workflow_inputs");
  if (schema.enum && !schema.enum.some(value => isDeepStrictEqual(value, input))) fail("invalid_workflow_inputs");
  if (object(input)) {
    for (const required of schema.required ?? []) if (!Object.hasOwn(input, required)) fail("invalid_workflow_inputs");
    for (const [key, value] of Object.entries(input)) {
      const property = Object.hasOwn(schema.properties ?? {}, key) && schema.properties[key];
      if (property) checkInputs(property, value);
      else if (schema.additionalProperties === false) fail("invalid_workflow_inputs");
    }
  } else if (Array.isArray(input)) {
    if (input.length < schema.minItems || input.length > schema.maxItems) fail("invalid_workflow_inputs");
    if (schema.items) for (const item of input) checkInputs(schema.items, item);
  } else if (typeof input === "string") {
    if (input.length < schema.minLength || input.length > schema.maxLength) fail("invalid_workflow_inputs");
  } else if (typeof input === "number" && (input < schema.minimum || input > schema.maximum)) fail("invalid_workflow_inputs");
}

export function inputsFor(schema, input = {}) {
  if (!object(input) || bytes(input) > limits.input) fail("invalid_workflow_inputs");
  const clean = walk(input, value => value);
  for (const [key, property] of Object.entries(schema.properties ?? {}))
    if (!Object.hasOwn(clean, key) && property.default !== undefined) clean[key] = structuredClone(property.default);
  checkInputs(schema, clean);
  return clean;
}

export function contract(ctx, step) {
  if (step.fqn.startsWith("workflows.")) fail("recursive_workflow");
  let target;
  try { target = ctx.actions.describe(step.fqn, step.nodeId); } catch { fail("action_unavailable"); }
  if (target.status !== "loaded" || !risks.has(target.risk)) fail("action_unavailable");
  return target;
}

export function definition(ctx, body) {
  if (!object(body) || bytes(body) > limits.json || !keys(body, ["name", "description", "enabled", "inputsSchema", "steps", "triggers"]))
    fail("invalid_workflow");
  const name = trim(body.name, 100), description = trim(body.description ?? "", 1000);
  if (!name || (body.description !== undefined && typeof body.description !== "string") ||
    body.description?.length > 1000 || typeof body.enabled !== "boolean" ||
    !Array.isArray(body.steps) || !body.steps.length || body.steps.length > limits.steps) fail("invalid_workflow");
  const inputsSchema = walk(body.inputsSchema ?? { type: "object", additionalProperties: false }, value => value);
  validSchema(inputsSchema);
  if (inputsSchema.type !== "object") fail("invalid_inputs_schema");
  const before = new Set();
  const steps = body.steps.map(step => {
    if (!object(step) || typeof step.id !== "string" || !stepId.test(step.id) || before.has(step.id) || unsafe.has(step.id))
      fail("invalid_step");
    const { id, type, onError = "stop" } = step;
    const label = typeof step.label === "string" ? step.label.trim() : "";
    if (!["stop", "continue"].includes(onError) ||
      (step.label !== undefined && typeof step.label !== "string") || label.length > 80) fail("invalid_step");
    const base = { id, type, onError, ...(label && { label }) };
    let clean;
    if (type === "action") {
      const { fqn, nodeId = "local", timeoutSeconds = 90, input = {} } = step;
      if (!keys(step, ["id", "type", "label", "onError", "fqn", "nodeId", "timeoutSeconds", "input"]) ||
        typeof fqn !== "string" || fqn.length > 128 || !actionId.test(fqn) ||
        typeof nodeId !== "string" || !/^[a-z][a-z0-9-]{1,48}$/.test(nodeId) ||
        !Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 3600 || !object(input)) fail("invalid_action");
      templateFields(input, before);
      const risk = contract(ctx, { fqn, nodeId }).risk;
      if (!/\{\{/.test(JSON.stringify(input))) {
        try { ctx.actions.validate(fqn, input, nodeId); } catch { fail("invalid_action_input"); }
      }
      clean = { ...base, fqn, nodeId, timeoutSeconds, input, risk };
    } else if (type === "condition") {
      const { op, left, right, onFalse = "stop_ok" } = step;
      if (!keys(step, ["id", "type", "label", "onError", "op", "left", "right", "onFalse"]) ||
        !operators.has(op) || left === undefined || !unary.has(op) && right === undefined ||
        !["stop_ok", "skip_next"].includes(onFalse)) fail("invalid_condition");
      clean = { ...base, op, left: templateFields(left, before),
        ...(right !== undefined && { right: templateFields(right, before) }), onFalse };
    } else if (type === "notify") {
      if (!keys(step, ["id", "type", "label", "onError", "title", "body", "level", "category"]) ||
        !trim(step.title, 500) || typeof step.body !== "string" || step.body.length > 8000 ||
        typeof (step.level ?? "") !== "string" || typeof (step.category ?? "") !== "string")
        fail("invalid_notification");
      const message = templateFields({ title: step.title, body: step.body, level: step.level ?? "info", category: step.category ?? "ops" }, before);
      clean = { ...base, ...message };
    } else fail("invalid_step");
    before.add(id);
    return clean;
  });
  return { name, description, enabled: body.enabled, inputsSchema, steps };
}

export function stepPreview({ id, type, label, fqn, risk, onFalse, title }) {
  return { id, type, ...(label && { label: redact(label) }), ...(fqn && { fqn }),
    ...(risk && { risk }), ...(onFalse && { onFalse }), ...(title && { notifyTitle: redact(title).slice(0, 120) }) };
}

export function risksFor(ctx, workflow) {
  return workflow.steps.flatMap(step => {
    if (step.type === "notify") return [{ id: step.id, action: "notify", risk: "write" }];
    if (step.type !== "action") return [];
    const risk = contract(ctx, step).risk;
    if (risk !== step.risk) fail("action_changed", 409);
    return risk === "read" ? [] : [{ id: step.id, action: step.fqn, risk }];
  });
}
