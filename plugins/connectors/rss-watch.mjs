// CloudAutoSearch's status includes account details, free-form errors and manual
// submissions. Only retain a bounded classification and the feed run timestamp.
const reasons = {
  login: "115 离线登录失效或未配置。请在 MP「115 RSS 离线下载」重新扫码，检查离线登录后点「立即运行 RSS」。",
  disabled: "115 RSS 离线下载已停用或没有订阅源，请检查插件设置。",
  stale: "没有近期的 RSS 运行记录，请检查 MP 插件调度和时区。",
  unavailable: "连续无法读取 MP 追番状态，请检查连接器、插件和 MP 服务。",
  failed: "连续两轮 RSS 跳过或有失败项，请检查 115 离线接口和订阅日志。",
  empty: "连续两轮 RSS 返回零条目，无法确认抓取正常。请检查订阅源和解析日志。",
  healthy: "115 登录有效，RSS 已成功读取并处理。请另行核对中断期间的缺集。",
};

function classify(data, input, now) {
  if (!data || typeof data.enabled !== "boolean") return { code: "unavailable" };
  if (!data.enabled || data.rss_count === 0) return { code: "disabled" };
  const login = data.login_status?.state;
  if (login === "invalid" || login === "missing") return { code: "login" };
  const run = data.last_run;
  if (!run) return { code: "stale" };
  // MP reports wall time without an offset, independent of the Loom host clock.
  if (run.source !== "rss" || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(run.start_time)) return { code: "unavailable" };
  const at = Date.parse(run.start_time.replace(" ", "T") + "Z") - (input.utcOffsetMinutes ?? 480) * 60000;
  if (!Number.isFinite(at) || at > now + 60000) return { code: "unavailable" };
  if (now - at > (input.maxAgeMinutes ?? 65) * 60000) return { code: "stale", at };
  if (run.status !== "success" || run.failed > 0 || login !== "valid") return { code: "failed", at };
  // No new releases is normal (all entries duplicated/filtered). An empty feed
  // is ambiguous on older versions which also report success after parse errors.
  if (!(run.items_total > 0)) return { code: "empty", at };
  return { code: "healthy", at };
}

export function rssWatch(ctx, clock) {
  const busy = new Set();
  return async function check(entry, input, signal, dryRun) {
    const key = "rss-watch:" + entry.record.id;
    if (busy.has(key)) return { state: "busy" };
    busy.add(key);
    try {
      let data;
      try {
        const { body } = await entry.driver.request("/api/v1/plugin/CloudAutoSearch/status", { signal });
        if (body?.success !== false) data = body?.data;
      } catch { /* A failed probe is itself observable. */ }
      signal.throwIfAborted();
      const now = clock();
      const { code, at } = classify(data, input, now);
      const result = { state: code, ...(at && { lastRun: new Date(at).toISOString() }) };
      if (dryRun) return result;
      const prev = ctx.kv.get(key) ?? {};
      const sample = at ?? Math.floor(now / 60000);
      const count = prev.code === code ? Math.min(2, prev.count + Number(sample !== prev.sample)) : 1;
      const pending = ["unavailable", "failed", "empty"].includes(code) && count < 2;
      const state = { ...prev, code, sample, count };
      const incident = code === "healthy" ? null : code;
      if (pending || incident === (prev.incident ?? null) || (prev.retry === code && prev.after > now)) {
        ctx.kv.set(key, state);
        return { ...result, pending, notified: false };
      }
      const title = incident ? "蜜柑追番异常" : "蜜柑追番恢复";
      const sent = await ctx.getService("notify")?.send({
        title, body: reasons[code], level: incident ? "error" : "info", category: "media",
        source: "CloudAutoSearch", url: "/p/scheduler", groupKey: key, dedupKey: key + ":" + code,
      });
      if (!sent?.ok) {
        ctx.kv.set(key, { ...state, retry: code, after: now + 30 * 60000 });
        return { ...result, deliveryFailed: true };
      }
      ctx.kv.set(key, { code, sample, count, incident });
      return { ...result, notified: true, delivered: sent.delivered?.filter(x => x.ok).length ?? 0 };
    } finally {
      busy.delete(key);
    }
  };
}
