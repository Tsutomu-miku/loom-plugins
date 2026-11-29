import { createHash } from "node:crypto";
import { statfsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createCollector, toPoint } from "./collector.mjs";
import { createAlertTracker, openHistory } from "./history.mjs";
import { checkService, serviceUrl } from "./probe.mjs";

const settingsKey = "dashboard-settings";
const route = "/p/nas-dashboard";
const defaultSettings = {
  node: "NAS", volumes: [{ label: "", path: "/home/node" }], services: [], interval: 60,
  alerts: { enabled: false, cpu: 90, memory: 90, disk: 85, temperature: 80, services: true },
};
const limits = { cpu: [1, 100], memory: [1, 100], disk: [1, 100], temperature: [20, 110] };
const level = { cpu: "CPU 使用率", memory: "内存使用率", disk: "存储使用率", temperature: "CPU 温度" };
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const localeOf = value => value === "en" ? "en" : "zh";
const schema = (properties = {}) => ({ type: "object", additionalProperties: false, properties });
const result = (summary, data) => ({ ok: true, summary, data });

function cleanSettings(value, statfs) {
  const { node, volumes, services, interval, alerts } = value ?? {};
  if (!text(node, 40) || !Array.isArray(volumes) || !volumes.length || volumes.length > 8 ||
      !Array.isArray(services) || services.length > 50 || !integer(interval, 30, 300) ||
      typeof alerts?.enabled !== "boolean" || typeof alerts?.services !== "boolean" ||
      Object.entries(limits).some(([key, [min, max]]) => !integer(alerts[key], min, max)))
    throw Error("invalid_settings");
  const paths = new Set(), ids = new Set();
  return {
    node: text(node, 40),
    volumes: volumes.map(volume => {
      const path = text(volume?.path, 400);
      if (!isAbsolute(path) || /[\x00-\x1f]/.test(path) || paths.has(path) || path !== volume.path.trim())
        throw Error("invalid_volume");
      paths.add(path);
      try { statfs(path); } catch { throw Error("unreadable_volume"); }
      return { path, label: text(volume.label, 60) };
    }),
    services: services.map(service => {
      const id = service?.id, name = text(service?.name, 70);
      if (typeof id !== "string" || !/^[a-z0-9-]{3,64}$/.test(id) || ids.has(id) || !name ||
          typeof service.probeEnabled !== "boolean" || typeof service.alertOnDown !== "boolean")
        throw Error("invalid_service");
      ids.add(id);
      return {
        id, name, group: text(service.group, 40), url: serviceUrl(service.url),
        healthUrl: service.healthUrl ? serviceUrl(service.healthUrl) : "",
        probeEnabled: service.probeEnabled, alertOnDown: service.alertOnDown,
      };
    }),
    interval,
    alerts: { enabled: alerts.enabled, services: alerts.services,
      ...Object.fromEntries(Object.keys(limits).map(key => [key, alerts[key]])) },
  };
}

export function apply(ctx, {
  collector = createCollector(), probe = checkService, now = Date.now, statfs = statfsSync,
  historyPath = join(ctx.dataDir, "metrics.sqlite"),
} = {}) {
  let settings = ctx.kv.get(settingsKey) ?? defaultSettings;
  let snapshot = null, samples = [], initial, timer, probeTimer, inflight;
  let generation = 0;
  const serviceStates = new Map();
  const stop = new AbortController();
  let history, historyFault = false, historyBucket;
  const store = () => history ??= openHistory(historyPath);
  const delivered = Object.assign(Object.create(null), ctx.kv.get("alert-last-sent"));
  const tracker = createAlertTracker(delivered, now);
  const notify = () => ctx.getService("notify");

  const serviceResults = () => settings.services.map(service => ({
    id: service.id, name: service.name, group: service.group,
    ...(service.probeEnabled ? serviceStates.get(service.id) ?? { status: "pending" } : { status: "disabled" }),
  }));
  function serviceReport() {
    const services = serviceResults();
    return {
      total: services.length,
      online: services.filter(row => row.status === "online").length,
      offline: services.filter(row => row.status === "offline").length, services,
    };
  }
  async function observe(key, condition, title, body) {
    const provider = notify();
    if (!settings.alerts.enabled || !provider || stop.signal.aborted) return;
    const groupKey = "nas-dashboard:" + (key.length <= 110 ? key : createHash("sha256").update(key).digest("hex"));
    try {
      if (await tracker.observe(key, condition, () => provider.send({
        title, body, category: "ops", level: "warn", groupKey, url: route,
      })) && !stop.signal.aborted) ctx.kv.set("alert-last-sent", delivered);
    } catch {
      // Delivery can be retried after the next sample without marking it sent.
    }
  }
  function sample() {
    snapshot = collector.sample(settings.volumes);
    const point = toPoint(snapshot);
    samples = [...samples.slice(-59), point];
    const bucket = Math.floor(point.ts / 60000);
    if (historyBucket !== bucket) {
      try { store().save(point); historyBucket = bucket; historyFault = false; }
      catch { historyFault = true; }
    }
    const check = (key, threshold, value, detail) => void observe(key,
      typeof value === "number" && value >= settings.alerts[threshold],
      settings.node + " · " + level[threshold],
      [detail, value + (threshold === "temperature" ? "°C" : "%")].filter(Boolean).join(" · "));
    check("cpu", "cpu", point.cpu_pct);
    check("memory", "memory", point.mem_pct);
    check("temperature", "temperature", point.temp_c);
    for (const volume of snapshot.volumes) check("disk:" + volume.path, "disk", volume.pct, volume.label || volume.path);
    return snapshot;
  }

  function refreshServices() {
    if (inflight) return inflight;
    const active = settings.services.filter(service => service.probeEnabled), revision = generation;
    let index = 0;
    async function worker() {
      while (!stop.signal.aborted && revision === generation && index < active.length) {
        const service = active[index++];
        let outcome;
        try { outcome = await probe(service.healthUrl || service.url, { signal: stop.signal }); }
        catch { outcome = { status: "offline", error: "blocked_service_address" }; }
        if (stop.signal.aborted || revision !== generation) return;
        serviceStates.set(service.id, { ...outcome, checkedAt: now() });
        if (settings.alerts.services && service.alertOnDown)
          void observe("service:" + service.id, outcome.status === "offline",
            settings.node + " · 服务无法访问", service.name);
      }
    }
    inflight = Promise.all(Array.from({ length: Math.min(6, active.length) }, worker))
      .then(serviceReport).finally(() => { inflight = undefined; });
    return inflight;
  }
  function scheduleProbes() {
    clearTimeout(probeTimer);
    if (stop.signal.aborted) return;
    probeTimer = setTimeout(async () => {
      await refreshServices();
      scheduleProbes();
    }, settings.interval * 1000);
    probeTimer.unref();
  }
  async function overview({ locale, summaries, signal }) {
    return {
      node: settings.node, metrics: snapshot, services: serviceReport(),
      summaries: summaries ? await ctx.summaries.collect({ locale, signal }) : [],
    };
  }
  const safeHours = input => integer(input, 1, 24) ? input : 6;
  const telemetryStatus = () => ({ node: settings.node, metrics: snapshot, alerts: settings.alerts, historyFault });

  ctx.onActivate(() => {
    collector.prime();
    initial = setTimeout(() => {
      if (stop.signal.aborted) return;
      sample();
      timer = setInterval(sample, 10_000);
      timer.unref();
    }, 150);
    initial.unref();
    void refreshServices();
    scheduleProbes();
  });
  ctx.onDispose(async () => {
    stop.abort();
    clearTimeout(initial);
    clearInterval(timer);
    clearTimeout(probeTimer);
    await inflight;
    history?.close();
  });

  ctx.registerAction({
    id: "overview", name: "查询 NAS 实时状态", description: "读取 CPU、内存、磁盘、温度、网卡、服务和插件摘要。", risk: "read",
    input_schema: schema({ includeSummaries: { type: "boolean" }, locale: { enum: ["zh", "en"] } }),
    async handler({ input }, { signal }) {
      return result("nas_overview", await overview({ locale: localeOf(input.locale), summaries: input.includeSummaries !== false, signal }));
    },
  });
  ctx.registerAction({
    id: "check_services", name: "探活快捷服务", description: "仅探活已配置的快捷服务，返回状态和延迟。", risk: "read",
    timeout_seconds: 40, input_schema: schema(),
    async handler() { return result("nas_services", await refreshServices()); },
  });
  ctx.registerAction({
    id: "history", name: "查询 NAS 历史趋势", description: "读取过去最多 24 小时的采样与聚合统计。", risk: "read",
    input_schema: schema({ hours: { type: "integer", minimum: 1, maximum: 24 } }),
    handler({ input }) { return result("nas_history", store().read(safeHours(input.hours), now())); },
  });
  const register = (method, path, handle) => ctx.registerRoute({
    method, path, auth: "admin",
    async handler(request) {
      try { return { body: await handle(request) }; }
      catch (error) {
        const code = ["invalid_settings", "invalid_volume", "unreadable_volume", "invalid_service",
          "invalid_service_url", "blocked_service_address", "Invalid URL"].includes(error.message)
          ? error.message : "dashboard_unavailable";
        return { status: code === "dashboard_unavailable" ? 503 : 422,
          body: { error: code === "Invalid URL" ? "invalid_service_url" : code } };
      }
    },
  });
  register("GET", "/status", telemetryStatus);
  register("GET", "/overview", async ({ query, signal }) => ({
    ...await overview({ locale: localeOf(query?.locale), summaries: true, signal }),
    samples, alerts: settings.alerts, historyFault,
    shortcuts: settings.services.map(({ id, name, group, url }) => ({ id, name, group, url })),
  }));
  register("GET", "/history", ({ query }) => store().read(safeHours(Number(query?.hours)), now()));
  register("POST", "/services/check", refreshServices);
  register("GET", "/settings", () => ({ settings, notifyAvailable: Boolean(notify()) }));
  register("PUT", "/settings", ({ body }) => {
    const next = cleanSettings(body, statfs);
    ctx.kv.set(settingsKey, next);
    const previousStates = inflight;
    settings = next;
    generation++;
    serviceStates.clear();
    tracker.reset();
    void Promise.resolve(previousStates).then(() => {
      if (!stop.signal.aborted) return refreshServices();
    });
    scheduleProbes();
    return { settings, notifyAvailable: Boolean(notify()) };
  });
}
