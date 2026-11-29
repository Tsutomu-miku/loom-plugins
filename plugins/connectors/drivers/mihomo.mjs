import { checkPublicTarget, pathPart } from "../client.mjs";
import { assertion, list, metric, number, object, optional, string } from "./common.mjs";

const defaultTest = "https://www.gstatic.com/generate_204";
const groupTypes = new Set(["Selector", "URLTest", "Fallback", "LoadBalance", "Relay"]);

export const apiCatalog = [
  { id: "proxies", name: "代理组", en: "Proxy groups", path: "/proxies" },
  { id: "connections", name: "活跃连接", en: "Active connections", path: "/connections" },
  { id: "rules", name: "路由规则", en: "Routing rules", path: "/rules" },
  { id: "providers", name: "代理提供方", en: "Proxy providers", path: "/providers/proxies" },
  { id: "configs", name: "运行配置", en: "Runtime config", path: "/configs" },
  { id: "version", name: "版本", en: "Version", path: "/version" },
];
export function mihomo(record, client) {
  const token = record.secrets.secret;
  const request = (path, options = {}) => client.request(path, { ...options,
    headers: token ? { authorization: "Bearer " + token } : {} });
  const check = async signal => {
    const reply = await request("/version", { signal });
    assertion(typeof reply.body?.version === "string", "unexpected_response");
    return { version: string(reply.body.version), latencyMs: reply.latencyMs };
  };
  async function proxies(signal) {
    const { body } = await request("/proxies", { signal });
    assertion(object(body?.proxies), "unexpected_response");
    return body.proxies;
  }
  const groups = data => Object.entries(data).filter(([, row]) => groupTypes.has(row?.type) && Array.isArray(row.all));
  const delay = row => number(list(row?.history).at(-1)?.delay);
  function chosen(data) {
    const selected = groups(data);
    return selected.find(([name]) => name === record.config.defaultGroup) ??
      selected.find(([name, row]) => row.type === "Selector" && name !== "GLOBAL" && !row.hidden) ?? selected[0];
  }
  async function details(signal) {
    const [app, data, configs, activity] = await Promise.all([
      check(signal), proxies(signal), optional(() => request("/configs", { signal })),
      optional(() => request("/connections", { signal })),
    ]);
    const [group, row] = chosen(data) ?? [];
    return { ...app, data, group, selected: string(row?.now), mode: string(configs?.body?.mode),
      connections: Array.isArray(activity?.body?.connections) ? activity.body.connections.length : undefined,
      delay: delay(data[row?.now]) ?? delay(row) };
  }
  return {
    check, request,
    async summary(signal) {
      const { group, selected, mode, connections, delay, version } = await details(signal);
      return { status: "ok", subtitle: version, metrics: [
        metric("主代理组", "Main group", group), metric("当前节点", "Selected proxy", selected),
        metric("运行模式", "Mode", mode), metric("活跃连接", "Connections", connections),
        metric("最近延迟", "Last delay", delay > 0 ? delay + " ms" : undefined),
      ] };
    },
    actions: {
      async mihomo_proxies({ group, limit }, signal) {
        const { data, ...info } = await details(signal);
        const all = groups(data), ordered = [...all].sort((a, b) =>
          Number(b[0] === info.group) - Number(a[0] === info.group));
        if (group !== undefined) assertion(all.some(([name]) => name === group), "group_not_found");
        const selection = group === undefined ? ordered.slice(0, limit ?? 12) : all.filter(([name]) => name === group);
        return { ...info, groupCount: all.length, groups: selection.map(([name, row]) => ({
          name: string(name, 150), type: row.type, selected: string(row.now, 150), delay: delay(data[row.now]) ?? delay(row),
          alive: row.alive, hidden: row.hidden,
          optionCount: row.all.length, options: row.all.slice(0, group === undefined ? 3 : 25)
            .map(option => string(option, 100)).filter(Boolean),
        })) };
      },
      async mihomo_test_delay({ name, group, testUrl, timeoutMs = 5000 }, signal) {
        const target = name ?? group;
        assertion((name === undefined) !== (group === undefined));
        const data = await proxies(signal), match = Object.hasOwn(data, target) && data[target];
        assertion(match && (group === undefined || groupTypes.has(match.type)), "group_not_found");
        const url = testUrl === undefined || testUrl === defaultTest ? defaultTest : await checkPublicTarget(testUrl, signal);
        const { body } = await request((group === undefined ? "/proxies/" : "/group/") + pathPart(target) + "/delay",
          { query: { url, timeout: timeoutMs }, signal, timeoutMs: timeoutMs + 2000 });
        const result = number(body?.delay) ?? Object.fromEntries(Object.entries(object(body) ? body : {})
          .filter(([, value]) => Number.isFinite(value)).slice(0, 25));
        return { name: string(target, 150), delay: result };
      },
      async mihomo_switch({ group, name }, signal) {
        const data = await proxies(signal);
        const match = Object.hasOwn(data, group) && data[group];
        assertion(match && match.type === "Selector" && list(match.all).includes(name), "not_selector_or_member");
        await request("/proxies/" + pathPart(group), { method: "PUT", signal, json: { name } });
        return { group, selected: name };
      },
    },
  };
}
