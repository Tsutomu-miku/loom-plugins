import { createHash } from "node:crypto";

const platforms = {
  "weixin-ilink": "weixin", "qq-bot": "qq", "qq-onebot": "qq",
  wxpusher: "webhook", pushplus: "webhook", serverchan: "webhook",
  "wecom-app": "webhook", "feishu-webhook": "webhook", "generic-webhook": "webhook",
};

export function migrateNotifier(legacy, storeFor) {
  const center = storeFor("notification-center");
  if (center.get("legacy-notifier-migrated")) return { alreadyMigrated: true };
  const old = legacy.get("settings");
  const known = new Map();
  let preservedAccounts = 0;
  for (const { key, value } of legacy.list("channel:")) {
    const platform = platforms[value?.type];
    if (!platform || !/^[a-z0-9-]{2,56}$/.test(value?.id ?? "") || key !== "channel:" + value.id) continue;
    const target = storeFor("channel-" + platform);
    if (!target.get(key)) target.set(key, { ...value, receive: false });
    known.set(value.id, { platform, channelId: platform + ":" + value.id, enabled: value.enabled === true });
    preservedAccounts++;
  }
  if (!center.get("settings") && (old || known.size)) {
    const enabled = [...known.values()].filter(item=>item.enabled).map(item=>item.channelId);
    center.set("settings", {
      desktop: false,
      runFailed: old?.runFailed ?? false, approvalRequested: old?.approvalRequested ?? false,
      quietStart: old?.quietStart ?? "", quietEnd: old?.quietEnd ?? "", cooldown: old?.cooldown ?? 60,
      legacyBoardMuted: old?.boardRuns !== true,
      rules: enabled.length ? [{ category: "*", minimum: "info", channels: enabled }] : [],
    });
  }
  const history = legacy.get("history");
  let preservedReceipts = 0;
  if (Array.isArray(history)) for (const [index, receipt] of history.slice(0,100).entries()) {
    if (!Number.isSafeInteger(receipt?.at) || receipt.at < 0 || receipt.at > 9999999999999) continue;
    const id = createHash("sha256").update("legacy-notifier:" + receipt.at + ":" + index).digest("hex").slice(0,32);
    const key = String(receipt.at).padStart(13,"0") + ":" + id;
    if (center.get("notice:" + key)) continue;
    const oldChannel = known.get(receipt.channelId);
    center.set("notice:" + key, {
      id, key, source: "notifier", status: "read", createdAt: receipt.at,
      title: "旧版通知投递记录", body: "", category: "system", level: receipt.ok ? "info" : "warn",
      deliveries: [{
        channelId: oldChannel?.channelId ?? String(receipt.channelId ?? ""),
        type: oldChannel?.platform ?? platforms[receipt.type] ?? "webhook",
        name: typeof receipt.name === "string" ? receipt.name.slice(0,80) : undefined,
        ok: receipt.ok === true,
        error: typeof receipt.error === "string" && /^(?:[a-z0-9_]+|HTTP \d{3})$/.test(receipt.error) ? receipt.error : undefined,
        latencyMs: Number.isFinite(receipt.latencyMs) ? Math.max(0, receipt.latencyMs) : undefined,
      }],
    });
    preservedReceipts++;
  }
  const overflow = center.list("notice:").length - 500;
  if (overflow > 0) for (const { key } of center.list("notice:").slice(0,overflow)) center.delete(key);
  center.set("legacy-notifier-migrated", true);
  return { preservedAccounts, preservedReceipts };
}
