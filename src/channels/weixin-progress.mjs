import { randomUUID } from "node:crypto";

const stages = {
  catalog_list: ["查找可用能力", "Finding available actions"],
  describe_action: ["核对操作参数", "Checking action parameters"],
  invoke_action: ["执行 Loom 操作", "Running a Loom action"],
  get_run: ["查询执行结果", "Checking the result"],
  list_runs: ["检查运行记录", "Checking execution history"],
};

export function openWeixinProgress(send, locale, signal) {
  const runId = randomUUID(), initialId = randomUUID();
  const initial = locale === "en" ? "Working on your request" : "已接收，正在处理";
  const pending = [], known = new Map();
  let current, stopped = false, failures = 0, initialSent = false, latestStage;

  function drain() {
    if (current || stopped || signal.aborted || failures >= 3 || !pending.length) return;
    const update = pending.shift();
    current = Promise.resolve().then(() => send({ ...update, runId })).then(() => {
      failures = 0;
      if (update.id === initialId) initialSent = true;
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
  enqueue({ id: initialId, name: initial, phase: "start" });
  return {
    runId,
    latestStage: () => latestStage,
    update(event) {
      if (stopped || signal.aborted || failures >= 3 || !/^[\w:.-]{1,100}$/.test(event?.id ?? "")) return;
      const labels = stages[event.tool];
      if (!Array.isArray(labels)) return;
      const name = labels[locale === "en" ? 1 : 0];
      if (event.phase === "start" && !known.has(event.id) && known.size < 24) {
        latestStage = name;
        const id = randomUUID();
        known.set(event.id, id);
        enqueue({ id, name, phase: "start" });
      } else if (event.phase === "end" && known.get(event.id)) {
        const id = known.get(event.id);
        known.set(event.id, null);
        enqueue({ id, name, phase: "end", status: event.status });
      }
    },
    async finish(status) {
      if (stopped) return;
      stopped = true;
      const latest = pending.pop();
      pending.length = 0;
      const deadline = AbortSignal.timeout(3500);
      const flush = update => deadline.aborted || signal.aborted || failures >= 3 ? undefined :
        Promise.resolve().then(() => send({ ...update, runId }, deadline)).catch(() => {});
      await current;
      if (latest) await flush(latest);
      if (initialSent) await flush({ id: initialId, name: initial, phase: "end", status });
    },
  };
}
