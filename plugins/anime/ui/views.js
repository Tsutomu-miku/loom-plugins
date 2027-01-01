import { toggleSwitch, settingRow } from "./generated-styles.js";
import { icon } from "./icons.js";
export const tabs = ["发现", "在追", "字幕组", "自动规则", "账号与同步"];
export const e = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const primary = "lm-btn lm-btn-primary";
const glyph = {
  refresh: "refresh",
  sync: "sync",
  open: "right",
  unfollow: "ban",
  retry: "refresh",
  copy: "copy",
  lock: "lock",
  collect: "bookmark",
  back: "back",
  unblock: "x",
  clear: "back",
  logout: "user",
};
export const btn = (act, text, cls = "lm-btn", symbol = glyph[act.split(":")[0]]) =>
  `<button type="button" data-act="${e(act)}" class="${cls}">${symbol ? icon(symbol) : ""}${e(text)}</button>`;
export const badge = (text, tone = "", symbol = "") =>
  `<span class="an-tag ${tone}">${symbol ? icon(symbol, 13) : ""}${e(text)}</span>`;
export const segment = (key, names, active) =>
  `<div class="lm-segmented">${names.map((n, i) => `<button type="button" data-act="${key}:${i}" aria-pressed="${i === active}">${e(n)}</button>`).join("")}</div>`;
export const card = (title, body, tag = "", symbol = "sliders") =>
  `<section class="lm-card an-card"><div class="an-line"><h2><span class="an-icon">${icon(symbol, 18)}</span>${e(title)}</h2>${tag}</div>${body}</section>`;
export const cover = (x) =>
  `<span class="an-cover"><span>${e(x.title?.[0])}</span>${x.cover ? `<img data-cover="${x.id}" alt="">` : ""}</span>`;
export const date = (value) => (value ? String(value).slice(5, 16).replace("T", " ") : "暂无更新");
export const day = (x) => x.day?.replace("星期", "周") || "待定";
const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const query = (s, value) =>
  String(value)
    .toLowerCase()
    .includes((s.query || "").toLowerCase());
export const field = (label, name, value = "", type = "text", extra = "") =>
  `<label class="lm-field"><span class="lm-label">${e(label)}</span><input class="lm-input" type="${type}" name="${name}" value="${e(value)}" ${extra}></label>`;
export function select(name, label, options, value) {
  return `<select class="lm-select" aria-label="${e(label)}" name="${name}">${options.map(([k, v]) => `<option value="${e(k)}" ${String(value) === String(k) ? "selected" : ""}>${e(v)}</option>`).join("")}</select>`;
}
export const menu = (body) =>
  `<div class="an-menu"><button type="button" class="lm-btn" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false" data-menu>${icon("more", 19)}</button><div role="menu" hidden>${body}</div></div>`;
export const tone = (state) =>
  ({
    verified: "ok",
    waiting: "warn",
    checking: "warn",
    syncing: "warn",
    conflict: "danger",
    manual: "warn",
    retry: "danger",
  })[state] || "";
export const deliveryLabel = (x) =>
  badge(
    {
      verified: "蜜柑已确认订阅",
      waiting: "等待字幕",
      checking: "待核实",
      syncing: "同步中",
      manual: "待同步",
      conflict: "组别冲突",
      retry: "同步失败",
    }[x.delivery?.state] || (x.source === "蜜柑" ? "蜜柑导入" : "本地在追"),
    tone(x.delivery?.state),
    x.delivery?.state === "verified" ? "check" : x.delivery?.state === "conflict" ? "alert" : "sync",
  );
export const empty = (title, desc = "试试其他筛选条件。", action = "") =>
  `<div class="an-empty">${icon("tv", 28)}<strong>${title}</strong><small>${desc}</small>${action}</div>`;
const mini = (x, hint) =>
  `<button type="button" class="an-mini" data-act="open:${x.id}">${cover(x)}<span><strong>${e(x.title)}</strong><small>${e(hint)}</small></span>${icon("right")}</button>`;
function tile(x) {
  return `<article class="an-tile"><div class="an-frame"><button class="an-poster" data-act="open:${x.id}" aria-label="${e(x.title)}">${cover(x)}${x.score ? badge(Number(x.score).toFixed(1), "score", "star") : ""}</button><button class="an-plus ${x.following ? "is-on" : ""}" data-act="${x.following ? "open" : "follow"}:${x.id}" aria-label="${x.following ? "查看" : "追番"} ${e(x.title)}">${icon(x.following ? "check" : "plus", 20)}</button></div>
<button class="an-caption" data-act="open:${x.id}"><strong title="${e(x.title)}">${e(x.title)}</strong><small>${e(day(x))} · ${x.updated ? e(date(x.updated).slice(0, 5)) + " 更新" : x.date ? e(x.date.slice(5)) + " 开播" : "开播待定"}</small></button></article>`;
}
const now = () => new Date(Date.now() + 28800000);
const seasons = ["winter", "spring", "summer", "autumn"];
function quarters(value) {
  const d = now(),
    top = d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
  return select(
    "season",
    "季度",
    Array.from({ length: Math.min(56, top - 1990 * 4 + 1) }, (_, i) => {
      const q = top - i,
        y = Math.floor(q / 4);
      return [y + "-" + seasons[q % 4], y + " 年" + "冬春夏秋"[q % 4] + "季"];
    }),
    value,
  );
}
export function discover(s) {
  const { year, season, items } = s.catalog,
    labels = ["全部日期", "周一", "周二", "周三", "周四", "周五", "周六", "周日", "剧场版", "OVA"];
  const list =
    s.results ??
    items.filter(
      (x) =>
        !s.filter ||
        (s.filter < 8
          ? day(x) === labels[s.filter]
          : s.filter === 8
            ? /剧场|movie/i.test(x.type)
            : /ova|oad/i.test(x.type)),
    );
  const today = now().getUTCDay();
  const order = Array.from({ length: 7 }, (_, i) => days[(today + i) % 7]).concat("其他");
  const latest = (a, b) => (b.updated || "").localeCompare(a.updated || "");
  const sets = s.results
    ? [["搜索结果", list]]
    : s.mode === 1
      ? [["最近更新", list.filter((x) => x.updated).sort(latest)]]
      : s.mode === 2
        ? [["Bangumi 高分", list.filter((x) => x.score).sort((a, b) => b.score - a.score)]]
        : order.map((label) => [
            label,
            list.filter((x) => (label === "其他" ? !days.includes(day(x)) : day(x) === label)).sort(latest),
          ]);
  const toolbar = s.results
    ? btn("clear", "返回番表")
    : segment("mode", ["放送日历", "最新发布", "高分新番"], s.mode) +
      `<div class="an-controls">${quarters(year + "-" + season)}${select(
        "filter",
        "放送日",
        labels.map((n, i) => [i, n]),
        s.filter,
      )}</div>`;
  return `<div class="an-line an-toolbar">${toolbar}</div>${
    sets
      .filter(([, v]) => v.length)
      .map(
        ([label, v]) =>
          `<section class="an-shelf"><h2>${icon(s.mode === 2 ? "star" : "calendar", 18)}${label}${!s.results && !s.mode && label === days[today] ? badge("今日放送", "an-brand") : ""}<small>${v.length} 部</small></h2><div class="an-grid">${v.map(tile).join("")}</div></section>`,
      )
      .join("") || empty("没有匹配的番剧", "换个关键词或放送日再试。", btn("clear", "查看全部"))
  }`;
}

export function following(s) {
  const { items, blocked } = s.list,
    d = now();
  const needs = (x) =>
    (x.delivery && x.delivery.state !== "verified") || x.latest?.status === "waiting_bilingual" || x.waiting;
  const active = (x) =>
    x.updated &&
    x.seasons?.some(
      (v) => v.year === d.getUTCFullYear() && v.season === "冬春夏秋"[Math.floor(d.getUTCMonth() / 3)],
    );
  const visible = items
    .filter([() => true, active, needs][s.scope])
    .filter((x) => query(s, [x.title, ...(x.groupNames || [])].join(" ")))
    .sort(
      [
        (a, b) => (b.updated || "").localeCompare(a.updated || ""),
        (a, b) => days.indexOf(day(a)) - days.indexOf(day(b)),
        (a, b) => b.since - a.since,
      ][s.sort],
    );
  function row(x) {
    const { episode, language, status, due } = x.latest || {};
    const wait = status === "waiting_bilingual";
    const lang = wait
      ? "等双语 " + Math.max(0, Math.ceil((due - Date.now()) / 3600000)) + "h"
      : language || "暂无中字";
    const retry =
      ["manual", "retry", "checking"].includes(x.delivery?.state) && s.status.mikan === "connected";
    return `<article class="an-follow-row" data-show="${x.id}"><button class="an-mini" data-act="open:${x.id}">${cover(x)}<span><strong>${e(x.title)}</strong><small>${x.groups.length ? "指定" : "跨组"} · ${e(x.groupNames?.join("、") || "等待选组")}</small></span></button>
 <div class="an-episode"><b>${episode ? "第 " + e(episode) + " 集" : "待更新"}</b>${badge(lang, wait ? "warn" : language?.includes("双语") ? "an-brand" : "")}</div>
 <small class="an-time">${e(date(x.updated))}</small><div class="an-meta">${deliveryLabel(x)}${retry ? btn("retry:" + x.id, "重试", "an-link") : x.delivery?.state === "conflict" ? btn("tab:4", "核对", "an-link") : ""}</div>
 ${menu(btn("open:" + x.id, "查看详情") + btn("unfollow:" + x.id, "退订", "lm-btn an-danger"))}</article>`;
  }
  return `<div class="an-line an-toolbar">${segment("scope", ["全部 " + items.length, "本季追更", "等待或异常 " + items.filter(needs).length], s.scope)}<div class="an-controls">${select(
    "sort",
    "排序",
    ["最近更新", "放送日", "加入时间"].map((x, i) => [i, x]),
    s.sort,
  )}${btn("tab:4", "同步订阅", "lm-btn", "sync")}</div></div>
 <section class="lm-card an-list"><div class="an-follow-row an-head"><span>番剧及字幕组</span><span>最新集</span><span>更新时间</span><span>同步状态</span></div>${visible.map(row).join("") || empty("没有匹配的追番", "可以搜索番名或字幕组。", btn("tab:0", "发现新番"))}</section>
 <details class="lm-card an-card"><summary>防复订名单 · ${blocked.length} ${icon("down")}</summary>${blocked.map((x) => `<div class="an-line" data-blocked="${x.id}">${btn("open:" + x.id, x.title, "an-link")}<div class="an-meta">${["retry", "checking"].includes(x.delivery?.state) ? btn("retry:" + x.id, "核对并重试退订") : x.delivery?.state === "conflict" ? btn("tab:4", "查看差异") : ""}${btn("unblock:" + x.id, "移出名单")}<small>${e(x.delivery?.message)}</small></div></div>`).join("") || "<small>手动退订后自动加入。</small>"}</details>`;
}
export function groups(s) {
  const all = new Map(),
    r = s.status.rule;
  for (const show of s.catalog.items)
    for (const g of show.groups ?? []) {
      if (!all.has(g.id)) all.set(g.id, { ...g, shows: [] });
      all.get(g.id).shows.push(show);
    }
  const list = [...all.values()]
    .filter((g) => query(s, g.name))
    .sort((a, b) => b.shows.length - a.shows.length);
  const mode = (id) => (r.preferredGroups?.includes(id) ? 1 : r.blockedGroups?.includes(id) ? 2 : 0);
  return `<div class="an-line">${segment("kind", ["本季全部", "优先组", "已屏蔽"], s.kind)}${btn("refresh", "刷新本季")}</div>
 <small>双语覆盖率按有双语发布的番剧占本季开坑数计算。偏好仅作用于跨组择优，最近设为优先的组排在前面。</small>
 <div class="an-cards">${
   list
     .filter((g) => !s.kind || mode(g.id) === s.kind)
     .map((g) =>
       card(
         g.name,
         `<div class="an-line"><small>本季 ${g.shows.length} 部</small>${badge(s.coverage ? Math.round(((s.coverage[g.id] || 0) * 100) / g.shows.length) + "% 双语覆盖" : "统计中", "an-brand")}</div>
 <div class="an-controls">${btn("prefer:" + g.id, mode(g.id) === 1 ? "取消优先" : "设为优先", "lm-btn", "star")}${btn("block:" + g.id, mode(g.id) === 2 ? "取消屏蔽" : "屏蔽", "lm-btn", "ban")}</div>
 <details><summary>查看本季开坑 ${icon("down")}</summary>${g.shows.map((x) => mini(x, day(x))).join("")}</details>`,
         mode(g.id) ? badge(mode(g.id) === 1 ? "优先" : "屏蔽", mode(g.id) === 1 ? "ok" : "danger") : "",
         "group",
       ),
     )
     .join("") || empty("暂无匹配的字幕组")
 }</div>`;
}
export function skeleton(title, item) {
  const ghost = (cls = "") => `<span class="lm-skeleton an-ghost ${cls}"></span>`;
  if (title === "发现")
    return `<div class="an-line">${ghost("bar")}${ghost("bar")}</div>${ghost("short")}<div class="an-grid">${ghost("poster").repeat(12)}</div>`;
  const rows = `<div class="lm-card an-list">${('<div class="an-placeholder">' + ghost("thumb") + ghost("bar") + ghost("short") + "</div>").repeat(8)}</div>`;
  if (title === "在追") return ghost("bar") + rows;
  if (title === "番剧详情")
    return `<div class="an-hero lm-card">${item ? cover(item) : ghost("poster")}<div class="an-info"><h1>${e(item?.title || title)}</h1>${ghost("bar")}${ghost("short")}</div></div><div class="an-layout">${rows}${ghost("panel")}</div>`;
  return `<div class="an-columns">${ghost("panel").repeat(2)}</div>`;
}
export function results({ matches, unchecked }) {
  return `<div class="an-line"><strong>命中 ${matches.length} 部</strong>${badge(unchecked + " 部待核对", unchecked ? "warn" : "ok")}</div>${matches.map((x) => mini(x, "评分 " + x.score + " · " + x.votes + " 人")).join("") || empty("暂无符合条件的番剧", "预览已排除在追与防复订名单。")}`;
}
export function progress(state) {
  const p = state.progress || {};
  return state.indexing
    ? `<div class="an-progress" role="status"><small>已完成 ${p.completed || 0} / ${p.total || 0} 部</small><progress max="${p.total || 1}" value="${p.completed || 0}"></progress></div>`
    : p.failed
      ? badge(p.failed + " 部待重试", "warn")
      : "";
}
export function rules(s) {
  const r = s.status.rule;
  return `<div class="an-columns">${card(
    "高分自动追番",
    `<form id="rules">${toggleSwitch({ name: "enabled", label: "自动加入在追", checked: r.enabled, description: "每半小时检查本季和跨季连载，新增订阅选定字幕组后自动写入蜜柑。" })}
 <div class="an-pair">${field("最低评分", "minScore", r.minScore, "number", 'min="0" max="10" step="0.1" required')}${field("最少评分人数", "minVotes", r.minVotes, "number", 'min="0" required')}</div>
 ${field("排除类型", "excludeTypes", r.excludeTypes.join(", "), "text", 'placeholder="OVA, MOVIE"')}${field("排除标签", "excludeTags", r.excludeTags.join(", "), "text", 'placeholder="总集篇, 短片"')}
 ${settingRow({
   title: "清晰度偏好",
   description: "同语言和组偏好时优先",
   control: select(
     "resolution",
     "清晰度偏好",
     [
       ["1080p", "1080p"],
       ["2160p", "2160p / 4K"],
     ],
     r.resolution,
   ),
 })}
 ${settingRow({ title: "等待双语", description: "小时，单番可另设", control: `<input type="number" class="lm-input" name="wait" aria-label="等待双语小时" value="${r.wait}" min="0" max="72" required>` })}
 <button class="${primary}">${icon("check")}保存规则</button></form>`,
    "",
    "sliders",
  )}
 <aside class="an-stack">${card("命中预览", `<div id="index-progress">${progress(s.status)}</div><div id="matches">${results(s.preview)}</div>${btn("refresh", "更新评分和发布")}`, badge("仅预览", "an-brand"), "star")}${card("跨组择优", `<p>简日双语、繁日双语、简中、繁中依次优先。无明确中文字幕的版本会跳过。</p>${settingRow({ title: "字幕组偏好", description: "优先 " + (r.preferredGroups?.length ?? 0) + " 组，屏蔽 " + (r.blockedGroups?.length ?? 0) + " 组", control: btn("tab:2", "管理", "lm-btn", "group") })}`, "", "group")}</aside></div>`;
}
export function accounts(s) {
  const { mikan, bangumi } = s.status;
  const status = (k) =>
    badge(
      k === "connected" ? "已连接" : k === "expired" ? "已失效" : "未连接",
      k === "connected" ? "ok" : k === "expired" ? "danger" : "",
      "user",
    );
  const diff = s.diff;
  const buttons = `<div class="an-controls">${btn("sync:pull", "从蜜柑导入")}${btn("sync:push", "写入蜜柑")}${btn("sync:both", "双向合并")}</div>`;
  return `<div class="an-columns">
 ${card("蜜柑计划", `<p>登录后新增追番会自动写入蜜柑。跨组择优等选定中文字幕组后写入一个组，MP 读取该组的 RSS。在详情里换组或确认退订将同步蜜柑。远端有其他变动时需先核对差异。仅加密保存会话及 RSS 令牌。</p>${mikan !== "connected" ? `<form id="login">${field("用户名", "username", "", "text", 'autocomplete="username" required')}${field("密码", "password", "", "password", 'autocomplete="current-password" required')}<button class="${primary}">${mikan === "expired" ? "重新登录" : "登录蜜柑"}</button></form>` : buttons + btn("logout:mikan", "退出登录")}`, status(mikan) + (s.status.mikanUser ? badge(s.status.mikanUser) : ""), "tv")}
 ${card("Bangumi", `<p>绑定后可对照「在看」「想看」，逐部导入。收藏写回可在已追番剧详情中选择。</p>${bangumi !== "connected" ? `<form id="bind">${field("个人访问令牌", "token", "", "password", 'autocomplete="off" required')}<button class="lm-btn">验证并绑定</button></form>` : btn("collections", "对照收藏") + btn("logout:bangumi", "解除绑定")}`, status(bangumi) + (s.status.bangumiId ? badge("ID " + s.status.bangumiId) : ""), "user")}</div>
 <div id="sync-diff">${card("同步差异", diff ? diff.changes.map((x) => `<p>${{ remove: "蜜柑退订", add: "写入蜜柑", import: "导入本地", replace: "替换蜜柑字幕组" }[x.op]} · ${e(x.title)} · ${e((x.groupNames ?? []).join("、") || "跨组")}</p>`).join("") + diff.conflicts.map((x) => `<p>跳过 ${e(x.title)} · ${e(x.reason)}</p>`).join("") + (diff.changes.length ? btn("apply", "确认同步 " + diff.changes.length + " 项", primary) : "<p>没有待同步的变更</p>") : "<p>选择方向后先对比清单。双向合并保留两端独有的订阅，字幕组冲突留给你决定。仅明确退订过的番剧会列入蜜柑退订预览。</p>", badge("先预览，再写入", "an-brand"), "sync")}
 </div><div id="collections">${s.collections ? card("Bangumi 收藏", s.collections.map((x, i) => `<div class="an-line"><span>${x.type === 1 ? "想看" : "在看"} · ${e(x.name)}</span>${btn("import:" + i, "核对并导入")}</div>`).join("")) : ""}</div>`;
}
