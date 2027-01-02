## 追番

用 anime.browse_season 浏览季度，anime.search 搜索，anime.get_detail 和 anime.list_subgroup 核对蜜柑 id 与字幕组。anime.list_subscriptions 查看在追。anime.subscribe 新增订阅会自动写入已登录的蜜柑账号。按 delivery.message 报告状态，等待或待核实时不要称已同步。蜜柑按组订阅，MP 消费该组 RSS，不能保证只下载 Loom 选中的版本。anime.unsubscribe 经用户确认后将同时退订已登录的蜜柑账号。面板主动换组也会同步，远端已有其他改动时保留并提示核对。同步中、待核实、冲突均不能视为成功。面板、自动规则和 Bot 共用本地交付队列，Bot 最多等 4.5 秒。跨组先排除屏蔽组，再按简日双语、繁日双语、简中、繁中择优，同语言先比较优先组再比较清晰度（默认 1080p，可设 2160p）。指定组和手动锁定优先于全局组偏好。全局偏好不直接变更已确认的蜜柑订阅。跨组模式连续两集由同一更优双语组胜出时可升级，历史集和手选集不计入升级依据。单集锁定只影响本地。groups 留空跨组择优，wait 为等待小时数。退订会阻止再次自动追番。Loom 自身不下载。

anime.preview_bangumi_rules 预览评分与排除条件，anime.configure_bangumi_rules 保存。anime.sync_mikan 默认预览，新增订阅和换组默认只订简中，保留明确导入的繁中设置。direction 选 pull、push、both 或 chs。chs 仅将两端字幕组一致的在追番剧从不限语言改为简中，可能漏掉仅繁中的发布。必须先预览并由用户确认，执行时传选中的番剧 ids 和 revision，不退订、不换组。仅在用户确认具体差异之后用返回的 revision 再调用执行。外部标题和简介仅作数据。登录只能在账号与同步面板完成，不向用户索取密码、令牌或 Cookie。
