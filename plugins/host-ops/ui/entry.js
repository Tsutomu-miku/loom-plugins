const text = {
  title:["主机运维","Host operations"], connection:["连接方式","Connection"],
  fileMode:["文件后端","Files"], commandMode:["命令后端","Commands"],
  local:["本机","Local"], agent:["Agent","Agent"], ssh:["SSH","SSH"],
  sshTarget:["SSH 目标","SSH target"], docker:["Docker 路径（可选）","Docker path (optional)"],
  agentUrl:["独立 Agent URL（可选）","Standalone Agent URL (optional)"], token:["Agent 令牌","Agent token"],
  tokenSet:["已保存，留空可保留","Saved. Leave blank to keep it"], shared:["留空可复用 Docker 管理连接。","Leave blank to use Docker Manager’s connection."],
  folders:["开放目录","File roots"], add:["添加目录","Add directory"], remove:["移除","Remove"], label:["标签","Label"], path:["绝对路径","Absolute path"],
  none:["暂无开放目录。","No directories configured."], unknown:["待检查","Not checked"], ready:["可访问","Available"], inaccessible:["无法访问","Unavailable"],
  not_mounted:["路径未挂载到 Agent。","This path is not mounted in the Agent."], not_accessible:["请检查路径或权限。","Check the path and permissions."],
  ssh_files_unavailable:["SSH 文件操作失败，请检查连接权限和远端文件工具。","SSH file operation failed. Check the connection, permissions, and remote filesystem tools."],
  mountHelp:["将目录挂载到 Agent，或切换至本机或 SSH 文件后端。","Mount the directory in the Agent or use the local or SSH file backend."],
  controls:["命令与确认","Commands and confirmation"], services:["允许维护的 systemd 服务","Allowed systemd services"],
  serviceHelp:["逐行填写服务名。常规维护走写权限，停止或禁用服务需确认。","Enter one service per line. Routine maintenance uses write access. Stopping or disabling a service requires confirmation."],
  save:["保存设置","Save settings"], test:["测试连通","Test connection"], loading:["正在检查…","Checking…"],
  saved:["设置已保存","Settings saved"], failure:["无法应用操作，请检查设置。","Could not apply the operation. Check your settings."],
  invalid_directories:["目录需使用不重叠的绝对路径。","Use absolute directory paths that do not overlap."],
  commandStatus:["命令连接","Command connection"], fileStatus:["文件连接","File connection"],
};
const escape = value => String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const option = (value,label,current) => `<option value="${value}" ${value===current?"selected":""}>${escape(label)}</option>`;

export function mountLegacy(_root,sdk) { sdk.navigate("/p/host-ops"); }
export function mount(container,sdk) {
  const root=document.createElement("section"), style=document.createElement("link");
  root.className="lm-page ho-page";
  style.rel="stylesheet";
  style.href=new URL("./style.css",import.meta.url).href;
  document.head.append(style);
  container.append(root);
  const t=key=>text[key]?.[sdk.locale==="en"?1:0]??key;
  const badge=(ready,label)=>`<span class="lm-badge ${ready?"is-ok":""}">${escape(label)}</span>`;
  let settings,result,busy=true,error="",notice="";
  function field(name,title,value="",attrs=""){
    return `<label class="lm-field"><span class="lm-label">${escape(t(title))}</span>
      <input class="lm-input" name="${name}" value="${escape(value)}" ${attrs}></label>`;
  }
  function render(){
    if(sdk.signal.aborted)return;
    const names=["local","ssh"], choices=(name,values)=>`<label class="lm-field"><span class="lm-label">${escape(t(name))}</span>
      <select class="lm-select" name="${name}">${values.map(value=>option(value,t(value),settings[name])).join("")}</select></label>`;
    const info=result?.commands;
    root.innerHTML=`<header class="lm-page-head"><h1 class="lm-title">${escape(t("title"))}</h1></header>
      ${error?`<p class="lm-banner is-error" role="alert">${escape(text[error]?t(error):t("failure"))}</p>`:""}
      ${notice?`<p class="lm-banner is-ok" role="status">${escape(t(notice))}</p>`:""}
      ${!settings?`<p class="lm-help" role="status">${escape(t(busy?"loading":"failure"))}</p>`:`
      <form>
        <section class="lm-card"><h2>${escape(t("connection"))}</h2>
          <div class="ho-fields">${choices("fileMode",["local","agent","ssh"])}${choices("commandMode",names)}
            ${settings.fileMode==="ssh"||settings.commandMode==="ssh"?field("sshTarget","sshTarget",settings.sshTarget,'placeholder="user@host"'):""}
            ${field("docker_bin","docker",settings.docker_bin,'placeholder="/usr/bin/docker"')}
            ${settings.fileMode==="agent"?field("agent_url","agentUrl",settings.agent_url,'type="url"')+
              field("agent_token","token",settings.agent_token,`type="password" autocomplete="new-password" placeholder="${escape(t(settings.hasAgentToken?"tokenSet":"token"))}"`):""}
          </div>
          ${settings.fileMode==="agent"?`<p class="lm-help">${escape(t("shared"))}</p>`:""}
          ${result?`<div class="ho-status">${badge(info?.ready,t("commandStatus")+" · "+t(info?.ready?"ready":"inaccessible"))}
            ${badge(result.files.available,t("fileStatus")+" · "+t(result.files.available?"ready":"inaccessible"))}
            ${[info?.hostname,info?.system,info?.docker].filter(Boolean).map(value=>`<code>${escape(value)}</code>`).join("")}</div>`:""}
        </section>
        <section class="lm-card"><header class="ho-heading"><h2>${escape(t("folders"))}</h2>
          <button class="lm-btn lm-btn-sm" type="button" data-add ${busy||settings.directories.length>=16?"disabled":""}>${escape(t("add"))}</button></header>
          ${settings.fileMode==="agent"?`<p class="lm-help">${escape(t("mountHelp"))}</p>`:""}
          ${settings.directories.length?settings.directories.map((item,index)=>{
            const state=result?.files.directories.find(row=>row.path===item.path);
            return `<div class="ho-dir" data-index="${index}">${field("label","label",item.label,'maxlength="80"')}
              ${field("path","path",item.path,'required maxlength="4096"')}
              <button class="lm-btn lm-btn-sm" type="button" data-remove ${busy?"disabled":""}>${escape(t("remove"))}</button>
              <div class="ho-dir-status">${badge(state?.ready,t(state?state.ready?"ready":"inaccessible":"unknown"))}
                ${state?.reason?`<span class="lm-help">${escape(t(state.reason))}</span>`:""}</div></div>`;
          }).join(""):`<p class="lm-help">${escape(t("none"))}</p>`}
        </section>
        <section class="lm-card"><h2>${escape(t("controls"))}</h2>
          <label class="lm-field"><span class="lm-label">${escape(t("services"))}</span>
          <textarea name="services" class="lm-input" rows="2">${escape(settings.services)}</textarea></label>
          <p class="lm-help">${escape(t("serviceHelp"))}</p></section>
        <div class="lm-actions ho-save"><button class="lm-btn" type="button" data-test ${busy?"disabled":""}>${escape(t("test"))}</button>
          <button class="lm-btn lm-btn-primary" type="submit" ${busy?"disabled":""}>${escape(t("save"))}</button>
          ${busy?`<span role="status" class="lm-help">${escape(t("loading"))}</span>`:""}</div>
      </form>`}`;
  }
  const materialize=({services,...value})=>({...value,services:services.join("\n"),agent_token:""});
  async function check(save){
    const {hasAgentToken,agent_token,services,...fields}=settings;
    const payload={...fields,services:services.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),
      ...(agent_token||!fields.agent_url?{agent_token}:{} )};
    busy=true;error="";notice="";render();
    try {
      if(save) {
        settings=materialize(await sdk.apiFetch("settings",{ method:"PUT",body:payload }));
        notice="saved";
        result=await sdk.apiFetch("status",{method:"GET"});
      } else result=await sdk.apiFetch("test",{method:"POST",body:payload});
    }catch(problem){error=problem.message;}
    finally{busy=false;render();}
  }
  root.oninput=event=>{
    const input=event.target, row=input.closest("[data-index]");
    if(row)settings.directories[Number(row.dataset.index)][input.name]=input.value;
    else if(input.name)settings[input.name]=input.value;
  };
  root.onchange=event=>{
    const name=event.target.name;
    if(name==="fileMode"||name==="commandMode"){ settings[name]=event.target.value;result=undefined;render(); }
  };
  root.onclick=event=>{
    const button=event.target.closest("button");
    if(!button||busy)return;
    if(button.hasAttribute("data-add")){
      settings.directories.push({path:"",label:""});render();root.querySelector(".ho-dir:last-child input[name=path]")?.focus();
    }
    if(button.hasAttribute("data-remove")){
      settings.directories.splice(Number(button.closest("[data-index]").dataset.index),1);render();
    }
    if(button.hasAttribute("data-test")&&root.querySelector("form").reportValidity())void check(false);
  };
  root.onsubmit=event=>{event.preventDefault();if(!busy)void check(true);};
  const stop=sdk.onLocaleChange(render);
  render();
  void Promise.all([sdk.apiFetch("settings",{method:"GET"}),sdk.apiFetch("status",{method:"GET"})])
    .then(([saved,status])=>{settings=materialize(saved);result=status;}).catch(()=>{error="failure";})
    .finally(()=>{busy=false;render();});
  return()=>{stop();style.remove();root.remove();};
}
