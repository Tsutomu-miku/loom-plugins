import {patch} from "./generated-patch.js";
import {emptyState} from "./generated-styles.js";
import { usePluginStyles, keepTabPanel } from "./generated-styles.js";
import { mountWebhooks } from "./webhooks.js";
import { openInvestigation, snapshotMarkup } from "./snapshot.js";
import { digestMarkup, muteMarkup, triageCopy } from "./triage-settings.js";

const copy = {
  ...triageCopy,
  title:["通知中心","Notification center"], inbox:["收件箱","Inbox"], rules:["路由与规则","Routing and rules"],
  bell:["通知","Notifications"], unread:["未读","Unread"], all:["全部","All"], archived:["已归档","Archived"],
  read:["标为已读","Mark read"], readAll:["全部标为已读","Mark all read"], archive:["归档","Archive"],
  open:["打开来源","Open source"], allNotices:["查看全部通知","View all notifications"],
  snapshot:["现场快照","Snapshot"], investigate:["交给 Loom Bot 排查","Investigate with Loom Bot"],
  investigationFailed:["无法打开排查草稿。","Could not open the investigation draft."],
  test:["发一条测试通知","Send a test notification"], retry:["重试","Retry"], load:["正在加载…","Loading…"],
  failure:["无法读取通知，请重试。","Could not load notifications. Try again."],
  empty:["没有符合条件的通知","No matching notifications"], noUnread:["没有未读通知","No unread notifications"],
  category:["分类","Category"], level:["级别","Level"], minimum:["最低级别","Minimum level"],
  previousPage:["上一页","Previous page"], nextPage:["下一页","Next page"],
  ops:["运维","Operations"], ai:["AI 协作","AI collaboration"], billing:["账单订阅","Billing"],
  approval:["审批","Approvals"], system:["系统","System"], info:["信息","Info"], warn:["警告","Warning"], error:["错误","Error"],
  unconfirmed:["送达未确认","Delivery unconfirmed"],
  delivery:["投递回执","Delivery receipts"], sent:["已送达","Delivered"], failed:["失败","Failed"], pending:["投递中","Pending"],
  webSettings:["网页提醒与系统事件","Web notifications and system events"],
  desktop:["浏览器桌面通知","Desktop notifications"], permission:["申请浏览器权限","Request browser permission"],
  desktopHttps:["桌面通知需要 HTTPS 和浏览器授权。顶栏与收件箱可直接使用。","Desktop notifications require HTTPS and browser permission. The bell and inbox are available now."],
  desktopGranted:["浏览器已授权。","Browser permission granted."],
  desktopDenied:["请在浏览器的站点设置中允许通知。","Allow notifications in browser site settings."],
  runFailed:["接收运行失败通知","Record failed runs"],
  approvalRequested:["在网页收件箱记录待审批提醒","Record approval requests in the web inbox"],
  external:["外部渠道触发","External delivery"],
  noChannels:["目前没有可用的外部渠道。网页收件箱和铃铛可直接使用。","No external channels yet. The web inbox and bell are ready to use."],
  manage:["打开插件管理","Manage plugins"], add:["添加规则","Add rule"], remove:["移除规则","Remove rule"],
  ready:["可用","Ready"], unconfigured:["待配置","Needs setup"], connecting:["连接中","Connecting"],
  inactive:["渠道已停用或卸载","Channel disabled or removed"],
  choose:["投递到","Deliver to"], quietStart:["静默开始","Quiet hours start"],
  quietEnd:["静默结束","Quiet hours end"], quietZone:["静默时区","Quiet hours time zone"], dedup:["外部投递去重（秒）","External deduplication (seconds)"],
  quietSettings:["静默与去重","Quiet hours and deduplication"],
  quietHelp:["静默时段只投递错误级别的普通通知。收件箱和微信远程审批照常工作。","During quiet hours, only errors are routed as regular notifications. The inbox and remote Weixin approvals continue to work."],
  save:["保存规则","Save rules"], saved:["规则已保存","Rules saved"], settingsFailure:["无法保存规则，请检查输入。","Could not save rules. Check your inputs."],
  media:["影音","Media"], weixinApproval:["审批队列 · 微信远程审批","Approval queue · Remote Weixin approvals"],
  weixinEnable:["开启","Enable"], weixinDisable:["关闭","Disable"],
  weixinEnableLabel:["开启微信远程审批","Enable remote Weixin approvals"], weixinDisableLabel:["关闭微信远程审批","Disable remote Weixin approvals"],
  weixinEnabled:["已开启","Enabled"], weixinDisabled:["未开启","Off"],
  weixinSaving:["正在保存…","Saving…"],
  weixinUpdateFailure:["无法保存微信远程审批设置，请重试。","Could not save remote Weixin approvals. Try again."],
  weixinReadFailure:["无法读取微信远程审批状态。","Could not load remote Weixin approval status."],
  weixinChannel:["个人微信渠道","Personal Weixin channel"],
  weixinChanged:["请重新选择就绪的个人微信渠道并开启。","Select a ready personal Weixin channel and enable approvals again."],
  weixinApprovalHelp:["审批队列收到新请求时，自动向所选微信私聊推送独立审批消息，内含可复制的命令。",
    "New requests in the approval queue send a separate message to the selected Weixin chat with commands ready to copy."],
  weixinListCommand:["查看队列","View queue"], weixinApproveCommand:["通过","Approve"], weixinRejectCommand:["拒绝","Reject"],
  weixinCode:["码","code"],
  weixinMissing:["请先在通信渠道扫码登录微信并开启接收。","Sign in to Weixin by QR code in Channels and enable receiving."],
  weixinUnsupported:["当前 Loom 内核尚未启用微信审批。","This Loom version does not support Weixin approvals."],
};
const signalName = "loom:notification-center-changed";
const inboxPath = "/p/notification-center";
const levels = ["info","warn","error"];
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;",
}[char]));
const label = (sdk, key) => copy[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
const button = (text, attrs = "", variant = "") =>
  `<button type="button" class="lm-btn ${variant}" ${attrs}>${escape(text)}</button>`;
function badge(text, tone = "") { return `<span class="lm-badge ${tone}">${escape(text)}</span>`; }
const stamp = (sdk, value) => new Date(value).toLocaleString(sdk.locale);
const request = (sdk, path, method = "GET", body) => sdk.apiFetch(path,{method,body});
const signalChanged = () => window.dispatchEvent(new Event(signalName));
function uri(raw) {
  if (typeof raw !== "string" || /[\u0000-\u0020\\]/.test(raw)) return undefined;
  if (/^\/(?!\/)/.test(raw)) return { path: raw };
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password) return { external: url.href };
  } catch { /* Invalid links are omitted. */ }
}
function openUrl(sdk, raw) {
  const target = uri(raw);
  if (target?.path && /[?#]/.test(target.path)) globalThis.location.assign(target.path);
  else if (target?.path) sdk.navigate(target.path);
  if (target?.external) window.open(target.external, "_blank", "noopener,noreferrer");
}
function observe(update, period = 10000) {
  const refresh = () => { if (!document.hidden) void update(); };
  const timer = setInterval(refresh,period);
  document.addEventListener("visibilitychange",refresh);
  window.addEventListener(signalName,refresh);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange",refresh);
    window.removeEventListener(signalName,refresh);
  };
}

export function mountBell(container,sdk) {
  usePluginStyles(container, sdk, "notification-center", import.meta.url);
  const t = key => label(sdk,key);
  const wrapper=document.createElement("div");
  wrapper.className="nc-bell";
  wrapper.innerHTML=`<button type="button" class="lm-btn lm-btn-sm lm-btn-ghost nc-bell-trigger" aria-expanded="false">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 10h18c0-3-3-3-3-10M10 21a2 2 0 0 0 4 0"/>
    </svg><span class="nc-bell-count" hidden></span></button><section class="lm-card lm-pop-in nc-bell-panel" hidden></section>`;
  container.append(wrapper);
  const trigger=wrapper.querySelector("button"), count=wrapper.querySelector(".nc-bell-count");
  const panel=wrapper.querySelector(".nc-bell-panel");
  let data, expanded=false, failed=false, cursor=Date.now(), loaded=false, busy=false;
  const seen=new Set();
  function renderCount() {
    count.hidden=!data?.count;
    count.textContent=data?.count > 99 ? "99+" : data?.count ?? "";
    count.classList.toggle("is-critical",Boolean(data?.critical));
  }
  function render() {
    trigger.setAttribute("aria-label",t("bell") + (data?.count ? " ("+data.count+")" : ""));
    trigger.setAttribute("aria-expanded",String(expanded));
    renderCount();
    panel.hidden=!expanded;
    if (!expanded) return;
    patch(panel,`<div class="lm-card-head"><h2>${escape(t("bell"))}</h2>
      ${data?badge(t("action")+" · "+(data.needsAction??0),data.critical?"is-danger":data.needsAction?"is-warn":""):""}
      ${data?.count?button(t("readAll"),"data-read-all","lm-btn-ghost lm-btn-sm"):""}</div>
      ${data?.items?.map(item=>`<article class="lm-row"><div class="lm-row-main">
      ${uri(item.url)?button(item.title,`data-source="${escape(item.id)}"`,"lm-btn-ghost nc-bell-entry"):`<strong>${escape(item.title)}</strong>`}
      <div class="lm-help">${escape(t(item.category))} · ${escape(stamp(sdk,item.createdAt))}</div></div>
      ${button(t("read"),`data-read="${escape(item.id)}"`,"lm-btn-ghost lm-btn-sm")}</article>`).join("")
      ||`<p class="lm-empty">${escape(t(failed?"failure":data?"noUnread":"load"))}</p>`}
      <div class="nc-bell-footer">${button(t("allNotices"),"data-all","lm-btn-ghost lm-btn-sm")}</div>`);
  }
  async function refresh() {
    if (busy || sdk.signal.aborted) return;
    busy=true;
    try {
      const next=await request(sdk,"unread");
      if (sdk.signal.aborted) return;
      failed=false;
      if (next.desktop && loaded && globalThis.isSecureContext && globalThis.Notification?.permission==="granted") {
        for(const item of next.items.slice().reverse()) if (item.createdAt>=cursor && !seen.has(item.id)) {
          try {
            const alert=new Notification(item.title,{body:item.body.slice(0,200),tag:item.id});
            alert.onclick=()=>{window.focus(); if(uri(item.url))openUrl(sdk,item.url);else sdk.navigate(inboxPath);};
          } catch { /* The inbox remains available when OS delivery fails. */ }
        }
      }
      for (const item of next.items) { seen.add(item.id); cursor=Math.max(cursor,item.createdAt); }
      while (seen.size>500) seen.delete(seen.values().next().value);
      loaded=true;
      const focused=panel.contains(document.activeElement);
      data=next;
      if(!focused || !expanded || !panel.childElementCount) render();
      else renderCount();
    } catch { if(!sdk.signal.aborted){failed=true;render();} }
    finally { busy=false; }
  }
  trigger.onclick=()=>{expanded=!expanded;render();if(expanded)void refresh();};
  panel.onclick=event=>{
    const action=event.target.closest("button");
    if(!action)return;
    if(action.hasAttribute("data-all")){ expanded=false;render();sdk.navigate(inboxPath);return; }
    const id=action.dataset.source??action.dataset.read;
    if(!id&&!action.hasAttribute("data-read-all"))return;
    const item=id&&data?.items.find(value=>value.id===id);
    const destination=action.dataset.source&&item?.url;
    action.disabled=true;
    void (id ? request(sdk,"inbox/"+id,"PATCH",{status:"read"}) : request(sdk,"read-all","POST",{}))
      .then(()=>{trigger.focus();signalChanged();if(destination){expanded=false;render();openUrl(sdk,destination);}})
      .catch(()=>sdk.toast(t("failure")))
      .finally(()=>{ action.disabled=false; });
  };
  const outside=event=>{ if(expanded&&!wrapper.contains(event.target)){expanded=false;render();} };
  const escapeKey=event=>{ if(expanded&&event.key==="Escape"){expanded=false;render();trigger.focus();} };
  document.addEventListener("click",outside);
  document.addEventListener("keydown",escapeKey);
  const unlisten=sdk.onLocaleChange(render), stop=observe(refresh);
  render();void refresh();
  return ()=>{
    stop();unlisten();
    document.removeEventListener("click",outside);
    document.removeEventListener("keydown",escapeKey);
    wrapper.remove();
  };
}

export function mountPage(container,sdk) {
  usePluginStyles(container, sdk, "notification-center", import.meta.url);
  const t=key=>label(sdk,key);
  const root=document.createElement("section");
  root.className="lm-page nc-page";
  container.append(root);
  let tab=globalThis.location?.search && new URLSearchParams(location.search).get("tab")==="rules"?"rules":"inbox";
  let state="unread", category="", level="", inbox, preferences, draft, error="", loading=false, requestVersion=0;
  let offsets=[0];
  let approvalStatus, approvalChannel, approvalError="", approvalReadFailed=false, approvalBusy=false;
  let disposeHooks, showMuted=false;
  const digestState={useAi:false};
  const expanded=new Set();
  const expandedSnapshots=new Set();
  const channels=()=>preferences?.channels.filter(channel=>channel.capabilities.send)??[];
  const options=(values,value,empty="")=>values.map(key=>`<option value="${escape(key)}" ${key===value?"selected":""}>${escape(t(key==="*"?"all":key||empty))}</option>`).join("");
  const select=(key,name,values,value,empty)=>`<label class="lm-field"><span class="lm-label">${escape(t(key))}</span>
    <select class="lm-select" name="${name}" aria-label="${escape(t(key))}">${options(values,value,empty)}</select></label>`;
  const check=(key,value,attrs="")=>`<label class="${attrs.includes("data-channel")?"lm-check":"lm-switch lm-setting-row"}"><input type="checkbox" ${attrs.includes("data-channel")?"":'role="switch" class="lm-toggle"'} ${attrs} ${value?"checked":""}>${escape(t(key))}</label>`;

  let selected, detail=false;
  function preview(item) {
    return `<button type="button" class="nc-preview" data-pick="${escape(item.id)}" aria-pressed="${selected===item.id}">
      <span><i data-unread="${item.status==="unread"}"></i>${escape(item.source||t(item.category))}<time>${escape(stamp(sdk,item.createdAt))}</time></span>
      <strong>${escape(item.title)}</strong><small>${escape(item.body||t(item.level))}</small></button>`;
  }
  function itemRow(item) {
    const canInvestigate = (item.context || item.level === "warn" || item.level === "error") &&
      document.querySelector('.nav-row[href="/p/loom-bot"]');
    const receipts=item.deliveries.length?`<div class="lm-actions" aria-label="${escape(t("delivery"))}">${item.deliveries.map(delivery=>{
      const status=delivery.pending?"pending":delivery.ok?"sent":delivery.unconfirmed?"unconfirmed":"failed";
      const code=/^weixin_rejected(?:_(?:ret|errcode)_-?\d{1,10}){0,2}$/.test(delivery.error)?" · "+delivery.error:"";
      const ref=!delivery.ok && /^[a-f0-9]{8}-/.test(delivery.deliveryId)?" · #"+delivery.deliveryId.slice(0,8):"";
      return badge(`${delivery.name||delivery.type} · ${t(status)}${code}${typeof delivery.latencyMs==="number"?" · "+delivery.latencyMs+" ms":""}${ref}`,
        delivery.pending?"is-info":delivery.ok?"is-ok":"is-danger");
    }).join("")}</div>`:"";
    return `<article class="lm-row nc-item" data-notice="${escape(item.id)}">
      <div class="lm-row-main"><strong>${escape(item.title)}</strong>
        <div class="nc-meta lm-actions">${badge(t(item.category))}${badge(t(item.level),item.level==="error"?"is-danger":item.level==="warn"?"is-warn":"is-info")}
        ${item.source?`<span>${escape(item.source)}</span>`:""}<time>${escape(stamp(sdk,item.createdAt))}</time></div>
        ${item.body?`<p class="nc-body">${escape(item.body)}</p>`:""}${receipts}
        ${snapshotMarkup(item.context,t("snapshot"),expandedSnapshots.has(item.id))}
      </div><div class="lm-actions">
      ${canInvestigate?button(t("investigate"),"data-investigate","lm-btn-ghost lm-btn-sm"):""}
      ${uri(item.url)?button(t("open"),"data-open","lm-btn-ghost lm-btn-sm"):""}
      ${item.status==="unread"?button(t(item.triage==="action"?"handled":"read"),"data-read","lm-btn-sm"):""}
      ${item.triage!=="noise"?button(t("muteSimilar"),"data-mute","lm-btn-ghost lm-btn-sm"):
        item.muteIds?.length===1?button(t("unmute"),`data-unmute="${escape(item.muteIds[0])}"`,"lm-btn-ghost lm-btn-sm"):
          button(t("manageMutes"),"data-mute-settings","lm-btn-ghost lm-btn-sm")}
      ${item.status!=="archived"?button(t("archive"),"data-archive","lm-btn-ghost lm-btn-sm"):""}
      </div></article>`;
  }
  function inboxMarkup() {
    const items=inbox?.groups.flatMap(g=>g.items)??[];
    const item=items.find(i=>i.id===selected)??items.find(i=>i.triage!=="noise")??items[0];
    if(item?.id!==selected)detail=false;
    selected=item?.id;
    return `<section class="nc-inbox"><div class="nc-filters">
      <div class="lm-segmented" role="group" aria-label="${escape(t("inbox"))}">
       ${["unread","all","archived"].map(view=>button(t(view)+(view==="unread"?` (${inbox?.unread??0})`:""),
        `data-state="${view}" aria-pressed="${view===state}"`,"nc-filter-segment")).join("")}
      </div>
      ${select("category","category",["",...(inbox?.categories??[])],category,"all")}
      ${select("level","level",["",...levels],level,"all")}
      </div>
      <div class="nc-split ${detail?"is-detail":""}"><div class="lm-card nc-feed">${inbox?.groups.length?["action","fyi","noise"].map(triageMarkup).join(""):
        emptyState({title:t(loading?"load":"empty"),action:button(t("all"),'data-state="all"',"lm-btn-sm")})}
      <div class="lm-actions">
      ${offsets.length>1?button(t("previousPage"),"data-page-back","lm-btn-sm"):""}
      ${inbox?.nextOffset!=null?button(t("nextPage"),"data-page-next","lm-btn-sm"):""}
      </div></div><div class="lm-card nc-detail" data-key="${escape(item?.id??"empty")}">${item?button(sdk.locale==="en"?"Back":"返回列表","data-back","lm-btn-ghost")+itemRow(item):""}</div></div></section>`;
  }
  function triageMarkup(triage) {
    const groups=inbox.groups.filter(group=>(group.newest.triage??"fyi")===triage);
    if(triage==="noise"&&!groups.length)return "";
    const total=groups.reduce((sum,group)=>sum+group.items.length,0);
    const rows=groups.map(group=>group.items.length===1?preview(group.newest):
        `<details class="nc-group" data-group="${escape(group.id)}" ${expanded.has(group.id)?"open":""}>
         <summary><strong>${escape(group.newest.title)}</strong>${badge("×"+group.items.length,"is-info")}
         <span class="lm-help">${escape(t(group.newest.category))} · ${escape(stamp(sdk,group.newest.createdAt))}</span></summary>
         <div>${group.items.map(preview).join("")}</div></details>`).join("");
    if(triage==="noise")return `<details class="nc-triage nc-triage-noise" data-muted ${showMuted?"open":""}>
      <summary class="nc-triage-heading"><strong>${escape(t("noise"))}</strong>${badge(t("folded")+" "+total)}</summary>
      <div>${rows}</div></details>`;
    const canRead=triage==="fyi"&&groups.some(group=>group.items.some(item=>item.status==="unread"));
    return `<section class="nc-triage nc-triage-${triage}"><header class="nc-triage-heading">
      <h2>${escape(t(triage))}</h2>${badge(total,triage==="action"&&total?"is-warn":"")}
      ${canRead?button(t("markFyi"),"data-read-fyi","lm-btn-ghost lm-btn-sm"):""}
      </header>${rows||`<p class="lm-help">${escape(t("empty"))}</p>`}</section>`;
  }
  function approvalMarkup(){
    const ready=approvalStatus?.channelReady, enabled=approvalStatus?.enabled;
    const available=approvalStatus?.channels ?? [];
    const channel=available.find(item=>item.id===approvalChannel)?.id ??
      available.find(item=>item.id===approvalStatus?.channelId)?.id ?? available[0]?.id;
    const hint=approvalStatus&&!ready && (!approvalStatus.supported?"weixinUnsupported":
      !available.length?"weixinMissing":enabled?"weixinChanged":"");
    const control = (key, action, variant) => button(t(key),
      `data-weixin-${action} aria-label="${escape(t(key+"Label"))}" ${approvalBusy?"disabled":""}`,variant);
    return `<section class="lm-card nc-approval" aria-labelledby="weixin-approvals" aria-busy="${approvalBusy}">
      <header class="nc-approval-head">
        <div class="nc-approval-title"><h2 id="weixin-approvals">${escape(t("weixinApproval"))}</h2>
          <span role="status">${approvalStatus ? badge(t(approvalBusy?"weixinSaving":ready?"weixinEnabled":"weixinDisabled"),ready&&!approvalBusy?"is-ok":"") : ""}</span></div>
        ${available.length||enabled ? `<div class="nc-approval-controls">
          ${available.length ? `<select data-weixin-channel class="lm-select" aria-label="${escape(t("weixinChannel"))}" ${ready||approvalBusy?"disabled":""}>
            ${available.map(item=>`<option value="${escape(item.id)}" ${item.id===channel?"selected":""}>${escape(item.name)}</option>`).join("")}</select>` : ""}
          ${!ready&&available.length ? control("weixinEnable","enable","lm-btn-primary") : ""}
          ${enabled ? control("weixinDisable","disable","") : ""}</div>` : ""}
      </header>
      <p class="lm-help nc-approval-help">${escape(t("weixinApprovalHelp"))}</p>
      ${ready ? `<ul class="nc-approval-commands">${[["/approvals","weixinListCommand"],
        ["/approve <"+t("weixinCode")+">","weixinApproveCommand"],["/reject <"+t("weixinCode")+">","weixinRejectCommand"]]
        .map(([command,label])=>`<li><code>${escape(command)}</code><span>${escape(t(label))}</span></li>`).join("")}</ul>` : ""}
      ${hint ? `<p class="lm-help">${escape(t(hint))}</p>` : ""}
      ${approvalError ? `<p class="lm-banner is-error" role="alert">${escape(t(approvalError))}</p>` : ""}
      ${approvalReadFailed ? `<div class="lm-banner is-warn nc-approval-feedback" role="alert">${escape(t("weixinReadFailure"))} ${button(t("retry"),"data-retry","lm-btn-sm")}</div>` :
        !approvalStatus ? `<p class="lm-help" role="status">${escape(t("load"))}</p>` : ""}
    </section>`;
  }
  function prefsMarkup(){
    const ui={t,escape,button,check};
    return `<div class="nc-preferences">${approvalMarkup()}${draft ? rulesMarkup()+digestMarkup(digestState,ui)+
      muteMarkup(preferences?.settings.mutes??[],ui) : `<p class="lm-empty">${escape(t("load"))}</p>`}</div>`;
  }
  function rulesMarkup(){
    const discovered=channels();
    const names=new Map(discovered.map(channel=>[channel.id,channel]));
    const available=discovered.map(channel=>`<span title="${escape(channel.pluginId)}">${badge(channel.name+" · "+t(channel.status),channel.status==="ready"?"is-ok":"")}</span>`).join("");
    return `<form data-settings class="nc-rules">
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("webSettings"))}</h2>
      <div class="nc-web-options">${["desktop","runFailed","approvalRequested"].map(key=>check(key,draft[key],`data-pref="${key}"`)).join("")}</div>
      <div class="nc-web-footer"><p class="lm-help" data-desktop-help>${escape(t(globalThis.Notification?.permission==="granted"?"desktopGranted":"desktopHttps"))}</p>
      ${button(t("permission"),`data-permission ${!globalThis.isSecureContext||!globalThis.Notification?"disabled":""}`,"lm-btn-sm")}</div></section>
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("external"))}</h2>
      ${available?`<div class="lm-actions nc-discovered">${available}</div>`:
       `<p class="lm-empty">${escape(t("noChannels"))}</p>${button(t("manage"),"data-manage","lm-btn-sm")}`}
      ${draft.rules.map((rule,index)=>{
        const choices=[...new Set([...names.keys(),...rule.channels])];
        return `<div class="lm-row nc-rule" data-rule="${index}">
         ${select("category","rule-category",["*",...new Set([...(preferences?.categories??[]),...(inbox?.categories??[]),...(rule.category==="*"?[]:[rule.category])])],rule.category)}
         ${select("minimum","rule-level",levels,rule.minimum)}
         ${select("mode","rule-mode",["instant","digest"],rule.mode??"instant")}
         <div class="nc-choose"><span class="lm-label">${escape(t("choose"))}</span><div class="lm-check-row">
         ${choices.map(id=>check(names.get(id)?.name??t("inactive")+" · "+id,rule.channels.includes(id),`data-channel="${escape(id)}"`)).join("")}</div></div>
         ${button(t("remove"),"data-remove-rule","lm-btn-danger lm-btn-sm")}</div>`;
      }).join("")}
      <div class="nc-prefs-foot">${button(t("add"),`data-add-rule ${draft.rules.length>=32?"disabled":""}`,"lm-btn-sm")}</div></section>
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("quietSettings"))}</h2><div class="nc-time">
      ${["quietStart","quietEnd"].map(key=>`<label class="lm-field"><span class="lm-label">${escape(t(key))}</span>
      <input class="lm-input" type="time" data-pref="${key}" value="${escape(draft[key])}"></label>`).join("")}
      ${select("quietZone","quiet-zone",[...new Set([localZone,draft.quietZone,"UTC"])],draft.quietZone)}
      <label class="lm-field"><span class="lm-label">${escape(t("dedup"))}</span>
      <input class="lm-input" type="number" data-pref="cooldown" min="0" max="3600" value="${draft.cooldown}" required></label></div>
      <p class="lm-help">${escape(t("quietHelp"))}</p></section>
      <div class="lm-actions nc-save-rules"><button class="lm-btn lm-btn-primary" type="submit">${escape(t("save"))}</button></div></form>`;
  }
  let renderedTab;
  function render(){
    if(sdk.signal.aborted)return;
    const enter=renderedTab!==undefined&&renderedTab!==tab;
    const previousView=root.querySelector(".nc-view");
    renderedTab=tab;
    disposeHooks?.();
    disposeHooks=undefined;
    patch(root,`<header class="lm-page-head"><h1 class="lm-title">${escape(t("title"))}</h1>
      ${tab==="inbox"?`<div class="lm-actions">${button(t("readAll"),`data-read-all ${inbox?.unread?"":"disabled"}`)}
        ${button(t("test"),"data-test","lm-btn-primary")}</div>`:""}</header>
      <nav class="lm-tabs nc-tabs" aria-label="${escape(t("title"))}">${["inbox","rules","hooks"].map(key=>
        `<button type="button" class="lm-tab" data-tab="${key}" aria-pressed="${key===tab}">${escape(key==="hooks"?(sdk.locale==="en"?"Inbound webhooks":"外部入站"):t(key))}</button>`).join("")}</nav>
      ${error?`<p role="alert" class="lm-banner is-error">${escape(t(error))} ${button(t("retry"),"data-retry","lm-btn-sm")}</p>`:""}
      <div class="nc-view">${tab==="inbox"?inboxMarkup():tab==="rules"?prefsMarkup():"<div data-hooks></div>"}</div>`);
    keepTabPanel(previousView,root.querySelector(".nc-view"),enter);
    if(tab==="hooks")disposeHooks=mountWebhooks(root.querySelector("[data-hooks]"),sdk,signalChanged);
    const muted=root.querySelector("[data-muted]");
    if(muted)muted.ontoggle=()=>{showMuted=muted.open;};
    for(const detail of root.querySelectorAll("[data-group]")) {
      detail.ontoggle=()=>{if(detail.open)expanded.add(detail.dataset.group);else expanded.delete(detail.dataset.group);};
    }
  }
  async function refresh({ force=false }={}) {
    if (sdk.signal.aborted || tab==="hooks" || (loading&&!force) || tab==="rules"&&(approvalBusy||digestState.busy)) return;
    const current=++requestVersion, view=tab;
    loading=true;
    try{
      if(view==="inbox") {
        const result=await request(sdk,"inbox?"+new URLSearchParams({status:state,category,level,offset:offsets.at(-1)}));
        if(current!==requestVersion||sdk.signal.aborted)return;
        if(!force&&!error&&JSON.stringify(result)===JSON.stringify(inbox))return;
        inbox=result;
      } else {
        const [next,approval,schedule]=await Promise.all([
          request(sdk,"preferences"),request(sdk,"weixin-approvals").catch(()=>undefined),
          request(sdk,"digest/schedule").catch(()=>undefined),
        ]);
        if(current!==requestVersion||sdk.signal.aborted)return;
        const unchanged=preferences&&JSON.stringify(preferences.channels)===JSON.stringify(next.channels)&&
          JSON.stringify(approvalStatus)===JSON.stringify(approval)&&!approvalReadFailed&&
          JSON.stringify(preferences.settings.mutes)===JSON.stringify(next.settings.mutes)&&
          JSON.stringify(digestState.schedule)===JSON.stringify(schedule);
        if(digestState.schedule?.available!==schedule?.available)digestState.scheduleDraft=undefined;
        digestState.schedule=schedule;
        digestState.scheduleDraft??=schedule&&{...schedule};
        approvalReadFailed=!approval;
        if(approval)approvalStatus=approval;
        preferences=next;
        draft??={ ...structuredClone(next.settings), quietZone: next.settings.quietZone ?? (next.settings.quietStart && next.settings.quietEnd ? "UTC" : localZone) };
        if(unchanged&&!force&&!error)return;
      }
      error="";
      if(force || tab==="inbox" || (!root.contains(document.activeElement)&&!root.querySelector("details[open]")))render();
    } catch {if(current===requestVersion&&!sdk.signal.aborted){ error="failure";render(); }}
    finally {if(current===requestVersion)loading=false;}
  }
  async function mutate(action,path,method,body) {
    action.disabled=true;
    try {
      await request(sdk,path,method,body);
      signalChanged();
      await refresh({force:true});
    } catch { error="failure";render(); }
    finally { action.disabled=false; }
  }
  async function updateDigest(kind, body){
    if(digestState.busy)return;
    requestVersion++;loading=false;digestState.busy=true;error="";render();
    try {
      if(kind==="schedule"){
        digestState.schedule=await request(sdk,"digest/schedule","PUT",body);
        digestState.scheduleDraft={...digestState.schedule};
        sdk.toast(t("scheduleSaved"));
      } else {
        const result=await request(sdk,"digest","POST",{dryRun:kind==="preview",useAi:digestState.useAi});
        digestState.result={...result,kind};
        if(kind==="send")signalChanged();
      }
    } catch {error="failure";}
    finally {digestState.busy=false;if(tab==="rules")render();}
  }
  root.onclick=event=>{
    const node=event.target.closest("button");
    if(!node||node.type==="submit")return;
    const action=node.dataset;
    if(action.pick || "back" in action){
      detail=!!action.pick;
      selected=action.pick||selected;
      render();
      const current=[...root.querySelectorAll("[data-pick]")].find(el=>el.dataset.pick===selected);
      const back=root.querySelector("[data-back]");
      if(detail&&back?.offsetWidth) {back.focus();back.scrollIntoView({block:"center"});}
      else current?.focus({preventScroll:true});
      return;
    }
    if(action.tab){
      if(tab===action.tab)return;
      requestVersion++;loading=false;tab=action.tab;error="";render();void refresh({force:true});
    }
    else if(action.state){state=action.state;offsets=[0];render();void refresh({force:true});}
    else if("pageBack" in action&&offsets.length>1){offsets.pop();void refresh({force:true});}
    else if("pageNext" in action&&inbox?.nextOffset!=null&&!loading){offsets.push(inbox.nextOffset);void refresh({force:true});}
    else if("manage" in action)sdk.navigate("/plugins");
    else if("retry" in action)void refresh({force:true});
    else if(("weixinEnable" in action||"weixinDisable" in action)&&!approvalBusy) {
      const enabled="weixinEnable" in action, channelId=root.querySelector("[data-weixin-channel]")?.value;
      requestVersion++;loading=false;approvalBusy=true;approvalError="";render();
      void request(sdk,"weixin-approvals","PUT",{enabled,channelId})
        .then(result=>{approvalStatus=result;approvalChannel=result.channelId??channelId;approvalReadFailed=false;})
        .catch(()=>{approvalError="weixinUpdateFailure";}).finally(()=>{approvalBusy=false;if(tab==="rules")render();});
    }
    else if(action.digest)void updateDigest(action.digest);
    else if(action.unmute)void mutate(node,"mutes/"+action.unmute,"DELETE");
    else if("muteSettings" in action){
      tab="rules";render();
      void refresh({force:true}).then(()=>root.querySelector(".nc-mute-settings")?.scrollIntoView({block:"start"}));
    }
    else if("readFyi" in action)void mutate(node,"read-all","POST",{triage:"fyi"});
    else if("test" in action)void mutate(node,"test","POST",{});
    else if("readAll" in action)void mutate(node,"read-all","POST",{});
    else if("permission" in action&&globalThis.isSecureContext&&globalThis.Notification) {
      void Notification.requestPermission().then(value=>{
        const help=root.querySelector("[data-desktop-help]");
        if(help)help.textContent=t(value==="granted"?"desktopGranted":"desktopDenied");
      }).catch(()=>sdk.toast(t("desktopDenied")));
    }
    else if("addRule" in action&&draft) {draft.rules.push({category:"*",minimum:"info",channels:[]});render();}
    else if("removeRule" in action&&draft) {draft.rules.splice(Number(node.closest("[data-rule]").dataset.rule),1);render();}
    else {
      const id=node.closest("[data-notice]")?.dataset.notice;
      const item=inbox?.groups.flatMap(group=>group.items).find(notice=>notice.id===id);
      if(!item)return;
      if("mute" in action)void mutate(node,"inbox/"+id+"/mute","POST",{});
      if("investigate" in action) {
        try { openInvestigation(item); }
        catch { sdk.toast(t("investigationFailed")); }
        return;
      }
      if("read" in action||"archive" in action)void mutate(node,"inbox/"+id,"PATCH",{status:"archive" in action?"archived":"read"});
      if("open" in action) {
        if(item.status==="unread") {
          node.disabled=true;
          void request(sdk,"inbox/"+id,"PATCH",{status:"read"}).then(()=>{signalChanged();openUrl(sdk,item.url);})
            .catch(()=>sdk.toast(t("failure"))).finally(()=>{node.disabled=false;});
        } else openUrl(sdk,item.url);
      }
    }
  };
  root.addEventListener("toggle", event => {
    const node = event.target;
    if (!node.matches?.("[data-snapshot]")) return;
    const id = node.closest("[data-notice]")?.dataset.notice;
    if (node.open) expandedSnapshots.add(id);
    else expandedSnapshots.delete(id);
  }, true);
  function editDraft(event){
    const node=event.target;
    if(tab!=="rules"||!draft||!node.matches("input,select"))return;
    if(node.hasAttribute("data-digest-ai"))digestState.useAi=node.checked;
    if(node.closest("[data-digest-schedule]"))digestState.scheduleDraft[node.name]=node.type==="checkbox"?node.checked:node.value;
    if(node.dataset.pref)draft[node.dataset.pref]=node.type==="checkbox"?node.checked:node.type==="number"?node.valueAsNumber:node.value;
    if(node.name==="quiet-zone")draft.quietZone=node.value;
    const row=node.closest("[data-rule]");
    if(!row)return;
    const rule=draft.rules[Number(row.dataset.rule)];
    if(node.name==="rule-category")rule.category=node.value;
    if(node.name==="rule-level")rule.minimum=node.value;
    if(node.name==="rule-mode")rule.mode=node.value;
    if(node.dataset.channel)rule.channels=node.checked?[...new Set([...rule.channels,node.dataset.channel])]:rule.channels.filter(id=>id!==node.dataset.channel);
  }
  root.oninput=editDraft;
  root.onchange=event=>{
    const {name,value}=event.target;
    if(event.target.matches("[data-weixin-channel]"))approvalChannel=value;
    if(tab==="rules"){editDraft(event);return;}
    if(name==="category")category=value;
    else if(name==="level")level=value;
    else return;
    offsets=[0];
    void refresh({force:true});
  };
  root.onsubmit=event=>{
    const form=event.target;
    if(form.hasAttribute("data-mute-form")){
      event.preventDefault();
      void mutate(form.querySelector("[type=submit]"),"mutes","POST",Object.fromEntries(new FormData(form)));
      return;
    }
    if(form.hasAttribute("data-digest-schedule")){
      event.preventDefault();
      const {enabled,time,timezone}=digestState.scheduleDraft;
      void updateDigest("schedule",{enabled,time,timezone});
      return;
    }
    if(!form.hasAttribute("data-settings"))return;
    event.preventDefault();
    const submit=form.querySelector("[type=submit]");
    submit.disabled=true;
    void request(sdk,"preferences","PUT",draft).then(()=>{
      sdk.toast(t("saved"));error="";return refresh({force:true});
    }).catch(()=>{error="settingsFailure";render();}).finally(()=>{submit.disabled=false;});
  };
  const unlisten=sdk.onLocaleChange(render), stop=observe(refresh);
  render();void refresh({force:true});
  return ()=>{disposeHooks?.();stop();unlisten();root.remove();};
}
