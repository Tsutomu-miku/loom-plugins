import { patch } from "./generated-patch.js";
import { usePluginStyles, pageHead } from "./generated-styles.js";
const labels={
  title:["主机运维","Host operations"], enabled:["启用主机 Shell","Enable host shell"],
  folders:["开放目录","Allowed directories"], label:["标签","Label"], path:["绝对路径","Absolute path"],
  add:["添加目录","Add directory"], remove:["移除","Remove"], none:["暂无开放目录。","No directories configured."],
  readable:["可读","Readable"], unreadable:["不可读","Unreadable"], test:["测试连接","Test connection"], save:["保存","Save"],
  loading:["正在检查…","Checking…"], saved:["设置已保存","Settings saved"],
  failure:["操作失败，请检查连接和目录设置。","Something went wrong. Check the connection and directories."],
  bwrap_unavailable:["当前主机无法启动 Bubblewrap。请切换为自动或使用 Docker。","Bubblewrap is unavailable on this host. Select Automatic or Docker."],
  ready:["已就绪","Ready"], idle:["空闲","Idle"], disabled:["未启用","Disabled"], error:["异常","Unavailable"],
  readTitle:["查询与分析","Query and analyze"],
  read:["开放目录只读，断网隔离。查询无需审批，结果保存在工作区。","Allowed directories are read-only and offline. Queries run without approval and save results to the workspace."],
  writeTitle:["目录变更","Change directories"],
  write:["只有开放目录和工作区可写，依然断网隔离。每次执行前都需要你确认。","Only allowed directories and the workspace are writable. Execution remains offline and requires your approval each time."],
  advanced:["高级设置","Advanced settings"], commandMode:["执行后端","Execution backend"],
  auto:["自动","Automatic"], local:["本机 Docker","Local Docker"], ssh:["远程 SSH Docker","Remote Docker over SSH"],
  bwrap:["本机 Bubblewrap","Local Bubblewrap"], sshTarget:["SSH 目标","SSH target"], docker_bin:["Docker 路径","Docker path"],
  image:["执行镜像","Executor image"], retentionDays:["工作区保留天数","Workspace retention (days)"],
  uid:["运行用户 UID","Runtime user UID"], gid:["运行用户 GID","Runtime user GID"],
  automatic:["留空则自动探测","Detect automatically when blank"],
  excluded:["排除目录","Excluded directories"], excludeHint:["每行一个开放目录中的子目录。","Enter one child directory of an allowed directory per line."],
};
const html = value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const modes=["auto","local","ssh","bwrap"];

export function mountLegacy(_root,sdk){sdk.navigate("/p/host-ops");}
export function mount(container,sdk){
  const root=document.createElement("section");
  root.className="lm-page ho-page";
  usePluginStyles(container, sdk, "host-ops", import.meta.url);
  container.append(root);
  const t=key=>labels[key][sdk.locale==="en"?1:0];
  let settings,status,advancedOpen=false,busy=true,feedback="";
  const field=(name,value,extra="")=>`<label class="lm-field"><span class="lm-label">${t(name)}</span>
    <input class="lm-input" name="${name}" value="${html(value)}" ${extra}></label>`;
  const badge=(key,tone="")=>`<span class="lm-badge ${tone}">${t(key)}</span>`;
  const missing=()=>settings?.commandMode==="ssh"&&!settings.sshTarget.trim();

  function render() {
    if(sdk.signal.aborted)return;
    if(root.querySelector("details"))advancedOpen ||= root.querySelector("details").open;
    const current=status?.state??(settings?.shellEnabled?"idle":"disabled");
    const home=[status?.hostname,status?.system].filter(Boolean);
    patch(root,`${pageHead({title:t("title"),embedded:sdk.embedded})}
      ${feedback?`<p class="lm-banner ${feedback==="saved"?"is-ok":"is-error"}" role="status">${t(feedback)}</p>`:""}
      ${settings?`<form>
        <section class="lm-card ho-intro"><div class="ho-heading lm-setting-row"><label class="lm-switch ho-toggle">
          <input name="shellEnabled" type="checkbox" class="lm-toggle" role="switch" ${settings.shellEnabled?"checked":""}> ${t("enabled")}</label>
          ${badge(current,current==="ready"?"is-ok":current==="error"?"is-danger":"")}
        </div>${home.length?`<p class="ho-status">${home.map(html).join(" · ")}</p>`:""}
          <div class="lm-actions"><button type="button" class="lm-btn" data-test ${busy?"disabled":""}>${t("test")}</button></div>
        </section>
        <section class="lm-card"><div class="ho-heading"><h2>${t("folders")}</h2>
          <button type="button" class="lm-btn lm-btn-sm" data-add>${t("add")}</button></div>
          ${settings.directories.length?settings.directories.map((row,index)=>{
            const checked=status?.directories?.find(item=>item.path===row.path);
            return `<div class="ho-dir lm-setting-row" data-index="${index}">
              ${field("label",row.label,'maxlength="80"')}${field("path",row.path,"required")}
              <button type="button" class="lm-btn lm-btn-sm" data-remove>${t("remove")}</button>
              ${checked?`<div class="ho-dir-status">${badge(checked.ready?"readable":"unreadable",checked.ready?"is-ok":"is-danger")}</div>`:""}
            </div>`;
          }).join(""):`<p class="lm-help">${t("none")}</p>`}
        </section>
        <section class="lm-card ho-actions"><div><strong>${t("readTitle")}</strong><p>${t("read")}</p></div>
          <div><strong>${t("writeTitle")}</strong><p>${t("write")}</p></div></section>
        <details class="lm-card ho-advanced" ${advancedOpen||missing()?"open":""}>
          <summary>${t("advanced")}</summary>
          <div class="ho-fields">
            <label class="lm-field"><span class="lm-label">${t("commandMode")}</span>
              <select name="commandMode" class="lm-select">${modes.map(mode=>`<option value="${mode}" ${mode===settings.commandMode?"selected":""}>${t(mode)}</option>`).join("")}</select>
            </label>
            ${settings.commandMode==="ssh"?field("sshTarget",settings.sshTarget,`placeholder="user@host" ${settings.shellEnabled?"required":""}`):""}
            ${settings.commandMode==="bwrap"?"":field("docker_bin",settings.docker_bin)+field("image",settings.image,"required")}
            ${field("retentionDays",settings.retentionDays,'type="number" min="1" max="365" required')}
            ${field("uid",settings.uid,`type="number" min="1" max="4294967294" placeholder="${t("automatic")}"`)}
            ${field("gid",settings.gid,`type="number" min="1" max="4294967294" placeholder="${t("automatic")}"`)}
          </div>
          <label class="lm-field ho-excluded"><span class="lm-label">${t("excluded")}</span>
            <textarea class="lm-input" name="excluded" rows="2">${html(settings.excluded.join("\n"))}</textarea>
            <span class="lm-help">${t("excludeHint")}</span></label>
        </details>
        <div class="lm-actions ho-save"><button class="lm-btn lm-btn-primary" type="submit" ${busy?"disabled":""}>${t("save")}</button>
          ${busy?`<span role="status" class="lm-help">${t("loading")}</span>`:""}</div>
      </form>`:`<p role="status" class="lm-help">${t(busy?"loading":"failure")}</p>`}`);
    const details=root.querySelector("details");
    if(details)details.ontoggle=()=>{advancedOpen=details.open;};
  }
  async function submit(save){
    if(busy)return;
    if(missing()){advancedOpen=true;render();root.querySelector('[name="sshTarget"]')?.focus();}
    if(!root.querySelector("form").reportValidity())return;
    busy=true;feedback="";render();
    try{
      if(save){
        settings=await sdk.apiFetch("settings",{method:"PUT",body:settings});
        feedback="saved";
      }else status=await sdk.apiFetch("test",{method:"POST",body:settings});
    }catch(error){
      feedback=labels[error.message]?error.message:"failure";
      if(!save)status={state:"error",directories:[]};
    }finally{busy=false;render();}
  }
  root.oninput=({target})=>{
    if(!target.name)return;
    const row=target.closest("[data-index]");
    if(row)settings.directories[Number(row.dataset.index)][target.name]=target.value;
    else if(target.name==="excluded")settings.excluded=target.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    else if(target.type==="number")settings[target.name]=target.value===""?null:Number(target.value);
    else settings[target.name]=target.type==="checkbox"?target.checked:target.value;
  };
  root.onchange=({target})=>{
    if(["commandMode","shellEnabled"].includes(target.name)){
      status=undefined;render();
    }
  };
  root.onclick=({target})=>{
    if(busy)return;
    const button=target.closest("button");
    if(button?.hasAttribute("data-test"))void submit(false);
    if(button?.hasAttribute("data-add")){
      settings.directories.push({path:"",label:""});render();
      [...root.querySelectorAll('.ho-dir input[name="path"]')].at(-1)?.focus();
    }
    if(button?.hasAttribute("data-remove")){
      settings.directories.splice(Number(button.closest("[data-index]").dataset.index),1);render();
    }
  };
  root.onsubmit=event=>{event.preventDefault();void submit(true);};
  const unsubscribe=sdk.onLocaleChange(render);
  render();
  void sdk.apiFetch("settings",{method:"GET"}).then(saved=>{settings=saved;})
    .catch(()=>{feedback="failure";}).finally(()=>{busy=false;render();});
  void sdk.apiFetch("status",{method:"GET"}).then(info=>{status=info;render();}).catch(()=>{});
  return ()=>{unsubscribe();root.remove();};
}
