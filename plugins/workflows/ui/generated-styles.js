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

export function setupMenu(node) {
  if(!node)return;
  const trigger=node.querySelector("[data-menu]"),menu=node.querySelector("[role=menu]");
  const buttons=()=>[...menu.querySelectorAll("button:enabled")];
  for(const button of menu.querySelectorAll("button"))button.setAttribute("role","menuitem");
  const toggle=open=>{
    menu.hidden=!open;
    trigger.setAttribute("aria-expanded",String(open));
    if(open)buttons()[0]?.focus();
  };
  trigger.onclick=()=>toggle(menu.hidden);
  node.onkeydown=event=>{
    if(event.key==="Escape"){toggle(false);trigger.focus();event.stopPropagation();}
    if(["ArrowDown","ArrowUp"].includes(event.key)){
      event.preventDefault();
      const rows=buttons();
      if(menu.hidden)toggle(true);
      else rows[(rows.indexOf(document.activeElement)+(event.key==="ArrowDown"?1:-1)+rows.length)%rows.length]?.focus();
    }
  };
  node.onfocusout=e=>{if(!node.contains(e.relatedTarget))toggle(false);};
  menu.onclick=()=>toggle(false);
}


// Text is never interpreted as markup. Use the original plugin's request and
// authorization path only after explicit confirmation.
export function confirmDestructive(root,{title,subject,details,cancel,signal}){
  if(signal?.aborted||!root.isConnected)return Promise.resolve(false);
  const dialog=document.createElement("dialog");
  dialog.className="lm-dialog";
  dialog.setAttribute("aria-label",title);
  dialog.innerHTML='<form method="dialog"><header class="lm-dialog-head"><h2></h2></header><div class="lm-dialog-body"><strong></strong><p></p></div><footer class="lm-dialog-foot"><button class="lm-btn" value="cancel" autofocus></button><button class="lm-btn lm-btn-destructive" value="confirm"></button></footer></form>';
  const set=(selector,text)=>{dialog.querySelector(selector).textContent=text;};
  set("h2",title);set("strong",subject);set("p",details);
  set("[value=cancel]",cancel);set("[value=confirm]",title);
  root.append(dialog);
  return new Promise(resolve=>{
    const close=()=>dialog.close("cancel");
    signal?.addEventListener("abort",close,{once:true});
    dialog.addEventListener("close",()=>{
      signal?.removeEventListener("abort",close);
      dialog.remove();
      resolve(dialog.returnValue==="confirm"&&!signal?.aborted&&root.isConnected);
    },{once:true});
    dialog.showModal();
  });
}

// Both arguments are template fragments escaped by the calling plugin.
export function emptyState(description,action=""){
  return '<div class="lm-empty lm-empty-state"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M3 13h5l2 3h4l2-3h5"/></svg><p>'+description+'</p>'+action+'</div>';
}
export function pageHeader(title,actions=""){
  return '<header class="lm-page-head"><h1 class="lm-title">'+title+'</h1><div class="lm-actions">'+actions+'</div></header>';
}
