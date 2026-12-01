import { setTimeout as delay } from "node:timers/promises";

export function openWeixinTyping(getTicket, send, signal) {
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal]);
  let ticket, attempted, stopping;
  const running = (async () => {
    active.throwIfAborted();
    ticket = await getTicket(active);
    active.throwIfAborted();
    for (;;) {
      attempted = true;
      await send(ticket, 1, active);
      await delay(5000, undefined, { signal: active, ref: false });
    }
  })().catch(() => {});

  return () => {
    if (stopping) return stopping;
    controller.abort();
    stopping = attempted ? running.then(() => send(ticket, 2)).catch(() => {}) : Promise.resolve();
    return stopping;
  };
}
