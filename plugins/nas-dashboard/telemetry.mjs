import { Worker } from "node:worker_threads";

export function openTelemetry(historyPath) {
  const pending = new Map();
  let worker, nextId = 0, closed = false;

  function start() {
    const current = new Worker(new URL("./telemetry-worker.mjs", import.meta.url), { workerData: historyPath, execArgv: [] });
    current.on("message", ({ id, value, failed }) => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (failed) request.reject(new Error("dashboard_unavailable"));
      else request.resolve(value);
      if (!pending.size) current.unref();
    });
    function disconnected() {
      if (worker !== current) return;
      worker = undefined;
      for (const { reject } of pending.values()) reject(new Error("dashboard_unavailable"));
      pending.clear();
    }
    current.on("error", disconnected);
    current.on("exit", disconnected);
    worker = current;
  }

  function call(operation, args) {
    if (closed || pending.size >= 8) return Promise.reject(new Error("dashboard_unavailable"));
    if (!worker) start();
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      worker.ref();
      worker.postMessage({ id, operation, args });
    });
  }

  return {
    sample: volumes => call("sample", [volumes]),
    read: (hours, now) => call("read", [hours, now]),
    async close() {
      closed = true;
      await worker?.terminate();
    },
  };
}
