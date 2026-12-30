const defaultIcon='<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M3 13h5l2 3h4l2-3h5"/></svg>';
// The normal workbench owns declared styles. Keep standalone and older hosts usable.
export function usePluginStyles(container, sdk, id, entry) {
  container.setAttribute?.("data-loom-plugin", id);
  if (sdk.stylesManaged) return;
  const url = new URL("./style.css", entry);
  url.search = new URL(entry).search;
  const links = document.head.querySelectorAll?.('link[rel="stylesheet"]') ?? [];
  if ([...links].some(link => link.href === url.href)) return;
  for (const old of links) {
    if (old.dataset?.loomFallback === id && new URL(old.href).pathname === url.pathname) old.remove();
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url.href;
  link.setAttribute?.("data-loom-fallback", id);
  document.head.append(link);
}

export function keepTabPanel(previous, replacement, enter) {
  if (!replacement) return;
  const panel = previous ?? replacement;
  if (previous && previous !== replacement) {
    for (const attr of [...panel.attributes]) {
      if (!replacement.hasAttribute(attr.name)) panel.removeAttribute(attr.name);
    }
    for (const attr of replacement.attributes) panel.setAttribute(attr.name, attr.value);
    panel.replaceChildren(...replacement.childNodes);
    replacement.replaceWith(panel);
  }
  if (enter) playPluginMotion(panel, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], "--dur-base");
  return panel;
}

const running = new WeakMap();

export function playPluginMotion(element, keyframes, durationToken) {
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  if (preference.matches) return;
  const style = getComputedStyle(element);
  const time = style.getPropertyValue(durationToken).trim();
  const duration = parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
  const easing = style.getPropertyValue("--ease-out").trim();
  if (!(duration > 0) || !easing) return;
  running.get(element)?.cancel();
  const animation = element.animate(keyframes, { duration, easing });
  running.set(element, animation);
  const cancel = () => animation.cancel();
  preference.addEventListener("change", cancel);
  const finish = () => {
    preference.removeEventListener("change", cancel);
    if (running.get(element) === animation) running.delete(element);
  };
  void animation.finished.then(finish, finish);
}


const escape = value => String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// Labels are plain text. Only the explicitly documented slots contain trusted markup.
export function pageHead({title,subtitle,actions="",embedded=false}){
 const heading=embedded?"":'<h1 class="lm-title">'+escape(title)+'</h1>';
 if(!heading&&!subtitle&&!actions)return "";
 return '<header class="lm-page-head"><div>'+heading+(subtitle?'<p class="lm-subtitle">'+escape(subtitle)+'</p>':"")+'</div><div class="lm-actions">'+actions+'</div></header>';
}
export function settingRow({title,description,control}){
 return '<div class="lm-setting-row"><span>'+escape(title)+(description?'<small>'+escape(description)+'</small>':"")+'</span>'+control+'</div>';
}
export function toggleSwitch({name,label,checked,description,disabled=false}){
 const control='<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="'+escape(name)+'" aria-label="'+escape(label)+'"'+(checked?' checked':'')+(disabled?' disabled':'')+'></label>';
 return settingRow({title:label,description,control});
}

export function popoverMenu(node){
 if(!node)return;
 const trigger=node.querySelector("[data-menu]"),menu=node.querySelector("[role=menu]");
 const rows=()=>[...menu.querySelectorAll("button:enabled")];
 for(const button of menu.querySelectorAll("button"))button.setAttribute("role","menuitem");
 const outside=e=>{if(!node.contains(e.target))toggle(false);};
 const toggle=open=>{
   menu.hidden=!open;
   trigger.setAttribute("aria-expanded",String(open));
   if(open){document.addEventListener("pointerdown",outside,true);rows()[0]?.focus();}
   else document.removeEventListener("pointerdown",outside,true);
 };
 trigger.onclick=()=>toggle(menu.hidden);
 node.onkeydown=e=>{
   if(e.key==="Escape"){toggle(false);trigger.focus();e.stopPropagation();}
   if(["ArrowDown","ArrowUp","Home","End"].includes(e.key)){
     e.preventDefault();
     const buttons=rows();
     if(!buttons.length)return;
     if(menu.hidden)toggle(true);
     else buttons[e.key==="Home"?0:e.key==="End"?buttons.length-1:
       (buttons.indexOf(document.activeElement)+(e.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length].focus();
   }
 };
 node.onfocusout=e=>{if(!node.contains(e.relatedTarget))toggle(false);};
 menu.onclick=()=>toggle(false);
 return ()=>toggle(false);
}
export const setupMenu=popoverMenu;

// Mount outside replaceable panels so refresh cannot strand an unresolved promise.
function modal({root=document.body,title,target,description,cancel="取消",confirmLabel="确认",destructive=false,signal,label,value,maxLength=64},prompt){
 const rejected=prompt?null:false;
 if(signal?.aborted||!root.isConnected)return Promise.resolve(rejected);
 const dialog=document.createElement("dialog");
 dialog.className="lm-dialog";
 dialog.setAttribute("aria-label",title);
 dialog.innerHTML='<form method="dialog"><header class="lm-dialog-head"><h2>'+escape(title)+'</h2></header><div class="lm-dialog-body">'+
 (target?'<strong>'+escape(target)+'</strong>':"")+(description?'<p>'+escape(description)+'</p>':"")+
 (prompt?'<label class="lm-field">'+escape(label)+'<input name="answer" class="lm-input" required autofocus></label>':"")+
 '</div><footer class="lm-dialog-foot"><button class="lm-btn" type="button" data-cancel>'+escape(cancel)+'</button>'+
 '<button type="submit" value="confirm" class="lm-btn '+(destructive?"lm-btn-destructive":"lm-btn-primary")+'">'+escape(confirmLabel)+'</button></footer></form>';
 const input=dialog.querySelector("input"),back=dialog.querySelector("[data-cancel]");
 if(input){input.value=value??"";input.maxLength=maxLength;}
 else back.autofocus=true;
 const close=()=>dialog.close("cancel");
 back.onclick=close;
 dialog.querySelector("form").onsubmit=e=>{if(e.submitter?.value!=="confirm"||input&&!input.value.trim())e.preventDefault();};
 document.body.append(dialog);
 return new Promise(resolve=>{
   signal?.addEventListener("abort",close,{once:true});
   dialog.addEventListener("close",()=>{
     signal?.removeEventListener("abort",close);dialog.remove();
     resolve(dialog.returnValue==="confirm"&&!signal?.aborted&&root.isConnected?(prompt?input.value.trim():true):rejected);
   },{once:true});
   dialog.showModal();
   input?.select();
 });
}
export const confirmDialog=options=>modal(options,false);
export const promptDialog=options=>modal(options,true);
export function confirmDestructive(root,{title,subject,details,cancel,signal}){
 return confirmDialog({root,title,target:subject,description:details,confirmLabel:title,destructive:true,cancel,signal});
}
// Both arguments are template fragments escaped by the calling plugin.
export function emptyState(options,action=""){
 if(typeof options==="object"){const {icon,title,description,action:button=""}=options;return '<div class="lm-empty lm-empty-state">'+(icon||defaultIcon)+'<strong>'+escape(title)+'</strong><p>'+escape(description)+'</p>'+button+'</div>';}
 const description=options;
  return '<div class="lm-empty lm-empty-state">'+defaultIcon+'<p>'+description+'</p>'+action+'</div>';
}
export function pageHeader(title,actions=""){
  return '<header class="lm-page-head"><h1 class="lm-title">'+title+'</h1><div class="lm-actions">'+actions+'</div></header>';
}
