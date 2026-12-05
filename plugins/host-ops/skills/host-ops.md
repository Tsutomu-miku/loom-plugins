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
service. `host_destructive` handles scoped deletion and approved service stops.
Choose the node where the plugin is installed for local access to that host.
SSH file operations use the remote shell and system filesystem tools, including stat and base64.
