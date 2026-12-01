const translations = {
  title: ["长期记忆", "Memory"], about: ["在这里管理 Loom 插件共享的记忆。", "Manage memory shared across Loom plugins."],
  core: ["核心记忆", "Core memory"], daily: ["情景日志", "Daily notes"], search: ["检索测试", "Search"],
  user: ["画像与偏好", "Profile and preferences"], memory: ["长期事实与约定", "Facts and agreements"],
  save: ["保存", "Save"], add: ["快速记录", "Quick note"], placeholder: ["写下值得留存的信息", "Write something you want to keep"],
  source: ["来源", "Source"], tags: ["标签（逗号分隔）", "Tags (comma-separated)"], query: ["关键词", "Keywords"],
  target: ["保存到", "Save to"], remove: ["删除", "Delete"], removed: ["条目已删除", "Entry deleted"],
  confirm: ["删除这条记忆？", "Delete this memory?"], saved: ["已保存", "Saved"], duplicate: ["已有相同记录", "Already saved"],
  none: ["没有匹配条目", "No matching entries"], empty: ["暂无情景日志", "No daily notes yet"],
  type: ["输入关键词开始检索", "Enter keywords to search"], rank: ["相关度", "Relevance"],
};
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

export function mount(container, sdk) {
  const style = document.createElement("link");
  style.rel = "stylesheet"; style.href = new URL("./style.css", import.meta.url).href; document.head.append(style);
  let tab = "core", core, daily = [], results = [], searched = false, status = "", verify = null;
  let search = { q: "", source: "", tags: "" }, timer, revision = 0;
  const t = key => translations[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const call = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const button = (label, attributes, variant = "") => '<button type="button" class="lm-btn ' + variant + '" ' + attributes + '>' + esc(t(label)) + '</button>';
  function notice(message) { status = message; render(); }
  function error(reason) { if (!sdk.signal.aborted) notice(reason.message); }

  function items(rows, empty, remove = false) {
    if (!rows.length) return '<p class="lm-empty">' + esc(t(empty)) + '</p>';
    return rows.map(item =>
      '<article class="lm-row"><div class="lm-row-main"><strong>' + esc(item.title) + '</strong><div class="lm-actions lm-memory-tags">' +
      [item.date, item.source, ...item.tags, item.score !== undefined ? t("rank") + " " + item.score.toFixed(2) : null]
        .filter(Boolean).map(label => '<span class="lm-badge">' + esc(label) + '</span>').join("") +
      '</div><div class="lm-memory-text">' + esc(item.content) + '</div></div>' +
      (remove ? button("remove", 'data-remove="' + esc(item.id) + '"', "lm-btn-sm") : "") + '</article>').join("");
  }
  function quickNote() {
    return '<form class="lm-card" data-add><div class="lm-card-head"><h2>' + esc(t("add")) + '</h2></div>' +
      '<textarea name="content" class="lm-textarea" rows="2" maxlength="4000" required aria-label="' + esc(t("placeholder")) +
      '" placeholder="' + esc(t("placeholder")) + '"></textarea>' +
      '<div class="lm-actions lm-memory-actions"><label class="lm-actions">' + esc(t("target")) +
      '<select class="lm-select" name="target">' + [tab === "daily" ? "daily" : "memory", ...(tab === "daily" ? ["memory", "user"] : ["user", "daily"])]
        .map(key => '<option value="' + key + '">' + esc(t(key)) + '</option>').join("") +
      '</select></label><input class="lm-input" name="tags" placeholder="' + esc(t("tags")) + '" aria-label="' + esc(t("tags")) +
      '"><button class="lm-btn lm-btn-primary">' + esc(t("add")) + '</button></div></form>';
  }
  function panel() {
    if (tab === "daily") return quickNote() + '<section class="lm-card lm-list">' + items(daily, "empty", true) + '</section>';
    if (tab === "search") return '<form class="lm-card lm-actions lm-memory-search" data-search>' +
      ["q", "source", "tags"].map(key => '<input class="lm-input" name="' + key + '" aria-label="' + esc(t(key === "q" ? "query" : key)) +
        '" placeholder="' + esc(t(key === "q" ? "query" : key)) + '" value="' + esc(search[key]) + '">').join("") +
      '<button class="lm-btn lm-btn-primary">' + esc(t("search")) + '</button></form><section class="lm-card lm-list" data-results>' +
      items(results, searched ? "none" : "type") + '</section>';
    return '<div class="lm-grid-2 lm-memory-core">' + ["user", "memory"].map(target =>
      '<form class="lm-card" data-document="' + target + '"><div class="lm-card-head"><h2>' +
      (target === "user" ? "USER.md" : "MEMORY.md") + ' · ' + esc(t(target)) + '</h2><small data-count>' +
      (core?.[target]?.length ?? 0) + '</small></div><textarea class="lm-textarea" aria-label="' + esc(t(target)) +
      '" name="content" rows="11"' + (core ? "" : " disabled") + '>' +
      esc(core?.[target]) + '</textarea><div class="lm-actions lm-memory-actions"><button class="lm-btn lm-btn-primary"' +
      (core ? "" : " disabled") + '>' + esc(t("save")) + '</button></div></form>').join("") + quickNote() + "</div>";
  }
  async function refresh() {
    if (tab === "daily") daily = (await call("daily")).items;
    if (tab === "core") core = await call("core");
    render();
  }
  async function performSearch() {
    const id = ++revision;
    const q = search.q.trim();
    const data = q ? await call("search?" + new URLSearchParams(search)) : { items: [] };
    if (id !== revision || sdk.signal.aborted) return;
    searched = Boolean(q);
    results = data.items;
    const target = container.querySelector("[data-results]");
    if (target) target.innerHTML = items(results, searched ? "none" : "type");
  }
  function render() {
    if (sdk.signal.aborted) return;
    container.innerHTML = '<section class="lm-page lm-memory-page"><header class="lm-page-head"><div><h1 class="lm-title">' + esc(t("title")) +
      '</h1><p class="lm-subtitle">' + esc(t("about")) + '</p></div></header><nav class="lm-tabs" aria-label="' + esc(t("title")) + '">' +
      ["core", "daily", "search"].map(key => '<button type="button" class="lm-tab" data-tab="' + key +
        '" aria-pressed="' + String(key === tab) + '">' + esc(t(key)) + '</button>').join("") +
      '</nav><div class="lm-banner ' + (["saved", "removed", "duplicate"].includes(status) ? "is-ok" : "is-error") + '" role="status"' + (status ? "" : " hidden") + '>' + esc(t(status)) + '</div>' + panel() +
      '<dialog class="lm-dialog"><form method="dialog"><div class="lm-dialog-head"><h2>' + esc(t("remove")) +
      '</h2></div><div class="lm-dialog-body">' + esc(t("confirm")) + '</div><div class="lm-dialog-foot">' +
      '<button value="cancel" class="lm-btn">' + (sdk.locale === "en" ? "Cancel" : "取消") + '</button>' +
      '<button value="confirm" class="lm-btn lm-btn-danger">' + esc(t("remove")) + '</button></div></form></dialog></section>';
    for (const option of container.querySelectorAll("[data-tab]")) option.onclick = () => { tab = option.dataset.tab; status = ""; refresh().catch(error); };
    for (const form of container.querySelectorAll("[data-document]")) {
      form.content.oninput = () => { core[form.dataset.document] = form.content.value; form.querySelector("[data-count]").textContent = form.content.value.length; };
      form.onsubmit = event => {
        event.preventDefault();
        call("core", "PUT", { target: form.dataset.document, content: form.content.value }).then(data => {
          core[form.dataset.document] = data[form.dataset.document];
          notice("saved");
        }).catch(error);
      };
    }
    const form = container.querySelector("[data-add]");
    if (form) form.onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      data.tags = data.tags.split(",").map(tag => tag.trim()).filter(Boolean);
      data.source = "manual";
      call("entries", "POST", data).then(async reply => {
        status = reply.deduplicated ? "duplicate" : "saved";
        await refresh();
      }).catch(error);
    };
    const searchForm = container.querySelector("[data-search]");
    if (searchForm) {
      searchForm.oninput = () => {
        search = Object.fromEntries(new FormData(searchForm));
        clearTimeout(timer);
        timer = setTimeout(() => performSearch().catch(error), 200);
      };
      searchForm.onsubmit = event => { event.preventDefault(); clearTimeout(timer); performSearch().catch(error); };
    }
    const dialog = container.querySelector("dialog");
    for (const button of container.querySelectorAll("[data-remove]")) button.onclick = () => {
      verify = button.dataset.remove;
      dialog.returnValue = "";
      dialog.showModal();
    };
    dialog.onclose = () => {
      if (verify && dialog.returnValue === "confirm") {
        call("entries/" + encodeURIComponent(verify), "DELETE").then(async () => { status = "removed"; await refresh(); }).catch(error);
      }
      verify = null;
    };
  }
  const off = sdk.onLocaleChange(render);
  render();
  refresh().catch(error);
  return () => { off(); clearTimeout(timer); style.remove(); container.replaceChildren(); };
}
