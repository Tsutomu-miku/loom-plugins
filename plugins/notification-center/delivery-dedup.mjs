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
          const record = { until, id: notice.id, sent: delivery.ok === true };
          kv.set(key, record);
          active.set(key, record);
        }
      }
    }
  }
  function claim(notice, channels, cooldown, lease = Math.max(sendingLease, cooldown * 1000)) {
    const suppressed = [];
    if (!notice.dedupKey || !cooldown || !channels.length) return { channels, skipped: [], suppressed };
    const at = now(), active = reservations(at), claimed = [], skipped = [];
    for (const channel of channels) {
      const key = keyFor(notice.dedupKey, channel.id);
      if (active.has(key)) {
        suppressed.push({ channelId: channel.id, reason: active.get(key).sent ? "delivered" : "unconfirmed" });
        continue;
      }
      if (active.size >= limit) {
        skipped.push(channel);
        continue;
      }
      const record = { id: notice.id, until: at + lease };
      kv.set(key, record);
      active.set(key, record);
      claimed.push(channel);
    }
    return { channels: claimed, skipped, suppressed };
  }
  function delivered(notice, channel, cooldown, entries, settled = notice) {
    if (!notice.dedupKey || !cooldown) return;
    const key = keyFor(notice.dedupKey, channel);
    if (kv.get(key)?.id !== notice.id) return;
    const target = keyFor(settled.dedupKey, channel);
    kv.set(target, { id: settled.id, sent: true, until: now() + cooldown * 1000, ...(entries && { channel, entries }) });
    if (target !== key) kv.delete(key);
  }
  function release(notice, channel) {
    const key = keyFor(notice.dedupKey, channel);
    if (kv.get(key)?.id === notice.id) kv.delete(key);
  }
  function settledEntries() {
    const sent = new Map();
    const at = now();
    for (const { value } of kv.list(prefix)) if (value.until > at && value.entries) {
      const entries = sent.get(value.channel) ?? new Set();
      for (const id of value.entries) entries.add(id);
      sent.set(value.channel, entries);
    }
    return sent;
  }
  return { claim, delivered, migrate, release, settledEntries };
}
