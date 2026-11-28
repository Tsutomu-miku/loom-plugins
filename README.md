# Loom 个人插件

这里集中维护个人插件，每个 `plugins/<id>/` 目录都有自己的 `plugin.yaml`。插件代码、UI、词典和其他运行依赖放在插件目录内。NAS Docker 代理放在 `deploy/`，可独立运行。

| 插件 | 用途 |
| --- | --- |
| `docker-manager` | 检查 Compose 与独立容器镜像，确认后更新或切回旧版 |
| `nas-status` | 在工作台显示 NAS 节点状态 |
| `subscriptions` | 管理订阅、续费与按币种汇总 |
| `notifier` | 配置通知渠道、事件订阅与投递历史 |

在工作台「插件管理」里点击「添加插件」，粘贴仓库地址后解析并勾选所需插件。也可以粘贴形如 `https://github.com/OWNER/REPO/tree/main/plugins/subscriptions` 的链接定位单个插件。

新增个人工具时创建独立目录和唯一插件 ID，附带清单所需文件。发布后可用新目录的 GitHub 链接安装。已有插件继续使用原 ID 以保留其业务数据。

用 Node 24 运行 `node --test test/*.test.mjs`。
