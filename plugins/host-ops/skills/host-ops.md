# Host operations

For load and heat, start with `docker-manager.host_diagnostics`. Use process
CPU, container names, and redacted command summaries to narrow the diagnosis.
For logs use `docker-manager.container_logs` or the supported `host_read` commands.

Use `host-ops.list_dir` or `stat_path` first. Compare inode and link counts
before moving hard-linked files. Use `move_overwrite` for replacement and
`delete` for direct deletion. Both require standard confirmation. Report
the actual path, size, and inode before asking to delete a file.

`host_read` accepts approved command pipelines such as `ps | head -n 5`,
`docker ps | grep -F app`, and `cat /proc/mdstat`. Use `read_text` for
arbitrary text inside configured roots. For `host_exec`, use diagnostic
commands, `sync`, or `systemctl start|restart|reload` for an administrator-approved
service. Use `host_destructive` with `rm -- '/absolute/path one' '/absolute/path two'`
to request one confirmation for a batch within the configured roots. Use
`rm -r --` when recursive deletion is intentional. Give exact paths and
review each result before retrying a partial batch.
Choose the node where the plugin is installed for local access to that host.
SSH file operations use the remote shell and system filesystem tools, including stat and base64.

`search_files` supports larger pages and continued searches. Keep the directory
and filters unchanged, pass back the previous `nextOffset` as `offset`, and
continue until `nextOffset` is `null`, even if a page contains no matches.
`limit` is the desired page size. Search offsets refer to the directory traversal
and should be used against a stable tree.
