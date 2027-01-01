import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { apply, check } from "../plugins/hyperos-backup/host.mjs";
import { receiver } from "../plugins/hyperos-backup/receiver.mjs";

const snapshot = {
  accountId: "private-account",
  relPath: "backups/AllBackup/20270101",
  deviceName: "Test",
  kind: "full",
  hasDescriptor: true,
  hasEndMarker: true,
  status: "complete",
  totalBytes: 5,
  fileCount: 3,
  modTime: "2027-01-01T01:00:00Z",
};
const manifest = {
  parseSource: "descript.xml",
  items: [{ fileName: "private.bak", size: 5 }],
};
const report = {
  status: "passed",
  totalItems: 1,
  passedItems: 1,
  failedItems: 0,
  totalBytes: 5,
  items: [
    { mode: "chunked", fileName: "private.bak", ok: true, actualBytes: 5 },
  ],
};
const client = {
  list: async () => [snapshot],
  descriptor: async () => manifest,
  verify: async () => report,
};

test("incomplete and fallback snapshots never reach the expensive verifier", async () => {
  const forbidden = async () => assert.fail("must not verify");
  assert.equal(
    (
      await check(
        { ...client, verify: forbidden },
        { ...snapshot, hasEndMarker: false },
      )
    ).state,
    "unfinished",
  );
  for (const desc of [
    { ...manifest, parseSource: "fallback" },
    { ...manifest, items: [] },
  ])
    assert.equal(
      (
        await check(
          { ...client, verify: forbidden, descriptor: async () => desc },
          snapshot,
        )
      ).state,
      "manifest",
    );
});

test("rejects inconsistent coverage and snapshots changed during a read", async () => {
  for (const invalid of [
    { items: [] },
    { status: "warning" },
    { totalBytes: 0 },
    { failedItems: 1 },
    { items: [{ ...report.items[0], fileName: "other" }] },
  ])
    assert.equal(
      (
        await check(
          { ...client, verify: async () => ({ ...report, ...invalid }) },
          snapshot,
        )
      ).state,
      "failed",
    );
  assert.equal(
    (
      await check(
        { ...client, list: async () => [{ ...snapshot, fileCount: 4 }] },
        snapshot,
      )
    ).state,
    "changed",
  );
  assert.deepEqual(await check(client, snapshot), {
    state: "checked",
    total: 1,
    digests: 0,
  });
});

test("no outbound default or clear-text remote credentials", () => {
  assert.equal(receiver({}), null);
  for (const url of [
    "http://example.org",
    "https://example.org/path",
    "https://foo:bar@example.org",
  ])
    assert.throws(() =>
      receiver({
        LOOM_HYPERVAULT_URL: url,
        LOOM_HYPERVAULT_PASSWORD_FILE: "fixture",
      }),
    );
});

test("admin-only inventory redacts identities, uses session auth, serializes verification and rejects arbitrary paths", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "loom-hv-"));
  const password = join(dir, "pass");
  await writeFile(password, "fixture");
  let calls = 0;
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (value) => res.end(JSON.stringify(value));
    if (url.pathname === "/api/v1/auth/status")
      return send({ authRequired: true });
    let body = "";
    for await (const chunk of req) body += chunk;
    if (url.pathname === "/api/v1/auth/login") {
      assert.equal(JSON.parse(body).password, "fixture");
      res.setHeader("Set-Cookie", "hv_session=test; HttpOnly");
      return send({ ok: true });
    }
    assert.equal(req.headers.cookie, "hv_session=test");
    if (url.pathname === "/api/v1/backups")
      return send({ snapshots: [snapshot] });
    if (url.pathname === "/api/v1/backups/descriptor") {
      assert.equal(url.searchParams.get("path"), snapshot.relPath);
      return send(manifest);
    }
    assert.equal(url.pathname, "/api/v1/backups/verify");
    assert.deepEqual(JSON.parse(body), {
      accountId: snapshot.accountId,
      path: snapshot.relPath,
      checkMd5: true,
    });
    calls++;
    await pending;
    return send(report);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const saved = process.env;
  process.env = {
    ...saved,
    LOOM_HYPERVAULT_URL: "http://127.0.0.1:" + server.address().port,
    LOOM_HYPERVAULT_PASSWORD_FILE: password,
  };
  const routes = {};
  let dispose;
  t.after(async () => {
    release();
    dispose?.();
    process.env = saved;
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  apply({
    registerRoute: (r) => {
      assert.equal(r.auth, "admin");
      routes[r.path] = r.handler;
    },
    onDispose: (fn) => {
      dispose = fn;
    },
  });
  const list = async () => (await routes["/snapshots"]()).body;
  const initial = await list();
  assert.doesNotMatch(
    JSON.stringify(initial),
    /private|backups\/|fixture|session/,
  );
  const id = initial.rows[0].id;
  assert.equal(
    (await routes["/verify"]({ body: { path: "/etc" } })).status,
    400,
  );
  assert.equal(
    (await routes["/verify"]({ body: { id: "0".repeat(64) } })).status,
    409,
  );
  assert.equal(
    (await routes["/verify"]({ body: { id, path: "ignored" } })).status,
    202,
  );
  assert.equal((await routes["/verify"]({ body: { id } })).status, 409);
  release();
  for (let i = 0; i < 100 && (await routes["/progress"]()).body.busy; i++)
    await delay(10);
  assert.equal((await list()).rows[0].state, "checked");
  assert.equal(calls, 1);
});
