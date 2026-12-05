# NAS operations

Use `docker-manager.host_diagnostics` first for load and heat. Its process snapshot
can include a Docker container name and a short redacted command summary.

For media and workspace changes, start with `nas-ops.list_dir` or `stat_path`.
Compare device-local inode and link counts before reorganizing hard-linked
media. `move` refuses collisions. `delete` and `move_overwrite` require the
ordinary confirmation flow. Show the owner the path, type, size and inode from
`stat_path` before requesting a deletion. `read_text` reads UTF-8 without
following symlinks. `disk_usage` reports allocated bytes per child.

Use `host_read` for `hostname`, `uptime`, `free`, `df`, `ps`, `ports`,
`temperature`, `docker ps`, `docker stats`, `docker logs <name> [lines]` or
`cat /proc/mdstat`. `host_exec` also supports `sync`. For longer maintenance use
an administrator-configured `run <name>` recipe with the matching action risk.
Store recipes in an administrator-controlled directory outside the file roots,
and use a fixed path without arguments. Do not put secrets in action inputs.
