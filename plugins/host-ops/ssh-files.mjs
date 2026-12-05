import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { quote, runSsh, startSsh } from "./commands.mjs";
import { boundedText, directoryPage, fileSearchPage, searchPageBytes, searchSliceMs } from "./generated-files.mjs";

const byteLimit = 256 * 1024;
const fail = code => { throw Error(code); };
const decode = (value, encoding = "base64") => Buffer.from(value, encoding).toString("utf8");
const num = (value, fallback, min, max) => {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < min || result > max) fail("invalid_number");
  return result;
};

// Only this fixed script runs remotely. Request values are positional arguments,
// and file content is transported separately as base64.
const filesScript = readFileSync(new URL("./ssh-files.sh", import.meta.url), "utf8");
const walker = filesScript.slice(filesScript.indexOf("export LC_ALL"), filesScript.indexOf("\nop=$1")) +
  '\nfor item do row "$item"; done';

function parseRow(line, realPrefix, path) {
  const [, name, kind, inode, links, size, date, mode, blocks, dev] = line.split(" ");
  const physical = decode(name);
  const logical = realPrefix ? join(path, relative(realPrefix, physical)) : path;
  return { name: basename(logical), path: logical, kind, inode, nlink: Number(links), size: Number(size),
    mtime: new Date(Number(date) * 1000).toISOString(), mode: mode.padStart(4, "0"), blocks: Number(blocks), dev };
}

function listing(rows, operation, input) {
  const { path } = input;
  const limit = num(input.limit, operation === "list" ? 100 : 15,
    1, operation === "list" ? Number.MAX_SAFE_INTEGER : 200);
  const publicRow = ({ blocks, dev, ...row }) => row;
  if (operation === "list") {
    const offset = num(input.offset, 0, 0, Number.MAX_SAFE_INTEGER), sort = input.sort ?? "name";
    if (!["name","size","mtime"].includes(sort)) fail("invalid_sort");
    rows.sort((a,b) => (sort === "size" ? b.size - a.size : sort === "mtime" ? b.mtime.localeCompare(a.mtime) : 0) ||
      a.name.localeCompare(b.name, undefined, { numeric: true }));
    return directoryPage(rows.map(publicRow), offset, limit);
  }
  const bins = new Map(), seen = new Set(), unique = new Set();
  let totalBytes = 0;
  for (const row of rows) {
    const head = join(path, relative(path, row.path).split("/")[0]), inode = row.dev + ":" + row.inode;
    if (!unique.has(inode)) { unique.add(inode); totalBytes += row.blocks * 512; }
    const key = head + ":" + inode;
    if (seen.has(key)) continue;
    seen.add(key);
    bins.set(head, (bins.get(head) ?? 0) + row.blocks * 512);
  }
  return { items: [...bins].sort((a,b) => b[1]-a[1]).slice(0,limit).map(([path,bytes]) => ({ path,bytes })),
    totalBytes, scanned: rows.length, truncated: false };
}

const shellRequest = args => "sh -s -- " + args.map(quote).join(" ");
const rowPattern = /^row \S+ \w+ \d+ \d+ \d+ -?\d+ \d+ \d+ \d+$/;

async function listRemote(target, args, operation, input, signal) {
  const { child, result } = startSsh(target, shellRequest(args), { stdin: filesScript, signal, piped: true });
  const rows = [];
  let base, error;
  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (line.startsWith("base ")) base = decode(line.slice(5));
    else if (base && rowPattern.test(line)) rows.push(parseRow(line, base, input.path));
    else if (/^error [a-z_]+$/.test(line)) error = line.slice(6);
  }
  if (error) fail(error);
  const outcome = await result;
  if (!base || !outcome.ok || outcome.stderr) fail("ssh_files_unavailable");
  return listing(rows, operation, input);
}

async function* searchPaths(stdout) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stdout) {
    const data = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let from = 0, end;
    while ((end = data.indexOf(0, from)) !== -1) {
      yield data.toString("utf8", from, end);
      from = end + 1;
    }
    pending = data.subarray(from);
  }
  if (pending.length) {
    const message = pending.toString().trim();
    fail(/^error [a-z_]+$/.test(message) ? message.slice(6) : "ssh_files_unavailable");
  }
}

async function searchStats(target, args, candidates, source, path, signal) {
  const rows = new Map();
  let batch = [], bytes = 0;
  async function load() {
    if (!batch.length) return;
    const result = await runSsh(target, shellRequest([...args, ...batch]), {
      stdin: filesScript, signal, cap: 2 * searchPageBytes,
    });
    if (!result.ok) fail("ssh_files_unavailable");
    for (const line of result.stdout.split("\n")) {
      if (!rowPattern.test(line)) continue;
      const { blocks, dev, ...row } = parseRow(line, source, path);
      rows.set(row.path, row);
    }
  }
  for (const { location } of candidates) {
    const size = Buffer.byteLength(quote(location)) + 1;
    // Stay within the OS argument size for the remote shell request.
    if (bytes + size > 48 * 1024) {
      await load();
      batch = [];
      bytes = 0;
    }
    batch.push(location);
    bytes += size;
  }
  await load();
  return rows;
}

async function listByName(target, args, input, signal) {
  const { child, result } = startSsh(target, shellRequest(["list-paths", ...args.slice(1)]),
    { stdin: filesScript, signal, piped: true });
  const names = [];
  let source;
  for await (const path of searchPaths(child.stdout)) {
    if (!source) { source = path; continue; }
    const location = relative(source, path);
    if (!location || location === ".." || location.includes("/")) fail("ssh_files_unavailable");
    names.push(location);
  }
  const outcome = await result;
  if (!source || !outcome.ok) fail("ssh_files_unavailable");
  names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const offset = num(input.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = num(input.limit, 100, 1, Number.MAX_SAFE_INTEGER);
  const candidates = [];
  let bytes = 0;
  for (let index=offset; index<names.length && candidates.length<limit; index++) {
    const location = names[index];
    bytes += Buffer.byteLength(input.path) + 2 * Buffer.byteLength(location) + 160;
    if (candidates.length && bytes > searchPageBytes) break;
    candidates.push({ location, index });
  }
  const stats = await searchStats(target, ["search-stats", ...args.slice(1)], candidates, source, input.path, signal);
  const rows = candidates.flatMap(({ location, index }) => {
    const row = stats.get(join(input.path, location));
    return row ? [{ row, index }] : [];
  });
  const page = directoryPage(rows.map(({ row }) => row), 0, limit);
  const end = rows[page.items.length]?.index ?? offset + candidates.length;
  return { ...page, total: names.length, nextOffset: end < names.length ? end : null };
}

async function searchRemote(target, args, input, signal) {
  const page = fileSearchPage(new URLSearchParams(input));
  const candidates = [];
  let source, position = 0, estimatedBytes = 0, more = false, deadline, result;
  const process = startSsh(target, shellRequest(args), { stdin: filesScript, signal, piped: true });
  try {
    for await (const path of searchPaths(process.child.stdout)) {
      if (!source) { source = path; continue; }
      if (position < page.offset) { position++; continue; }
      if ((deadline !== undefined && Date.now() >= deadline) || (!page.needsMetadata && candidates.length >= page.limit)) {
        more = true;
        break;
      }
      deadline ??= Date.now() + searchSliceMs;
      const location = relative(source, path);
      if (!location || location === ".." || location.startsWith("../") || isAbsolute(location))
        fail("ssh_files_unavailable");
      if (page.matchesName(basename(location))) {
        estimatedBytes += Buffer.byteLength(path) + 160;
        if (candidates.length && estimatedBytes > searchPageBytes) { more = true; break; }
        candidates.push({ location, position });
      }
      position++;
    }
  } finally {
    if (more || !process.child.stdout.readableEnded) process.child.kill();
    result = await process.result;
  }
  if (!source || (!more && !result.ok)) fail("ssh_files_unavailable");
  const stats = await searchStats(target, ["search-stats", ...args.slice(1)], candidates, source, input.path, signal);
  for (const { location, position } of candidates) {
    if (!page.add(stats.get(join(input.path, location)))) return page.result(position, true);
  }
  return page.result(position, more);
}

export async function remoteFile(target, operation, input, roots, signal) {
  const { path = input.from, to = "", recursive, overwrite, text, expectedInode } = input;
  const rootFor = path => roots.find(root => path === root || path.startsWith(root + "/")) ?? "";
  const offset = operation === "read" ? num(input.offset, 0, 0, Number.MAX_SAFE_INTEGER) : 0;
  const limit = operation === "read" ? num(input.limit, 65536, 4, byteLimit) : 0;
  const deadline = AbortSignal.timeout(["list", "du", "search"].includes(operation) ? 28000 : 15000);
  let script = filesScript;
  if (operation === "write") {
    if (typeof text !== "string" || Buffer.byteLength(text) > byteLimit ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) fail("invalid_text");
    // Large writes can exceed a remote shell's argument limit.
    script = script.replace("'LOOM_WRITE_DATA'", quote(Buffer.from(text).toString("base64")));
  }
  const args = operation === "probe" ? ["probe", ...roots] : [operation, path, rootFor(path), to, rootFor(to),
    String(operation === "move" ? overwrite === true : recursive === true), String(limit), String(offset),
    operation === "write" ? randomUUID() : expectedInode ?? "", walker];
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (operation === "search") return searchRemote(target, args, input, stop);
  if (operation === "list" && (input.sort === undefined || input.sort === "name"))
    return listByName(target, args, input, stop);
  if (operation === "list" || operation === "du") return listRemote(target, args, operation, input, stop);
  const result = await runSsh(target, shellRequest(args), {
    stdin: script, signal: stop, cap: 12 * 1024 * 1024,
  });
  const lines = result.stdout.trimEnd().split("\n");
  const error = lines.find(line => /^error [a-z_]+$/.test(line));
  if (error) fail(error.slice(6));
  if (!result.ok && !result.clipped) fail("ssh_files_unavailable");
  if (operation === "probe") return Object.fromEntries(lines.filter(line => line.startsWith("ready "))
    .map(line => [decode(line.slice(6)), true]));
  if (operation === "read") {
    const size = Number(lines[0].split(" ")[3]), bytes = Buffer.from(lines[1] ?? "", "base64");
    const truncated = offset + bytes.length < size;
    let content;
    try { content = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(bytes, { stream: truncated }); }
    catch { fail("not_a_text_file"); }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(content)) fail("not_a_text_file");
    return boundedText(content, offset, truncated);
  }
  if (operation === "stat" || operation === "delete") {
    const { blocks, dev, ...row } = parseRow(lines[0], null, path);
    return operation === "stat" ? row : { deleted: row };
  }
  return { ok: true };
}
