import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { openMemory } from "./store.mjs";

function invalid() {
  throw new Error("invalid_isolated_memory_root");
}

function inspectTree(dir) {
  for (const entry of readdirSync(dir)) {
    const file = join(dir, entry);
    const stat = lstatSync(file);
    if (stat.isDirectory()) inspectTree(file);
    else if (!stat.isFile() || stat.nlink !== 1) invalid();
  }
}

function canonical(root) {
  if (
    typeof root !== "string" ||
    resolve(root) !== root ||
    realpathSync(root) !== root ||
    !lstatSync(root).isDirectory()
  )
    invalid();
  return root;
}

const contains = (parent, child) => parent === child || child.startsWith(parent + sep);
const methods = [
  "readCore",
  "getIndex",
  "listPages",
  "readPage",
  "writePage",
  "editPage",
  "reorganize",
  "search",
  "remember",
  "recentDaily",
  "forget",
  "history",
  "rollback",
];

// Host-only. No root or method name originates from a tool call or HTTP payload.
export function isolatedFactory(primary) {
  const handles = new Map();
  function openIsolated(root) {
    canonical(root);
    if (root === sep) invalid();
    for (const other of [canonical(primary), ...handles.keys()]) {
      if (contains(other, root) || contains(root, other)) invalid();
    }
    inspectTree(root);
    const store = openMemory(root);
    const handle = {
      close() {
        if (handles.get(root) !== handle) return;
        handles.delete(root);
        store.close();
      },
    };
    for (const name of methods) {
      handle[name] = (...args) => {
        if (handles.get(root) !== handle) throw new Error("memory_closed");
        canonical(root);
        return store[name](...args);
      };
    }
    handles.set(root, handle);
    return Object.freeze(handle);
  }
  return {
    openIsolated,
    close() {
      for (const handle of handles.values()) handle.close();
    },
  };
}
