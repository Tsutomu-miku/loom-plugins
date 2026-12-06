import { randomUUID } from "node:crypto";
import { externalText } from "./external-text.mjs";

const scrub = (value, max) => externalText(value, max);

function diff(previous, next) {
  const before = previous === null ? [] : scrub(previous, 512000).split("\n");
  const after = next === null ? [] : scrub(next, 512000).split("\n");
  let head = 0, tail = 0;
  while (head < Math.min(before.length, after.length) && before[head] === after[head]) head++;
  while (tail < Math.min(before.length, after.length) - head && before.at(-tail - 1) === after.at(-tail - 1)) tail++;
  const removed = before.slice(head, before.length - tail), added = after.slice(head, after.length - tail);
  if (!removed.length && !added.length) return "";
  return ["@@ " + (head + 1) + " @@", ...removed.slice(0, 16).map(line => "- " + line.slice(0, 220)),
    ...added.slice(0, 16).map(line => "+ " + line.slice(0, 220)),
    ...(removed.length > 16 || added.length > 16 ? ["…"] : [])].join("\n");
}

export function revisionLog(db, files, date) {
  db.exec(`CREATE TABLE IF NOT EXISTS revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, change_id TEXT NOT NULL, path TEXT NOT NULL,
    action TEXT NOT NULL, actor TEXT NOT NULL, summary TEXT NOT NULL, prev_content TEXT, next_content TEXT,
    created_at TEXT NOT NULL, state TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS revision_batch ON revisions(change_id, id);`);
  const insert = db.prepare("INSERT INTO revisions(change_id,path,action,actor,summary,prev_content,next_content,created_at,state) VALUES (?,?,?,?,?,?,?,?,?)");
  const group = db.prepare("SELECT * FROM revisions WHERE change_id=? ORDER BY id");
  const mark = db.prepare("UPDATE revisions SET state=? WHERE change_id=?");
  const publicRow = row => ({ id: row.id, path: row.path, action: row.action, actor: row.actor,
    summary: row.summary, createdAt: row.created_at, restorable: row.state === "applied" && row.action !== "purge",
    ...(row.action !== "purge" && { diff: diff(row.prev_content, row.next_content) }) });
  function recover(batch) {
    const rows = group.all(batch);
    for (const row of rows.reverse()) {
      const current = files.read(row.path);
      if (current === row.next_content && current !== row.prev_content) files.write(row.path, row.prev_content);
    }
    mark.run("failed", batch);
  }
  for (const { change_id } of db.prepare("SELECT DISTINCT change_id FROM revisions WHERE state='pending'").all()) recover(change_id);

  function change(updates, { action, actor = "human:admin", summary = "" }) {
    const rows = [...updates].flatMap(([path, after]) => {
      const before = files.read(path);
      return before === after ? [] : [{ path, before, after }];
    });
    if (!rows.length) return [];
    const batch = randomUUID(), at = date();
    db.exec("BEGIN IMMEDIATE");
    let ids;
    try {
      ids = rows.map(({ path, before, after }) =>
        insert.run(batch, path, action, scrub(actor, 120) || "system", scrub(summary, 300), before, after, at, "pending").lastInsertRowid);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    try {
      for (const row of rows) files.write(row.path, row.after);
      mark.run("applied", batch);
    } catch (error) {
      recover(batch);
      throw error;
    }
    prune();
    return ids;
  }

  function prune() {
    // Keep whole change groups so a move or merge can be rolled back as one operation.
    db.exec(`DELETE FROM revisions WHERE state<>'pending' AND change_id IN (
      SELECT change_id FROM revisions WHERE state<>'pending' GROUP BY change_id
      HAVING MAX(id) < COALESCE((SELECT id FROM revisions WHERE state<>'pending' ORDER BY id DESC LIMIT 1 OFFSET 299),0))`);
  }

  function purge(path, actor) {
    if (files.read(path) === null) return;
    const batch = randomUUID();
    // A source purge must also forget recoverable copies of that source.
    db.prepare("DELETE FROM revisions WHERE change_id IN (SELECT change_id FROM revisions WHERE path=?)").run(path);
    insert.run(batch, path, "purge", scrub(actor, 120) || "system", "", null, null, date(), "applied");
    files.write(path, null);
    prune();
  }

  return {
    change, purge,
    history({ path, before = Number.MAX_SAFE_INTEGER, limit = 30 } = {}) {
      return db.prepare("SELECT * FROM revisions WHERE state='applied' AND id<? AND (? IS NULL OR path=?) ORDER BY id DESC LIMIT ?")
        .all(before, path ?? null, path ?? null, limit).map(publicRow);
    },
    cursor: () => db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM revisions").get().id,
    since(id, actor) {
      return db.prepare("SELECT id,path,action FROM revisions WHERE id>? AND actor=? AND state='applied' ORDER BY id").all(id, actor);
    },
    rollback(id, actor) {
      const entry = db.prepare("SELECT change_id,action FROM revisions WHERE id=? AND state='applied'").get(id);
      if (!entry || entry.action === "purge") throw new Error("invalid_memory_revision");
      const rows = group.all(entry.change_id);
      for (const row of rows) {
        if (files.read(row.path) !== row.next_content) throw new Error("memory_revision_conflict");
      }
      return change(new Map(rows.map(row => [row.path, row.prev_content])),
        { action: "rollback", actor, summary: "Restore revision " + id });
    },
  };
}
