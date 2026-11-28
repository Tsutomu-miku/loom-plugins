# Loom 通知中心

从 Loom 的「插件管理 → 添加插件」安装
`https://github.com/Tsutomu-miku/loom-plugins/tree/main/plugins/notifier`。
支持手动测试、查看最近 100 次渠道响应、按事件订阅、UTC 静默时段和去重。
频道令牌和 Webhook 地址保存在 Loom 的加密 KV，测试与日志仅返回脱敏错误码。
插件之间可通过 `notify.send({ title, body, topic })` 调用。

## 微信与 QQ

- **微信 iLink** 使用腾讯 OpenClaw 公开协议。用自己的微信扫码绑定。在微信给机器人发一条消息后，在 Loom 点击「读取激活消息」，插件只为绑定账号读取会话 `context_token`。令牌过期或平台要求重新认证时，重新绑定并激活。Loom 只在管理员发起请求时轮询，未启用一个常驻收件机器人。平台返回消息 ID 代表接受请求，最终在手机上确认收件。 [腾讯协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) · [扫码实现](https://github.com/Tencent/openclaw-weixin/blob/main/src/auth/login-qr.ts)
- **QQ Bot** 需要 QQ 开放平台应用的 AppID 和 AppSecret。可填已知的目标 OpenID，或打开「绑定 QQ 目标」，在私聊或群里 @ Bot 发送一次性验证码。QQ 会根据互动窗口、权限和配额判断是否允许主动投递。Loom 不模拟历史回复，也不绕过平台限制。 [OpenClaw QQ 通道](https://github.com/openclaw/openclaw/blob/main/docs/channels/qqbot.md) · [QQ 开放平台](https://bot.q.qq.com/wiki/)
- **其他渠道**支持 WxPusher、PushPlus、Server酱³、企业微信应用（可指定可信反代地址）、OneBot v11、飞书机器人和通用 JSON Webhook。启用自动事件前可以先发一条测试消息确认渠道权限。

仓库根运行 `npm ci`、`npm run build`、`npm test`。Git 安装直接使用已构建的前端入口。
