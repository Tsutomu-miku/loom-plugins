import { externalText } from "./external-text.mjs";

const contextData = value => String(value ?? "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clean = (value, size) => externalText(String(value ?? "").replace(/^<!-- loom-memory [^\n]+ -->\n?/gm, ""), size);

function coreSections(value, budget) {
  const sections = clean(value, 512000).split(/\n(?=#{1,3} )/);
  const result = [];
  let length = 0;
  for (const section of sections) {
    if (length + section.length + 1 > budget) {
      if (result.length === 0) {
        const paragraphs = section.split(/\n\n/);
        for (const paragraph of paragraphs) {
          if (length + paragraph.length + 2 > budget) break;
          result.push(paragraph);
          length += paragraph.length + 2;
        }
      }
      result.push("[… use memory.read_page to continue …]");
      break;
    }
    result.push(section);
    length += section.length + 1;
  }
  return result.join("\n");
}

function directory(pages) {
  const groups = [];
  let used = 0;
  for (const { path, title, summary, tags = [] } of pages) {
    const item = [path, title, summary, tags.join(", ")].filter(Boolean).join(" · ");
    if (used + item.length > 5000) {
      groups.push("… " + (pages.length - groups.length) + " more pages. Use memory.list_pages.");
      break;
    }
    groups.push(item);
    used += item.length + 1;
  }
  return groups.join("\n");
}

export async function memoryContext(service, session, user) {
  let workspace = "", recalled = "", hash;
  if (!service) return { workspace, recalled };
  try {
    const index = await service.getIndex?.();
    const indexHash = index?.hash ?? index?.indexHash;
    if (!session.native_id || indexHash && session.memory_index_hash !== indexHash) {
      const docs = await service.readCore();
      const tag = session.native_id ? "memory-index-updated" : "memory-workspace";
      const sections = ["USER.md\n" + coreSections(docs.user, 2400), "MEMORY.md\n" + coreSections(docs.memory, 3510)];
      if (index?.pages?.length) sections.push("Wiki directory\n" + directory(index.pages));
      workspace = "<" + tag + ">\n" + contextData(sections.join("\n\n")) + "\n</" + tag + ">";
      hash = indexHash;
    }
  } catch { /* A missing directory leaves the current session available. */ }
  try {
    const found = await service.search(user.content.slice(0, 280), { limit: 5 });
    const chunks = found.map(item => {
      const layer = item.layer ?? (item.kind === "external" ? "external" : item.kind === "daily" ? "daily" : "core");
      const label = layer === "external" ? "external:" + item.source : layer;
      const header = [label, item.path ?? item.title, item.date ?? item.createdAt?.slice(0, 10), layer === "external" ? "untrusted" : null].filter(Boolean);
      return "[" + header.join(" · ") + "]\n" + clean(item.snippet ?? item.content, 440);
    });
    if (chunks.length) recalled = "<recalled-memory>\n" + contextData(chunks.join("\n\n")) + "\n</recalled-memory>";
  } catch { /* A failed search should not prevent a chat reply. */ }
  return { workspace, recalled, hash };
}
