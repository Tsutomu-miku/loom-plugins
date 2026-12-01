import { Worker } from "node:worker_threads";

export function openTelemetry(historyPath) {
  const pending = new Map();
  let worker, nextId = 0, closed = false, shutdown;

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
    close() {
      closed = true;
      const current = worker;
      if (shutdown) return shutdown;
      if (!current) return Promise.resolve();
      shutdown = new Promise(resolve => {
        current.ref();
        const timeout = setTimeout(() => { void current.terminate().catch(resolve); }, 2000);
        current.once("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
        current.postMessage({ operation: "close" });
      });
      return shutdown;
    },
  };
}
