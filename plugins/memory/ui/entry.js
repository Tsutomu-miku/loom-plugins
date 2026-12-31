import {patch} from "./generated-patch.js";
import { usePluginStyles, keepTabPanel } from "./generated-styles.js";
import { createWikiView, memoryTabs } from "./wiki-view.js";

const translations = {
  title: ["长期记忆", "Memory"], about: ["在这里管理 Loom 插件共享的记忆。", "Manage memory shared across Loom plugins."],
  ...memoryTabs, daily: ["情景日志", "Daily notes"], search: ["检索测试", "Search"],
  core: ["核心", "Core"], layer: ["记忆层级", "Memory layer"], category: ["分类", "Category"],
  allLayers: ["所有层级", "All layers"], includeArchived: ["包含归档页", "Include archived pages"],
  external: ["外部上下文", "External context"], emptySources: ["暂无外部归档", "No external archives"],
  purge: ["清空此来源", "Clear this source"], purgeConfirm: ["清空此来源的全部归档？", "Clear all archived items from this source?"],
  cleared: ["来源已清空", "Source cleared"], sourceItems: ["条", "items"], recentWrite: ["最近写入", "Last saved"],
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
  usePluginStyles(container, sdk, "memory", import.meta.url);
  const params=new URLSearchParams(location.search); const requested=params.has("q")?"search":params.get("tab");
  const tabs = ["wiki", "daily", "external", "search", "history", "organize"];
  let tab = tabs.includes(requested) ? requested : "wiki", daily = [], results = [], searched = false, status = "", verify = null;
  let sources = [], sourceId = "", archived = [], term = "";
  let search = { q: params.get("q")?.slice(0,128)??"", source: "", tags: "", layer: "", category: "" }, timer, revision = 0;
  const t = key => translations[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const call = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const wiki = createWikiView(sdk, call, render, selectTab);
  const button = (label, attributes, variant = "") => '<button type="button" class="lm-btn ' + variant + '" ' + attributes + '>' + esc(t(label)) + '</button>';
  function notice(message) { status = message; render(); }
  function error(reason) { if (!sdk.signal.aborted) notice(reason.message); }

  function items(rows, empty, remove = false) {
    if (!rows.length) return '<p class="lm-empty">' + esc(t(empty)) + '</p>';
    return rows.map(item =>
      '<article class="lm-row"><div class="lm-row-main">' +
      (tab === "search" && item.path && (item.layer === "wiki" || item.layer === "core") ? '<button class="lm-wiki-link" type="button" data-open="' +
        esc(item.path) + '">' + esc(item.title) + '</button>' : '<strong>' + esc(item.title) + '</strong>') +
      '<div class="lm-actions lm-memory-tags">' +
      [item.layer ? t(item.layer) : null, item.category, item.date, item.source, ...item.tags, item.score !== undefined ? t("rank") + " " + item.score.toFixed(2) : null]
        .filter(Boolean).map(label => '<span class="lm-badge">' + esc(label) + '</span>').join("") +
      '</div><div class="lm-memory-text">' + esc(tab === "search" ? item.snippet ?? item.content : item.content) + '</div></div>' +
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
    if (Object.hasOwn(memoryTabs, tab)) return wiki.render(tab);
    if (tab === "external") {
      if (!sources.length) return '<p class="lm-empty">' + esc(t("emptySources")) + '</p>';
      const current = sources.find(source => source.sourceId === sourceId);
      return '<form class="lm-card lm-actions lm-memory-search" data-external-search><label class="lm-field">' + esc(t("source")) +
        '<select name="source" class="lm-select">' + sources.map(({ sourceId: id, count }) => '<option value="' + esc(id) + '"' +
          (id === sourceId ? " selected" : "") + '>' + esc(id + " · " + count + " " + t("sourceItems")) + '</option>').join("") +
        '</select></label><label class="lm-field">' + esc(t("query")) + '<input name="q" class="lm-input" value="' + esc(term) + '"></label>' +
        '<button class="lm-btn lm-btn-primary">' + esc(t("search")) + '</button>' +
        button("purge", "data-purge", "lm-btn-danger") +
        (current?.lastWrittenAt ? '<small class="lm-help">' + esc(t("recentWrite") + " " + new Date(current.lastWrittenAt).toLocaleString(sdk.locale)) + '</small>' : "") +
        '</form><section class="lm-card lm-list">' + items(archived, "none", true) + '</section>';
    }
    if (tab === "daily") return quickNote() + '<section class="lm-card lm-list">' + items(daily, "empty", true) + '</section>';
    if (tab === "search") return '<form class="lm-card lm-actions lm-memory-search" data-search>' +
      ["q", "source", "tags", "category"].map(key => '<input class="lm-input" name="' + key + '" aria-label="' + esc(t(key === "q" ? "query" : key)) +
        '" placeholder="' + esc(t(key === "q" ? "query" : key)) + '" value="' + esc(search[key]) + '">').join("") +
      '<select class="lm-select" name="layer" aria-label="' + esc(t("layer")) + '">' +
      ["", "core", "wiki", "daily", "external"].map(key => '<option value="' + key + '"' + (search.layer === key ? " selected" : "") +
        '>' + esc(t(key || "allLayers")) + '</option>').join("") + '</select>' +
      '<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="includeArchived" value="true"' +
      (search.includeArchived ? " checked" : "") + '>' + esc(t("includeArchived")) + '</label>' +
      '<button class="lm-btn lm-btn-primary">' + esc(t("search")) + '</button></form><section class="lm-card lm-list" data-results>' +
      items(results, searched ? "none" : "type") + '</section>';
  }
  async function refresh() {
    if (tab === "daily") daily = (await call("daily")).items;
    if (Object.hasOwn(memoryTabs, tab)) await wiki.refresh(tab);
    if (tab === "external") {
      const id = ++revision;
      const response = await call("sources");
      if (tab !== "external" || id !== revision) return;
      sources = response.sources;
      if (!sources.some(row => row.sourceId === sourceId)) sourceId = sources[0]?.sourceId ?? "";
      const next = sourceId ? await call(term ? "search?" + new URLSearchParams({ q: term, source: sourceId })
        : "sources/" + encodeURIComponent(sourceId)) : { items: [] };
      if (id !== revision || tab !== "external") return;
      archived = next.items;
    }
    render();
  }
  async function selectTab(next) {
    if (tab === "wiki" && next !== tab && !await wiki.canLeave()) return;
    if (tab === "wiki" && next !== tab) wiki.discard();
    clearTimeout(timer);
    revision++;
    tab = next;
    status = "";
    wiki.resetStatus();
    render();
    refresh().catch(error);
  }
  async function performSearch() {
    const id = ++revision;
    const q = search.q.trim();
    const data = q ? await call("search?" + new URLSearchParams(search)) : { items: [] };
    if (id !== revision || sdk.signal.aborted) return;
    searched = Boolean(q);
    results = data.items;
    const target = container.querySelector("[data-results]");
    if (target) { patch(target,items(results, searched ? "none" : "type")); wiki.bind(target); }
  }
  let renderedTab;
  function render() {
    if (sdk.signal.aborted) return;
    const enter = renderedTab !== undefined && renderedTab !== tab;
    const previousView = container.querySelector(".lm-memory-panel");
    renderedTab = tab;
    patch(container, '<section class="lm-page lm-memory-page"><header class="lm-page-head"><div><h1 class="lm-title">' + esc(t("title")) +
      '</h1><p class="lm-subtitle">' + esc(t("about")) + '</p></div></header><nav class="lm-tabs" aria-label="' + esc(t("title")) + '">' +
      tabs.map(key => '<button type="button" class="lm-tab" data-tab="' + key +
        '" aria-pressed="' + String(key === tab) + '">' + esc(t(key)) + '</button>').join("") +
      '</nav><div class="lm-banner ' + (["saved", "removed", "duplicate", "cleared"].includes(status) ? "is-ok" : "is-error") + '" role="status"' + (status ? "" : " hidden") + '>' + esc(t(status)) + '</div>' +
      '<div class="lm-memory-panel">' + panel() + '</div>' +
      '<dialog class="lm-dialog"><form method="dialog"><div class="lm-dialog-head"><h2>' + esc(t("remove")) +
      '</h2></div><div class="lm-dialog-body" data-confirm-copy>' + esc(t("confirm")) + '</div><div class="lm-dialog-foot">' +
      '<button autofocus value="cancel" class="lm-btn">' + (sdk.locale === "en" ? "Cancel" : "取消") + '</button>' +
      '<button value="confirm" class="lm-btn lm-btn-destructive">' + esc(t("remove")) + '</button></div></form></dialog></section>');
    keepTabPanel(previousView, container.querySelector(".lm-memory-panel"), enter);
    wiki.bind(container);
    for (const option of container.querySelectorAll("[data-tab]")) option.onclick = () => selectTab(option.dataset.tab);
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
    const external = container.querySelector("[data-external-search]");
    if (external) {
      external.q.oninput = () => { term = external.q.value; };
      external.source.onchange = () => { sourceId = external.source.value; refresh().catch(error); };
      external.onsubmit = event => { event.preventDefault(); refresh().catch(error); };
      external.querySelector("[data-purge]").onclick = () => confirmRemoval("sources/" + encodeURIComponent(sourceId), "purgeConfirm");
    }
    function confirmRemoval(path, label, title) {
      verify = path;
      dialog.querySelector("[data-confirm-copy]").textContent = t(label)+" · "+(title||decodeURIComponent(path.split("/").at(-1)));
      dialog.returnValue = "";
      dialog.showModal();
    }
    for (const button of container.querySelectorAll("[data-remove]")) button.onclick = () => {
      confirmRemoval("entries/" + encodeURIComponent(button.dataset.remove), "confirm",button.closest("article")?.querySelector("strong")?.textContent);
    };
    dialog.onclose = () => {
      if (verify && dialog.returnValue === "confirm") {
        const path = verify;
        call(path, "DELETE").then(async () => { status = path.startsWith("sources/") ? "cleared" : "removed"; await refresh(); }).catch(error);
      }
      verify = null;
    };
  }
  const off = sdk.onLocaleChange(render);
  render();
  if(tab==="search"&&search.q)performSearch().catch(error);else refresh().catch(error);
  return () => { off(); clearTimeout(timer); container.replaceChildren(); };
}
