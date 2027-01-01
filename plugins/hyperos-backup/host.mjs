import { createHash } from "node:crypto";
import { receiver } from "./receiver.mjs";

// Never expose paths, account identifiers or individual file names in Loom.
function key(s) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        s.accountId,
        s.relPath,
        s.modTime,
        s.totalBytes,
        s.fileCount,
        s.status,
        s.hasDescriptor,
        s.hasEndMarker,
      ]),
    )
    .digest("hex");
}
function finished(s) {
  return (
    s.status === "complete" &&
    s.hasDescriptor === true &&
    s.hasEndMarker === true
  );
}
async function inventory(client) {
  const snapshots = await client.list();
  return snapshots.filter(
    (s) =>
      ["full", "app"].includes(s.kind) &&
      s.accountId &&
      s.relPath &&
      !s.relPath.startsWith("/") &&
      !s.relPath.split("/").some((p) => !p || p === "." || p === ".."),
  );
}

export async function check(client, snapshot) {
  if (!finished(snapshot)) return { state: "unfinished" };
  const manifest = await client.descriptor(snapshot);
  if (
    manifest.parseSource !== "descript.xml" ||
    !Array.isArray(manifest.items) ||
    !manifest.items.length ||
    manifest.items.some((i) => !i.fileName)
  )
    return { state: "manifest" };
  const report = await client.verify(snapshot);
  const items = report.items;
  if (
    report.status !== "passed" ||
    report.failedItems !== 0 ||
    !Array.isArray(items) ||
    report.totalItems !== items.length ||
    report.passedItems !== items.length ||
    items.length < manifest.items.length ||
    !(report.totalBytes > 0) ||
    items.some((i) => i.ok !== true || !["single", "chunked"].includes(i.mode))
  )
    return { state: "failed" };
  const byName = new Map(items.map((i) => [i.fileName, i]));
  for (const file of manifest.items) {
    const result = byName.get(file.fileName);
    if (
      !result ||
      (file.size > 0 && file.size !== result.actualBytes) ||
      (file.md5 && file.md5 !== result.md5) ||
      (file.splitFile && !byName.has(file.splitFile))
    )
      return { state: "failed" };
  }
  // A transfer, deletion or replacement during the pass invalidates this result.
  if (
    !(await inventory(client)).some((s) => key(s) === key(snapshot)) ||
    JSON.stringify(await client.descriptor(snapshot)) !==
      JSON.stringify(manifest)
  )
    return { state: "changed" };
  return {
    state: "checked",
    total: items.length,
    digests: items.filter((i) => i.md5).length,
  };
}

export function apply(ctx) {
  let client;
  try {
    client = receiver(process.env);
  } catch {
    client = undefined;
  }
  const results = new Map();
  let running;
  let disposed = false;
  ctx.onDispose(() => {
    disposed = true;
    results.clear();
    client?.close();
  });

  ctx.registerRoute({
    method: "GET",
    path: "/progress",
    auth: "admin",
    handler: async () => ({ body: { busy: Boolean(running) } }),
  });

  ctx.registerRoute({
    method: "GET",
    path: "/snapshots",
    auth: "admin",
    handler: async () => {
      if (!client)
        return { body: { status: client === null ? "setup" : "offline" } };
      try {
        const rows = (await inventory(client)).map((s) => {
          const id = key(s);
          return {
            id,
            device: s.deviceName,
            kind: s.kind,
            bytes: s.totalBytes,
            time: s.modTime,
            ...(running === id
              ? { state: "checking" }
              : (results.get(id) ?? {
                  state: finished(s) ? "pending" : "unfinished",
                })),
          };
        });
        return { body: { status: "ready", rows, busy: Boolean(running) } };
      } catch {
        return { body: { status: "offline" } };
      }
    },
  });

  ctx.registerRoute({
    method: "POST",
    path: "/verify",
    auth: "admin",
    handler: async ({ body }) => {
      if (!client || disposed)
        return { status: 503, body: { error: "unavailable" } };
      if (running) return { status: 409, body: { error: "busy" } };
      const id = body?.id;
      if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id))
        return { status: 400, body: { error: "invalid_snapshot" } };
      running = id;
      let snapshot;
      try {
        snapshot = (await inventory(client)).find((s) => key(s) === id);
      } catch {
        running = null;
        return { status: 502, body: { error: "offline" } };
      }
      if (!snapshot || !finished(snapshot) || disposed) {
        running = null;
        return { status: 409, body: { error: "snapshot_changed" } };
      }
      // Digest reads can outlast a browser request. Keep one in-flight pass per instance.
      void check(client, snapshot)
        .catch(() => ({ state: "interrupted" }))
        .then((result) => {
          if (!disposed) {
            results.delete(id);
            results.set(id, { ...result, checkedAt: new Date().toISOString() });
            if (results.size > 256) results.delete(results.keys().next().value);
          }
          running = null;
        });
      return { status: 202, body: { accepted: true } };
    },
  });
}
