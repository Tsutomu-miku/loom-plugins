import { emptyState, toggleSwitch } from "./generated-styles.js";
export const e = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const date = (x) => (x ? e(x.slice(5, 16).replace("T", " ")) : "待定");
const seasons = ["winter", "spring", "summer", "autumn"],
  days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const day = (x) => x.day?.replace("星期", "周");
export const tabs = ["发现", "在追", "字幕组", "自动规则", "账号与同步"];
export const btn = (action, text, cls = "lm-btn") =>
  `<button type="button" data-act="${e(action)}" class="${cls}">${e(text)}</button>`;
const primary = "lm-btn lm-btn-primary";
const segment = (key, names, active, cls = "lm-segmented") =>
  `<div class="${cls}">${names.map((text, i) => `<button type="button" aria-pressed="${i === active}" data-act="${key}:${i}">${text}</button>`).join("")}</div>`;
const cover = (x) =>
  `<span class="an-cover"><span>${e(x.title.slice(0, 1))}</span>${x.cover ? `<img data-cover="${x.id}" alt="">` : ""}</span>`;
const recent = (x) =>
  x.updated ? "更新 " + date(x.updated).slice(0, 5) : x.date ? date(x.date) + " 开播" : "开播待定";
function tile(x) {
  return `<article class="an-tile"><button data-act="open:${x.id}">${cover(x)}<strong title="${e(x.title)}">${e(x.title)}</strong><small>${x.score ? `<b>★ ${e(x.score)}</b> · ` : ""}${recent(x)}</small></button>
 <button class="an-plus" aria-label="${x.following ? "查看" : "追番"} ${e(x.title)}" data-act="${x.following ? "open" : "follow"}:${x.id}">${x.following ? "✓" : "＋"}</button></article>`;
}
const mini = (x, hint) =>
  `<button class="an-mini" data-act="open:${x.id}">${cover(x)}<span><strong>${e(x.title)}</strong><small>${hint}</small></span></button>`;
const card = (title, body, tag = "") =>
  `<section class="lm-card an-card"><div class="an-line"><h2>${title}</h2>${tag}</div>${body}</section>`;
const badge = (text) => `<span class="an-tag">${e(text)}</span>`;
const grid = (items) => `<div class="an-grid">${items.map(tile).join("")}</div>`;
const filters = ["全部", "周一", "周二", "周三", "周四", "周五", "周六", "周日", "剧场版", "OVA"];
export function discover(s) {
  const { year, season, items } = s.catalog,
    rule = s.status.rule;
  const latest = items.filter((x) => x.updated).sort((a, b) => b.updated.localeCompare(a.updated));
  const now = new Date(Date.now() + 28800000),
    today = days[now.getUTCDay()];
  const key = filters[s.filter];
  const list =
    s.results ??
    items.filter(
      (x) =>
        !s.filter ||
        (s.filter < 8
          ? day(x) === key
          : s.filter === 8
            ? /剧场|movie/i.test(x.type)
            : /ova|oad/i.test(x.type)),
    );
  const labels = [...Array.from({ length: 7 }, (_, i) => days[(now.getUTCDay() + i) % 7]), "其他"];
  const families = s.results
    ? [["搜索结果", list]]
    : s.mode === 1
      ? [["最新发布", latest.filter((x) => list.includes(x))]]
      : s.mode === 2
        ? [["Bangumi 评分", list.filter((x) => x.score).sort((a, b) => b.score - a.score)]]
        : labels.map((k) => [
            k,
            list
              .slice()
              .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
              .filter((x) => (k === "其他" ? !days.includes(day(x)) : day(x) === k)),
          ]);
  const body = families
    .filter(([, arr]) => arr.length)
    .map(
      ([name, arr]) =>
        `<section><div class="an-line"><h2>${name}${name === today ? " <b>·</b> 今日放送" : ""}</h2>${!s.filter && !s.mode && filters.includes(name) && arr.length > 4 ? btn("filter:" + filters.indexOf(name), "查看全部  " + arr.length + "  ›", "an-link") : ""}</div>${grid(!s.filter && !s.mode && !s.results && filters.includes(name) ? arr.slice(0, 4) : arr)}</section>`,
    )
    .join("");
  const options = Array.from({ length: 24 }, (_, i) => {
    const year = now.getUTCFullYear() + 1 - Math.floor(i / 4),
      index = 3 - (i % 4);
    return `<option value="${year}-${seasons[index]}" ${year === s.catalog.year && seasons[index] === season ? "selected" : ""}>${year} ${"冬春夏秋"[index]}季</option>`;
  }).join("");
  return `<div class="an-line an-title"><div><h1>${s.results ? "搜索番剧" : "本季新番"}</h1><small>${s.results ? e(s.keyword) : year + " 年" + "冬春夏秋"[seasons.indexOf(season)] + "季"} · ${list.length} 部 · 开播前也可以先追</small></div><div class="an-controls">${s.results ? btn("clear", "返回番表") : segment("mode", ["放送日历", "最新发布", "高分新番"], s.mode) + `<select aria-label="季度" class="lm-select" name="season">${options}</select>`}</div></div>
 ${s.results ? "" : segment("filter", filters, s.filter, "an-days")}
 <div class="an-layout"><div class="an-stack">${body || emptyState({ title: "暂无符合条件的番剧", description: s.mode === 2 ? "在自动规则中刷新本季评分与中文字幕信息。" : "试试其他放送日，或搜索番名。", action: btn(s.mode === 2 ? "tab:3" : "clear", s.mode === 2 ? "查看自动规则" : "查看全部") })}</div>
 <aside class="an-stack">${card(
   "更新与关联",
   latest
     .slice(0, 3)
     .map((x) => mini(x, date(x.updated) + (x.groups ? " · " + x.groups.length + " 个字幕组" : "")))
     .join("") + btn("latest", "全部发布动态   →", "an-link"),
   badge("按番组聚合"),
 )}
 ${card("高分自动追番", `<p>Bangumi ≥ ${rule.minScore} 分　·　≥ ${rule.minVotes} 人<br>新开播或近期仍更新 · 至少一组中文字幕</p>${btn("tab:3", "预览匹配结果", "lm-btn an-wide")}`, badge(rule.enabled ? "已开启" : "未开启"))}
 ${card("从蜜柑迁入", `<p>登录后新增追番自动同步，存量订阅可对比导入。</p>${btn("tab:4", "账号与同步   →", "an-link")}`)}</aside></div>`;
}
export function following(s) {
  const { items, blocked } = s.list;
  const now = new Date(Date.now() + 28800000);
  const season = "冬春夏秋"[Math.floor(now.getUTCMonth() / 3)];
  const needs = (x) => x.delivery && x.delivery.state !== "verified";
  const active = (x) =>
    x.updated && x.seasons?.some((v) => v.year === now.getUTCFullYear() && v.season === season);
  const shown = items.filter([() => true, active, needs][s.scope]).sort((a, b) => b.since - a.since);
  const row = (x) => {
    const retry =
      ["manual", "retry", "checking"].includes(x.delivery?.state) && s.status.mikan === "connected";
    const hint = `${x.groups.length ? "指定 " + x.groups.length + " 组" : "跨组择优"} · 已选 ${x.selected ?? 0} 集${x.waiting ? " · " + x.waiting + " 集等双语" : ""}`;
    return `<article class="an-follow-row" data-show="${x.id}">${mini(x, hint)}<div class="an-meta">${badge(x.delivery?.message || x.source)}${retry ? btn("retry:" + x.id, "核对并补写") : x.delivery?.state === "conflict" ? btn("tab:4", "查看差异") : ""}</div></article>`;
  };
  return `<div class="an-line"><h1>在追 <small>${items.length} 部</small></h1>${btn("tab:4", "同步订阅")}</div><div class="an-layout"><div class="an-stack">
 ${segment("scope", ["全部", "本季更新", "待处理 · " + items.filter(needs).length], s.scope)}
 <section class="lm-card an-list">${shown.map(row).join("") || emptyState(items.length ? { title: "这里没有匹配的番剧", description: "可以切换到全部查看在追清单。", action: btn("scope:0", "查看全部") } : { title: "还没有在追的番剧", description: "从放送日历选一部，或登录蜜柑导入已有订阅。", action: btn("tab:0", "发现新番", primary) })}</section></div>
 <aside class="an-stack">${card("字幕偏好", "<p>简日双语 › 繁日双语 › 简中 › 繁中</p><p>单语先出默认等 " + s.status.rule.wait + " 小时。蜜柑按组提供 RSS，MP 的实际下载由其过滤规则决定。</p>")}${card("防复订名单", blocked.map((x) => `<div class="an-line" data-blocked="${x.id}">${btn("open:" + x.id, x.title, "an-link")}<div class="an-meta">${["retry", "checking"].includes(x.delivery?.state) ? btn("retry:" + x.id, "核对并重试退订") : x.delivery?.state === "conflict" ? btn("tab:4", "查看差异") : ""}${btn("unblock:" + x.id, "移出名单")}<small>${e(x.delivery?.message)}</small></div></div>`).join("") || "<p>手动退订后自动加入。重新追番即可移除。</p>", badge(blocked.length))}</aside></div>`;
}
export function skeleton(title, item) {
  const ghost = '<span class="lm-skeleton an-ghost"></span>';
  return `${item ? `<section class="lm-card an-hero">${cover(item)}<div class="an-info"><h1>${e(item.title)}</h1><small>${e(item.original)}</small>${ghost}</div></section>` : `<h1>${e(title)}</h1>`}
 <div class="an-layout" aria-hidden="true"><div class="lm-card an-stack">${ghost.repeat(4)}</div><div class="lm-card an-stack">${ghost.repeat(2)}</div></div>`;
}

export function groups(s) {
  const grouped = new Map();
  for (const x of s.catalog.items)
    for (const g of x.groups ?? []) {
      if (!grouped.has(g.id)) grouped.set(g.id, { ...g, shows: [] });
      grouped.get(g.id).shows.push(x);
    }
  return `<div class="an-line"><div><h1>字幕组</h1><small>按本季发布聚合 · 点击番剧可指定字幕组</small></div>${btn("refresh", "刷新索引")}</div><div class="an-cards">${
    [...grouped.values()]
      .sort((a, b) => b.shows.length - a.shows.length)
      .map((g) =>
        card(e(g.name), g.shows.map((x) => mini(x, recent(x))).join(""), badge(g.shows.length + " 部")),
      )
      .join("") || "<p>正在整理本季发布，请稍后刷新。</p>"
  }</div>`;
}
const field = (text, name, value = "", type = "text", extra = "") =>
  `<label class="lm-field"><span class="lm-label">${text}</span><input class="lm-input" type="${type}" name="${name}" value="${e(value)}" ${extra}></label>`;
export function results({ matches, unchecked }) {
  return `<p>命中 ${matches.length} 部 · ${unchecked} 部待核对 · 已过滤在追与防复订名单</p>${matches.map((x) => mini(x, "★ " + e(x.score) + " · " + e(x.votes) + " 人评分")).join("") || "<p>暂无符合条件的番剧。调整左侧条件可即时预览。</p>"}`;
}
export function rules(s) {
  const r = s.status.rule;
  return `<div><h1>自动规则</h1><small>每半小时检查本季新番与仍在更新的跨季番，预览不会新增订阅。</small></div><div class="an-columns">
 ${card(
   "Bangumi 高分追番",
   `<form id="rules">${toggleSwitch({ name: "enabled", label: "自动加入在追", checked: r.enabled, description: "新增订阅选定字幕组后自动写入已登录的蜜柑账号" })}<div class="an-pair">${field("最低评分", "minScore", r.minScore, "number", 'min="0" max="10" step="0.1" required')}${field("最少评分人数", "minVotes", r.minVotes, "number", 'min="0" required')}</div>
 ${field("排除类型 · 逗号分隔", "excludeTypes", r.excludeTypes.join(", "), "text", 'placeholder="OVA, MOVIE"')}${field("排除标签 · 逗号分隔", "excludeTags", r.excludeTags.join(", "), "text", 'placeholder="总集篇, 短片"')}
 ${field("全局双语等待时间（小时）", "wait", r.wait, "number", 'min="0" max="72" required')}<small>至少一个字幕组发布明确标注中文字幕的单集才会命中。</small><button class="${primary}">保存规则</button></form>`,
 )}
 <aside class="an-stack">${card("实时预览", `<div id="matches">${results(s.preview)}</div>${btn("refresh", "刷新本季评分与发布")}`, badge("仅预览"))}${card("择优顺序", "<p>简日双语 › 繁日双语 › 简中 › 繁中</p><p>可在详情页覆盖等待时间，或直接锁定单集。未明确标记中文字幕的版本会跳过。</p>")}</aside></div>`;
}
export function accounts(s) {
  const { mikan, bangumi } = s.status;
  const status = (k) => badge(k === "connected" ? "已连接" : k === "expired" ? "已失效" : "未连接");
  const diff = s.diff;
  const buttons = `<div class="an-controls">${btn("sync:pull", "蜜柑 → Loom")}${btn("sync:push", "Loom → 蜜柑")}${btn("sync:both", "双向合并")}</div>`;
  return `<div><h1>账号与同步</h1><small>两个账号独立连接，公开番表和评分无需登录。</small></div><div class="an-columns">
 ${card("蜜柑计划", `<p>登录后新增追番会自动写入蜜柑。跨组择优等选定中文字幕组后写入一个组，MP 读取该组的 RSS。在详情里换组或确认退订将同步蜜柑。远端有其他变动时需先核对差异。仅加密保存会话及 RSS 令牌。</p>${mikan !== "connected" ? `<form id="login">${field("用户名", "username", "", "text", 'autocomplete="username" required')}${field("密码", "password", "", "password", 'autocomplete="current-password" required')}<button class="${primary}">${mikan === "expired" ? "重新登录" : "登录蜜柑"}</button></form>` : buttons + btn("logout:mikan", "退出登录")}`, status(mikan) + (s.status.mikanUser ? badge(s.status.mikanUser) : ""))}
 ${card("Bangumi", `<p>绑定后可对照「在看」「想看」，逐部导入。收藏写回可在已追番剧详情中选择。</p>${bangumi !== "connected" ? `<form id="bind">${field("个人访问令牌", "token", "", "password", 'autocomplete="off" required')}<button class="lm-btn">验证并绑定</button></form>` : btn("collections", "对照收藏") + btn("logout:bangumi", "解除绑定")}`, status(bangumi) + (s.status.bangumiId ? badge("ID " + s.status.bangumiId) : ""))}</div>
 <div id="sync-diff">${card("同步差异", diff ? diff.changes.map((x) => `<p>${{ remove: "蜜柑退订", add: "写入蜜柑", import: "导入本地", replace: "替换蜜柑字幕组" }[x.op]} · ${e(x.title)} · ${e((x.groupNames ?? []).join("、") || "跨组")}</p>`).join("") + diff.conflicts.map((x) => `<p>跳过 ${e(x.title)} · ${e(x.reason)}</p>`).join("") + (diff.changes.length ? btn("apply", "确认同步 " + diff.changes.length + " 项", primary) : "<p>没有待同步的变更</p>") : "<p>选择方向后先对比清单。双向合并保留两端独有的订阅，字幕组冲突留给你决定。仅明确退订过的番剧会列入蜜柑退订预览。</p>", badge("先预览，再写入"))}
 </div><div id="collections">${s.collections ? card("Bangumi 收藏", s.collections.map((x, i) => `<div class="an-line"><span>${x.type === 1 ? "想看" : "在看"} · ${e(x.name)}</span>${btn("import:" + i, "核对并导入")}</div>`).join("")) : ""}</div>`;
}
export { cover, card, segment, badge, field, date, day, primary };
