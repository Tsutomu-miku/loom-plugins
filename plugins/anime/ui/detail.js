import { btn, e, cover, card, segment, badge, field, date, day, primary } from "./views.js";
function releases(s) {
  const x = s.detail,
    pick = x.picks.find((p) => p.episode === s.ep);
  const titles = ["按集数", "按字幕组", "按发布时间"];
  const rows = x.rows.filter(
    (r) => s.view === 2 || (s.view === 1 ? r.subtitleGroupId === s.group : r.episode === s.ep),
  );
  rows.sort((a, b) =>
    s.view
      ? b.publishedAt.localeCompare(a.publishedAt)
      : Number(b.id === pick?.release) - Number(a.id === pick?.release) || b.rank - a.rank,
  );
  const winners = new Map(x.picks.map((t) => [t.release, t]));
  const groups = x.groups
    .map((g) => btn("group:" + g.id, g.name, g.id === s.group ? "an-active" : ""))
    .join("");
  const eps = x.picks
    .map(
      (p) =>
        `<button class="${s.ep === p.episode ? "an-active" : ""}" data-act="ep:${p.episode}">第 ${String(p.episode).padStart(2, "0")} 集<small>${p.locked ? "已锁定" : p.status === "waiting_bilingual" ? "等双语" : p.status === "selected" ? "有中字" : "已跳过"}</small></button>`,
    )
    .join("");
  return `<div class="an-line"><h2>版本对比</h2>${segment("view", titles, s.view)}</div>
 ${s.view === 2 ? "" : `<div class="an-eps">${s.view ? groups : eps}</div>`}
 <div class="an-line"><h2>${s.view ? "发布记录" : "第 " + (s.ep ?? "—") + " 集"}　<small>${rows.length} 个版本</small></h2>${badge("Loom 择优结果")}</div>
 <div class="an-row an-head"><span>${s.view ? "集数 · 字幕组" : "字幕组"}</span><span>字幕</span><span>清晰度</span><span>大小</span><span>择优结果</span></div>
 ${
   rows
     .slice(0, s.limit)
     .map((row) => {
       const p = winners.get(row.id),
         text = p?.locked
           ? "已锁定"
           : p?.status === "waiting_bilingual"
             ? "等双语"
             : p
               ? "✓ 首选"
               : !row.rank
                 ? "跳过"
                 : x.sub?.groups.length && !x.sub.groups.includes(row.subtitleGroupId)
                   ? "未指定"
                   : "备选";
       return `<details data-release="${row.id}"><summary class="an-row ${p ? "an-preferred" : ""}"><span>${s.view ? e(row.episode ?? "—") + " · " : ""}${e(row.subtitleGroupName)}</span><span>${e(row.language || "未标明")}</span><span>${e(row.title.match(/(?:720|1080|2160)p|4K/i)?.[0] || "—")}</span><span>${e(row.size)}</span><span>${text} ﹀</span></summary>
  <div class="an-full"><p>${e(row.title)}</p><div class="an-controls"><small>${date(row.publishedAt)}</small>${row.rank && row.magnet ? (x.sub && row.episode && !p?.locked ? btn("lock:" + row.episode + ":" + row.id, "选此版本") : "") + btn("copy:" + row.id, "复制磁链") + (row.torrent ? `<a class="lm-btn" href="${e(row.torrent)}" rel="noreferrer" download>下载种子</a>` : "") : "仅展示，不参与择优"}</div></div></details>`;
     })
     .join("") || "<p>暂无单集发布，可按发布时间查看全部资源。</p>"
 }
 ${rows.length > s.limit ? btn("more", "再显示 " + Math.min(50, rows.length - s.limit) + " 条") : ""}
 ${!s.view && pick?.status === "waiting_bilingual" ? `<p>等待双语至 ${e(new Date(pick.due).toLocaleString())}</p>${x.sub ? btn("lock:" + s.ep, "不等了，立即锁定", primary) : ""}` : ""}
 <small>手选版本只锁定本集，不改变蜜柑订阅组。简日双语优先，同级取最早发布。</small>`;
}
export function detail(s) {
  const x = s.detail,
    sub = x.sub;
  const groupButtons = x.groups
    .map(
      (g) =>
        `<button class="an-line an-sub" data-act="group:${g.id}"><span>${e(g.name)}</span><small>${e(g.count)} 条 ›</small></button>`,
    )
    .join("");
  return `<div>${btn("back", "←   " + s.back, "an-link")}　<small> /　${e(day(x))}　/　${e(x.title)}</small></div>
 <section class="lm-card an-hero">${cover(x)}<div class="an-info"><h1>${e(x.title)}</h1><small>${e(x.original)}</small><p>${e(day(x))}　·　${e(x.type)}　·　${e(x.date || "待定")} ${x.total ? " · 全 " + e(x.total) + " 集" : ""}</p>
 ${x.subject ? `<a href="https://bgm.tv/subject/${x.subject}" target="_blank" rel="noreferrer"><b>★ ${e(x.score || "—")}</b>　Bangumi　${e(x.votes ?? 0)} 人评分 ${x.rank ? " · #" + e(x.rank) : ""} ↗</a>` : ""}
 <div class="an-controls">${(x.seasons ?? []).map((v) => badge(v.year + " " + v.season + "季")).join("")}${(x.tags ?? []).slice(0, 3).map(badge).join("")}</div></div>
 ${sub ? btn("unfollow", "正在追 · 退订") : btn("follow:" + x.id, "＋ 追这部番", primary)}</section>
 <div class="an-layout"><div class="an-stack"><section class="lm-card an-card" id="compare">${releases(s)}</section>
 ${card("简介与关联", `<p>${e(x.summary || x.description || "暂无简介")}</p>${(x.relations ?? []).map((r) => `<a href="https://bgm.tv/subject/${r.id}" target="_blank" rel="noreferrer">${e(r.relation)} · ${e(r.title)} ↗</a>`).join("")}`)}
 </div><aside class="an-stack">${card("参与字幕组", groupButtons || "<p>暂无发布</p>", badge(x.groups.length + " 组"))}
 ${card(
   "我的订阅偏好",
   `<p>简日双语 › 繁日双语 › 简中 › 繁中</p><p data-delivery>${e(sub?.delivery?.message ?? (sub ? "已在追" : "新增追番会自动同步到已登录的蜜柑"))}</p><form id="prefs"><label class="lm-field"><span class="lm-label">指定字幕组</span><select name="groups" class="lm-select"><option value="">跨组择优（推荐）</option>${sub?.groups.length > 1 ? '<option selected value="keep">保留已同步的多个组</option>' : ""}${x.groups.map((g) => `<option value="${g.id}" ${sub?.groups.length === 1 && sub.groups[0] === g.id ? "selected" : ""}>${e(g.name)}</option>`).join("")}</select></label>
 ${field("等待双语（小时）", "wait", sub?.wait, "number", `min="0" max="72" placeholder="跟随全局 · ${s.status.rule.wait}"`)}<button class="lm-btn">${sub ? "保存偏好并同步" : "按偏好追番"}</button></form>${sub && s.status.bangumi === "connected" ? btn("collect:1", "同步为想看") + btn("collect:3", "同步为在看") : ""}`,
 )}</aside></div>`;
}
export { releases };
