const validFqn = /^[a-z0-9][a-z0-9_-]*\.[a-z0-9][a-z0-9_-]*$/;
const validField = /^[a-zA-Z0-9_.-]{1,48}$/;
const ranks = new Map([["read",0],["write",1],["confirm",2]]);
const description = value => String(value ?? "").replace(/[\u0000-\u001f\u007f<>&]/g," ").replace(/\s+/g," ").trim().slice(0,75);
const opening = "<available-actions>\n";
const closing = "\n</available-actions>";
const more = "\n… Search catalog_list with compact:true for more actions.";

export function availableActions(rows, limit = 3500) {
  const sections = new Map();
  const duplicates = new Set(rows.filter(row => row.node_id && row.node_id !== "local").map(row => row.fqn));
  for (const action of rows) {
    if (!validFqn.test(action.fqn ?? "") || !ranks.has(action.risk)) continue;
    const plugin = action.fqn.split(".")[0];
    const required = Array.isArray(action.required) ? action.required : [];
    const names = required.filter(name => typeof name === "string" && validField.test(name));
    const complex = action.complex || !Array.isArray(action.required) || required.length !== names.length;
    const node = /^[a-zA-Z0-9_-]{1,48}$/.test(action.node_id ?? "") && duplicates.has(action.fqn) ? " @" + action.node_id : "";
    const line = `${action.fqn} [${action.risk}]${node}${names.length ? " (req: " + names.join(",") + ")" : ""}${complex ? " (describe)" : ""} — ${description(action.description)}`;
    const group = sections.get(plugin) ?? [];
    group.push({ line, rank: ranks.get(action.risk) });
    sections.set(plugin, group);
  }
  if (!sections.size) return "";
  // Take the first read action from every plugin before spending space on prolific plugins.
  const groups = [...sections].map(([plugin,actions]) => ({plugin,actions:actions.sort((a,b)=>a.rank-b.rank),chosen:[]}));
  let length = opening.length + closing.length, truncated = false;
  const max = Math.max(...groups.map(group => group.actions.length));
  for (let index = 0; index < max; index++) {
    for (const group of groups) {
      const row = group.actions[index];
      if (!row) continue;
      const cost = row.line.length + 1 + (group.chosen.length ? 0 : group.plugin.length + 3);
      if (length + cost + more.length > limit) { truncated = true; continue; }
      group.chosen.push(row.line);
      length += cost;
    }
  }
  const body = groups.filter(group => group.chosen.length).map(group => "[" + group.plugin + "]\n" + group.chosen.join("\n")).join("\n");
  return body ? opening + body + (truncated ? more : "") + closing : "";
}
