# Loom 个人插件

每个 `plugins/<id>/` 目录包含完整可安装包。在 Loom 的插件管理页粘贴仓库地址并勾选所需插件。

| 插件 | 用途 |
| --- | --- |
| `docker-manager` | 检查和更新 Compose 与独立容器镜像 |
| `nas-status` | 展示 NAS 节点状态 |
| `subscriptions` | 管理订阅和续费 |
| `notification-center` | 网页收件箱、顶栏铃铛、分类聚合与外部投递规则 |
| `channel-weixin` | 微信 iLink 扫码绑定、发送及可选入站接收 |
| `channel-qq` | 官方 QQ Bot 与 OneBot v11 双向收发 |
| `channel-webhook` | 通用 Webhook、WxPusher、PushPlus、Server酱、企业微信和飞书 |

通知中心可独立安装。通信渠道允许多个提供方同时注册，可通过 `ctx.channels.send()` 调用，并通过 `channel.message.received` 订阅入站消息。

微信 iLink 配对后，可以发送一条聊天消息激活会话。启用入站接收时，渠道会提取回复所需的上下文令牌。QQ 官方 Bot 的主动投递受权限、配额和近期互动限制。OneBot 的事件上报需要配置相同的独立签名密钥，地址在账号配置页显示。[微信 iLink 协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) · [QQ 通道](https://github.com/openclaw/openclaw/blob/main/docs/channels/qqbot.md) · [OneBot 签名规范](https://github.com/botuniverse/onebot-11/blob/master/communication/http-post.md)

`scripts/migrate-notifier.mjs` 可在旧 Loom 工作台停止后，从现有加密 KV 迁移账号、偏好与投递回执。调用方负责备份数据库，并在事务中传入同一数据库的分区 KV。迁移默认关闭新增的入站监听，原始数据保留以便核对。

使用 Node 24 运行 `npm ci`、`npm run build` 和 `npm test`。三个通信插件的安装目录包含构建后的宿主和界面，公共源代码在 `src/channels/`。
