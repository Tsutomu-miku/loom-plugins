import { createHash } from "node:crypto";
import { ConnectorError } from "./client.mjs";

const settingsKey = "media-notifications";
const mark = "media-cursor:";
const hash = text => createHash("sha256").update(text).digest("hex");
const cleanTitle = text => text.replace(/https?:\/\/\S+/gi, "[链接]").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 180);
const eventsFor = (rows, at) => rows.filter(row => row && /^[a-f0-9-]{16,64}$/i.test(row.id ?? "") &&
  Number.isFinite(row.at) && row.at > 0 && row.at <= at + 120000 && typeof row.title === "string" && cleanTitle(row.title))
  .map(row => ({ key: hash(row.id + ":" + row.at), at: row.at, title: cleanTitle(row.title) }))
  .sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));

export function createMediaNotifications(ctx, { entries, isCurrent, sanitize = value => value, signal, now = Date.now, interval = 60000 }) {
  let timer, pending;
  const read = () => ctx.kv.get(settingsKey) ?? { enabled: false, proxySlug: "jellyfin" };
  const keyFor = entry => mark + entry.record.id + ":" + hash(entry.record.baseUrl).slice(0, 16);
  const visible = entry => entry.record.enabled && typeof entry.driver.mediaEvents === "function";
  function status() {
    return { ...read(), sources: entries().filter(visible).map(entry => ({
      id: entry.record.id, name: entry.record.name, driver: entry.record.driver, ready: Boolean(ctx.kv.get(keyFor(entry))),
    })) };
  }
  function configure(body) {
    if (typeof body?.enabled !== "boolean" || typeof body.proxySlug !== "string" ||
      !/^[a-z0-9][a-z0-9-]{1,31}$/.test(body.proxySlug)) throw new ConnectorError("invalid_media_notifications");
    if (!body.enabled || !read().enabled)
      for (const { key } of ctx.kv.list(mark)) ctx.kv.delete(key);
    const update = { enabled: body.enabled, proxySlug: body.proxySlug };
    ctx.kv.set(settingsKey, update);
    void poll().catch(() => {});
    return status();
  }
  const href = slug => {
    const gateway = ctx.getService("gateway"), app = gateway?.get(slug);
    const url = app?.enabled && app.ingressMode === "port" && gateway.publicAllowed(app) && gateway.entryUrl?.(app);
    return typeof url === "string" && /^https:\/\/[^/\s]+\/$/.test(url) ? url : undefined;
  };
  async function scan(entry, config, notify) {
    const key = keyFor(entry), previous = ctx.kv.get(key);
    const rows = await entry.driver.mediaEvents(signal);
    if (!isCurrent(entry) || signal.aborted || !read().enabled) return;
    const at = now(), items = eventsFor(rows, at);
    if (!previous) {
      const time = Math.max(Math.floor(at / 1000) * 1000, items.at(-1)?.at ?? 0);
      ctx.kv.set(key, { time, ids: items.filter(item => item.at === time).map(item => item.key) });
      return;
    }
    let state = previous;
    for (const item of items) {
      if (!isCurrent(entry) || signal.aborted || !read().enabled) return;
      if (item.at < state.time || item.at === state.time && state.ids.includes(item.key)) continue;
      const url = href(config.proxySlug);
      const result = await notify.send(sanitize({
        title: entry.record.driver === "jellyfin" ? "Jellyfin 有新内容入库" : "qBittorrent 下载完成",
        body: item.title + (url ? "\n打开 Jellyfin：" + url : ""),
        category: "media", topic: "connectors.media." + entry.record.driver, source: "Connectors",
        level: "info", ...(url && { url }), weixinOnly: true,
        dedupKey: "media:" + entry.record.id + ":" + item.key.slice(0, 32),
        groupKey: "media:" + entry.record.driver,
      }, entry));
      // The notification center may already have saved the entry even when external delivery fails.
      if (result?.ok !== true && !result?.id) return;
      state = { time: item.at, ids: item.at === state.time ? [...state.ids, item.key].slice(-250) : [item.key] };
      ctx.kv.set(key, state);
    }
  }
  async function poll() {
    if (pending || signal.aborted) return pending;
    const settings = read(), notify = ctx.getService("notify");
    if (!settings.enabled || !notify) return;
    pending = Promise.allSettled(entries().filter(visible).map(entry => scan(entry, settings, notify)))
      .finally(() => { pending = undefined; });
    return pending;
  }
  function activate() {
    void poll().catch(() => {});
    timer = setInterval(() => { void poll().catch(() => {}); }, interval);
    timer.unref();
  }
  async function close() { clearInterval(timer); await pending; }
  return { status, configure, activate, close, poll };
}
