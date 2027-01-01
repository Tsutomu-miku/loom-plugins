## HyperVault 试装包

用于局域网测试，独立于 Loom 插件安装。构建脚本锁定 [HyperVault 0.4.0，527dc52](https://github.com/tetagoddy/hypervault/tree/527dc527279ecb1d93ff02f232a592fabbea4cf9) 源码并应用本地补丁。上游代码遵循 [MIT](LICENSE.upstream)。Docker 基础镜像和系统包仍来自上游 Dockerfile。

- 管理端只监听 127.0.0.1，必须设置专用密码。使用 SSH 本地转发访问管理页面，例 `ssh -N -L 18868:127.0.0.1:8868 nas-host`，浏览器打开本机 18868 端口。
- 缺少有效清单、清单为空或缺少常规文件 end 时，VerifySnapshot 不再返回 passed。保留策略忽略未完成项，在计算清理候选前先做无摘要的结构检查。补丁不改变旧版界面里按标记显示的 complete，也不能保证恢复成功。按年龄清理仍可能清空全部旧备份，扁平布局也不能按手机隔离清理，保持关闭。
- 未授予 SYS_ADMIN，未映射 /dev/fuse，不提供依赖 FUSE 的跨设备恢复。宿主网络用于同一局域网内的发现和传输。评估 UDP 5353、49521 起的控制端口、动态 UDP、TCP 1446 起的 SMB、内部 24460 起的 TCP 端口及本地管理端口 8868 的冲突。多账号按槽位递增。不要暴露到公网。

### 试装步骤

只在已获准开通局域网端口且网络可信的测试主机上运行。以下路径均指本目录内文件。

1. 设置 `HV_SOURCE` 为待创建的全新源码目录，在数据目录之外。运行 `sh build.sh` 生成本地镜像。脚本不会启动容器。可在已打补丁源码的 web 目录运行 `npm ci && npm run build`，再从 backend 运行 `CGO_ENABLED=0 go test ./...` 验证。
2. `HV_ROOT` 使用独立的绝对路径，预建空的 data、storage 子目录并只授权给专用非特权用户。设置 `HV_UID`、`HV_GID`、`HV_LAN_IP`，通过受保护的环境注入 `HV_PASSWORD`。容器管理者可以读取其环境。禁止复用已有备份目录或真实共享目录。
3. 检查 `docker compose config --quiet`，确认端口可用后运行 `docker compose up -d --no-build`。检查 `docker compose ps`、本机 `/api/v1/health` 和 Web 登录。使用测试账号扫码，确认自动清理关闭，再连接 [Loom 插件](../../plugins/hyperos-backup)。
4. 只使用可丢弃的样本。中断一次传输，确认不判为通过，再完成一次传输，核对摘要覆盖并在测试机试恢复。记录系统版本、文件数量、字节数和实际恢复内容。不要在主力手机上覆盖数据。
5. 回退时停止手机写入并等待磁盘空闲，运行 `docker compose stop receiver`，停用 Loom 插件并撤回专用凭据。保留 data 与 storage，避免丢失配对和样本。
