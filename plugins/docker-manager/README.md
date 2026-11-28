# Docker 更新管理

工作台发现 Compose 和独立容器。管理员可在列表检查镜像、设置保护、单条或批量更新、查看脱敏日志、手动切回旧版。Web、CLI 和 MCP 共用 `check_updates`、`apply_update`、`rollback_previous`。两项写操作由人类管理员确认，Agent 请求进入审批队列。

## 部署 Host Agent

`deploy/nas-docker-agent.mjs` 是唯一需要 Docker socket 的进程。把原 Compose 文件所在目录按原绝对路径只读挂载，安装 Docker Compose 和 Crane，给工作台配置 `agent_url` 与秘密 `agent_token`。令牌通过 `NASHUB_AGENT_TOKEN_FILE` 读取，配置文件通过 `NASHUB_AGENT_CONFIG` 指定。默认监听 `127.0.0.1:3082`，容器内可用 `NASHUB_AGENT_HOST` 设置私有网络地址。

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
