import { ConnectorError, sensitiveKey } from "../client.mjs";
import { assertion, metric, object } from "./common.mjs";

export function customHttp(record, client, remember) {
  const { authentication, username, headerName, healthPath, endpoints } = record.config;
  const { token, password } = record.secrets;
  const basic = authentication === "basic" ? Buffer.from(username + ":" + password).toString("base64") : "";
  if (basic) remember(basic);
  const headers = authentication === "bearer" ? { authorization: "Bearer " + token } :
    authentication === "header" ? { [headerName]: token } : authentication === "basic" ? { authorization: "Basic " + basic } : {};
  const request = (path, options) => client.request(path, { ...options, headers });
  const check = async signal => {
    const response = await request(healthPath || "/", { signal });
    return { latencyMs: response.latencyMs };
  };
  const invoke = risk => async ({ endpointId, query, body }, signal) => {
    const endpoint = endpoints.find(row => row.id === endpointId);
    if (!endpoint || endpoint.risk !== risk) throw new ConnectorError("endpoint_not_allowed");
    if (query !== undefined) assertion(object(query) && Object.entries(query).length <= 24 &&
      Object.entries(query).every(([key, value]) => /^[A-Za-z0-9_.-]{1,60}$/.test(key) &&
        !sensitiveKey.test(key) && !/^(?:_?method|_?action)$/i.test(key) &&
        ["string", "boolean", "number"].includes(typeof value) && String(value).length <= 600));
    const response = await request(endpoint.path, { method: endpoint.method, query, json: body, signal });
    return { endpointId, status: response.status, body: response.body, limitOutput: true };
  };
  return {
    check, async summary(signal) {
      const { latencyMs } = await check(signal);
      return { status: "ok", metrics: [metric("连通延迟", "Latency", latencyMs + " ms"), metric("声明式端点", "Configured endpoints", endpoints.length)] };
    },
    actions: { http_read: invoke("read"), http_write: invoke("write") },
  };
}
