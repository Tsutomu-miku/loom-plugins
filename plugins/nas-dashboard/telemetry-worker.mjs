import { parentPort, workerData } from "node:worker_threads";
import { createCollector, toPoint } from "./collector.mjs";
import { openHistory } from "./history.mjs";

const collector = createCollector();
collector.prime();
let history, lastBucket, historyFault = false;
const store = () => history ??= openHistory(workerData);

function sample(volumes) {
  const snapshot = collector.sample(volumes);
  const bucket = Math.floor(snapshot.ts / 60_000);
  if (lastBucket !== bucket) {
    try {
      store().save(toPoint(snapshot));
      lastBucket = bucket;
      historyFault = false;
    } catch {
      historyFault = true;
    }
  }
  return { snapshot, historyFault };
}

parentPort.on("message", ({ id, operation, args }) => {
  if (operation === "close") {
    try { history?.close(); }
    finally { parentPort.close(); }
    return;
  }
  try {
    const value = operation === "sample" ? sample(...args) : store().read(...args);
    parentPort.postMessage({ id, value });
  } catch {
    parentPort.postMessage({ id, failed: true });
  }
});
