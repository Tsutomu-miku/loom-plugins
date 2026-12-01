import { setTimeout as delay } from "node:timers/promises";

export function openWeixinTyping(getTicket, send, signal, { maxDuration = 5 * 60_000, onClosed } = {}) {
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(maxDuration)]);
  const running = Promise.resolve().then(async () => {
    let ticket, attempted = false;
    let abortTicket;
    try {
      active.throwIfAborted();
      const cancelled = new Promise((_, reject) => {
        abortTicket = () => reject(active.reason);
        active.addEventListener("abort", abortTicket, { once: true });
      });
      try { ticket = await Promise.race([getTicket(active), cancelled]); }
      finally { active.removeEventListener("abort", abortTicket); }
      active.throwIfAborted();
      for (;;) {
        attempted = true;
        await send(ticket, 1, active);
        await delay(5000, undefined, { signal: active, ref: false });
      }
    } catch {
      // An expired, aborted, or rejected lease still needs a best-effort stop.
    } finally {
      try { if (attempted) await send(ticket, 2); }
      catch { /* The lease still ends when the stop cannot be delivered. */ }
      onClosed?.();
    }
  });

  return () => {
    controller.abort();
    return running;
  };
}
