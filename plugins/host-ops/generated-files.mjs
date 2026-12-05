// deploy/docker-agent/files.mjs
import { constants as flags, existsSync, fstatSync, lstatSync, realpathSync } from "node:fs";
import { link, lstat, mkdir, open, opendir, readdir, realpath, rename, rmdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

// deploy/docker-agent/registry.mjs
var AgentError = class extends Error {
  constructor(code, status2 = 422) {
    super(code);
    this.code = code;
    this.status = status2;
  }
};

// deploy/docker-agent/files.mjs
var maxText = 256 * 1024;
var status = {
  ENOENT: ["file_not_found", 404],
  EEXIST: ["file_exists", 409],
  ENOTEMPTY: ["directory_not_empty", 409],
  EXDEV: ["different_filesystem", 409],
  EACCES: ["file_access_denied", 403],
  EPERM: ["file_access_denied", 403],
  ELOOP: ["symlink_not_allowed", 403],
  ENOTDIR: ["not_a_directory", 422],
  EISDIR: ["not_a_text_file", 422]
};
var folderFlags = flags.O_RDONLY | flags.O_DIRECTORY | flags.O_NOFOLLOW;
var descriptorPaths = process.platform === "linux" && existsSync("/proc/self/fd");
var physicalPaths = /* @__PURE__ */ new WeakMap();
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
var within = (root, path) => path === root || path.startsWith(root + sep);
var decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function fail(code, httpStatus = 422) {
  throw new AgentError(code, httpStatus);
}
function pathname(path) {
  if (typeof path !== "string" || path.length > 4096 || !isAbsolute(path) || /[\u0000-\u001f\u007f\\]/.test(path) || path === "/" || path.split("/").some((part, i) => i > 0 && (!part || part === "." || part === "..")))
    fail("invalid_path");
  return path;
}
function integer(value, fallback, min, max) {
  if (value === void 0 || value === null) return fallback;
  if (typeof value !== "number" && !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail("invalid_number");
  return Number(value);
}
var searchPageBytes = 240 * 1024;
var searchSliceMs = 2500;
function fileSearchPage(query) {
  const offset = integer(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integer(query.get("limit"), 50, 1, Number.MAX_SAFE_INTEGER);
  const minSize = integer(query.get("minSize"), 0, 0, Number.MAX_SAFE_INTEGER);
  const keyword = (query.get("keyword") ?? "").toLowerCase(), suffix = (query.get("suffix") ?? "").toLowerCase();
  const kind = query.get("kind"), links = query.get("links");
  if (keyword.length > 255 || suffix.length > 64 || kind && !["file", "dir", "symlink"].includes(kind) || links != null && !/^[+-]?\d{1,15}$/.test(links)) fail("invalid_filter");
  const items = [];
  let bytes = 0;
  return {
    offset,
    limit,
    needsMetadata: Boolean(minSize || kind || links),
    matchesName(name) {
      const lower = name.toLowerCase();
      return lower.includes(keyword) && lower.endsWith(suffix);
    },
    get full() {
      return items.length >= limit;
    },
    add(row) {
      if (!row || row.size < minSize || kind && row.kind !== kind) return true;
      if (links) {
        const count = Math.abs(Number(links));
        if (!(links[0] === "+" ? row.nlink > count : links[0] === "-" ? row.nlink < count : row.nlink === count))
          return true;
      }
      const size = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (items.length >= limit || bytes + size > searchPageBytes) return false;
      bytes += size;
      items.push(row);
      return true;
    },
    result(position, more) {
      return { items, scanned: Math.max(0, position - offset), truncated: more, nextOffset: more ? position : null };
    }
  };
}
function directoryPage(rows, offset, limit) {
  const items = [];
  let bytes = 0;
  for (let index = offset; index < rows.length && items.length < limit; index++) {
    bytes += Buffer.byteLength(JSON.stringify(rows[index])) + 1;
    if (bytes > searchPageBytes) break;
    items.push(rows[index]);
  }
  return {
    items,
    total: rows.length,
    truncated: false,
    nextOffset: offset + items.length < rows.length ? offset + items.length : null
  };
}
function boundedText(text, offset, truncated) {
  const fits = (end) => Buffer.byteLength(JSON.stringify(text.slice(0, end))) <= searchPageBytes;
  if (!fits(text.length)) {
    let lo = 0, hi = text.length;
    while (lo < hi) {
      const end = Math.ceil((lo + hi) / 2);
      if (fits(end)) lo = end;
      else hi = end - 1;
    }
    if (/[\uD800-\uDBFF]/.test(text[lo - 1] ?? "")) lo--;
    text = text.slice(0, lo);
    truncated = true;
  }
  return { text, offset, nextOffset: offset + Buffer.byteLength(text), truncated };
}
function boolean(value) {
  if (value === void 0) return false;
  if (typeof value !== "boolean") fail("invalid_request");
  return value;
}
function info(stat, path) {
  return {
    name: basename(path),
    path,
    kind: stat.isDirectory() ? "dir" : stat.isSymbolicLink() ? "symlink" : stat.isFile() ? "file" : "other",
    size: Number(stat.size),
    mtime: stat.mtime.toISOString(),
    inode: String(stat.ino),
    nlink: Number(stat.nlink),
    mode: (Number(stat.mode) & 4095).toString(8).padStart(4, "0")
  };
}
async function at(parent, name) {
  return lstat(join(fdPath(parent), name), { bigint: true }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}
function regular(stat) {
  if (!stat?.isFile()) fail("not_a_text_file");
}
async function textChunk(path, limit, offset) {
  const file = await open(path, flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK);
  try {
    const stat = await file.stat();
    regular(stat);
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await file.read(buffer, 0, limit, offset);
    const truncated = offset + bytesRead < stat.size;
    let text;
    try {
      text = decode.decode(buffer.subarray(0, bytesRead), { stream: truncated });
    } catch {
      fail("not_a_text_file");
    } finally {
      try {
        decode.decode();
      } catch {
      }
    }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) fail("not_a_text_file");
    return boundedText(text, offset, truncated);
  } finally {
    await file.close();
  }
}
async function createFiles(fileRoots, fileDeniedPaths = []) {
  if (!Array.isArray(fileRoots) || fileRoots.length > 16 || !Array.isArray(fileDeniedPaths) || fileDeniedPaths.length > 100)
    throw new Error("Invalid file roots");
  const roots = await Promise.all([...new Set(fileRoots.map(pathname))].map(async (path) => ({ path, real: await realpath(path) })));
  if (roots.some((root) => root.real === "/")) throw new Error("File root cannot be /");
  if (roots.some((root, i) => roots.some((other, j) => i !== j && (within(root.path, other.path) || within(root.real, other.real)))))
    throw new Error("File roots cannot overlap");
  roots.sort((a, b) => b.path.length - a.path.length);
  const denied = [...new Set((await Promise.all(fileDeniedPaths.map(async (value) => {
    const path = pathname(value);
    return [path, await realpath(path).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return path;
    })];
  }))).flat())];
  const blocked = (path) => denied.some((item) => within(item, path));
  const physical = (root, path) => join(root.real, relative(root.path, path));
  const protectedPath = (root, path) => blocked(path) || blocked(physical(root, path));
  function locate(input) {
    const path = pathname(input);
    const root = roots.find((item) => within(item.path, path));
    const parts = root && relative(root.path, path).split(sep).filter(Boolean);
    if (!root || protectedPath(root, path)) fail("file_path_forbidden", 403);
    return { root, path, parts };
  }
  async function withDir(root, parts, operation) {
    let dir = await openDirectory(root.real);
    try {
      for (const part of parts) {
        const next = await openDirectory(join(fdPath(dir), part));
        await dir.close();
        dir = next;
      }
      return await operation(dir);
    } finally {
      await dir.close();
    }
  }
  function withParent(input, operation) {
    const { root, path, parts } = locate(input);
    if (!parts.length) fail("file_root_protected", 403);
    const name = parts.pop();
    return withDir(root, parts, (parent) => operation(parent, name, path, root));
  }
  function list(input, query, signal) {
    const { root, path, parts } = locate(input);
    const limit = integer(query.get("limit"), 100, 1, Number.MAX_SAFE_INTEGER);
    const offset = integer(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
    const sort = query.get("sort") ?? "name";
    if (!["name", "size", "mtime"].includes(sort)) fail("invalid_sort");
    return withDir(root, parts, async (dir) => {
      const rows = [];
      const handle = await opendir(fdPath(dir));
      for await (const member of handle) {
        signal?.throwIfAborted();
        const child = join(path, member.name);
        if (protectedPath(root, child)) continue;
        const stat2 = await at(dir, member.name);
        if (stat2) rows.push(info(stat2, child));
      }
      rows.sort((a, b) => (sort === "size" ? b.size - a.size : sort === "mtime" ? b.mtime.localeCompare(a.mtime) : 0) || a.name.localeCompare(b.name, void 0, { numeric: true }));
      return directoryPage(rows, offset, limit);
    });
  }
  function stat(input) {
    const { root, path, parts } = locate(input);
    if (!parts.length) return withDir(root, [], async (dir) => info(await dir.stat({ bigint: true }), path));
    return withParent(path, async (dir, name) => {
      const value = await at(dir, name);
      if (!value) fail("file_not_found", 404);
      return info(value, path);
    });
  }
  async function traverse(root, parts, path, visit, signal) {
    let scanned = 0;
    async function walk(dir, folder) {
      const handle = await opendir(fdPath(dir));
      for await (const member of handle) {
        signal?.throwIfAborted();
        scanned++;
        const child = join(folder, member.name);
        if (protectedPath(root, child)) continue;
        const stat2 = await at(dir, member.name);
        if (!stat2) continue;
        visit(stat2, child);
        if (!stat2.isDirectory()) continue;
        const subdir = await openDirectory(join(fdPath(dir), member.name)).catch((error) => {
          if (!["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) throw error;
        });
        if (!subdir) continue;
        try {
          await walk(subdir, child);
        } finally {
          await subdir.close();
        }
      }
    }
    await withDir(root, parts, (dir) => walk(dir, path));
    return scanned;
  }
  async function search(path, query, signal) {
    const { root, path: base, parts } = locate(path);
    const page = fileSearchPage(query);
    let position = 0, deadline;
    async function walk(dir, folder) {
      const members = await readdir(fdPath(dir), { withFileTypes: true });
      members.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      for (const member of members) {
        signal?.throwIfAborted();
        const child = join(folder, member.name);
        if (protectedPath(root, child)) continue;
        if (position >= page.offset) {
          if (page.full || deadline !== void 0 && Date.now() >= deadline) return true;
          deadline ??= Date.now() + searchSliceMs;
          if (page.matchesName(member.name)) {
            const stat2 = await at(dir, member.name);
            if (stat2 && !page.add(info(stat2, child))) return true;
          }
        }
        position++;
        if (!member.isDirectory()) continue;
        const subdir = await openDirectory(join(fdPath(dir), member.name)).catch((error) => {
          if (!["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) throw error;
        });
        if (!subdir) continue;
        try {
          if (await walk(subdir, child)) return true;
        } finally {
          await subdir.close();
        }
      }
      return false;
    }
    const more = await withDir(root, parts, (dir) => walk(dir, base));
    return page.result(position, more);
  }
  async function diskUsage(path, query, signal) {
    const { root, path: base, parts } = locate(path);
    const limit = integer(query.get("limit"), 15, 1, 200);
    const bins = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Set(), unique = /* @__PURE__ */ new Set();
    let totalBytes = 0;
    const scanned = await traverse(root, parts, base, (stat2, path2) => {
      const head = join(base, relative(base, path2).split(sep)[0]);
      const inode = stat2.dev + ":" + stat2.ino;
      const bytes = Number(stat2.blocks) * 512;
      if (!unique.has(inode)) {
        unique.add(inode);
        totalBytes += bytes;
      }
      const key = head + ":" + inode;
      if (seen.has(key)) return;
      seen.add(key);
      bins.set(head, (bins.get(head) ?? 0) + bytes);
    }, signal);
    return {
      items: [...bins].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([path2, bytes]) => ({ path: path2, bytes })),
      totalBytes,
      scanned,
      truncated: false
    };
  }
  function makeDirectory(input) {
    const recursive = boolean(input.recursive);
    if (!recursive) return withParent(input.path, (parent, name) => mkdir(join(fdPath(parent), name), { mode: 493 }));
    const { root, parts } = locate(input.path);
    return withDir(root, [], async (first) => {
      let current = first;
      try {
        for (const part of parts) {
          const next = join(fdPath(current), part);
          await mkdir(next, { mode: 493 }).catch((error) => {
            if (error.code !== "EEXIST") throw error;
          });
          const opened = await openDirectory(next);
          if (current !== first) await current.close();
          current = opened;
        }
      } finally {
        if (current !== first) await current.close();
      }
    });
  }
  function transfer(input, hardlink) {
    const overwrite = boolean(input.overwrite);
    if (input.from === input.to) fail("same_path");
    return withParent(input.from, (sourceDir, from, fromPath, fromRoot) => withParent(input.to, async (targetDir, to, toPath, toRoot) => {
      const source = join(fdPath(sourceDir), from), target = join(fdPath(targetDir), to);
      const before = await at(sourceDir, from);
      if (!before) fail("file_not_found", 404);
      if (!before.isFile() && !before.isDirectory()) fail("symlink_not_allowed", 403);
      if (before.isDirectory() && [fromPath, toPath, physical(fromRoot, fromPath), physical(toRoot, toPath)].some((path) => denied.some((item) => within(path, item))))
        fail("file_path_forbidden", 403);
      if (hardlink && !before.isFile()) fail("not_a_file");
      if (before.dev !== (await targetDir.stat({ bigint: true })).dev) fail("different_filesystem", 409);
      const existing = await at(targetDir, to);
      if (existing && (!overwrite || hardlink)) fail("file_exists", 409);
      if (existing?.isSymbolicLink()) fail("symlink_not_allowed", 403);
      if (hardlink) return link(source, target);
      if (overwrite) return rename(source, target);
      if (before.isDirectory()) await mkdir(target, { mode: 448 });
      else await link(source, target);
      const claimed = await at(targetDir, to);
      try {
        if ((await at(sourceDir, from))?.ino !== before.ino || !before.isDirectory() && claimed?.ino !== before.ino) fail("file_changed", 409);
        if (before.isDirectory()) await rename(source, target);
        else await unlink(source);
      } catch (error) {
        if (claimed && (await at(targetDir, to))?.ino === claimed.ino)
          await (before.isDirectory() ? rmdir(target) : unlink(target)).catch(() => {
          });
        throw error;
      }
    }));
  }
  function write(input) {
    const { text } = input;
    if (typeof text !== "string" || Buffer.byteLength(text) > maxText || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) fail("invalid_text");
    return withParent(input.path, async (parent, name) => {
      const current = await at(parent, name);
      const target = join(fdPath(parent), name);
      if (current) {
        regular(current);
        await textChunk(target, maxText, 0);
      }
      const stage = join(fdPath(parent), ".loom-write-" + randomUUID());
      const file = await open(stage, "wx", current ? Number(current.mode) & 511 : 420);
      try {
        try {
          await file.writeFile(text);
          await file.sync();
        } finally {
          await file.close();
        }
        if (current) {
          if ((await at(parent, name))?.ino !== current.ino) fail("file_changed", 409);
          await rename(stage, target);
        } else await link(stage, target);
      } finally {
        await unlink(stage).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    });
  }
  function remove(input, signal) {
    const recursive = boolean(input.recursive);
    return withParent(input.path, async (parent, name, path, root) => {
      const value = await at(parent, name);
      if (!value) fail("file_not_found", 404);
      const expected = input.expectedInode;
      if (expected !== void 0 && String(value.ino) !== expected) fail("file_changed", 409);
      const before = info(value, path);
      async function check(dir, member, path2, deleting) {
        signal?.throwIfAborted();
        if (protectedPath(root, path2)) fail("file_path_forbidden", 403);
        const target = join(fdPath(dir), member);
        const meta = await at(dir, member);
        if (!meta) return;
        if (meta.dev !== value.dev) fail("different_filesystem", 409);
        if (!meta.isDirectory()) {
          if (deleting) await unlink(target);
          return;
        }
        if (recursive) {
          const children = await openDirectory(target);
          try {
            const handle = await opendir(fdPath(children));
            for await (const entry of handle) await check(children, entry.name, join(path2, entry.name), deleting);
          } finally {
            await children.close();
          }
        }
        if (deleting) await rmdir(target);
      }
      if (recursive) await check(parent, name, path, false);
      await check(parent, name, path, true);
      return { deleted: before };
    });
  }
  async function request(method, endpoint, query, input, signal) {
    try {
      if (!roots.length) fail("files_disabled", 404);
      if (method === "GET") {
        const path = query.get("path");
        switch (endpoint) {
          case "/files/list":
            return await list(path, query, signal);
          case "/files/stat":
            return await stat(path);
          case "/files/search":
            return await search(path, query, signal);
          case "/files/du":
            return await diskUsage(path, query, signal);
          case "/files/read":
            return await withParent(path, (dir, name) => textChunk(
              join(fdPath(dir), name),
              integer(query.get("limit"), 64 * 1024, 4, maxText),
              integer(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER)
            ));
        }
      }
      if (method === "DELETE" && endpoint === "/files") return await remove(input, signal);
      if (method !== "POST") fail("file_route_not_found", 404);
      switch (endpoint) {
        case "/files/mkdir":
          await makeDirectory(input);
          break;
        case "/files/move":
          await transfer(input, false);
          break;
        case "/files/hardlink":
          await transfer(input, true);
          break;
        case "/files/write":
          await write(input);
          break;
        default:
          fail("file_route_not_found", 404);
      }
      return { ok: true };
    } catch (error) {
      if (status[error.code]) fail(...status[error.code]);
      throw error;
    }
  }
  return { request, fileRoots: roots.map((item) => item.path) };
}
export {
  boundedText,
  createFiles,
  directoryPage,
  fileSearchPage,
  searchPageBytes,
  searchSliceMs
};
