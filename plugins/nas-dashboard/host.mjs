import { createHash } from "node:crypto";
import { statfsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { toPoint } from "./collector.mjs";
import { isDataRaidDegraded, storageSummary } from "./disks.mjs";
import { createAlertTracker, summarizeHistory } from "./history.mjs";
import { checkService, serviceUrl } from "./probe.mjs";
import { openTelemetry } from "./telemetry.mjs";

const settingsKey = "dashboard-settings";
const route = "/p/nas-dashboard";
const defaultSettings = {
  node: "NAS", hostName: "", volumes: [{ label: "", path: "/home/node" }], services: [], interval: 60,
  alerts: { enabled: false, cpu: 90, memory: 90, disk: 85, temperature: 80, services: true, raid: true },
};
const limits = { cpu: [1, 100], memory: [1, 100], disk: [1, 100], temperature: [20, 110] };
const level = { cpu: "CPU 使用率", memory: "内存使用率", disk: "存储使用率", temperature: "CPU 温度" };
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const localeOf = value => value === "en" ? "en" : "zh";
const schema = (properties = {}) => ({ type: "object", additionalProperties: false, properties });
const result = (summary, data) => ({ ok: true, summary, data });

function cleanSettings(value, statfs, previous) {
  const { node, volumes, services, interval, alerts, hostName = previous.hostName } = value ?? {};
  const raid = alerts?.raid ?? previous.alerts.raid;
  if (!text(node, 40) || !Array.isArray(volumes) || !volumes.length || volumes.length > 8 ||
      !Array.isArray(services) || services.length > 50 || !integer(interval, 30, 300) ||
      typeof hostName !== "string" || !/^[A-Za-z0-9._-]{0,253}$/.test(hostName.trim()) || typeof raid !== "boolean" ||
      typeof alerts?.enabled !== "boolean" || typeof alerts?.services !== "boolean" ||
      Object.entries(limits).some(([key, [min, max]]) => !integer(alerts[key], min, max)))
    throw Error("invalid_settings");
  const paths = new Set(), ids = new Set();
  return {
    node: text(node, 40),
    hostName: hostName.trim(),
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
      const proxySlug = service?.proxySlug;
      if (typeof id !== "string" || !/^[a-z0-9-]{3,64}$/.test(id) || ids.has(id) || !name ||
          typeof service.probeEnabled !== "boolean" || typeof service.alertOnDown !== "boolean" ||
          (proxySlug && (typeof proxySlug !== "string" || !/^[a-z0-9][a-z0-9-]{1,31}$/.test(proxySlug))))
        throw Error("invalid_service");
      ids.add(id);
      return {
        id, name, group: text(service.group, 40), url: serviceUrl(service.url),
        healthUrl: service.healthUrl ? serviceUrl(service.healthUrl) : "",
        probeEnabled: service.probeEnabled, alertOnDown: service.alertOnDown,
        ...(proxySlug && { proxySlug }),
      };
    }),
    interval,
    alerts: { enabled: alerts.enabled, services: alerts.services, raid,
      ...Object.fromEntries(Object.keys(limits).map(key => [key, alerts[key]])) },
  };
}

export function apply(ctx, {
  probe = checkService, now = Date.now, statfs = statfsSync,
  historyPath = join(ctx.dataDir, "metrics.sqlite"),
  telemetryStore = openTelemetry(historyPath),
} = {}) {
  const saved = ctx.kv.get(settingsKey);
  let settings = { ...defaultSettings, ...saved, alerts: { ...defaultSettings.alerts, ...saved?.alerts } };
  let snapshot = null, samples = [], initial, timer, probeTimer, inflight;
  let generation = 0;
  const serviceStates = new Map();
  const stop = new AbortController();
  let historyFault = false, sampling = false;
  const delivered = Object.assign(Object.create(null), ctx.kv.get("alert-last-sent"));
  const tracker = createAlertTracker(delivered, now);
  const emitted = Object.assign(Object.create(null), ctx.kv.get("alert-last-emitted") ?? delivered);
  const eventTracker = createAlertTracker(emitted, now);
  let watchedArrays = new Set();
  const notify = () => ctx.getService("notify");
  let diskSensors = new Map(), diskRefresh;
  const diagnostics = options => Promise.resolve().then(() => ctx.getService("host-diagnostics")?.captureSnapshot?.(options))
    .catch(() => undefined);
  function refreshDiskSensors() {
    if (diskRefresh) return;
    diskRefresh = diagnostics({ scope: "disks" }).then(result => {
      diskSensors = new Map((result?.disks ?? []).filter(disk => Number.isFinite(disk.temperatureC))
        .map(({ name, temperatureC }) => [name, temperatureC]));
    }).finally(() => { diskRefresh = undefined; });
  }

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
  async function observe(key, condition, title, body, severity = "warn") {
    const provider = notify();
    const enabled = severity === "error" ? settings.alerts.raid : settings.alerts.enabled;
    if (!enabled || stop.signal.aborted) return;
    const groupKey = "nas-dashboard:" + (key.length <= 110 ? key : createHash("sha256").update(key).digest("hex"));
    const alert = { title, body, category: "ops", level: severity, groupKey, source: "NAS", url: route };
    let capture;
    const report = async () => {
      const context = await (capture ??= diagnostics());
      return context ? { ...alert, context } : alert;
    };
    async function deliver(target, stateKey, state, send) {
      if (await target.observe(key, condition, send) && !stop.signal.aborted) ctx.kv.set(stateKey, state);
    }
    const deliveries = [deliver(eventTracker, "alert-last-emitted", emitted, async () => {
      await ctx.events?.emit?.("nas.alert.triggered", { ...await report(), key });
      return { ok: true };
    })];
    if (provider) deliveries.push(deliver(tracker, "alert-last-sent", delivered, async () => provider.send(await report())));
    await Promise.allSettled(deliveries);
  }
  async function sample() {
    if (sampling || stop.signal.aborted) return;
    sampling = true;
    try {
      const result = await telemetryStore.sample(settings.volumes);
      if (stop.signal.aborted) return;
      snapshot = result.snapshot;
      historyFault = result.historyFault;
      refreshDiskSensors();
    } catch {
      historyFault = true;
      return;
    } finally {
      sampling = false;
    }
    const point = toPoint(snapshot);
    samples = [...samples.slice(-59), point];
    const check = (key, threshold, value, detail) => void observe(key,
      typeof value === "number" && value >= settings.alerts[threshold],
      settings.node + " · " + level[threshold],
      [detail, value + (threshold === "temperature" ? "°C" : "%")].filter(Boolean).join(" · "));
    check("cpu", "cpu", point.cpu_pct);
    check("memory", "memory", point.mem_pct);
    check("temperature", "temperature", point.temp_c);
    for (const volume of snapshot.volumes) check("disk:" + volume.path, "disk", volume.pct, volume.label || volume.path);
    const arrays = (snapshot.arrays ?? []).filter(array => array.role === "data");
    const visible = new Set(arrays.map(array => array.name));
    for (const name of watchedArrays) if (!visible.has(name)) {
      void tracker.observe("raid:" + name, false);
      void eventTracker.observe("raid:" + name, false);
    }
    watchedArrays = visible;
    for (const array of arrays) void observe("raid:" + array.name, isDataRaidDegraded(array),
      settings.node + " · 数据 RAID 降级",
      array.name + " · " + array.level.toUpperCase() + " · " + array.activeDisks + "/" + array.raidDisks +
        (array.bitmap ? " [" + array.bitmap + "]" : ""), "error");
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
      node: settings.node, metrics: telemetry(), services: serviceReport(),
      summaries: summaries ? await ctx.summaries.collect({ locale, signal }) : [],
    };
  }
  const safeHours = input => integer(input, 1, 24) ? input : 6;
  const telemetry = () => snapshot && ({
    ...snapshot,
    ...(settings.hostName && { host: { ...snapshot.host, hostname: settings.hostName, hostnameSource: "configured" } }),
    disks: snapshot.disks?.map(disk => diskSensors.has(disk.name) ? { ...disk, temperatureC: diskSensors.get(disk.name) } : disk),
  });
  const telemetryStatus = () => ({
    node: settings.node, alerts: settings.alerts, historyFault,
    raidDegraded: Boolean(snapshot?.arrays?.some(isDataRaidDegraded)),
    metrics: snapshot && { ts: snapshot.ts, cpu: snapshot.cpu, memory: snapshot.memory,
      volumes: snapshot.volumes, temperature: snapshot.temperature },
  });
  const historyWindow = async ({ hours, window } = {}) => {
    const at = now();
    if (window === "live") return summarizeHistory(samples, { window, since: at - 600_000, until: at });
    const amount = ["1h", "6h", "24h"].includes(window) ? Number.parseInt(window, 10) : safeHours(Number(hours));
    return { ...await telemetryStore.read(amount, at), window: amount + "h" };
  };

  ctx.onActivate(() => {
    initial = setTimeout(() => {
      if (stop.signal.aborted) return;
      void sample();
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
    await Promise.all([inflight, telemetryStore.close()]);
  });

  ctx.registerAction({
    id: "disks", name: "查询 NAS 磁盘与阵列", description: "读取物理磁盘、RAID 阵列、挂载卷和实时读写指标。", risk: "read",
    input_schema: schema(),
    handler() { return result("nas_disks", storageSummary(telemetry() ?? undefined)); },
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
    input_schema: schema({ hours: { type: "integer", minimum: 1, maximum: 24 },
      window: { enum: ["live", "1h", "6h", "24h"] } }),
    async handler({ input }) { return result("nas_history", await historyWindow(input)); },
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
  register("GET", "/overview", async ({ query, signal, accessScope }) => {
    const gateway = ctx.getService("gateway");
    const panel = gateway && ctx.getService("reverse-proxy-panel");
    const cloudTraffic = panel && gateway.traffic();
    const labels = panel ? Object.fromEntries(gateway.list().map(({ slug, name }) => ["proxy:" + slug, name])) : {};
    return {
      ...await overview({ locale: localeOf(query?.locale), summaries: true, signal }),
      samples, alerts: settings.alerts, historyFault, accessScope: accessScope ?? "lan",
      ...(cloudTraffic && { cloudTraffic, appLabels: labels }),
      shortcuts: settings.services.map(({ id, name, group, url, proxySlug }) => {
        const app = proxySlug && gateway?.get(proxySlug);
        const proxyUrl = app && (gateway.entryUrl?.(app) ?? (app.ingressMode !== "port" ? "/proxy/" + proxySlug + "/" : undefined));
        return { id, name, group, url,
          ...(app && { proxySlug, proxyUrl, proxyPort: app.publicPort,
            proxyGated: app.ingressMode === "port" && app.authMode === "loom",
            proxyAvailable: Boolean(proxyUrl && app.enabled && gateway.publicAllowed(app)), highBandwidth: app.highBandwidth }),
        };
      }),
    };
  });
  register("GET", "/disks", () => storageSummary(telemetry() ?? undefined));
  register("GET", "/history", ({ query }) => historyWindow(query));
  register("POST", "/services/check", refreshServices);
  register("GET", "/settings", () => ({
    settings, notifyAvailable: Boolean(notify()),
    proxyApps: ctx.getService("gateway")?.list().map(({ slug, name }) => ({ slug, name })) ?? [],
  }));
  register("PUT", "/settings", ({ body }) => {
    const next = cleanSettings(body, statfs, settings);
    ctx.kv.set(settingsKey, next);
    const previousStates = inflight;
    settings = next;
    generation++;
    serviceStates.clear();
    tracker.reset();
    eventTracker.reset();
    void Promise.resolve(previousStates).then(() => {
      if (!stop.signal.aborted) return refreshServices();
    });
    scheduleProbes();
    return { settings, notifyAvailable: Boolean(notify()) };
  });
}
