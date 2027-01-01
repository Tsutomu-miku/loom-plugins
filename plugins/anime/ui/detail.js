import { icon } from "./icons.js";
import { settingRow } from "./generated-styles.js";
import {
  btn,
  e,
  cover,
  card,
  segment,
  badge,
  date,
  day,
  primary,
  select,
  menu,
  deliveryLabel,
} from "./views.js";
export function releases(s) {
  const x = s.detail,
    sub = x.sub,
    pick = x.picks.find((p) => p.episode === s.ep),
    winners = new Map(x.picks.map((p) => [p.release, p]));
  const rows = x.rows.filter(
    (r) => s.view === 2 || (s.view === 1 ? r.subtitleGroupId === s.group : r.episode === s.ep),
  );
  rows.sort((a, b) =>
    s.view
      ? b.publishedAt.localeCompare(a.publishedAt)
      : Number(b.id === pick?.release) - Number(a.id === pick?.release) || b.rank - a.rank,
  );
  const groups = x.groups
    .map((g) => btn("group:" + g.id, g.name, g.id === s.group ? "an-active" : "", null))
    .join("");
  const eps = x.picks
    .map(
      (p) =>
        `<button class="${s.ep === p.episode ? "an-active" : ""}" data-act="ep:${p.episode}">${p.locked ? icon("lock", 12) : p.status === "waiting_bilingual" ? icon("clock", 12) : ""}第 ${p.episode} 集</button>`,
    )
    .join("");
  return `<div class="an-line"><h2>版本对比</h2>${segment("view", ["按集数", "按字幕组", "按发布时间"], s.view)}</div>
 ${s.view === 2 ? "" : `<div class="an-eps">${s.view ? groups : eps}</div>`}
 <div class="an-row an-head"><span>字幕组 · 发布时间</span><span>字幕</span><span>清晰度</span><span>大小</span><span>选择结果</span></div>
 ${
   rows
     .slice(0, s.limit)
     .map((row) => {
       const p = winners.get(row.id);
       const reason = !row.rank
         ? "未识别中字"
         : sub?.groups.length && !sub.groups.includes(row.subtitleGroupId)
           ? "未指定组"
           : !sub?.groups.length && s.status.rule.blockedGroups?.includes(row.subtitleGroupId)
             ? "已屏蔽"
             : "备选";
       const label = p?.locked
         ? badge("已锁定", "an-brand", "lock")
         : p?.status === "waiting_bilingual"
           ? badge("等双语", "warn", "clock")
           : p
             ? badge("当前首选", "ok", "check")
             : badge(reason);
       return `<details data-release="${row.id}" class="${p ? "an-preferred" : ""}"><summary class="an-row"><span><strong>${s.view ? e(row.episode ?? "未知") + " 集 · " : ""}${e(row.subtitleGroupName)}</strong><small>${e(date(row.publishedAt))}</small></span>${badge(row.language || "未标明", row.rank >= 3 ? "an-brand" : "")}${badge(row.title.match(/(?:720|1080|2160)p|4K/i)?.[0] || "未知")}<small>${e(row.size)}</small>${label}${icon("down")}</summary>
 <div class="an-full"><p>${e(row.title)}</p><div class="an-controls">${row.rank && row.magnet ? (sub && row.episode && !p?.locked ? btn("lock:" + row.episode + ":" + row.id, "选此版本") : "") + btn("copy:" + row.id, "复制磁链") + (row.torrent ? `<a class="lm-btn" href="${e(row.torrent)}" rel="noreferrer" download>${icon("download")}下载种子</a>` : "") : "仅展示，不参与择优"}</div></div></details>`;
     })
     .join("") || "<p>暂无对应发布，可切到按发布时间查看。</p>"
 }
 ${rows.length > s.limit ? btn("more", "再显示 " + Math.min(50, rows.length - s.limit) + " 条") : ""}
 ${!s.view && pick?.status === "waiting_bilingual" ? `<div class="an-line"><small>等待双语至 ${e(new Date(pick.due).toLocaleString())}</small>${sub ? btn("lock:" + s.ep, "立即锁定", primary) : ""}</div>` : ""}`;
}
export function deliveryText(x) {
  const sub = x.sub,
    d = sub?.delivery;
  if (!sub) return "追番后自动写入已登录的蜜柑账号";
  const ids = d?.groups?.length ? d.groups : sub.groups;
  const names = ids
    .map((id) => x.groups.find((g) => g.id === id)?.name)
    .filter(Boolean)
    .join("、");
  if (d?.state === "verified") return d.message;
  return [d?.message || "已导入", names].filter(Boolean).join(" · ");
}
export function detail(s) {
  const x = s.detail,
    sub = x.sub;
  const options = [
    ["", "跨组择优"],
    ...(sub?.groups.length > 1 ? [["keep", "保留已选的 " + sub.groups.length + " 组"]] : []),
    ...x.groups.map((g) => [g.id, g.name]),
  ];
  return `<div class="an-line">${btn("back", s.back, "an-link")}</div>
 <section class="lm-card an-hero">${cover(x)}<div class="an-info">
 <div class="an-controls">${badge(x.type || "动画", "an-brand", "tv")}${x.subject ? `<a href="https://bgm.tv/subject/${x.subject}" target="_blank" rel="noreferrer">${icon("star")} <b>${e(x.score || "暂无评分")}</b> Bangumi · ${e(x.votes ?? 0)} 人 ${icon("external", 14)}</a>` : ""}</div>
 <h1>${e(x.title)}</h1>${x.original && x.original !== x.title ? `<small>${e(x.original)}</small>` : ""}
 <p>${e([day(x), x.date && x.date + " 开播", x.total && "全 " + x.total + " 集", ...(x.seasons ?? []).map((v) => v.year + " " + v.season + "季")].filter(Boolean).join(" · "))}</p>
 <div class="an-controls">${(x.tags ?? [])
   .slice(0, 4)
   .map((t) => badge(t))
   .join("")}</div></div>
 <div class="an-hero-actions">${sub ? `<span>在追</span><span data-sync>${deliveryLabel(sub)}</span>${menu((s.status.bangumi === "connected" ? btn("collect:1", "同步为想看") + btn("collect:3", "同步为在看") : "") + btn("unfollow", "退订", "lm-btn an-danger"))}` : `<button class="${primary}" type="submit" form="prefs">${icon("plus")}追番</button>`}</div></section>
 <div class="an-layout"><div class="an-stack"><section class="lm-card an-card" id="compare">${releases(s)}</section>
 ${card("简介与关联", `<p>${e(x.summary || x.description || "暂无简介")}</p>${(x.relations ?? []).map((r) => `<a href="https://bgm.tv/subject/${r.id}" target="_blank" rel="noreferrer">${e(r.relation)} · ${e(r.title)} ${icon("external")}</a>`).join("")}`, "", "tv")}</div>
 <aside>${card(
   "订阅偏好",
   `<p data-delivery>${e(deliveryText(x))}</p><form id="prefs">
 ${settingRow({ title: "字幕组", description: x.groups.length + " 组可选", control: select("groups", "字幕组", options, sub?.groups.length > 1 ? "keep" : (sub?.groups[0] ?? "")) })}
 ${settingRow({ title: "等双语", description: "小时", control: `<input class="lm-input" aria-label="等待双语小时" name="wait" value="${e(sub?.wait)}" type="number" min="0" max="72" placeholder="默认 ${s.status.rule.wait}">` })}
 <small>跨组按字幕语言、优先组和清晰度选择。指定组会同步蜜柑，手选版本仅锁定本集。</small>
 ${sub ? `<button class="lm-btn">${icon("check")}保存偏好并同步</button>` : ""}</form>`,
 )}</aside></div>`;
}
