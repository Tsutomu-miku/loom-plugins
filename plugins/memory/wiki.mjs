import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseDocument, stringify } from "./generated-yaml.mjs";
import { externalText } from "./external-text.mjs";

const slug = "[a-z0-9][a-z0-9_-]{0,63}";
const pagePattern = new RegExp("^(?:archive/)?wiki/(" + slug + ")/(" + slug + ")\\.md$");
const legacyPattern = /^(?:USER\.md|MEMORY\.md|daily\/\d{4}-\d{2}-\d{2}\.md|sources\/[a-z0-9][a-z0-9._:-]{1,63}\/(?:\d{4}-\d{2}-\d{2}\.md|\.retention))$/;
const front = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const wikiLink = new RegExp("\\[\\[(" + slug + "/" + slug + ")\\]\\]", "g");
const markers = /^<!-- loom-memory [A-Za-z0-9_-]+ -->$/gm;
const maxContent = 512_000;
const line = (value, limit) => externalText(value, limit).replace(/\s+/g, " ");
const strings = (items, size, count) => Array.isArray(items)
  ? [...new Set(items.slice(0, count).map(value => line(value, size)).filter(Boolean))] : [];

export function filePath(root, file, { create = false, missing = false } = {}) {
  if (typeof file !== "string" || !(legacyPattern.test(file) || pagePattern.test(file)))
    throw new Error("invalid_memory_path");
  const parts = file.split("/");
  let target = root;
  for (const [index, part] of parts.entries()) {
    target = join(target, part);
    const isFile = index === parts.length - 1;
    try {
      const stats = lstatSync(target);
      if (isFile ? !stats.isFile() : !stats.isDirectory()) throw new Error("invalid_memory_path");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (!isFile && create) mkdirSync(target, { mode: 0o700 });
      else if (missing) return join(root, file);
      else throw error;
    }
  }
  return target;
}

export function wikiFiles(root) {
  return ["wiki", "archive/wiki"].flatMap(prefix => {
    try {
      if (prefix.startsWith("archive") && !lstatSync(join(root, "archive")).isDirectory()) return [];
      if (!lstatSync(join(root, prefix)).isDirectory()) return [];
      return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap(category => {
        if (!category.isDirectory() || !new RegExp("^" + slug + "$").test(category.name)) return [];
        return readdirSync(join(root, prefix, category.name), { withFileTypes: true }).flatMap(entry => {
          const file = prefix + "/" + category.name + "/" + entry.name;
          return entry.isFile() && pagePattern.test(file) ? [file] : [];
        });
      });
    } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  });
}

function parse(markdown) {
  const match = front.exec(markdown.replace(/\r\n/g, "\n"));
  if (!match) return { meta: {}, body: markdown };
  if (Buffer.byteLength(match[1]) > 32768) throw new Error("invalid_memory_frontmatter");
  try {
    const yaml = parseDocument(match[1], { schema: "core" });
    if (yaml.errors.length || yaml.warnings.length) throw new Error();
    const value = yaml.toJS({ maxAliasCount: 0 });
    if (value !== null && (typeof value !== "object" || Array.isArray(value))) throw new Error();
    return { meta: value ?? {}, body: match.input.slice(match[0].length) };
  } catch { throw new Error("invalid_memory_frontmatter"); }
}

export function safeMarkdown(value, previous = "") {
  if (typeof value !== "string") throw new Error("invalid_memory_document");
  if (value.length > maxContent) throw new Error("memory_document_too_large");
  const known = new Set(previous?.match(markers) ?? []);
  return value.replace(/\r\n?/g, "\n").split(/(^<!-- loom-memory [A-Za-z0-9_-]+ -->$)/gm)
    .map(part => known.has(part) ? part : part.replace(/\S[\s\S]*\S|\S/, body => externalText(body, maxContent))).join("");
}

export function pageInfo(file, markdown, fileUpdatedAt) {
  const match = pagePattern.exec(file);
  const layer = match ? "wiki" : file.startsWith("daily/") ? "daily" : file.startsWith("sources/") ? "external" : "core";
  let meta = {}, body = markdown;
  if (match) {
    try { ({ meta, body } = parse(markdown)); }
    catch { /* Keep manually edited malformed pages visible and repairable. */ }
  }
  const clean = body.replace(markers, "");
  const heading = /^#\s+([^\n]+)$/m.exec(clean)?.[1];
  const paragraph = clean.split(/\n\s*\n/).find(part => part.trim() && !part.trim().startsWith("#"));
  const links = [...new Set([...body.matchAll(wikiLink)].map(item => "wiki/" + item[1] + ".md"))];
  return { path: file, title: line(meta.title, 120) || line(heading, 120) || match?.[2] || file,
    layer, category: match?.[1] ?? null, tags: strings(meta.tags, 40, 16),
    summary: line(meta.summary, 360) || line(paragraph, 280), updatedAt: fileUpdatedAt,
    sources: strings(meta.sources, 300, 30), links, archived: file.startsWith("archive/"),
    hash: createHash("sha256").update(markdown).digest("hex") };
}

export function wikiPath(file, archive = false) {
  if (typeof file !== "string" || !pagePattern.test(file) || file.startsWith("archive/") !== archive)
    throw new Error("invalid_memory_path");
  return file;
}

export function requirePage(path) {
  if (typeof path !== "string" || !pagePattern.test(path) && !/^(?:USER|MEMORY)\.md$/.test(path))
    throw new Error("invalid_memory_path");
  return path;
}

export function wikiMarkdown(file, content, fields, at, previous) {
  if (typeof content !== "string") throw new Error("invalid_memory_document");
  const { meta, body } = parse(content.replace(/\r\n?/g, "\n"));
  const [, category, name] = pagePattern.exec(file);
  if (fields.category !== undefined && fields.category !== category)
    throw new Error("invalid_memory_category");
  if (fields.category === undefined && meta.category && meta.category !== category && !previous)
    throw new Error("invalid_memory_category");
  const prior = previous ? pageInfo(file, previous, at) : {};
  const title = line(fields.title ?? meta.title, 120) || prior.title || name;
  const summary = line(fields.summary ?? meta.summary ?? prior.summary, 360);
  const tags = strings(fields.tags ?? meta.tags ?? prior.tags, 40, 16);
  const sources = strings(fields.sources ?? meta.sources ?? prior.sources, 300, 30);
  return "---\n" + stringify({ title, category, tags, summary, updatedAt: at, sources }, { lineWidth: 0 }) +
    "---\n\n" + safeMarkdown(body, previous).trim() + "\n";
}

export function replaceLinks(markdown, moves) {
  return markdown.replace(wikiLink, (link, ref) => {
    const target = moves.get("wiki/" + ref + ".md");
    return target ? "[[" + target.slice(5, -3) + "]]" : link;
  });
}
