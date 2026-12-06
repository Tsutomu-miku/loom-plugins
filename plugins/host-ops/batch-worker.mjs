import { constants as flags, existsSync, fstatSync, lstatSync, realpathSync } from "node:fs";
import { link, lstat, mkdir, open, opendir, readdir, realpath, rename, rmdir, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

const maxText = 256 * 1024;
const folderFlags = flags.O_RDONLY | flags.O_DIRECTORY | flags.O_NOFOLLOW;
const descriptorPaths = process.platform === "linux" && existsSync("/proc/self/fd");
const physicalPaths = new WeakMap();
function fdPath(handle) {
  if (descriptorPaths) return "/proc/self/fd/" + handle.fd;
  const path = physicalPaths.get(handle);
  const opened = fstatSync(handle.fd, { bigint: true });
  const current = lstatSync(path, { bigint: true });
  if (realpathSync(path) !== path || current.ino !== opened.ino || current.dev !== opened.dev)
    fail("file_changed", 409);
  return path;
}
async function openDirectory(path) {
  const handle = await open(path, folderFlags);
  if (!descriptorPaths) physicalPaths.set(handle, path);
  return handle;
}
const within = (root, path) => path === root || path.startsWith(root + sep);
function fail(code, httpStatus = 422) { throw Object.assign(new Error(code), { status: httpStatus }); }
function pathname(path) {
  if (typeof path !== "string" || path.length > 4096 || !isAbsolute(path) || /[\u0000-\u001f\u007f\\]/.test(path) ||
      path === "/" || path.split("/").some((part, i) => i > 0 && (!part || part === "." || part === "..")))
    fail("invalid_path");
  return path;
}
function info(stat, path) {
  return { name: basename(path), path, kind: stat.isDirectory() ? "dir" : stat.isSymbolicLink() ? "symlink" : stat.isFile() ? "file" : "other",
    size: Number(stat.size), mtime: stat.mtime.toISOString(), inode: String(stat.ino), nlink: Number(stat.nlink),
    mode: (Number(stat.mode) & 0o7777).toString(8).padStart(4, "0") };
}
async function at(parent, name) {
  return lstat(join(fdPath(parent), name), { bigint: true }).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
}
function regular(stat) {
  if (!stat?.isFile()) fail("not_a_text_file");
}
export async function createBatch(fileRoots, fileDeniedPaths = []) {
  if (!Array.isArray(fileRoots) || fileRoots.length > 16 || !Array.isArray(fileDeniedPaths) || fileDeniedPaths.length > 100)
    throw new Error("Invalid file roots");
  const roots = await Promise.all([...new Set(fileRoots.map(pathname))].map(async path => ({ path, real: await realpath(path) })));
  if (roots.some(root => root.real === "/")) throw new Error("File root cannot be /");
  if (roots.some((root, i) => roots.some((other, j) => i !== j && (within(root.path, other.path) || within(root.real, other.real)))))
    throw new Error("File roots cannot overlap");
  roots.sort((a, b) => b.path.length - a.path.length);
  const denied = [...new Set((await Promise.all(fileDeniedPaths.map(async value => {
    const path = pathname(value);
    return [path, await realpath(path).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return path;
    })];
  }))).flat())];
  const blocked = path => denied.some(item => within(item, path));
  const physical = (root, path) => join(root.real, relative(root.path, path));
  const protectedPath = (root, path) => blocked(path) || blocked(physical(root, path));
  function locate(input) {
    const path = pathname(input);
    const root = roots.find(item => within(item.path, path));
    const parts = root && relative(root.path, path).split(sep).filter(Boolean);
    if (!root || protectedPath(root, path)) fail("file_path_forbidden", 403);
    return { root, path, parts };
  }
  async function withDir(root, parts, operation) {
    // Keep every traversed directory open and resolve each child relative to its
    // parent descriptor. Replacing a path with a symlink cannot redirect I/O.
    let dir = await openDirectory(root.real);
    try {
      for (const part of parts) {
        const next = await openDirectory(join(fdPath(dir), part));
        await dir.close();
        dir = next;
      }
      return await operation(dir);
    } finally { await dir.close(); }
  }
  function withParent(input, operation) {
    const { root, path, parts } = locate(input);
    if (!parts.length) fail("file_root_protected", 403);
    const name = parts.pop();
    return withDir(root, parts, parent => operation(parent, name, path, root));
  }
  function makeDirectory(input) {
    const recursive = input.recursive === true;
    if (!recursive) return withParent(input.path, (parent, name) => mkdir(join(fdPath(parent), name), { mode: 0o755 }));
    const { root, parts } = locate(input.path);
    return withDir(root, [], async first => {
      let current = first;
      try {
        for (const part of parts) {
          const next = join(fdPath(current), part);
          await mkdir(next, { mode: 0o755 }).catch(error => { if (error.code !== "EEXIST") throw error; });
          const opened = await openDirectory(next);
          if (current !== first) await current.close();
          current = opened;
        }
      } finally { if (current !== first) await current.close(); }
    });
  }
  function transfer(input, hardlink) {
    const overwrite = input.overwrite === true;
    if (input.from === input.to) fail("same_path");
    return withParent(input.from, (sourceDir, from, fromPath, fromRoot) =>
      withParent(input.to, async (targetDir, to, toPath, toRoot) => {
      const source = join(fdPath(sourceDir), from), target = join(fdPath(targetDir), to);
      const before = await at(sourceDir, from);
      if (!before) fail("file_not_found", 404);
      if (!before.isFile() && !before.isDirectory()) fail("symlink_not_allowed", 403);
      if (before.isDirectory() && [fromPath, toPath, physical(fromRoot, fromPath), physical(toRoot,toPath)]
        .some(path => denied.some(item => within(path, item))))
        fail("file_path_forbidden", 403);
      if (hardlink && !before.isFile()) fail("not_a_file");
      if (before.dev !== (await targetDir.stat({ bigint: true })).dev) fail("different_filesystem", 409);
      const existing = await at(targetDir, to);
      if (existing && (!overwrite || hardlink)) fail("file_exists", 409);
      if (existing?.isSymbolicLink()) fail("symlink_not_allowed", 403);
      if (hardlink) return link(source, target);
      if (overwrite) return rename(source, target);
      // Claim the destination exclusively before touching the source.
      if (before.isDirectory()) await mkdir(target, { mode: 0o700 });
      else await link(source, target);
      const claimed = await at(targetDir, to);
      try {
        if ((await at(sourceDir, from))?.ino !== before.ino ||
            (!before.isDirectory() && claimed?.ino !== before.ino)) fail("file_changed", 409);
        if (before.isDirectory()) await rename(source, target);
        else await unlink(source);
      } catch (error) {
        if (claimed && (await at(targetDir, to))?.ino === claimed.ino)
          await (before.isDirectory() ? rmdir(target) : unlink(target)).catch(() => {});
        throw error;
      }
    }));
  }
  function write(input) {
    const { text } = input;
    if (typeof text !== "string" || Buffer.byteLength(text) > maxText ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) fail("invalid_text");
    return withParent(input.path, async (parent, name) => {
      const current = await at(parent, name);
      const target = join(fdPath(parent), name);
      if (current) regular(current);
      const stage = join(fdPath(parent), ".loom-write-" + randomUUID());
      const file = await open(stage, "wx", current ? Number(current.mode) & 0o777 : 0o644);
      try {
        try { await file.writeFile(text); await file.sync(); } finally { await file.close(); }
        if (current) {
          if ((await at(parent, name))?.ino !== current.ino) fail("file_changed", 409);
          await rename(stage, target);
        } else await link(stage, target);
      } finally { await unlink(stage).catch(error => { if (error.code !== "ENOENT") throw error; }); }
    });
  }
  function remove(input, signal) {
    const recursive = input.recursive === true;
    return withParent(input.path, async (parent, name, path, root) => {
      const value = await at(parent, name);
      if (!value) fail("file_not_found", 404);
      const expected = input.expectedInode;
      if (expected !== undefined && String(value.ino) !== expected) fail("file_changed", 409);
      const before = info(value, path);
      async function check(dir, member, path, deleting) {
        signal?.throwIfAborted();
        if (protectedPath(root, path)) fail("file_path_forbidden", 403);
        const target = join(fdPath(dir), member);
        const meta = await at(dir, member);
        if (!meta) return;
        if (meta.dev !== value.dev) fail("different_filesystem", 409);
        if (!meta.isDirectory()) { if (deleting) await unlink(target); return; }
        if (recursive) {
          const children = await openDirectory(target);
          try {
            const handle = await opendir(fdPath(children));
            for await (const entry of handle) await check(children, entry.name, join(path, entry.name), deleting);
          } finally { await children.close(); }
        }
        if (deleting) await rmdir(target);
      }
      if (recursive) await check(parent, name, path, false);
      await check(parent, name, path, true);
      return { deleted: before };
    });
  }

  function version(meta) {
    return [meta.dev, meta.ino, meta.mode, meta.size, meta.mtimeNs].map(String);
  }
  function excludesDescendants(path, root) {
    if ([path,physical(root,path)].some(base => denied.some(item => within(base,item)))) fail("file_path_forbidden",403);
  }
  async function snapshot(path, recursive = false) {
    const entry = locate(path);
    if (!entry.parts.length) fail("file_root_protected",403);
    if (recursive) excludesDescendants(path, entry.root);
    return withParent(path, async (dir, name) => {
      const meta = await at(dir,name);
      if (!meta) return null;
      if (meta.isSymbolicLink()) fail("symlink_not_allowed",403);
      const state = version(meta);
      let bytes = Number(meta.size);
      if (recursive && meta.isDirectory()) {
        const digest = createHash("sha256");
        bytes = 0;
        async function visit(parent, member, subpath) {
          if (protectedPath(entry.root,subpath)) fail("file_path_forbidden",403);
          const child = await at(parent, member);
          if (!child || child.dev !== meta.dev) fail("file_changed",409);
          digest.update(JSON.stringify([subpath, version(child)]));
          if (!child.isDirectory()) {
            if (child.nlink === 1n) bytes += Number(child.blocks) * 512;
            return;
          }
          const handle = await openDirectory(join(fdPath(parent), member));
          try {
            for (const filename of (await readdir(fdPath(handle))).sort()) {
              await visit(handle, filename, join(subpath, filename));
            }
          } finally { await handle.close(); }
        }
        await visit(dir, name, path);
        state.push(digest.digest("hex"));
      }
      return {state, bytes};
    }).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
  }
  async function inspect(operation) {
    switch (operation.op) {
      case "move":
      case "hardlink": {
        const source = await snapshot(operation.from);
        if (!source) fail("file_not_found",404);
        const destination = await snapshot(operation.to);
        if (destination && (operation.op === "hardlink" || !operation.overwrite)) fail("file_exists",409);
        return [source,destination];
      }
      default: {
        const target = await snapshot(operation.path, operation.op === "delete" && operation.recursive);
        if (!target && operation.op === "delete") fail("file_not_found",404);
        return [target];
      }
    }
  }
  async function checkOperations(operations) {
    const states = [];
    for (const operation of operations) states.push(await inspect(operation));
    return states;
  }
  async function execute(operations, states) {
    const results = [];
    // Revalidate each path near the operation. Earlier operations may affect only
    // the parent or link count of another entry, which is handled as a conflict.
    for (const [index,operation] of operations.entries()) {
      try {
        if (JSON.stringify(await inspect(operation)) !== JSON.stringify(states[index])) fail("file_changed",409);
        switch (operation.op) {
          case "mkdir": await makeDirectory(operation); break;
          case "move": await transfer(operation, false); break;
          case "hardlink": await transfer(operation, true); break;
          case "write": await write(operation); break;
          case "delete": await remove({...operation,expectedInode: states[index][0].state[1]}); break;
        }
        results.push({index, status:"applied"});
      } catch (error) {
        results.push({index, status:"failed", error: /^[a-z_]+$/.test(error.message) ? error.message : error.code || "operation_failed"});
      }
    }
    return results;
  }
  return {checkOperations, execute};
}

export async function main({directories, excluded, operations, states}) {
  try {
    const batch = await createBatch(directories, excluded);
    const data = states ? {results:await batch.execute(operations, states)} : {states:await batch.checkOperations(operations)};
    console.log(JSON.stringify(data));
  } catch (error) {
    console.log(JSON.stringify({error:/^[a-z_]+$/.test(error.message) ? error.message : error.code || "operation_failed"}));
  }
}
