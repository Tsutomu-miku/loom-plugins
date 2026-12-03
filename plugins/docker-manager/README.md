# Docker 管理

在 Loom 的 `/p/docker` 管理 Compose 和独立容器，查看镜像、卷、网络、资源采样及脱敏日志。管理员可启停或重启容器及项目，删除已停止的容器，清理未使用的卷和镜像，并继续使用代理更新和 `-prev` 回滚。Web、CLI 和 MCP 共用 Loom 动作。管理员在页面确认后执行变更，Agent 请求进入审批队列。

容器删除保留挂载卷。被引用的镜像和卷、回滚镜像以及 Loom 核心容器受到 Agent 保护。Compose 视图只读取白名单内的源文件，遮盖敏感值及复杂字段。镜像概览的容量为单个镜像大小相加，共享层可能重复计算。

## 部署 Host Agent

`deploy/nas-docker-agent.mjs` 是唯一需要 Docker socket 的进程。把原 Compose 文件所在目录按原绝对路径只读挂载，安装 Docker Compose 和 Crane，给工作台配置 `agent_url` 与秘密 `agent_token`。令牌通过 `NASHUB_AGENT_TOKEN_FILE` 读取，配置文件通过 `NASHUB_AGENT_CONFIG` 指定。默认监听 `127.0.0.1:3082`，容器内可用 `NASHUB_AGENT_HOST` 设置私有网络地址。先升级 Agent 并通过 `GET /v1/capabilities` 确认 `agentVersion` 至少为 `2.2.0`，再更新 Loom 插件。

Agent 2.3.0 提供只读宿主诊断及按容器 ID 读取最近 200 行、最多 32 KiB 的脱敏日志。采样器可在宿主上运行，或在加入宿主 PID 命名空间的独立低权限容器中运行。启动命令是 `node deploy/docker-agent/host-probe.mjs /output/snapshot.json --watch`。采样容器无需网络和 Docker socket，仅需脚本的只读挂载和专用的可写采样目录。将该目录只读挂载给 Agent，并通过 `hostSnapshot` 指定文件，默认读取 `/run/nashub/diagnostics/snapshot.json`。采样文件超过一分钟未更新时，宿主字段返回空值，Docker 诊断仍可用。

```json
{
  "stateDir": "/state",
  "dockerBin": "/usr/local/bin/docker",
  "craneBin": "/opt/tools/crane",
  "composeRoots": ["/share/CACHEDEV1_DATA/.qpkg/container-station/data/application"],
  "defaultProxyUrl": "http://mihomo:7890"
}
```

检查和拉取默认使用系统代理，可在页面改为直连或输入另一个代理。导入临时文件在 `stateDir/tmp`。旧镜像会打上 `<tag>-prev`。Compose 更新使用原文件重新部署，独立容器保留 `<name>-prev`，切回时重新启用。更新异常会保留新版现场。切回旧镜像或旧容器继续使用当前的数据卷，需确认应用数据兼容。

状态目录存放权限为 `0600` 的更新记录和独立容器配置，其中后者可能包含应用环境变量。仅在隔离测试 Registry 可通过 `insecureRegistries` 指定允许使用明文的地址。
