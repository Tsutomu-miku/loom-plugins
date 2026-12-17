import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { apply as installMemory } from "../plugins/memory/host.mjs";
import { isolatedFactory } from "../plugins/memory/isolated.mjs";
import { openMemory } from "../plugins/memory/store.mjs";

const samplePath = "wiki/math/log.md";

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "loom-memory-isolated-"));
  const primaryDir = join(root, "primary");
  const primary = openMemory(primaryDir);
  const factory = isolatedFactory(primaryDir);
  primary.writePage({ path: samplePath, content: "primary-only-secret" });
  const initialHash = primary.getIndex().hash;
  t.after(() => {
    factory.close();
    assert.equal(primary.getIndex().hash, initialHash);
    primary.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, primaryDir, primary, factory };
}

test("isolatedFactory rejects overlap, traversal, aliases, and linked files while isolating FTS and revisions", async t => {
  const { root, primaryDir, primary, factory } = setup(t);
  const dirA = join(root, "isolated-a");
  const dirB = join(root, "isolated-b");
  mkdirSync(dirA);
  mkdirSync(dirB);
  symlinkSync(dirA, join(root, "alias"));

  for (const bad of [
    root,
    primaryDir,
    join(primaryDir, "daily"),
    ".",
    `${dirA}/../isolated-a`,
    join(root, "alias"),
  ]) {
    assert.throws(() => factory.openIsolated(bad), /invalid_isolated_memory_root/);
  }
  assert.throws(() => factory.openIsolated(join(root, "missing")), { code: "ENOENT" });

  for (const linkFn of [symlinkSync, linkSync]) {
    const unsafe = join(root, linkFn.name);
    mkdirSync(unsafe);
    linkFn(join(primaryDir, "memory.sqlite"), join(unsafe, "memory.sqlite"));
    assert.throws(() => factory.openIsolated(unsafe), /invalid_isolated_memory_root/);
  }

  const handleA = factory.openIsolated(dirA);
  const handleB = factory.openIsolated(dirB);
  assert.throws(() => factory.openIsolated(join(dirA, "daily")), /invalid_isolated_memory_root/);
  assert.throws(() => handleA.readPage("../primary/USER.md"), /invalid_memory_path/);
  assert.equal(handleA.ingest, undefined);

  handleA.writePage({ path: samplePath, content: "logarithm alpha-only" });
  const edited = handleA.editPage({ path: samplePath, oldText: "alpha-only", newText: "beta-isolated" });
  assert.ok(handleA.history({ path: samplePath }).entries.length >= 2);
  assert.equal((await handleA.search("beta-isolated")).length, 1);
  assert.equal((await handleA.search("primary-only-secret")).length, 0);
  for (const other of [primary, handleB]) {
    assert.equal((await other.search("beta-isolated")).length, 0);
  }

  handleA.rollback(edited.revisionIds[0]);
  assert.match(handleA.readPage(samplePath).content, /alpha-only/);

  const saved = await handleA.remember({ content: "remembered-in-a" });
  assert.equal((await handleB.forget(saved.id)).removed, false);
  assert.equal((await handleA.forget(saved.id)).removed, true);

  handleA.close();
  assert.throws(() => handleA.readCore(), /memory_closed/);
  assert.match(factory.openIsolated(dirA).readPage(samplePath).content, /alpha-only/);
  assert.equal(handleB.history().entries.length, 0);
});

test("memory host plugin exposes openIsolated on its service and closes isolated handles on dispose", t => {
  const root = mkdtempSync(join(tmpdir(), "loom-memory-host-isolated-"));
  const primaryDir = join(root, "primary");
  const isolatedDir = join(root, "isolated");
  mkdirSync(primaryDir);
  mkdirSync(isolatedDir);
  const services = new Map();
  const disposers = [];

  t.after(() => {
    for (const dispose of disposers) dispose();
    rmSync(root, { recursive: true, force: true });
  });

  installMemory({
    dataDir: primaryDir,
    provideService(name, service) { services.set(name, service); },
    onDispose(fn) { disposers.push(fn); },
    registerAction() {},
    registerRoute() {},
    getService() { return null; },
    kv: { get() { return null; }, set() {} },
  });

  const service = services.get("memory");
  assert.equal(typeof service.openIsolated, "function");

  const handle = service.openIsolated(isolatedDir);
  handle.writePage({ path: samplePath, content: "host-isolated-note" });
  assert.match(handle.readPage(samplePath).content, /host-isolated-note/);
  assert.equal(service.listPages({ layer: "wiki" }).length, 0);

  for (const dispose of disposers.splice(0)) dispose();
  assert.throws(() => handle.readCore(), /memory_closed/);
});
