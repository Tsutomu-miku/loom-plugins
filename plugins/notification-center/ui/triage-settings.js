export const triageCopy = {
  action:["需处理","Needs attention"], fyi:["仅知会","FYI"], noise:["已降噪","Muted"],
  folded:["已折叠","Folded"], markFyi:["将知会标为已读","Mark FYIs read"], handled:["标为已处理","Mark handled"],
  muteSimilar:["静音同类","Mute similar"], manageMutes:["管理静音","Manage mutes"], unmute:["取消静音","Unmute"],
  muteTitle:["静音降噪","Mute rules"], muteHelp:["填写任意条件。规则内的已填条件必须同时匹配。","Fill in any condition. All filled conditions in a rule must match."],
  addMute:["添加静音","Add mute"], muteSource:["来源","Source"], muteCategory:["分类","Category"], muteContains:["标题包含","Title contains"],
  muteEmpty:["还没有静音规则。","No mute rules yet."], mode:["投递方式","Delivery mode"],
  instant:["实时推送","Send instantly"], digest:["纳入汇总","Include in digest"],
  daily:["每日汇总","Daily digest"], dailyHelp:["汇总按「纳入汇总」规则排队的通知。默认使用确定性模板，错误级别仍实时推送。","Summarize notices queued by digest rules. The default template uses no AI. Errors are sent immediately."],
  digestPreview:["预览今日汇总","Preview today’s digest"], digestSend:["立即发送一次","Send now"], digestAI:["使用 AI 精炼预览与本次发送","Refine the preview and this send with AI"],
  digestNone:["最近 24 小时没有待汇总通知。","No queued notices in the last 24 hours."], digestSent:["汇总已发送","Digest sent"],
  digestFailure:["部分汇总发送失败，可重试。","Some deliveries failed. You can retry."],
  digestEnabled:["启用每日定时","Schedule daily"], digestTime:["时间","Time"], digestZone:["时区","Time zone"],
  saveSchedule:["保存定时","Save schedule"], scheduleSaved:["定时已保存","Schedule saved"],
};

export function muteMarkup(mutes, { t, escape, button }) {
  const fields = [["source", "muteSource", 128], ["category", "muteCategory", 64], ["titleContains", "muteContains", 120]];
  return `<section class="lm-card nc-mute-settings" aria-labelledby="nc-mute-title">
    <h2 id="nc-mute-title">${escape(t("muteTitle"))}</h2>
    ${mutes.map(rule=>`<div class="lm-row nc-mute-row"><div class="lm-row-main">
      ${fields.filter(([key])=>rule[key]).map(([key,label])=>`<span class="lm-badge">${escape(t(label))} · ${escape(rule[key])}</span>`).join(" ")}
      </div>${button(t("unmute"),`data-unmute="${escape(rule.id)}"`,"lm-btn-sm")}</div>`).join("") ||
      `<p class="lm-help">${escape(t("muteEmpty"))}</p>`}
    <p class="lm-help">${escape(t("muteHelp"))}</p>
    <form class="nc-compact-form" data-mute-form>
      ${fields.map(([key,label,max])=>`<label class="lm-field"><span>${escape(t(label))}</span>
        <input class="lm-input" name="${key}" maxlength="${max}"></label>`).join("")}
      <button class="lm-btn lm-btn-sm" type="submit">${escape(t("addMute"))}</button>
    </form>
  </section>`;
}

export function digestMarkup(state, { t, escape, button, check }) {
  const { busy, useAi, result, schedule, scheduleDraft } = state;
  const disabled = busy ? "disabled" : "";
  const text = result && (result.kind === "preview"
    ? (result.deliveries.length ? "" : "digestNone")
    : !result.ok ? "digestFailure" : result.deliveries.length ? "digestSent" : "digestNone");
  return `<section class="lm-card nc-digest-settings" aria-labelledby="nc-digest-title" aria-busy="${Boolean(busy)}">
    <h2 id="nc-digest-title">${escape(t("daily"))}</h2>
    <p class="lm-help">${escape(t("dailyHelp"))}</p>
    <div class="lm-actions">
      ${button(t("digestPreview"),`data-digest="preview" ${disabled}`,"lm-btn-sm")}
      ${button(t("digestSend"),`data-digest="send" ${disabled}`,"lm-btn-sm")}
      ${check("digestAI",useAi,`data-digest-ai ${disabled}`)}
    </div>
    ${text ? `<p class="lm-help" role="status">${escape(t(text))}</p>` : ""}
    ${result?.kind === "preview" ? result.deliveries.map(item=>`<div class="nc-digest-preview"><strong>${escape(item.name ?? item.channelId)}</strong>
      <pre>${escape(item.text)}</pre></div>`).join("") : ""}
    ${schedule?.available ? `<form class="nc-compact-form nc-digest-schedule" data-digest-schedule>
      ${check("digestEnabled",scheduleDraft.enabled,`name="enabled" ${disabled}`)}
      <label class="lm-field"><span>${escape(t("digestTime"))}</span><input name="time" class="lm-input" type="time" required value="${escape(scheduleDraft.time)}" ${disabled}></label>
      <label class="lm-field"><span>${escape(t("digestZone"))}</span><input name="timezone" class="lm-input" type="text" maxlength="80" required value="${escape(scheduleDraft.timezone)}" ${disabled}></label>
      <button type="submit" class="lm-btn lm-btn-sm" ${disabled}>${escape(t("saveSchedule"))}</button>
    </form>` : ""}
  </section>`;
}
