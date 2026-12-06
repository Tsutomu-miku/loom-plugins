const labels = {
  title:["主机运维","Host operations"], enabled:["启用工作区 Shell","Enable workspace shell"],
  commandMode:["执行方式","Execution backend"], local:["本机 Docker","Local Docker"], ssh:["远程 SSH Docker","Remote Docker over SSH"],
  sshTarget:["SSH 目标","SSH target"], docker_bin:["Docker 路径（可选）","Docker path (optional)"],
  image:["执行镜像（需预装）","Executor image (preinstalled)"], retentionDays:["工作区保留天数","Workspace retention (days)"],
  folders:["开放目录","Allowed directories"], label:["标签","Label"], path:["绝对路径","Absolute path"],
  excludes:["排除目录","Excluded directories"], excludeHint:["每行一个已存在的子目录，用于隐藏线上凭据和运行配置。","One existing subdirectory per line. Hide production credentials and configuration."],
  add:["添加目录","Add directory"], remove:["移除","Remove"], none:["暂无开放目录。","No directories configured."],
  available:["可读","Readable"], unavailable:["无法读取","Unavailable"], test:["测试连通","Test connection"],
  save:["保存设置","Save settings"], loading:["正在检查…","Checking…"], saved:["设置已保存","Settings saved"],
  failure:["操作失败，请检查连接和挂载设置。","Operation failed. Check the connection and mounts."],
  ready:["执行器就绪","Executor ready"], idle:["执行器空闲","Executor idle"], disabled:["未启用","Disabled"],
  exec:["在隔离工作区运行 Shell。开放目录只读，报告保存在 /workspace。","Run shell commands in an isolated workspace. Allowed directories are read-only, and reports stay in /workspace."],
  apply:["预先冻结批量变更清单，然后整批确认一次。","Prepare a frozen change plan, then approve the batch once."],
};
const html = value => String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);

export function mountLegacy(_root,sdk) { sdk.navigate("/p/host-ops"); }
export function mount(container,sdk) {
  const root=document.createElement("section"), style=document.createElement("link");
  root.className="lm-page ho-page";
  style.rel="stylesheet";
  style.href=new URL("./style.css",import.meta.url).href;
  document.head.append(style);
  container.append(root);
  const t=key=>labels[key][sdk.locale==="en"?1:0];
  let settings, status, busy=true, feedback="";
  const field=(name,value,extra="")=>`<label class="lm-field"><span class="lm-label">${t(name)}</span>
    <input class="lm-input" name="${name}" value="${html(value)}" ${extra}></label>`;
  const banner = () => !feedback ? "" : `<p class="lm-banner ${feedback==="saved"?"is-ok":"is-error"}" role="status">${t(feedback)}</p>`;
  function render() {
    if(sdk.signal.aborted)return;
    root.innerHTML=`<header class="lm-page-head"><h1 class="lm-title">${t("title")}</h1></header>${banner()}
      ${settings?`<form>
      <section class="lm-card"><div class="ho-heading"><label class="ho-toggle">
        <input name="shellEnabled" type="checkbox" ${settings.shellEnabled?"checked":""}> ${t("enabled")}</label>
        ${status?`<span class="lm-badge ${status.ready?"is-ok":""}">${t(status.ready?"ready":status.enabled?"idle":"disabled")}</span>`:""}</div>
      <div class="ho-fields"><label class="lm-field"><span class="lm-label">${t("commandMode")}</span>
        <select class="lm-select" name="commandMode">${["local","ssh"].map(mode=>`<option value="${mode}" ${mode===settings.commandMode?"selected":""}>${t(mode)}</option>`).join("")}</select></label>
        ${settings.commandMode==="ssh"?field("sshTarget",settings.sshTarget,'placeholder="user@host"'):""}
        ${field("docker_bin",settings.docker_bin)}${field("image",settings.image,"required")}
        ${field("retentionDays",settings.retentionDays,'type="number" min="1" max="365" required')}
      </div>${status?.host?`<p class="ho-status"><code>${html(status.host)}</code></p>`:""}</section>
      <section class="lm-card"><div class="ho-heading"><h2>${t("folders")}</h2>
        <button type="button" class="lm-btn lm-btn-sm" data-add>${t("add")}</button></div>
        ${settings.directories.length?settings.directories.map((row,index)=>{
          const checked=status?.directories?.find(item=>item.path===row.path);
          return `<div class="ho-dir" data-index="${index}">${field("label",row.label,'maxlength="80"')}
            ${field("path",row.path,"required")}<button class="lm-btn lm-btn-sm" type="button" data-remove>${t("remove")}</button>
            ${typeof checked?.ready==="boolean"?`<span class="ho-dir-status lm-badge ${checked.ready?"is-ok":""}">${t(checked.ready?"available":"unavailable")}</span>`:""}
            </div>`;
        }).join(""):`<p class="lm-help">${t("none")}</p>`}
        <label class="lm-field ho-excluded"><span class="lm-label">${t("excludes")}</span>
          <textarea class="lm-input" name="excluded" rows="2">${html(settings.excluded.join("\n"))}</textarea>
          <span class="lm-help">${t("excludeHint")}</span></label>
      </section>
      <section class="lm-card ho-actions"><p><code>host-ops.exec</code> ${t("exec")}</p>
        <p><code>host-ops.apply</code> ${t("apply")}</p></section>
      <div class="lm-actions ho-save">
        <button type="button" class="lm-btn" data-test ${busy?"disabled":""}>${t("test")}</button>
        <button type="submit" class="lm-btn lm-btn-primary" ${busy?"disabled":""}>${t("save")}</button>
        ${busy?`<span role="status" class="lm-help">${t("loading")}</span>`:""}</div></form>`:
        `<p role="status" class="lm-help">${t(busy?"loading":"failure")}</p>`}`;
  }
  async function submit(save) {
    const form=root.querySelector("form");
    if(busy||!form.reportValidity())return;
    busy=true;feedback="";render();
    try {
      if(save) {
        settings=await sdk.apiFetch("settings",{method:"PUT",body:settings});
        status=await sdk.apiFetch("status",{method:"GET"});
        feedback="saved";
      } else status=await sdk.apiFetch("test",{method:"POST",body:settings});
    } catch { feedback="failure"; }
    finally { busy=false;render(); }
  }
  root.oninput=({target})=>{
    if(!target.name)return;
    const row=target.closest("[data-index]");
    if(row)settings.directories[Number(row.dataset.index)][target.name]=target.value;
    else if(target.name==="excluded") settings.excluded=target.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    else settings[target.name]=target.type==="checkbox"?target.checked:target.type==="number"?Number(target.value):target.value;
  };
  root.onchange=({target})=>{if(target.name==="commandMode"){status=undefined;render();}};
  root.onclick=({target})=>{
    const button=target.closest("button");
    if(!button||busy)return;
    if(button.hasAttribute("data-test"))void submit(false);
    if(button.hasAttribute("data-add")){
      settings.directories.push({path:"",label:""});render();
      root.querySelector(".ho-dir:last-of-type input[name=path]")?.focus();
    }
    if(button.hasAttribute("data-remove")){
      settings.directories.splice(Number(button.closest("[data-index]").dataset.index),1);render();
    }
  };
  root.onsubmit=event=>{event.preventDefault();void submit(true);};
  const unsubscribe=sdk.onLocaleChange(render);
  render();
  void sdk.apiFetch("settings",{method:"GET"})
    .then(saved=>{settings=saved;}).catch(()=>{feedback="failure";})
    .finally(()=>{busy=false;render();});
  void sdk.apiFetch("status",{method:"GET"}).then(info=>{status=info;render();}).catch(()=>{});
  return ()=>{unsubscribe();style.remove();root.remove();};
}
