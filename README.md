# Loom Plugins

> **[Loom](https://github.com/Tsutomu-miku/loom) 官方生态插件单仓** — 涵盖主机看板、Docker 运维、外部服务连接器、多渠道双向消息、长期记忆、AI 引擎与对话机器人，支持在 Loom 控制台粘贴 GitHub 链接按需一键安装。

[![Loom](https://img.shields.io/badge/For-Loom%20Workbench-4F46E5)](https://github.com/Tsutomu-miku/loom)
[![Node.js 24](https://img.shields.io/badge/Node.js-24.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

---

## 一键安装

在 Loom Web 控制台打开 **「插件管理」**（`/plugins`）→ 选择目标设备（本机或任意在线 `loom node`）→ 点击 **「+ 添加插件」** → 粘贴本仓库地址即可预览并勾选安装：

```text
https://github.com/Tsutomu-miku/loom-plugins
```

也可以直接粘贴单个插件子目录链接（例如 `https://github.com/Tsutomu-miku/loom-plugins/tree/main/plugins/nas-dashboard`）。

---

## 插件列表

每个 `plugins/<id>/` 目录均为独立完整的可安装插件包：

| 插件 | 目录 | 核心能力 |
| --- | --- | --- |
| **主机看板** | `plugins/nas-dashboard` | 实时 CPU / 多段内存 / 物理磁盘与 RAID 阵列拓扑、逐盘 I/O、24 小时趋势、服务探活与跨设备插件摘要聚合 |
| **Docker 更新管理** | `plugins/docker-manager` | 统一检查 Compose 与独立容器镜像更新、代理拉取升级与旧版安全回滚（配合独立受控代理容器） |
| **外部服务连接器** | `plugins/connectors` | 统一连接 qBittorrent、Jellyfin、Mihomo、MoviePilot 与通用声明式 HTTP；提供全量受控只读查询与三档受控写通道，自动同步到看板与 MCP |
| **通信渠道** | `plugins/channels` | 微信 iLink、飞书应用机器人、QQ Bot / OneBot 与 Webhook 统一双向收发注册表（`ctx.channels` + `channel.message.received`） |
| **通知中心** | `plugins/notification-center` | 网页收件箱、顶栏铃铛、分类聚合、去重与外部渠道投递规则 |
| **定时任务** | `plugins/scheduler` | 按 Cron 和时区运行现有 Loom 动作，支持暂停、立即运行、运行记录及原有审批 |
| **AI 执行引擎** | `plugins/ai-engines` | 统一接入主机上的 AI CLI 引擎（如 Codex / DSH），支持动态拉取模型目录、推理档位与隔离运行 |
| **长期记忆** | `plugins/memory` | Markdown 核心记忆（`USER.md` / `MEMORY.md`）、每日情景日志与中文全文检索 |
| **Loom Bot** | `plugins/loom-bot` | 串联 AI 引擎、长期记忆与双向渠道的连续对话机器人，通过受控 MCP 安全调用全平台能力 |
| **澎湃备份** | [plugins/hyperos-backup](plugins/hyperos-backup) | 连接独立 HyperVault 接收端，检查手机备份清单、分片与摘要覆盖 |
| **追番** | `plugins/anime` | 蜜柑番表、字幕择优、订阅同步与 Bangumi 自动规则，仅选片 |
| **订阅管理** | `plugins/subscriptions` | 个人订阅账单、续费周期与提醒管理 |

---

## 插件协作关系

```mermaid
flowchart LR
  Channels["channels\n(微信 / 飞书 / QQ / Webhook)"] <--> Bot["loom-bot\n(连续对话 & 渠道接管)"]
  Channels <-- "投递" --> Notif["notification-center\n(收件箱 & 路由)"]
  Engines["ai-engines\n(Codex / DSH)"] --> Bot
  Memory["memory\n(长期记忆 & 检索)"] <--> Bot
  Bot -- "受控 MCP" --> Connectors["connectors\n(qBit / Jellyfin / Mihomo / MoviePilot)"]
  Bot -- "受控 MCP" --> Docker["docker-manager"]
  Connectors -- "Summary Card" --> Dash["nas-dashboard\n(主机 & 全平台态势看板)"]
  Docker -- "Summary Card" --> Dash
  Notif -- "Summary Card" --> Dash
```

---

## 配置与迁移说明

- **通信渠道（`channels`）**：
  - 微信 iLink 扫码配对后，发送一条聊天消息即可激活会话上下文；开启入站接收后可由 `loom-bot` 直接接管对话。
  - 飞书 → 应用机器人：自建应用启用机器人，开通 `im:message:send_as_bot`、单聊读取 `im:message.p2p_msg:readonly` 及按需的群聊 @ 读取 `im:message.group_at_msg:readonly`。在 Loom 填 App ID / App Secret 并开启入站，飞书事件订阅选择长连接、添加 `im.message.receive_v1` 后发布应用。仅收私聊文本及群内 @ 本机器人的文本。一个应用只运行一个监听端。
  - 默认接收人可填写 `ou_…`（用户）或 `oc_…`（群），也可开启入站后留空，点击私聊配对并在 90 秒内发送配对码。配对不自动授权 Bot，需在 Loom Bot 安全设置中勾选渠道并指定允许的发送者或默认联系人。只发群通知可用飞书群 Webhook，与原 Webhook 入口共享配置。
  - QQ 官方 Bot 主动投递受平台权限与配额约束；OneBot 事件上报需配置一致的独立签名密钥，上报路径可在账号配置页查看。
  - 参考协议：[微信 iLink 协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) · [QQ 通道](https://github.com/openclaw/openclaw/blob/main/docs/channels/qqbot.md) · [OneBot 签名规范](https://github.com/botuniverse/onebot-11/blob/master/communication/http-post.md)
- **AI 引擎与 Bot（`ai-engines` / `loom-bot`）**：
  - 默认检测宿主运行环境中的 `codex` / `dsh` 等 CLI；DSH 从控制面环境读取 `DEEPSEEK_API_KEY`，会话保存在插件独立数据目录，MCP 按次通过运行期桥接挂载。
  - 管理员可在 `loom-bot` 插件配置中启用 `weixinCodexShell: true`（默认关闭）。可选的 `shellContext` 用于说明本机环境和 SSH 别名，请勿填入凭据。仅已在通知中心绑定审批的微信本人私聊可用，需选择本机 Codex。工作流、其他发件人和 DSH 沿用原有权限。
  - 网页管理员可在本机 Codex 的网页对话输入框旁勾选“此对话启用本机 Codex Shell”。选择仅在当前页面的该对话内生效。沙箱外的命令会显示工作目录、完整命令和到期时间，点“仅允许这一次”或“拒绝”。每次确认独立计时 10 分钟，停止对话、引擎退出或重启都会使未决请求失效。网页不能代批微信命令。
  - 本人对话沿用原生线程。只读 Shell 能读取运行账号有权访问的本地文件，请只对可信个人账号开启。SSH、联网和写入等需要离开只读沙箱的操作会在微信展示工作目录和命令。回复 `/ok 确认码` 仅允许该次执行，回复 `/deny 确认码` 拒绝，10 分钟后失效。插件动作继续走原有审批。通过 Codex CLI 0.178.0 的 stdio App Server 验证，无需开放端口。
- **工作流与定时任务**：
  - 等待审批的工作流保留同一流程的互斥，其他流程可以使用空出的执行名额。审批完成后重新排队，执行超时从离开待审批状态开始计算。
  - 定时任务分别显示启动动作与本机工作流的最终结果。历史已清理或无法关联时显示结果未确认。失败的通知步骤可在定时任务、工作流列表或运行记录中单独补发。补发使用收件箱保留的内容，只发给原先失败且仍匹配规则的渠道。原始运行状态保留，不会继续执行后续动作。超时或回执不明时请先核实投递，避免重复。
- **历史数据迁移脚本**：
  - `scripts/migrate-notifier.mjs` 与 `scripts/migrate-channels.mjs` 可在停服备份 SQLite 后，将早期独立通知/渠道插件的加密 KV 数据无损迁移至新版 `notification-center` 与 `channels`。

---

## 查看投递故障

通信渠道的「最近投递」保留每个账号最近 20 次发送结果，区分默认接收人、指定会话和回复。记录存在渠道原有的加密存储中，微信解绑或重新绑定会清空该账号的投递历史。接口接受请求不能证明终端已读。

微信记录显示实际使用的会话凭据在本地已知的时长。旧数据、无法匹配凭据的回复会标记未知。时长仅供排查，不能据此断定服务端过期。投递记录不保存正文、消息 ID、收件人、凭据和微信返回的原始错误描述。

配合支持诊断的 Loom 核心，可以复制通知失败徽标中的 `#` 短编号，在运行记录的「控制面故障记录」里搜索。短编号是投递 UUID 的前八位，遇到重名可再对照时间和完整 UUID。旧核心仍能显示渠道历史，但可能不会把投递编号带到通知回执。

## 本地开发与测试

需要 **Node.js 24**：

```bash
npm ci
npm run typecheck
npm run build
npm run lint
npm test
```

使用已构建的 Loom 和 Playwright Chromium 运行跨仓库浏览器回归测试。脚本在临时目录加载插件副本，使用模拟 Codex 和本地 Webhook 验证网页命令确认、工作流失败展示和单独补发。

```bash
node scripts/check-workbench.mjs ../loom
node scripts/check-anime.mjs ../loom
```

> 仓库目录说明：`src/` 存放需打包的插件源码（如 `src/channels/`），`scripts/build.mjs` 将产物同步至 `plugins/<id>/` 以便 Loom 直接通过 GitHub 链接零构建热装。

---

## 开源协议

本项目基于 **[MIT License](LICENSE)** 开源。

## 新插件界面

运行 `npm run create:plugin -- sample-page` 生成可直接构建的页面。新插件使用 [React 插件底座](packages/plugin-ui/README.md)，参考 `plugins/anime/src`。宿主按 `plugin.yaml` 加载 `dist`，不在 NAS 上安装前端依赖。

## 现有原生 JS 插件维护

- 从 `src/ui/styles.js` 复用界面组件。运行 `npm run build` 同步生成文件，渠道插件从 `src/channels` 构建。
- 标准页用 `.lm-page`、`pageHead` 和 `.lm-card`。设置页传入 `embedded: sdk.embedded`，用 `settingRow` 和 `toggleSwitch` 展示配置。分栏工作区和画布保留自己的布局。
- 入口调用 `usePluginStyles`。在对应插件的 `@scope` 中使用宿主字号、圆角和颜色变量。视口断点为 768 和 1024 像素，局部布局可用容器查询。
- 页面导航用 `.lm-tabs`，视图筛选用 `.lm-segmented`。开关用 `.lm-switch`，多选与确认勾选用 `.lm-check`。复用 `emptyState` 和 `popoverMenu`。
- 输入和确认使用 `promptDialog` 与 `confirmDialog`。破坏性操作传入 `destructive: true`、目标名称和影响说明，默认聚焦取消。轮询只更新变动区域，保留焦点、编辑和展开状态。
- `npm run check:hig` 扫描所有插件，不接受豁免。额外的本地插件可用 `npm run check:hig -- /path/to/study-memory` 一并检查，目录名应与插件 ID 相同。该检查也会在 lint 和 test 前执行。提交前另跑 `npm run check:styles -- ../loom/web/src`，并在桌面和手机宽度走查交互。
