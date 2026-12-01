import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const stages = {
  catalog_list: ["查找可用能力", "Finding available actions"],
  describe_action: ["核对操作参数", "Checking action parameters"],
  invoke_action: ["执行 Loom 操作", "Running a Loom action"],
  get_run: ["查询执行结果", "Checking the result"],
  list_runs: ["检查运行记录", "Checking execution history"],
};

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
    stopping = running.then(() => {
      if (attempted) return send(ticket, 2);
    }).catch(() => {});
    return stopping;
  };
}

export function openWeixinProgress(send, locale, signal) {
  const runId = randomUUID();
  const pending = [], known = new Map();
  let current, stopped = false, failures = 0;

  function drain() {
    if (current || stopped || signal.aborted || failures >= 3 || !pending.length) return;
    const update = pending.shift();
    current = Promise.resolve().then(() => send({ ...update, runId })).then(() => {
      failures = 0;
    }, () => { failures++; }).finally(() => {
      current = undefined;
      drain();
    });
  }
  function enqueue(update) {
    if (pending.length === 6) pending.shift();
    pending.push(update);
    drain();
  }
  return {
    runId,
    update(event) {
      if (stopped || signal.aborted || failures >= 3 || !/^[\w:.-]{1,100}$/.test(event?.id ?? "")) return;
      const labels = stages[event.tool];
      if (!Array.isArray(labels)) return;
      const name = labels[locale === "en" ? 1 : 0];
      if (event.phase === "start" && !known.has(event.id) && known.size < 24) {
        const id = randomUUID();
        known.set(event.id, id);
        enqueue({ id, name, phase: "start" });
      } else if (event.phase === "end" && known.get(event.id)) {
        const id = known.get(event.id);
        known.set(event.id, null);
        enqueue({ id, name, phase: "end", status: event.status });
      }
    },
    async finish() {
      if (stopped) return;
      stopped = true;
      const deadline = AbortSignal.timeout(2500);
      await current;
      for (const update of pending.splice(0)) {
        if (deadline.aborted || signal.aborted || failures >= 3) break;
        try {
          await send({ ...update, runId }, deadline);
          failures = 0;
        } catch { failures++; }
      }
    },
  };
}
