# Host operations

Use a distinct `workspace` name for each task. Reuse that name for follow-up
queries and for an approved change. Reports in `/workspace` are private to the
caller and workspace.

- `host-ops.exec` runs a complete shell command offline with open directories
  mounted read-only. Scan, group, and hash in one call. Write details to
  `/workspace/report-*.txt`, `*.jsonl`, or `*.sqlite`; return a small summary.
  Read the report on subsequent calls and rescan when the operator asks for
  fresh results. For duplicates, exclude repeated device/inode pairs and hash
  only same-size candidates when exact matches are needed.
- `host-ops.exec_write` runs the submitted shell script once after human
  approval. Its `summary` must say which files or directories will change and
  describe their scope. Choose the same `workspace` to read a report directly.
  Keep paths quoted, check that the report still matches the file identities
  before destructive operations, and consolidate the intended changes in one
  command. Approved changes are applied directly to the open directories.
- Both levels run offline as an unprivileged user. The system filesystem and
  excluded directories are read-only. The writable level grants write access
  to configured open directories for the duration of the approved command.
  Select a narrower directory configuration when setting up this capability.

Use Docker Manager for container operations and host diagnostics. Select the
executor and allowed directories on the Host Operations page. Automatic mode
uses Bubblewrap where available, otherwise Docker. Remote access uses Docker
on the configured host. Docker images must be preinstalled and provide Node,
Bash, GNU coreutils, findutils, and awk.
