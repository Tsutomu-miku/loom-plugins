import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const documents = { user: "USER.md", memory: "MEMORY.md" };
const dateFile = /^\d{4}-\d{2}-\d{2}\.md$/;
const marker = /^<!-- loom-memory ([A-Za-z0-9_-]+) -->[ \t]*\n/gm;
const MAX_DOC = 512_000;
const clean = (value, length) => typeof value === "string"
  ? [...value.normalize("NFC").replace(/[\p{Cc}]/gu, char => "\t\n\r".includes(char) ? char : "").replace(/\r\n?/g, "\n").trim()].slice(0, length).join("")
  : "";
const titleLines = (value, max) => clean(value, max).replace(/\s+/g, " ");
const fingerprint = value => createHash("sha256").update(value).digest("hex");
const int = (value, fallback, max) => Math.max(1, Math.min(max, Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback));
const literal = input => input.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
const nowIso = () => new Date().toISOString();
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
    return {
      id: /^[a-f0-9-]{36}$/.test(info.id) ? info.id : "doc-" + fingerprint(file + ":" + start).slice(0, 24),
      kind: date ? "daily" : meta ? "fact" : "core", date,
      title: titleLines(info.title, 100) || file, content,
      createdAt: typeof info.createdAt === "string" ? info.createdAt : updatedAt,
      source: titleLines(info.source, 80) || "manual",
      tags: Array.isArray(info.tags) ? info.tags.map(tag => titleLines(tag, 40)).filter(Boolean).slice(0, 16) : [],
      dedupKey: titleLines(info.dedupKey, 200) || undefined, start, end,
    };
  }).filter(Boolean);
}

export function openMemory(root) {
  const daily = join(root, "daily");
  mkdirSync(daily, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(root, "memory.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE IF NOT EXISTS documents (file TEXT PRIMARY KEY, stamp TEXT NOT NULL)");
  db.exec("CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, file TEXT NOT NULL, content TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL, details TEXT NOT NULL, dedup_key TEXT)");
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS search_entries USING fts5(id UNINDEXED, title, content, tokenize = 'trigram')");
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
  const core = Object.values(documents);
  for (const file of core) {
    try { writeFileSync(join(root, file), "# " + file.replace(".md", "") + "\n", { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }

  function read(file) { return readFileSync(join(root, file), "utf8"); }
  function stamp(file) {
    const stat = statSync(join(root, file), { bigint: true });
    if (stat.size > BigInt(MAX_DOC * 4)) throw new Error("memory_document_too_large");
    return { stamp: [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":"), at: new Date(Number(stat.mtimeMs)).toISOString() };
  }
  function replace(file, markdown) {
    const target = join(root, file);
    if (markdown.length > MAX_DOC) throw new Error("memory_document_too_large");
    const tmp = target + "." + randomUUID() + ".next";
    writeFileSync(tmp, markdown, { flag: "wx", mode: 0o600 });
    renameSync(tmp, target);
  }
  function sync() {
    const files = new Map([...core, ...readdirSync(daily).filter(file => dateFile.test(file)).map(file => "daily/" + file)]
      .map(file => [file, stamp(file)]));
    const dirty = [...files].filter(([file, stat]) => selectDoc.get(file)?.stamp !== stat.stamp);
    const removed = db.prepare("SELECT file FROM documents").all().filter(({ file }) => !files.has(file));
    if (!dirty.length && !removed.length) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const file of [...dirty.map(([file]) => file), ...removed.map(item => item.file)]) {
        clearFts.run(file);
        clearRows.run(file);
        deleteDoc.run(file);
      }
      for (const [file, stat] of dirty) {
        for (const section of sections(read(file), file, stat.at)) {
          if (getRow.get(section.id)) continue;
          const { content, title, source, createdAt, dedupKey } = section;
          insert.run(section.id, file, content, title, source, createdAt, JSON.stringify(section), dedupKey ?? null);
          insertFts.run(section.id, title, content);
        }
        setDoc.run(file, stat.stamp);
      }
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
  function append(file, section, content) {
    let previous = "";
    try { previous = read(file).trimEnd(); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const description = [section.createdAt, section.source, section.title, ...section.tags].filter(Boolean).join(" · ");
    const block = "<!-- loom-memory " + Buffer.from(JSON.stringify(section)).toString("base64url") + " -->\n> " + description + "\n\n" + content + "\n";
    replace(file, previous ? previous + "\n\n" + block : "# " + file.slice(6, 16) + "\n\n" + block);
  }

  return {
    close: () => db.close(),
    async readCore() {
      return { user: read(documents.user), memory: read(documents.memory), updatedAt: core.map(file => stamp(file).at).sort().at(-1) };
    },
    async saveCore(target, content) {
      if (!Object.hasOwn(documents, target) || typeof content !== "string") throw new Error("invalid_memory_document");
      replace(documents[target], content.replace(/\r\n?/g, "\n"));
      sync();
      return this.readCore();
    },
    async remember(input) {
      const target = input.target ?? "daily";
      if (target !== "daily" && !Object.hasOwn(documents, target)) throw new Error("invalid_memory_target");
      const content = clean(input.content, 4000).replace(/^<!-- loom-memory /gm, "&lt;!-- loom-memory ");
      if (!content) throw new Error("empty_memory");
      sync();
      const createdAt = nowIso();
      const dedupKey = titleLines(input.dedupKey, 200);
      const file = target === "daily" ? "daily/" + createdAt.slice(0,10) + ".md" : documents[target];
      const previous = (dedupKey && getDedup.get(dedupKey)) ||
        recentDuplicate.get(content, new Date(Date.now() - 7 * 86400000).toISOString(), file);
      if (previous) return { id: previous.id, deduplicated: true };
      const section = { id: randomUUID(), createdAt, title: titleLines(input.title, 100),
        source: titleLines(input.source, 80) || "manual", dedupKey,
        tags: [...new Set((Array.isArray(input.tags) ? input.tags : []).map(tag => titleLines(tag, 40)).filter(Boolean))].slice(0, 16) };
      append(file, section, content);
      sync();
      return { id: section.id };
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
      const fits = (row, score) => {
        const item = publicItem(row, score);
        return (!source || item.source === source) && tags.every(tag => item.tags.includes(tag)) ? item : undefined;
      };
      const scores = new Map();
      if (fts.length) {
        for (const row of db.prepare("SELECT e.details FROM search_entries JOIN entries e ON e.id = search_entries.id WHERE search_entries MATCH ? ORDER BY rank").iterate(fts.join(" OR "))) {
          const item = fits(row, 3);
          if (item) scores.set(item.id, item);
        }
      }
      const cond = "content LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\'";
      const args = words.flatMap(word => Array(2).fill("%" + literal(word) + "%"));
      for (const row of db.prepare("SELECT details FROM entries WHERE " + words.map(() => cond).join(" OR ")).iterate(...args)) {
        const item = fits(row);
        if (!item) continue;
        const haystack = (item.title + "\n" + item.content).toLowerCase();
        const hits = words.filter(word => haystack.includes(word.toLowerCase())).length;
        const age = Math.max(0, (Date.now() - Date.parse(item.createdAt)) / 86400000);
        item.score = (scores.get(item.id)?.score ?? 0) + hits + (haystack.includes(input.toLowerCase()) ? 2 : 0) + (Number.isFinite(age) ? 1 / (1 + age / 14) : 0);
        scores.set(item.id, item);
      }
      return [...scores.values()].sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt)).slice(0, int(options.limit, 8, 30));
    },
    async recentDaily(days = 7, limit = 50) {
      sync();
      const cutoff = "daily/" + new Date(Date.now() - (int(days, 7, 366) - 1) * 86400000).toISOString().slice(0, 10);
      const rows = db.prepare("SELECT details FROM entries WHERE file LIKE 'daily/%' AND file >= ? ORDER BY file DESC, created_at DESC LIMIT ?").all(cutoff, int(limit, 50, 250));
      return rows.map(row => publicItem(row));
    },
    async forget(id) {
      sync();
      const row = getRow.get(id);
      if (!row) return { removed: false };
      const { start, end } = JSON.parse(row.details);
      const markdown = read(row.file);
      replace(row.file, markdown.slice(0, start) + markdown.slice(end));
      sync();
      return { removed: true };
    },
  };
}
