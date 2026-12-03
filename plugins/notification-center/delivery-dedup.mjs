import { createHash } from "node:crypto";

const prefix = "delivery-dedup:";
const limit = 4096;
const sendingLease = 60_000;
const keyFor = (message, channel) => prefix +
  createHash("sha256").update(JSON.stringify([message, channel])).digest("hex");

export function deliveryDedup(kv, now) {
  function reservations(at) {
    const active = new Map();
    for (const { key, value } of kv.list(prefix)) {
      if (Number.isFinite(value?.until) && value.until > at) active.set(key, value);
      else kv.delete(key);
    }
    return active;
  }
  function migrate(notices, cooldown) {
    const at = now(), active = reservations(at);
    for (const notice of notices) {
      const until = notice.createdAt + cooldown * 1000;
      if (!notice.dedupKey || !cooldown || until <= at) continue;
      for (const delivery of notice.deliveries) {
        if (!delivery.ok && !delivery.pending) continue;
        const key = keyFor(notice.dedupKey, delivery.channelId);
        if (!active.has(key) && active.size < limit) {
          const record = { until, id: notice.id };
          kv.set(key, record);
          active.set(key, record);
        }
      }
    }
  }
  function claim(notice, channels, cooldown) {
    if (!notice.dedupKey || !cooldown || !channels.length) return { channels, skipped: [] };
    const at = now(), active = reservations(at), claimed = [], skipped = [];
    for (const channel of channels) {
      const key = keyFor(notice.dedupKey, channel.id);
      if (active.has(key)) continue;
      if (active.size >= limit) {
        skipped.push(channel);
        continue;
      }
      const record = { id: notice.id, until: at + Math.max(sendingLease, cooldown * 1000) };
      kv.set(key, record);
      active.set(key, record);
      claimed.push(channel);
    }
    return { channels: claimed, skipped };
  }
  function delivered(notice, channel, cooldown) {
    if (!notice.dedupKey || !cooldown) return;
    const key = keyFor(notice.dedupKey, channel);
    if (kv.get(key)?.id === notice.id)
      kv.set(key, { id: notice.id, until: now() + cooldown * 1000 });
  }
  return { claim, delivered, migrate };
}
