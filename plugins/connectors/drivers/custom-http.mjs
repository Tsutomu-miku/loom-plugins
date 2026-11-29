import { metric } from "./common.mjs";

export const apiCatalog = record => [
  { id: "health", name: "健康检查", en: "Health check", path: record.config.healthPath || "/" },
];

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
  return {
    check, request, async summary(signal) {
      const { latencyMs } = await check(signal);
      return { status: "ok", metrics: [metric("连通延迟", "Latency", latencyMs + " ms"), metric("声明式端点", "Configured endpoints", endpoints.length)] };
    },
  };
}
