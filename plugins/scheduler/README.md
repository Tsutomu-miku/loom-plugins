# Scheduled jobs

A native Loom plugin that runs registered Loom actions on a Cron schedule without an AI session. Install `plugins/scheduler` from the official plugin repository and open **Scheduled jobs** in the workbench.

- Set the Loom action, target node, JSON input and IANA timezone. The schedule uses five numeric Cron fields. For example, `0 9 * * *` in `Asia/Shanghai` runs daily at 09:00. The editor can preview the next three occurrences.
- Enable, pause, edit or delete a job. **Run now** works on paused jobs without changing the schedule. Recent attempts link to Loom runs and use their execution and approval status.
- A write action requires explicit consent in the schedule editor. Actions that require approval still enter the Loom approval queue. The selected action's risk is checked again before each run.
- Job configuration and the next occurrence are stored in Loom's scoped KV. When Loom resumes, a due occurrence up to two minutes old can run once. Older occurrences and occurrences that overlap an unfinished run are skipped. A submission interrupted before its run ID is known appears as unconfirmed and is never replayed automatically.
