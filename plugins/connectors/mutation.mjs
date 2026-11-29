import { ConnectorError, sensitiveKey } from "./client.mjs";
import { assertion, object } from "./drivers/common.mjs";
import { bounded, collection, queryPath, safeQuery } from "./query.mjs";

const limitBytes = 128 * 1024;
const maxResultBytes = 64 * 1024;
const maxResponseBytes = 512 * 1024;
const reservedKey = /^(?:_method|x[-_]http[-_]method(?:[-_]override)?|__proto__|constructor|prototype|cmd|command|shell|exec|script)$/i;
const destructiveFlag = /^(?:delete|remove|wipe|purge|destroy|overwrite|reorganize)/i;
const isJsonScalar = value => ["boolean", "string"].includes(typeof value) || Number.isFinite(value);
const isOff = value => [false, 0, null, "", "0", "false", "off", "no"].includes(
  typeof value === "string" ? value.trim().toLowerCase() : value,
);
const allowedKey = key => key.length > 0 && !/[\u0000-\u001f\u007f]/.test(key) && !sensitiveKey.test(key) && !reservedKey.test(key);

// The action schema rejects credential-shaped names before Loom records its audit.
const insensitive = pattern => pattern.source.replace(/[a-z]/gi, letter =>
  "[" + letter.toLowerCase() + letter.toUpperCase() + "]");
const safeProperty = { pattern: "^(?!.*(?:" + insensitive(sensitiveKey) + "))(?!"
  + insensitive(reservedKey).slice(1, -1) + "$)[^\\u0000-\\u001f\\u007f]+$" };
const scalarSchema = { anyOf: ["string", "number", "boolean"].map(type => ({ type })) };
const structured = [
  { type: "object", propertyNames: safeProperty, additionalProperties: { $ref: "#/$defs/mutationValue" } },
  { type: "array", items: { $ref: "#/$defs/mutationValue" } },
];

export const mutateSchema = {
  type: "object", additionalProperties: false,
  $defs: { mutationValue: { anyOf: [...structured, ...scalarSchema.anyOf, { type: "null" }] } },
  properties: {
    connectorId: { type: "string", format: "uuid" },
    method: { type: "string", enum: ["POST", "PUT"] },
    path: { type: "string", minLength: 1, maxLength: 500 },
    query: { type: "object", propertyNames: safeProperty, maxProperties: 24, additionalProperties: scalarSchema },
    body: { description: "JSON 对象或数组，与 form 互斥。", anyOf: structured },
    form: { type: "object", propertyNames: safeProperty, maxProperties: 32, additionalProperties: scalarSchema,
      description: "URL 编码表单，用于 qBittorrent 等 API，与 body 互斥。" },
  },
  required: ["connectorId", "method", "path"],
};

function validatePayload(value, depth = 0) {
  assertion(depth <= 24, "invalid_mutate_payload");
  if (Array.isArray(value)) {
    for (const item of value) validatePayload(item, depth + 1);
  } else if (object(value)) {
    for (const [key, item] of Object.entries(value)) {
      assertion(allowedKey(key) && (!destructiveFlag.test(key) || isOff(item)), "invalid_mutate_payload");
      validatePayload(item, depth + 1);
    }
  } else assertion(value === null || isJsonScalar(value), "invalid_mutate_payload");
}

export async function runMutate(entry, input, signal, scrub) {
  assertion(object(input) && Object.keys(input).every(key =>
    ["connectorId", "method", "path", "query", "body", "form"].includes(key)), "invalid_mutate_payload");
  const { method, path, body, form } = input;
  assertion(input.connectorId === undefined || input.connectorId === entry.record.id, "invalid_mutate_payload");
  assertion(method === "POST" || method === "PUT", "invalid_method");
  queryPath(path, entry.record.driver, true, new URL(entry.record.baseUrl).pathname);
  const params = safeQuery(input.query);
  if (params) validatePayload(params);
  assertion(body === undefined || form === undefined, "invalid_mutate_payload");
  if (body !== undefined) {
    assertion(object(body) || Array.isArray(body), "invalid_mutate_payload");
    validatePayload(body);
    if (Buffer.byteLength(JSON.stringify(body)) > limitBytes) throw new ConnectorError("request_too_large");
  }
  if (form !== undefined) {
    assertion(object(form) && Object.keys(form).length <= 32 &&
      Object.entries(form).every(([key, value]) => /^[a-z0-9_.-]{1,64}$/i.test(key) && isJsonScalar(value)), "invalid_mutate_payload");
    validatePayload(form);
    if (Buffer.byteLength(new URLSearchParams(form).toString()) > limitBytes) throw new ConnectorError("request_too_large");
  }
  const reply = await entry.driver.request(path, { method, query: params, json: body, form, signal,
    timeoutMs: 60000, responseLimit: maxResponseBytes, captureErrors: true });
  const data = scrub(reply.body);
  const completed = /^\/api\/v1\/plugin\/piagentbridge\/transfer_retry\/?$/i.test(path)
    ? data?.data?.completed : undefined;
  const ok = reply.status >= 200 && reply.status < 300 && data?.success !== false && completed !== false;
  const result = { ok, status: reply.status, latencyMs: reply.latencyMs, data, truncated: false };
  const source = collection(data);
  const output = bounded(result, source, source?.rows ?? [], maxResultBytes);
  if (output.data === null && data !== null && object(data)) {
    const diagnostics = Object.fromEntries(Object.entries(data).filter(([key, value]) =>
      ["success", "message", "errmsg", "plan_hash", "planHash", "detail"].includes(key) &&
      Buffer.byteLength(JSON.stringify(value) ?? "") <= 4096));
    return { ...output, data: Object.keys(diagnostics).length ? diagnostics : null };
  }
  return output;
}
