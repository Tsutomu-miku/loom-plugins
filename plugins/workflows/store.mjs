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
  const get = query("SELECT * FROM workflows WHERE id = ?");
  const all = query("SELECT * FROM workflows ORDER BY created_at DESC, name");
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
  return {
    get: id => workflow(get.get(id)),
    list: () => all.all().map(workflow),
    save: value => save.run(value.id, value.name, value.description, Number(value.enabled),
      JSON.stringify(value.inputsSchema), JSON.stringify(value.steps), value.createdAt, value.updatedAt, value.revision),
    remove: id => deleteWorkflow.run(id),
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
      write.run(run.id, run.workflowId, run.workflowName, run.trigger, run.status, Number(run.dryRun),
        run.startedAt, run.finishedAt, JSON.stringify(run.steps), run.error);
      if (isNew || run.finishedAt !== null) trim.run();
    },
    close: () => db.close(),
  };
}
