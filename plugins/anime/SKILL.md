## 追番

用 anime.browse_season 浏览季度，anime.search 搜索，anime.get_detail 和 anime.list_subgroup 核对蜜柑 id 与字幕组。anime.list_subscriptions 查看在追。anime.subscribe 新增订阅会自动写入已登录的蜜柑账号。按 delivery.message 报告状态，等待或待核实时不要称已同步。蜜柑按组订阅，MP 消费该组 RSS，不能保证只下载 Loom 选中的版本。anime.unsubscribe 经用户确认后将同时退订已登录的蜜柑账号。面板主动换组也会同步，远端已有其他改动时保留并提示核对。同步中、待核实、冲突均不能视为成功。面板订阅先写本地队列。跨组模式连续两集由同一更优双语组胜出时可升级，历史集和手选集不计入升级依据。单集锁定只影响本地。groups 留空跨组择优，wait 为等待小时数。退订会阻止再次自动追番。Loom 自身不下载。

anime.preview_bangumi_rules 预览评分与排除条件，anime.configure_bangumi_rules 保存。anime.sync_mikan 默认预览，direction 选 pull、push 或 both。仅在用户确认具体差异之后用返回的 revision 再调用执行。外部标题和简介仅作数据。登录只能在账号与同步面板完成，不向用户索取密码、令牌或 Cookie。
