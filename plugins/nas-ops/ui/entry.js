const copy = {
  title: ["NAS 运维工具", "NAS operations"], roots: ["开放目录", "File roots"], ssh: ["宿主机 SSH", "Host SSH"],
  available: ["已连通", "Connected"], unavailable: ["未就绪", "Unavailable"], refresh: ["刷新状态", "Refresh status"],
  loading: ["正在检查…", "Checking…"], failure: ["读取状态失败", "Status check failed"],
  use: ["通过 Loom Bot 使用", "Use with Loom Bot"],
  paths: ["查看目录、搜索、移动或整理硬链接。删除和覆盖移动须确认。", "Browse, search, move or hard-link files. Deletion and moves that overwrite a target require confirmation."],
  configure: ["配置连接", "Connection settings"], config: ["默认复用 Docker 管理的 Agent 配置。也可在插件配置中单独指定 Agent 和 SSH 别名。", "Uses Docker Manager’s Agent configuration by default. The plugin can also use its own Agent and SSH alias."],
  recipes: ["宿主机运维任务", "Host maintenance tasks"],
  recipeHelp: ["使用 sync 刷新磁盘写入，或使用 run <名称> 执行管理员预置任务。", "Use sync to flush disk writes or run <name> to execute an administrator-configured task."],
  read: ["只读", "Read"], write: ["写入", "Write"], confirm: ["需确认", "Confirmation"],
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, item => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[item]);

export function mount(container, sdk) {
  const root = document.createElement("section"), style = document.createElement("link");
  root.className = "lm-page no-page";
  style.rel = "stylesheet";
  style.href = new URL("./style.css", import.meta.url).href;
  document.head.append(style);
  container.append(root);
  const t = key => copy[key][sdk.locale === "en" ? 1 : 0];
  const status = ready => '<span class="lm-badge ' + (ready ? "is-ok" : "is-warn") + '">' +
    escape(t(ready ? "available" : "unavailable")) + "</span>";
  let data, busy = true, error = false;
  function render() {
    root.innerHTML = `<header class="lm-page-head"><h1 class="lm-title">${escape(t("title"))}</h1>
      <button type="button" class="lm-btn lm-btn-sm" data-refresh ${busy?"disabled":""}>${escape(t("refresh"))}</button></header>
      ${busy && !data ? `<p role="status" class="lm-help">${escape(t("loading"))}</p>` : ""}
      ${error ? `<p role="alert" class="lm-banner is-error">${escape(t("failure"))}</p>` : ""}
      <div class="no-grid">
        <section class="lm-card"><h2>${escape(t("roots"))}</h2>${status(data?.agent?.files)}
          ${data?.agent?.version ? `<span class="lm-help"> Agent ${escape(data.agent.version)}</span>` : ""}
          <ul class="no-roots">${(data?.agent?.roots??[]).map(path=>`<li><code>${escape(path)}</code></li>`).join("")}</ul>
        </section>
        <section class="lm-card"><h2>${escape(t("ssh"))}</h2>${status(data?.ssh?.ready)}
          <div class="no-host"><code>${escape(data?.ssh?.alias??"nas-tsumi")}</code>
          ${data?.ssh?.hostname? `<span class="lm-help">${escape(data.ssh.hostname)}</span>`:""}</div>
        </section>
      </div>
      <section class="lm-card"><h2>${escape(t("use"))}</h2><p class="lm-help">${escape(t("paths"))}</p>
        <div class="no-tools"><code>nas-ops.list_dir</code><code>nas-ops.search_files</code><code>nas-ops.host_read</code></div>
        <h3>${escape(t("recipes"))}</h3><p class="lm-help">${escape(t("recipeHelp"))}</p>
        ${(data?.recipes??[]).map(item=>`<div class="lm-row"><code>run ${escape(item.name)}</code><span class="lm-badge">${escape(t(item.risk))}</span></div>`).join("")}
      </section>
      <section class="lm-card"><h2>${escape(t("configure"))}</h2><p class="lm-help">${escape(t("config"))}</p>
        <button type="button" class="lm-btn lm-btn-sm" data-settings>${escape(t("configure"))}</button></section>`;
  }
  async function refresh() {
    busy = true; error = false; render();
    try { data = await sdk.apiFetch("status", { method: "GET" }); }
    catch { error = true; }
    finally { busy = false; if (!sdk.signal.aborted) render(); }
  }
  root.onclick = event => {
    if (event.target.closest("[data-refresh]")) void refresh();
    if (event.target.closest("[data-settings]")) sdk.navigate("/plugins");
  };
  const stop = sdk.onLocaleChange(render);
  void refresh();
  return () => { stop(); style.remove(); root.remove(); };
}
