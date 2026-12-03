import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const live = "('running', 'pending_approval')";
const workflow = row => row && ({
  id: row.id, name: row.name, description: row.description, enabled: Boolean(row.enabled),
  inputsSchema: JSON.parse(row.inputs_schema), steps: JSON.parse(row.steps_json),
  createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
});
const job = row => row && ({
  id: row.run_id, workflowId: row.workflow_id, workflowName: row.workflow_name, trigger: row.trigger,
  status: row.status, dryRun: Boolean(row.dry_run), startedAt: row.started_at, finishedAt: row.finished_at,
  steps: JSON.parse(row.steps_result_json), error: row.error,
});

export function openStore(dataDir) {
  const path = join(dataDir, "workflows.sqlite");
  closeSync(openSync(path, "a", 0o600));
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, enabled INTEGER NOT NULL,
      inputs_schema TEXT NOT NULL, steps_json TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, revision TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workflow_runs (
      run_id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, workflow_name TEXT NOT NULL,
      trigger TEXT NOT NULL, status TEXT NOT NULL, dry_run INTEGER NOT NULL,
      started_at INTEGER NOT NULL, finished_at INTEGER,
      steps_result_json TEXT NOT NULL, error TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_workflow ON workflow_runs(workflow_id)
      WHERE status IN ('running', 'pending_approval');
    CREATE INDEX IF NOT EXISTS workflow_history ON workflow_runs(workflow_id, started_at DESC);
  `);
  const query = sql => db.prepare(sql);
  const save = query(`INSERT INTO workflows VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, enabled=excluded.enabled,
      inputs_schema=excluded.inputs_schema, steps_json=excluded.steps_json,
      updated_at=excluded.updated_at, revision=excluded.revision`);
  const deleteWorkflow = query("DELETE FROM workflows WHERE id = ?");
  const oneRun = query("SELECT * FROM workflow_runs WHERE run_id = ?");
  const write = query(`INSERT INTO workflow_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET status=excluded.status, finished_at=excluded.finished_at,
      steps_result_json=excluded.steps_result_json, error=excluded.error`);
  const active = query("SELECT * FROM workflow_runs WHERE status IN " + live + " ORDER BY started_at");
  const byWorkflow = query("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?");
  const recent = query("SELECT * FROM workflow_runs ORDER BY started_at DESC, rowid DESC LIMIT ?");
  const last = query("SELECT run_id, status, trigger, started_at, finished_at, dry_run FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1");
  const trim = query(`DELETE FROM workflow_runs WHERE run_id IN (
    SELECT run_id FROM workflow_runs ORDER BY started_at DESC, rowid DESC LIMIT -1 OFFSET 200
  ) AND status NOT IN ${live}`);
  const count = query("SELECT COUNT(*) AS n FROM workflow_runs WHERE status IN " + live);
  const countWorkflows = query("SELECT COUNT(*) AS n FROM workflows");
  const hasActive = query("SELECT 1 AS active FROM workflow_runs WHERE workflow_id = ? AND status IN " + live);
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_triggers (
    workflow_id TEXT PRIMARY KEY, rules_json TEXT NOT NULL, started_at INTEGER, skipped_at INTEGER, skip_reason TEXT
  )`);
  const rules = query("SELECT * FROM workflow_triggers WHERE workflow_id = ?");
  const saveRules = query(`INSERT INTO workflow_triggers(workflow_id, rules_json) VALUES (?, ?)
    ON CONFLICT(workflow_id) DO UPDATE SET rules_json = excluded.rules_json`);
  const deleteRules = query("DELETE FROM workflow_triggers WHERE workflow_id = ?");
  const started = query("UPDATE workflow_triggers SET started_at = ? WHERE workflow_id = ?");
  const skipped = query("UPDATE workflow_triggers SET skipped_at = ?, skip_reason = ? WHERE workflow_id = ?");
  const withRules = row => row && { ...workflow(row), triggers: JSON.parse(row.rules_json ?? "[]") };
  const joined = "SELECT w.*, t.rules_json FROM workflows w LEFT JOIN workflow_triggers t ON w.id=t.workflow_id";
  const getWithRules = query(joined + " WHERE w.id = ?");
  const allWithRules = query(joined + " ORDER BY w.created_at DESC, w.name");
  function transaction(work) {
    db.exec("BEGIN");
    try { work(); db.exec("COMMIT"); }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  return {
    get: id => withRules(getWithRules.get(id)),
    list: () => allWithRules.all().map(withRules),
    save: value => transaction(() => {
      save.run(value.id, value.name, value.description, Number(value.enabled),
        JSON.stringify(value.inputsSchema), JSON.stringify(value.steps), value.createdAt, value.updatedAt, value.revision);
      if (value.triggers.length) saveRules.run(value.id, JSON.stringify(value.triggers));
      else deleteRules.run(value.id);
    }),
    remove: id => transaction(() => { deleteRules.run(id); deleteWorkflow.run(id); }),
    triggerState: id => rules.get(id),
    skipTrigger: (id, at, reason) => skipped.run(at, reason, id),
    count: () => countWorkflows.get().n,
    run: id => job(oneRun.get(id)),
    recent: (id, limit = 20) => (id ? byWorkflow.all(id, limit) : recent.all(limit)).map(job),
    active: () => active.all().map(job),
    hasActive: id => Boolean(hasActive.get(id)),
    activeCount: () => count.get().n,
    last: id => {
      const row = last.get(id);
      return row && { id: row.run_id, status: row.status, trigger: row.trigger, startedAt: row.started_at,
        finishedAt: row.finished_at, dryRun: Boolean(row.dry_run) };
    },
    write(run, isNew = false) {
      transaction(() => {
        write.run(run.id, run.workflowId, run.workflowName, run.trigger, run.status, Number(run.dryRun),
          run.startedAt, run.finishedAt, JSON.stringify(run.steps), run.error);
        if (isNew && ["event", "webhook"].includes(run.trigger)) started.run(run.startedAt, run.workflowId);
        if (isNew || run.finishedAt !== null) trim.run();
      });
    },
    close: () => db.close(),
  };
}
