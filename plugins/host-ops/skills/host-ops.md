# Host operations

Use `host-ops.exec` for host directory analysis. Run a complete Shell pipeline in
one call, including filters, grouping, and optional content hashes. The selected
directories are read-only. The working directory `/workspace` is writable and
persists across calls for the same caller and workspace name.

- Use a distinct workspace name per task and reuse it for follow-up questions.
  Save the full scan in `/workspace/report-*.txt`, `*.jsonl`, or `*.sqlite`. Return
  counts and a small representative preview. Read the report for follow-up
  answers. Rescan when the operator asks for a fresh view.
- For duplicate candidates, group by size, exclude repeated device/inode pairs,
  and hash only the remaining candidates when exact matches are requested.
- For actual filesystem changes, write `/workspace/plan-*.json` in the Shell
  workspace. It contains `{"summary":"…","operations":[…]}`. Supported operations
  are `mkdir`, `move`, `hardlink`, `write`, and `delete`. For `move` and
  `hardlink`, use `from` and `to`. Use `path` for the other operations, `text`
  for `write`, and include `recursive: true` or `overwrite: true` only as needed.
- Pass the sealed `planFile` returned by `host-ops.exec` to `host-ops.apply`
  with the returned `approvalSummary`. Alternatively, use the same action with
  `operations` in dry-run mode to prepare and seal the plan. Request approval
  once for the whole batch. If a target changes, prepare a new plan for the
  affected entries. Delete removes files from the allowed directory directly.

Use the existing Docker Manager actions for container operations and host
diagnostics. An administrator enables and configures the Docker executor and
its allowed mounts in the Host Operations page. The image must be preinstalled
and provide Node.js, Bash, GNU coreutils, findutils, and awk.
