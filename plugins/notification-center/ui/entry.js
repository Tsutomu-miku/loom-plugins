import { mountWebhooks } from "./webhooks.js";

const copy = {
  title:["通知中心","Notification center"], inbox:["收件箱","Inbox"], rules:["路由与规则","Routing and rules"],
  bell:["通知","Notifications"], unread:["未读","Unread"], all:["全部","All"], archived:["已归档","Archived"],
  read:["标为已读","Mark read"], readAll:["全部标为已读","Mark all read"], archive:["归档","Archive"],
  open:["打开来源","Open source"], allNotices:["查看全部通知","View all notifications"],
  test:["发一条测试通知","Send a test notification"], retry:["重试","Retry"], load:["正在加载…","Loading…"],
  failure:["无法读取通知，请重试。","Could not load notifications. Try again."],
  empty:["没有符合条件的通知","No matching notifications"], noUnread:["没有未读通知","No unread notifications"],
  category:["分类","Category"], level:["级别","Level"], minimum:["最低级别","Minimum level"],
  ops:["运维","Operations"], ai:["AI 协作","AI collaboration"], billing:["账单订阅","Billing"],
  approval:["审批","Approvals"], system:["系统","System"], info:["信息","Info"], warn:["警告","Warning"], error:["错误","Error"],
  delivery:["投递回执","Delivery receipts"], sent:["已送达","Delivered"], failed:["失败","Failed"], pending:["投递中","Pending"],
  webSettings:["网页提醒与系统事件","Web notifications and system events"],
  desktop:["浏览器桌面通知","Desktop notifications"], permission:["申请浏览器权限","Request browser permission"],
  desktopHttps:["桌面通知需要 HTTPS 和浏览器授权。顶栏与收件箱可直接使用。","Desktop notifications require HTTPS and browser permission. The bell and inbox are available now."],
  desktopGranted:["浏览器已授权。","Browser permission granted."],
  desktopDenied:["请在浏览器的站点设置中允许通知。","Allow notifications in browser site settings."],
  runFailed:["接收运行失败通知","Record failed runs"],
  approvalRequested:["接收待审批通知","Record approval requests"],
  external:["外部渠道触发","External delivery"],
  noChannels:["目前没有可用的外部渠道。网页收件箱和铃铛可直接使用。","No external channels yet. The web inbox and bell are ready to use."],
  manage:["打开插件管理","Manage plugins"], add:["添加规则","Add rule"], remove:["移除规则","Remove rule"],
  ready:["可用","Ready"], unconfigured:["待配置","Needs setup"], connecting:["连接中","Connecting"],
  inactive:["渠道已停用或卸载","Channel disabled or removed"],
  choose:["投递到","Deliver to"], quietStart:["静默开始","Quiet hours start"],
  quietEnd:["静默结束","Quiet hours end"], quietZone:["静默时区","Quiet hours time zone"], dedup:["外部投递去重（秒）","External deduplication (seconds)"],
  quietHelp:["静默时段内只发送错误通知到外部渠道。收件箱继续记录所有通知。","During quiet hours, only errors reach external channels. The inbox continues to record every notification."],
  save:["保存规则","Save rules"], saved:["规则已保存","Rules saved"], settingsFailure:["无法保存规则，请检查输入。","Could not save rules. Check your inputs."],
  media:["影音","Media"], weixinApproval:["微信快捷审批","Weixin approvals"],
  weixinPair:["生成绑定短码","Generate pairing code"], weixinUnpair:["解除审批绑定","Revoke approval pairing"],
  weixinRefresh:["刷新绑定状态","Refresh pairing status"], weixinPaired:["已绑定","Paired"], weixinUnpaired:["未绑定","Unpaired"],
  weixinInstruction:["从该微信渠道的已登录私聊发送绑定命令，5 分钟内有效。","Send the pairing command from this channel's signed-in private chat within five minutes."],
  weixinBatchHelp:["单个批次可直接回复「同意」或「拒绝」。多个批次请附上微信消息中的 4 位批次码；可再加序号处理指定项。",
    "Reply “approve” or “reject” for a single batch. With several batches, add the four-digit code from the message and any item numbers."],
  weixinMissing:["请先在通信渠道登录微信、绑定私聊并开启接收。","Sign in to Weixin in Channels, pair the private chat and enable receiving."],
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
function sheet() {
  const asset = document.createElement("link");
  asset.rel = "stylesheet";
  asset.href = new URL("./style.css", import.meta.url).href;
  document.head.append(asset);
  return () => asset.remove();
}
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
  if (target?.path) sdk.navigate(target.path);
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
  const cleanup = sheet();
  const t = key => label(sdk,key);
  const wrapper=document.createElement("div");
  wrapper.className="nc-bell";
  wrapper.innerHTML=`<button type="button" class="lm-btn lm-btn-sm lm-btn-ghost nc-bell-trigger" aria-expanded="false">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 10h18c0-3-3-3-3-10M10 21a2 2 0 0 0 4 0"/>
    </svg><span class="nc-bell-count" hidden></span></button><section class="lm-card nc-bell-panel" hidden></section>`;
  container.append(wrapper);
  const trigger=wrapper.querySelector("button"), count=wrapper.querySelector(".nc-bell-count");
  const panel=wrapper.querySelector(".nc-bell-panel");
  let data, expanded=false, failed=false, cursor=Date.now(), loaded=false, busy=false;
  const seen=new Set();
  function render() {
    trigger.setAttribute("aria-label",t("bell") + (data?.count ? " ("+data.count+")" : ""));
    trigger.setAttribute("aria-expanded",String(expanded));
    count.hidden=!data?.count;
    count.textContent=data?.count > 99 ? "99+" : data?.count ?? "";
    panel.hidden=!expanded;
    if (!expanded) return;
    panel.innerHTML=`<div class="lm-card-head"><h2>${escape(t("bell"))}</h2>
      ${data?.count?button(t("readAll"),"data-read-all","lm-btn-ghost lm-btn-sm"):""}</div>
      ${data?.items?.map(item=>`<article class="lm-row"><div class="lm-row-main">
      ${uri(item.url)?button(item.title,`data-source="${escape(item.id)}"`,"lm-btn-ghost nc-bell-entry"):`<strong>${escape(item.title)}</strong>`}
      <div class="lm-help">${escape(t(item.category))} · ${escape(stamp(sdk,item.createdAt))}</div></div>
      ${button(t("read"),`data-read="${escape(item.id)}"`,"lm-btn-ghost lm-btn-sm")}</article>`).join("")
      ||`<p class="lm-empty">${escape(t(failed?"failure":data?"noUnread":"load"))}</p>`}
      <div class="nc-bell-footer">${button(t("allNotices"),"data-all","lm-btn-ghost lm-btn-sm")}</div>`;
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
      else {
        count.hidden=!data.count;
        count.textContent=data.count>99?"99+":data.count;
      }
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
    stop();unlisten();cleanup();
    document.removeEventListener("click",outside);
    document.removeEventListener("keydown",escapeKey);
    wrapper.remove();
  };
}

export function mountPage(container,sdk) {
  const cleanup=sheet(), t=key=>label(sdk,key);
  const root=document.createElement("section");
  root.className="lm-page nc-page";
  container.append(root);
  let tab="inbox", state="unread", category="", level="", inbox, preferences, draft, error="", loading=false, requestVersion=0;
  let approvalStatus, pairing, approvalBusy=false;
  let disposeHooks;
  const expanded=new Set();
  const channels=()=>preferences?.channels.filter(channel=>channel.capabilities.send)??[];
  const options=(values,value,empty="")=>values.map(key=>`<option value="${escape(key)}" ${key===value?"selected":""}>${escape(t(key==="*"?"all":key||empty))}</option>`).join("");
  const select=(key,name,values,value,empty)=>`<label class="lm-field"><span class="lm-label">${escape(t(key))}</span>
    <select class="lm-select" name="${name}" aria-label="${escape(t(key))}">${options(values,value,empty)}</select></label>`;
  const check=(key,value,attrs="")=>`<label class="lm-check"><input type="checkbox" ${attrs} ${value?"checked":""}>${escape(t(key))}</label>`;

  function itemRow(item) {
    const receipts=item.deliveries.length?`<div class="lm-actions" aria-label="${escape(t("delivery"))}">${item.deliveries.map(delivery=>{
      const status=delivery.pending?"pending":delivery.ok?"sent":"failed";
      return badge(`${delivery.name||delivery.type} · ${t(status)}${typeof delivery.latencyMs==="number"?" · "+delivery.latencyMs+" ms":""}`,
        delivery.pending?"is-info":delivery.ok?"is-ok":"is-danger");
    }).join("")}</div>`:"";
    return `<article class="lm-row nc-item" data-notice="${escape(item.id)}">
      <div class="lm-row-main"><strong>${escape(item.title)}</strong>
        <div class="nc-meta lm-actions">${badge(t(item.category))}${badge(t(item.level),item.level==="error"?"is-danger":item.level==="warn"?"is-warn":"is-info")}
        ${item.source?`<span>${escape(item.source)}</span>`:""}<time>${escape(stamp(sdk,item.createdAt))}</time></div>
        ${item.body?`<p class="nc-body">${escape(item.body)}</p>`:""}${receipts}
      </div><div class="lm-actions">
      ${uri(item.url)?button(t("open"),"data-open","lm-btn-ghost lm-btn-sm"):""}
      ${item.status==="unread"?button(t("read"),"data-read","lm-btn-sm"):""}
      ${item.status!=="archived"?button(t("archive"),"data-archive","lm-btn-ghost lm-btn-sm"):""}
      </div></article>`;
  }
  function inboxMarkup() {
    return `<section class="lm-card"><div class="nc-filters">
      <div class="lm-segmented" role="group" aria-label="${escape(t("inbox"))}">
       ${["unread","all","archived"].map(view=>button(t(view)+(view==="unread"?` (${inbox?.unread??0})`:""),
        `data-state="${view}" aria-pressed="${view===state}"`,"nc-filter-segment")).join("")}
      </div>
      ${select("category","category",["",...(inbox?.categories??[])],category,"all")}
      ${select("level","level",["",...levels],level,"all")}
      </div>
      ${inbox?.groups.map(group=>group.items.length===1?itemRow(group.newest):
        `<details class="nc-group" data-group="${escape(group.id)}" ${expanded.has(group.id)?"open":""}>
         <summary><strong>${escape(group.newest.title)}</strong>${badge("×"+group.items.length,"is-info")}
         <span class="lm-help">${escape(t(group.newest.category))} · ${escape(stamp(sdk,group.newest.createdAt))}</span></summary>
         <div>${group.items.map(itemRow).join("")}</div></details>`).join("")||
      `<p class="lm-empty">${escape(t(loading?"load":"empty"))}</p>`}</section>`;
  }
  function prefsMarkup(){
    if(!draft)return `<p class="lm-empty">${escape(t("load"))}</p>`;
    const discovered=channels();
    const names=new Map(discovered.map(channel=>[channel.id,channel]));
    const available=discovered.map(channel=>`<span title="${escape(channel.pluginId)}">${badge(channel.name+" · "+t(channel.status),channel.status==="ready"?"is-ok":"")}</span>`).join("");
    return `<form data-settings class="nc-rules">
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("webSettings"))}</h2>
      <div class="lm-check-row">${["desktop","runFailed","approvalRequested"].map(key=>check(key,draft[key],`data-pref="${key}"`)).join("")}
       ${button(t("permission"),`data-permission ${!globalThis.isSecureContext||!globalThis.Notification?"disabled":""}`,"lm-btn-sm")}</div>
      <p class="lm-help" data-desktop-help>${escape(t(globalThis.Notification?.permission==="granted"?"desktopGranted":"desktopHttps"))}</p></section>
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("external"))}</h2>
      ${available?`<div class="lm-actions nc-discovered">${available}</div>`:
       `<p class="lm-empty">${escape(t("noChannels"))}</p>${button(t("manage"),"data-manage","lm-btn-sm")}`}
      ${draft.rules.map((rule,index)=>{
        const choices=[...new Set([...names.keys(),...rule.channels])];
        return `<div class="lm-row nc-rule" data-rule="${index}">
         ${select("category","rule-category",["*",...new Set([...(preferences?.categories??[]),...(inbox?.categories??[]),...(rule.category==="*"?[]:[rule.category])])],rule.category)}
         ${select("minimum","rule-level",levels,rule.minimum)}
         <div class="nc-choose"><span class="lm-label">${escape(t("choose"))}</span><div class="lm-check-row">
         ${choices.map(id=>check(names.get(id)?.name??t("inactive")+" · "+id,rule.channels.includes(id),`data-channel="${escape(id)}"`)).join("")}</div></div>
         ${button(t("remove"),"data-remove-rule","lm-btn-danger lm-btn-sm")}</div>`;
      }).join("")}
      <div class="nc-prefs-foot">${button(t("add"),`data-add-rule ${draft.rules.length>=32?"disabled":""}`,"lm-btn-sm")}</div></section>
      <section class="lm-card"><div class="lm-actions nc-time">
      ${["quietStart","quietEnd"].map(key=>`<label class="lm-field"><span class="lm-label">${escape(t(key))}</span>
      <input class="lm-input" type="time" data-pref="${key}" value="${escape(draft[key])}"></label>`).join("")}
      ${select("quietZone","quiet-zone",[...new Set([localZone,draft.quietZone,"UTC"])],draft.quietZone)}
      <label class="lm-field"><span class="lm-label">${escape(t("dedup"))}</span>
      <input class="lm-input" type="number" data-pref="cooldown" min="0" max="3600" value="${draft.cooldown}" required></label></div>
      <p class="lm-help">${escape(t("quietHelp"))}</p></section>
      <div class="lm-actions"><button class="lm-btn lm-btn-primary" type="submit">${escape(t("save"))}</button></div></form>` + (approvalStatus ? `<section class="lm-card">
      <header class="lm-card-head"><h2>${escape(t("weixinApproval"))}</h2>${badge(t(approvalStatus.paired?"weixinPaired":"weixinUnpaired"),approvalStatus.paired?"is-ok":"")}</header>
      ${approvalStatus.batchSupported ? `<p class="lm-help">${escape(t("weixinBatchHelp"))}</p>` : ""}
      ${approvalStatus.channels.length ? `<div class="lm-actions"><select data-weixin-channel class="lm-select" aria-label="${escape(t("choose"))}">
        ${approvalStatus.channels.map(channel=>`<option value="${escape(channel.id)}">${escape(channel.name)}</option>`).join("")}</select>
        ${button(t("weixinPair"),`data-weixin-pair ${approvalBusy?"disabled":""}`)}${button(t("weixinRefresh"),"data-weixin-refresh")}</div>`
        : `<p class="lm-help">${escape(t(approvalStatus.supported?"weixinMissing":"weixinUnsupported"))}</p>`}
      ${pairing && Date.now()<pairing.expiresAt ? `<p role="status">${escape(t("weixinInstruction"))}<br><code>${escape(pairing.command)}</code></p>`:""}
      ${approvalStatus.paired ? button(t("weixinUnpair"),`data-weixin-unpair ${approvalBusy?"disabled":""}`) : ""}</section>` : "");
  }
  function render(){
    if(sdk.signal.aborted)return;
    disposeHooks?.();
    disposeHooks=undefined;
    root.innerHTML=`<header class="lm-page-head"><h1 class="lm-title">${escape(t("title"))}</h1>
      ${tab==="inbox"?`<div class="lm-actions">${button(t("readAll"),`data-read-all ${inbox?.unread?"":"disabled"}`)}
        ${button(t("test"),"data-test","lm-btn-primary")}</div>`:""}</header>
      <nav class="lm-tabs nc-tabs" aria-label="${escape(t("title"))}">${["inbox","rules","hooks"].map(key=>
        `<button type="button" class="lm-tab" data-tab="${key}" aria-pressed="${key===tab}">${escape(key==="hooks"?(sdk.locale==="en"?"Inbound webhooks":"外部入站"):t(key))}</button>`).join("")}</nav>
      ${error?`<p role="alert" class="lm-banner is-error">${escape(t(error))} ${button(t("retry"),"data-retry","lm-btn-sm")}</p>`:""}
      ${tab==="inbox"?inboxMarkup():tab==="rules"?prefsMarkup():"<div data-hooks></div>"}`;
    if(tab==="hooks")disposeHooks=mountWebhooks(root.querySelector("[data-hooks]"),sdk,signalChanged);
    for(const detail of root.querySelectorAll("[data-group]")) {
      detail.ontoggle=()=>{if(detail.open)expanded.add(detail.dataset.group);else expanded.delete(detail.dataset.group);};
    }
  }
  async function refresh({ force=false }={}) {
    if (sdk.signal.aborted || tab==="hooks" || (loading&&!force)) return;
    const current=++requestVersion, view=tab;
    loading=true;
    try{
      if(view==="inbox") {
        const result=await request(sdk,"inbox?"+new URLSearchParams({status:state,category,level}));
        if(current!==requestVersion||sdk.signal.aborted)return;
        inbox=result;
      } else {
        const [next,approval]=await Promise.all([request(sdk,"preferences"),request(sdk,"weixin-approvals").catch(()=>undefined)]);
        if(current!==requestVersion||sdk.signal.aborted)return;
        const unchanged=preferences&&JSON.stringify(preferences.channels)===JSON.stringify(next.channels)&&JSON.stringify(approvalStatus)===JSON.stringify(approval);
        approvalStatus=approval;
        if(approval?.paired && !approval.pairingExpiresAt) pairing=undefined;
        preferences=next;
        draft??={ ...structuredClone(next.settings), quietZone: next.settings.quietZone ?? (next.settings.quietStart && next.settings.quietEnd ? "UTC" : localZone) };
        if(unchanged&&!force&&!error)return;
      }
      error="";
      if(force || !root.contains(document.activeElement))render();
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
  root.onclick=event=>{
    const node=event.target.closest("button");
    if(!node||node.type==="submit")return;
    const action=node.dataset;
    if(action.tab){
      if(tab===action.tab)return;
      requestVersion++;loading=false;tab=action.tab;error="";render();void refresh({force:true});
    }
    else if(action.state){state=action.state;render();void refresh({force:true});}
    else if("manage" in action)sdk.navigate("/plugins");
    else if("retry" in action)void refresh({force:true});
    else if("weixinRefresh" in action)void refresh({force:true});
    else if(("weixinPair" in action||"weixinUnpair" in action)&&!approvalBusy) {
      const pairingRequest="weixinPair" in action, channelId=root.querySelector("[data-weixin-channel]")?.value;
      approvalBusy=true;render();
      void (pairingRequest ? request(sdk,"weixin-approvals/pair","POST",{channelId}) :
        request(sdk,"weixin-approvals","DELETE"))
        .then(result=>{pairing=pairingRequest?result:undefined;return refresh({force:true});})
        .catch(()=>{error="failure";}).finally(()=>{approvalBusy=false;render();});
    }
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
  function editDraft(event){
    const node=event.target;
    if(tab!=="rules"||!draft||!node.matches("input,select"))return;
    if(node.dataset.pref)draft[node.dataset.pref]=node.type==="checkbox"?node.checked:node.type==="number"?node.valueAsNumber:node.value;
    if(node.name==="quiet-zone")draft.quietZone=node.value;
    const row=node.closest("[data-rule]");
    if(!row)return;
    const rule=draft.rules[Number(row.dataset.rule)];
    if(node.name==="rule-category")rule.category=node.value;
    if(node.name==="rule-level")rule.minimum=node.value;
    if(node.dataset.channel)rule.channels=node.checked?[...new Set([...rule.channels,node.dataset.channel])]:rule.channels.filter(id=>id!==node.dataset.channel);
  }
  root.oninput=editDraft;
  root.onchange=event=>{
    const {name,value}=event.target;
    if(tab==="rules"){editDraft(event);return;}
    if(name==="category")category=value;
    else if(name==="level")level=value;
    else return;
    void refresh({force:true});
  };
  root.onsubmit=event=>{
    if(!event.target.hasAttribute("data-settings"))return;
    event.preventDefault();
    const submit=event.target.querySelector("[type=submit]");
    submit.disabled=true;
    void request(sdk,"preferences","PUT",draft).then(()=>{
      sdk.toast(t("saved"));error="";return refresh({force:true});
    }).catch(()=>{error="settingsFailure";render();}).finally(()=>{submit.disabled=false;});
  };
  const unlisten=sdk.onLocaleChange(render), stop=observe(refresh);
  render();void refresh({force:true});
  return ()=>{disposeHooks?.();stop();unlisten();cleanup();root.remove();};
}
