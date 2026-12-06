import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { externalMetadata, externalText } from "./external-text.mjs";
import { filePath, pageInfo, replaceLinks, requirePage, safeMarkdown, wikiFiles, wikiMarkdown, wikiPath } from "./wiki.mjs";
import { revisionLog } from "./revisions.mjs";

const documents = { user: "USER.md", memory: "MEMORY.md" };
const dateFile = /^\d{4}-\d{2}-\d{2}\.md$/;
const sourcePattern = /^[a-z0-9][a-z0-9._:-]{1,63}$/;
const dayMs = 86400000;
const marker = /^<!-- loom-memory ([A-Za-z0-9_-]+) -->[ \t]*\n/gm;
const MAX_DOC = 512_000;
const clean = (value, length) => typeof value === "string"
  ? [...value.normalize("NFC").replace(/[\p{Cc}]/gu, char => "\t\n\r".includes(char) ? char : "").replace(/\r\n?/g, "\n").trim()].slice(0, length).join("")
  : "";
const titleLines = (value, max) => clean(value, max).replace(/\s+/g, " ");
const fingerprint = value => createHash("sha256").update(value).digest("hex");
const int = (value, fallback, max) => Math.max(1, Math.min(max, Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback));
const literal = input => input.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

function sections(markdown, file, updatedAt) {
  const found = [...markdown.matchAll(marker)];
  const lines = [{ start: 0, headerEnd: 0 }, ...found.map(match => ({
    start: match.index, headerEnd: match.index + match[0].length, meta: match[1],
  }))];
  return lines.map(({ start, headerEnd, meta }, index) => {
    const end = lines[index + 1]?.start ?? markdown.length;
    let info = {};
    if (meta) {
      try { info = JSON.parse(Buffer.from(meta, "base64url").toString("utf8")) ?? {}; }
      catch { /* An edited marker can be indexed as ordinary Markdown. */ }
    }
    const raw = markdown.slice(headerEnd, end).trim();
    const content = meta ? raw.replace(/^> [^\n]*\n+/, "").trim() : raw;
    if (!content || /^# [^\n]+$/.test(content) && !meta) return undefined;
    const date = file.startsWith("daily/") ? file.slice(6, 16) : undefined;
    const archive = /^sources\/([^/]+)\/([^/]+)\.md$/.exec(file);
    return {
      id: /^[a-f0-9-]{36}$/.test(info.id) ? info.id : "doc-" + fingerprint(file + ":" + start).slice(0, 24),
      kind: archive ? "external" : date ? "daily" : meta ? "fact" : "core", date: archive?.[2] ?? date,
      title: titleLines(info.title, 100) || file, content,
      createdAt: typeof info.createdAt === "string" ? info.createdAt : updatedAt,
      source: archive?.[1] ?? (titleLines(info.source, 80) || "manual"),
      tags: Array.isArray(info.tags) ? info.tags.map(tag => titleLines(tag, 40)).filter(Boolean).slice(0, 16) : [],
      ...(archive && { occurredAt: info.occurredAt, meta: externalMetadata(info.meta) }),
      dedupKey: titleLines(info.dedupKey, 200) || undefined, start, end,
    };
  }).filter(Boolean);
}

export function openMemory(root, { now = Date.now } = {}) {
  const nowIso = () => new Date(now()).toISOString();
  const daily = join(root, "daily");
  const archives = join(root, "sources");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory()) throw new Error("invalid_memory_path");
  mkdirSync(daily, { recursive: true, mode: 0o700 });
  mkdirSync(archives, { recursive: true, mode: 0o700 });
  if (![daily, archives].every(path => lstatSync(path).isDirectory())) throw new Error("invalid_memory_source");
  const db = new DatabaseSync(join(root, "memory.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE IF NOT EXISTS documents (file TEXT PRIMARY KEY, stamp TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, file TEXT NOT NULL, content TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL, details TEXT NOT NULL, dedup_key TEXT)");
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS search_entries USING fts5(id UNINDEXED, title, content, tokenize = 'trigram')");
  db.exec(`CREATE TABLE IF NOT EXISTS pages (file TEXT PRIMARY KEY, info TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organize_material (seq INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT UNIQUE, digest TEXT NOT NULL);`);
  const allPages = db.prepare("SELECT info FROM pages ORDER BY file");
  const pageRow = db.prepare("SELECT info FROM pages WHERE file = ?");
  const setPage = db.prepare("INSERT OR REPLACE INTO pages VALUES (?,?)");
  const deletePage = db.prepare("DELETE FROM pages WHERE file = ?");
  const materialDigest = db.prepare("SELECT digest FROM organize_material WHERE entry_id = ?");
  const setMaterial = db.prepare("INSERT OR REPLACE INTO organize_material(entry_id,digest) VALUES (?,?)");
  const selectDoc = db.prepare("SELECT stamp FROM documents WHERE file = ?");
  const setDoc = db.prepare("INSERT OR REPLACE INTO documents VALUES (?, ?)");
  const deleteDoc = db.prepare("DELETE FROM documents WHERE file = ?");
  const clearFts = db.prepare("DELETE FROM search_entries WHERE id IN (SELECT id FROM entries WHERE file = ?)");
  const clearRows = db.prepare("DELETE FROM entries WHERE file = ?");
  const insert = db.prepare("INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const insertFts = db.prepare("INSERT INTO search_entries VALUES (?, ?, ?)");
  const getRow = db.prepare("SELECT file, details FROM entries WHERE id = ?");
  const recentDuplicate = db.prepare("SELECT id FROM entries WHERE content = ? AND created_at >= ? AND file = ? LIMIT 1");
  const getDedup = db.prepare("SELECT id FROM entries WHERE dedup_key = ? LIMIT 1");
  const getExternal = db.prepare("SELECT id FROM entries WHERE dedup_key = ? AND source = ? AND file GLOB 'sources/*' LIMIT 1");
  const core = Object.values(documents);
  for (const file of core) {
    const path = filePath(root, file, { missing: true });
    try { writeFileSync(path, "# " + file.replace(".md", "") + "\n", { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }

  function read(file) { return readFileSync(filePath(root, file), "utf8"); }
  function optionalRead(file) {
    try { return read(file); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }
  function stamp(file) {
    const stat = statSync(filePath(root, file), { bigint: true });
    if (stat.size > BigInt(MAX_DOC * 4)) throw new Error("memory_document_too_large");
    return { stamp: [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":"), at: new Date(Number(stat.mtimeMs)).toISOString() };
  }
  function replace(file, markdown) {
    if (markdown === null) { unlinkSync(filePath(root, file)); return; }
    const target = filePath(root, file, { create: true, missing: true });
    if (markdown.length > MAX_DOC) throw new Error("memory_document_too_large");
    const tmp = target + "." + randomUUID() + ".next";
    writeFileSync(tmp, markdown, { flag: "wx", mode: 0o600 });
    try { renameSync(tmp, target); }
    catch (error) { unlinkSync(tmp); throw error; }
  }
  const revisions = revisionLog(db, { read: optionalRead, write: replace }, nowIso);
  function change(updates, action, actor, summary) {
    const revisionIds = revisions.change(updates, { action, actor, summary });
    sync();
    return revisionIds;
  }
  const pages = () => allPages.all().map(({ info }) => JSON.parse(info));
  const metadata = file => JSON.parse(pageRow.get(file)?.info ?? "null");
  function sync() {
    const dayFiles = readdirSync(daily, { withFileTypes: true })
      .filter(entry => entry.isFile() && dateFile.test(entry.name)).map(entry => "daily/" + entry.name);
    const files = new Map([...core, ...dayFiles, ...archiveFiles(), ...wikiFiles(root)]
      .map(file => [file, stamp(file)]));
    const dirty = [...files].filter(([file, stat]) => selectDoc.get(file)?.stamp !== stat.stamp || !pageRow.get(file));
    const removed = db.prepare("SELECT file FROM documents").all().filter(({ file }) => !files.has(file));
    if (!dirty.length && !removed.length) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const file of [...dirty.map(([file]) => file), ...removed.map(item => item.file)]) {
        clearFts.run(file);
        clearRows.run(file);
        deleteDoc.run(file);
        deletePage.run(file);
      }
      for (const [file, stat] of dirty) {
        const markdown = read(file);
        const info = pageInfo(file, markdown, stat.at);
        const body = info.layer === "wiki" ? markdown.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, "") : markdown;
        setPage.run(file, JSON.stringify(info));
        const pageSections = sections(info.layer === "wiki" && !body.trim() ? info.summary || info.title : body, file, stat.at);
        for (const section of pageSections) {
          if (getRow.get(section.id)) continue;
          const { content, source, createdAt, dedupKey } = section;
          const title = info.layer === "wiki" ? info.title : section.title;
          insert.run(section.id, file, content, title, source, createdAt, JSON.stringify(section), dedupKey ?? null);
          insertFts.run(section.id, title, info.layer === "wiki" ? [info.summary, info.tags.join(" "), content].join("\n") : content);
          if (info.layer === "daily" || info.layer === "external") {
            const digest = fingerprint(JSON.stringify([content, title, source, section.tags]));
            if (materialDigest.get(section.id)?.digest !== digest) setMaterial.run(section.id, digest);
          }
        }
        setDoc.run(file, stat.stamp);
      }
      db.exec("DELETE FROM organize_material WHERE entry_id NOT IN (SELECT id FROM entries)");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const publicItem = ({ details }, score) => {
    const { start, end, dedupKey, ...item } = JSON.parse(details);
    return typeof score === "number" ? { ...item, score } : item;
  };
  function sourceFiles(source) {
    return readdirSync(join(archives, source), { withFileTypes: true })
      .filter(entry => entry.isFile() && dateFile.test(entry.name)).map(entry => "sources/" + source + "/" + entry.name);
  }
  const isoDay = at => new Date(at).toISOString().slice(0, 10);
  function retention(source) {
    try {
      const file = join(archives, source, ".retention");
      if (!lstatSync(file).isFile()) return 365;
      const days = Number(readFileSync(file, "utf8"));
      return Number.isInteger(days) && days >= 7 && days <= 365 ? days : 365;
    } catch (error) { if (error.code !== "ENOENT") throw error; return 365; }
  }
  function archiveFiles() {
    return readdirSync(archives, { withFileTypes: true }).flatMap(entry => {
      if (!entry.isDirectory() || !sourcePattern.test(entry.name)) return [];
      const cutoff = isoDay(now() - (retention(entry.name) - 1) * dayMs);
      return sourceFiles(entry.name).filter(file => {
        if (file.slice(-13, -3) >= cutoff) return true;
        revisions.purge(file, "system:retention");
        return false;
      });
    });
  }
  function append(file, entries, actor) {
    let previous = "";
    try {
      if (!lstatSync(join(root, file)).isFile()) throw new Error("invalid_memory_document");
      previous = read(file).trimEnd();
    }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const body = entries.map(({ section, content }) => {
      const description = [section.occurredAt ?? section.createdAt, section.source, section.title, ...section.tags].filter(Boolean).join(" · ");
      return "<!-- loom-memory " + Buffer.from(JSON.stringify(section)).toString("base64url") + " -->\n> " + description + "\n\n" + content + "\n";
    }).join("\n");
    const content = (previous || "# " + file.split("/").at(-1).replace(/\.md$/, "")) + "\n\n" + body;
    revisions.change(new Map([[file, content]]), { action: "append", actor });
  }

  function readPage(path) {
    requirePage(path);
    sync();
    const item = metadata(path);
    if (!item) throw new Error("invalid_memory_page");
    const logical = path.replace(/^archive\//, "");
    const backlinks = pages().filter(other => !other.archived && other.links.includes(logical))
      .map(({ path, title }) => ({ path, title }));
    return { ...item, content: read(path), backlinks };
  }
  function savePage({ path, content, expectedHash, createOnly, ...fields }, actor, action) {
    requirePage(path);
    if (path.startsWith("archive/")) throw new Error("invalid_memory_path");
    const previous = optionalRead(path);
    if (createOnly && previous !== null) throw new Error("memory_page_exists");
    if (expectedHash !== undefined && (previous === null || expectedHash !== fingerprint(previous)))
      throw new Error("memory_revision_conflict");
    const markdown = core.includes(path) ? safeMarkdown(content, previous ?? "") : wikiMarkdown(path, content, fields, nowIso(), previous);
    const revisionIds = change(new Map([[path, markdown]]), action, actor);
    return { ...readPage(path), revisionIds };
  }

  return {
    close: () => db.close(),
    async readCore() {
      return { user: read(documents.user), memory: read(documents.memory), updatedAt: core.map(file => stamp(file).at).sort().at(-1) };
    },
    async saveCore(target, content, actor) {
      if (!Object.hasOwn(documents, target) || typeof content !== "string") throw new Error("invalid_memory_document");
      const file = documents[target];
      change(new Map([[file, safeMarkdown(content, read(file))]]), "write", actor);
      return this.readCore();
    },
    listPages({ layer, category, tag, updatedSince, includeArchived = false } = {}) {
      sync();
      return pages().filter(item => (item.layer === "core" || item.layer === "wiki") &&
        (!layer || item.layer === layer) && (!category || item.category === category) &&
        (!tag || item.tags.includes(tag)) && (!updatedSince || item.updatedAt >= updatedSince) && (includeArchived || !item.archived))
        .map(({ hash, links, sources, ...item }) => item);
    },
    getIndex() {
      sync();
      const selected = pages().filter(item => !item.archived && (item.layer === "core" || item.layer === "wiki"));
      const hash = fingerprint(JSON.stringify(selected.map(item => [item.path, item.hash])));
      return { hash, indexHash: hash, pages: selected.map(({ hash, links, sources, ...item }) => item) };
    },
    readPage,
    writePage(input, actor) { return savePage(input, actor, "write"); },
    editPage({ path, oldText, newText, replaceAll, ...fields }, actor) {
      const { content } = readPage(path);
      if (typeof oldText !== "string" || !oldText || typeof newText !== "string") throw new Error("invalid_memory_edit");
      const pos = content.indexOf(oldText);
      if (pos < 0) throw new Error("memory_text_not_found");
      if (!replaceAll && content.indexOf(oldText, pos + 1) >= 0) throw new Error("memory_text_ambiguous");
      const next = replaceAll ? content.replaceAll(oldText, () => newText) : content.slice(0, pos) + newText + content.slice(pos + oldText.length);
      return savePage({ path, content: next, ...fields }, actor, "edit");
    },
    reorganize({ action, from, to, paths, ...fields }, actor) {
      if (!["move", "merge", "archive", "restore"].includes(action)) throw new Error("invalid_memory_reorganization");
      const merging = action === "merge", archived = action === "restore";
      const inputs = merging ? [...new Set(paths ?? [])] : [from];
      if (merging && (inputs.length < 2 || inputs.length > 30)) throw new Error("invalid_memory_reorganization");
      const fromFiles = inputs.map(path => readPage(wikiPath(path, archived)));
      const target = action === "archive" ? wikiPath("archive/" + from, true)
        : archived ? wikiPath(to ?? from.slice(8)) : wikiPath(to);
      if (inputs.includes(target) && !merging || !inputs.includes(target) && optionalRead(target) !== null)
        throw new Error("memory_page_exists");
      const changes = new Map(inputs.filter(path => path !== target).map(path => [path, null]));
      const moves = new Map([...changes.keys()].map(file => [file, target]));
      let content = fromFiles[0].content;
      if (merging) {
        const merged = fromFiles.map(page => page.content.replace(/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/, "").trim());
        content = merged.join("\n\n");
        fields = { title: fromFiles[0].title, tags: fromFiles.flatMap(page => page.tags),
          sources: fromFiles.flatMap(page => page.sources), ...fields };
      }
      if (action === "move" || merging) {
        content = replaceLinks(content, moves);
        for (const item of pages().filter(item => !item.archived && !inputs.includes(item.path) && item.links.some(link => moves.has(link))))
          changes.set(item.path, replaceLinks(read(item.path), moves));
      }
      changes.set(target, action === "archive" && !Object.values(fields).some(value => value !== undefined) ? content
        : wikiMarkdown(target, content, fields, nowIso(), fromFiles[0].content));
      const revisionIds = change(changes, action, actor, target);
      return { ...readPage(target), revisionIds };
    },
    history({ path, before, limit } = {}) {
      if (path !== undefined) requirePage(path);
      const count = int(limit, 30, 60);
      const entries = revisions.history({ path, before: int(before, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), limit: count + 1 });
      return { entries: entries.slice(0, count), nextBefore: entries.length > count ? entries[count - 1].id : null };
    },
    rollback(id, actor) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error("invalid_memory_revision");
      const revisionIds = revisions.rollback(id, actor);
      sync();
      return { revisionIds };
    },
    revisionCursor: revisions.cursor,
    revisionsSince: revisions.since,
    materialSince(after = 0, limit = 36) {
      sync();
      const items = db.prepare(`SELECT m.seq,e.file,e.details FROM organize_material m
        JOIN entries e ON e.id=m.entry_id WHERE m.seq>? ORDER BY m.seq LIMIT ?`).all(after, limit);
      return { items: items.map(row => ({ ...publicItem(row), path: row.file })), maxSeq: items.at(-1)?.seq ?? after };
    },
    async remember(input, actor) {
      const target = input.target ?? "daily";
      if (target !== "daily" && !Object.hasOwn(documents, target)) throw new Error("invalid_memory_target");
      const content = externalText(input.content, 4000);
      if (!content) throw new Error("empty_memory");
      sync();
      const createdAt = nowIso();
      const dedupKey = titleLines(input.dedupKey, 200);
      const file = target === "daily" ? "daily/" + createdAt.slice(0,10) + ".md" : documents[target];
      const previous = (dedupKey && getDedup.get(dedupKey)) ||
        recentDuplicate.get(content, new Date(now() - 7 * dayMs).toISOString(), file);
      if (previous) return { id: previous.id, deduplicated: true };
      const section = { id: randomUUID(), createdAt, title: titleLines(externalText(input.title, 100), 100),
        source: titleLines(externalText(input.source, 80), 80) || "manual", dedupKey,
        tags: [...new Set((Array.isArray(input.tags) ? input.tags : []).map(tag => titleLines(externalText(tag, 40), 40)).filter(Boolean))].slice(0, 16) };
      append(file, [{ section, content }], actor);
      sync();
      return { id: section.id };
    },
    async ingest(source, items, { retentionDays = 365 } = {}) {
      if (typeof source !== "string" || !sourcePattern.test(source) || !Array.isArray(items) || items.length > 100 ||
        !Number.isInteger(retentionDays) || retentionDays < 7 || retentionDays > 365) throw new Error("invalid_memory_source");
      const createdAt = new Date(now()).toISOString();
      const cutoff = isoDay(now() - (retentionDays - 1) * dayMs);
      const prepared = items.map(item => {
        const dedup = typeof item?.dedupKey === "string" && item.dedupKey.trim();
        const time = item?.occurredAt === undefined ? now() : new Date(item.occurredAt).valueOf();
        if (!dedup || dedup.length > 500 || !Number.isFinite(time) || time > now() + dayMs ||
          !Number.isFinite(new Date(time).valueOf())) throw new Error("invalid_memory_item");
        const content = externalText(item.content, 4000);
        if (!content) throw new Error("empty_memory");
        const occurredAt = new Date(time).toISOString(), day = occurredAt.slice(0, 10);
        const tags = [...new Set((Array.isArray(item.tags) ? item.tags : []).slice(0, 16)
          .map(tag => titleLines(externalText(tag, 40), 40)).filter(Boolean))];
        return { day, content, section: { id: randomUUID(), source, createdAt, occurredAt,
          title: titleLines(externalText(item.title, 100), 100), tags, meta: externalMetadata(item.meta),
          dedupKey: "external:" + fingerprint(source + "\0" + dedup) } };
      });
      const folder = join(archives, source);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      if (!lstatSync(folder).isDirectory()) throw new Error("invalid_memory_source");
      if (retention(source) !== retentionDays) replace("sources/" + source + "/.retention", String(retentionDays));
      sync();
      const groups = new Map(), seen = new Set(), result = { inserted: 0, duplicates: 0, expired: 0 };
      for (const item of prepared) {
        if (item.day < cutoff) { result.expired++; continue; }
        const key = item.section.dedupKey;
        if (seen.has(key) || getExternal.get(key, source)) { result.duplicates++; continue; }
        seen.add(key);
        const day = groups.get(item.day) ?? [];
        day.push(item);
        groups.set(item.day, day);
        result.inserted++;
      }
      for (const [day, entries] of groups) append("sources/" + source + "/" + day + ".md", entries, "source:" + source);
      sync();
      return result;
    },
    async listSources() {
      sync();
      return db.prepare("SELECT source AS sourceId, COUNT(*) AS count, MAX(created_at) AS lastWrittenAt FROM entries WHERE file GLOB 'sources/*' GROUP BY source ORDER BY source").all()
        .map(row => ({ ...row }));
    },
    async browseSource(source, limit = 80) {
      if (!sourcePattern.test(source ?? "")) throw new Error("invalid_memory_source");
      sync();
      return db.prepare("SELECT details FROM entries WHERE source = ? AND file GLOB 'sources/*' ORDER BY file DESC, rowid DESC LIMIT ?")
        .all(source, int(limit, 80, 250)).map(row => publicItem(row));
    },
    async purgeSource(source, actor = "human:admin") {
      if (typeof source !== "string" || !sourcePattern.test(source)) throw new Error("invalid_memory_source");
      const folder = join(archives, source);
      try { if (!lstatSync(folder).isDirectory()) throw new Error("invalid_memory_source"); }
      catch (error) { if (error.code === "ENOENT") { sync(); return { removed: 0 }; } throw error; }
      const files = sourceFiles(source);
      for (const file of files) revisions.purge(file, actor);
      sync();
      return { removed: files.length };
    },
    async search(query, options = {}) {
      sync();
      const input = clean(query, 280);
      if (!input) return [];
      const phrases = input.split(/[\s\p{P}]+/u).filter(Boolean);
      const segments = [...segmenter.segment(input)].filter(item => item.isWordLike && item.segment.length > 1 && /\p{Script=Han}/u.test(item.segment));
      const words = [...new Set([input, ...phrases.slice(0, 8), ...segments.map(item => item.segment)])].slice(0, 14);
      const fts = words.filter(word => [...word].length >= 3).map(word => '"' + word.replaceAll('"', '""') + '"');
      const source = titleLines(options.source, 80);
      const tags = Array.isArray(options.tags) ? options.tags.filter(tag => typeof tag === "string").slice(0, 16) : [];
      const byPath = new Map(pages().map(item => [item.path, item]));
      const fits = (row, score) => {
        const item = publicItem(row, score);
        const info = byPath.get(row.file);
        if (!info || info.archived && !options.includeArchived || options.layer && info.layer !== options.layer ||
            options.category && info.category !== options.category || source && item.source !== source) return;
        const combined = [...new Set([...item.tags, ...info.tags])];
        if (!tags.every(tag => combined.includes(tag))) return;
        const title = info.layer === "wiki" ? info.title : item.title;
        const start = Math.max(0, item.content.toLowerCase().indexOf(words.find(word => item.content.toLowerCase().includes(word.toLowerCase()))?.toLowerCase() ?? "") - 70);
        return { ...item, title, tags: combined, path: row.file, layer: info.layer, category: info.category,
          date: item.date ?? info.updatedAt.slice(0, 10), summary: info.summary,
          snippet: externalText(item.content.slice(start), 420), updatedAt: info.updatedAt, archived: info.archived };
      };
      const scores = new Map();
      if (fts.length) {
        for (const row of db.prepare("SELECT e.file,e.details FROM search_entries JOIN entries e ON e.id = search_entries.id WHERE search_entries MATCH ? ORDER BY rank").iterate(fts.join(" OR "))) {
          const item = fits(row, 3);
          if (item) scores.set(item.id, item);
        }
      }
      const cond = "content LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR file LIKE ? ESCAPE '\\'";
      const args = words.flatMap(word => Array(3).fill("%" + literal(word) + "%"));
      for (const row of db.prepare("SELECT file,details FROM entries WHERE " + words.map(() => cond).join(" OR ")).iterate(...args)) {
        const item = fits(row);
        if (!item) continue;
        const haystack = (item.title + "\n" + item.content + "\n" + item.summary + " " + item.tags.join(" ")).toLowerCase();
        const hits = words.filter(word => haystack.includes(word.toLowerCase())).length;
        const age = Math.max(0, (now() - Date.parse(item.createdAt)) / dayMs);
        const layerWeight = { core: 3, wiki: 2, daily: 1, external: 0 }[item.layer];
        item.score = (scores.get(item.id)?.score ?? 0) + hits + (haystack.includes(input.toLowerCase()) ? 2 : 0) +
          layerWeight + (Number.isFinite(age) ? 1 / (1 + age / 14) : 0);
        scores.set(item.id, item);
      }
      return [...scores.values()].sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt)).slice(0, int(options.limit, 8, 30));
    },
    async recentDaily(days = 7, limit = 50) {
      sync();
      const cutoff = "daily/" + isoDay(now() - (int(days, 7, 366) - 1) * dayMs);
      const rows = db.prepare("SELECT details FROM entries WHERE file LIKE 'daily/%' AND file >= ? ORDER BY file DESC, created_at DESC LIMIT ?").all(cutoff, int(limit, 50, 250));
      return rows.map(row => publicItem(row));
    },
    async forget(id, actor) {
      sync();
      const row = getRow.get(id);
      if (!row || metadata(row.file)?.layer === "wiki") return { removed: false };
      const { start, end } = JSON.parse(row.details);
      const markdown = read(row.file);
      change(new Map([[row.file, markdown.slice(0, start) + markdown.slice(end)]]), "forget", actor);
      return { removed: true };
    },
  };
}
