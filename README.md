# Loom 个人插件

每个 `plugins/<id>/` 目录包含完整可安装包。在 Loom 的插件管理页粘贴仓库地址并勾选所需插件。

| 插件 | 用途 |
| --- | --- |
| `docker-manager` | 检查和更新 Compose 与独立容器镜像 |
| `nas-dashboard` | 实时查看 NAS 指标、24 小时趋势、服务探活与插件摘要 |
| `connectors` | 接入 qBittorrent、Jellyfin、Mihomo、MoviePilot 与声明式 HTTP，将状态和常用动作提供给 NAS 看板及 Loom MCP |
| `subscriptions` | 管理订阅和续费 |
| `notification-center` | 网页收件箱、顶栏铃铛、分类聚合与外部投递规则 |
| `channels` | 微信 iLink、QQ Bot / OneBot 与 Webhook 统一收发 |
| `ai-engines` | 本机 AI 引擎、模型目录与隔离执行 |
| `memory` | Markdown 核心记忆、情景日志与中文全文检索 |
| `loom-bot` | Codex / DSH 连续对话、渠道接管与受控 Loom MCP |

通知中心可独立安装。通信渠道允许多个提供方同时注册，可通过 `ctx.channels.send()` 调用，并通过 `channel.message.received` 订阅入站消息。

微信 iLink 配对后，可以发送一条聊天消息激活会话。启用入站接收时，渠道会提取回复所需的上下文令牌。QQ 官方 Bot 的主动投递受权限、配额和近期互动限制。OneBot 的事件上报需要配置相同的独立签名密钥，地址在账号配置页显示。[微信 iLink 协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) · [QQ 通道](https://github.com/openclaw/openclaw/blob/main/docs/channels/qqbot.md) · [OneBot 签名规范](https://github.com/botuniverse/onebot-11/blob/master/communication/http-post.md)

`scripts/migrate-notifier.mjs` 可在旧 Loom 工作台停止后，从现有加密 KV 迁移账号、偏好与投递回执。调用方负责备份数据库，并在事务中传入同一数据库的分区 KV。迁移默认关闭新增的入站监听，原始数据保留以便核对。

旧的三个渠道插件可用 `scripts/migrate-channels.mjs` 在停服后迁移加密 KV。保留渠道 ID、账号配置与通知规则。OneBot 上报地址可在统一渠道的 QQ 页面查看。

Loom Bot 使用 Debian 环境中的 `codex` 或 `dsh`。DSH 从工作台进程读取 `DEEPSEEK_API_KEY`，在 Bot 的私有目录保存会话。MCP 通过运行期配置挂载。[DeepSeek Harness MCP 客户端](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)

使用 Node 24 运行 `npm ci`、`npm run build` 和 `npm test`。统一渠道的安装目录包含构建后的宿主与界面，源代码在 `src/channels/`。
