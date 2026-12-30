import {confirmDestructive} from "./generated-styles.js";
const labels = {
  wiki: ["个人 Wiki", "Personal Wiki"], history: ["变更历史", "Change history"], organize: ["整理 Wiki", "Organize Wiki"],
  core: ["核心档案", "Core pages"], newPage: ["新建 Wiki 页", "New Wiki page"], tag: ["标签", "Tag"],
  allTags: ["所有标签", "All tags"], archive: ["归档", "Archive"], archived: ["已归档", "Archived"],
  archivePage: ["归档此页", "Archive page"], restore: ["恢复页面", "Restore page"],
  preview: ["预览", "Preview"], edit: ["编辑", "Edit"], save: ["保存", "Save"], cancel: ["取消", "Cancel"],
  title: ["标题", "Title"], category: ["分类", "Category"], slug: ["页面标识", "Page slug"],
  summary: ["摘要", "Summary"], markdown: ["Markdown 正文", "Markdown body"], tags: ["标签（逗号分隔）", "Tags (comma-separated)"],
  backlinks: ["反向链接", "Backlinks"], loading: ["正在加载 Wiki…", "Loading Wiki…"], noPages: ["没有匹配的页面", "No matching pages"],
  choose: ["从目录选择页面，或新建 Wiki 页。", "Choose a page from the directory or create one."],
  noHistory: ["暂无变更记录", "No changes yet"], allPages: ["所有页面", "All pages"], more: ["加载更早的记录", "Load earlier changes"],
  diff: ["查看差异", "View diff"], rollback: ["回滚", "Roll back"],
  rollbackConfirm: ["恢复到这一变更前的内容？回滚也会写入历史。", "Restore the content from before this change? The rollback will be recorded."],
  confirmArchive: ["将此页移入归档？仍可从归档中恢复。", "Archive this page? You can restore it later."],
  discard: ["放弃当前未保存的编辑？", "Discard the unsaved edits?"],
  saved: ["已保存", "Saved"], rolledBack: ["已回滚", "Rolled back"], restored: ["页面已恢复", "Page restored"],
  write: ["保存", "Saved"], append: ["追加", "Appended"], forget: ["删除条目", "Removed entry"], move: ["移动", "Moved"],
  merge: ["合并", "Merged"], purge: ["清除来源", "Purged source"],
  engine: ["引擎", "Engine"], automatic: ["自动选择就绪引擎", "First ready engine"], model: ["模型（可选）", "Model (optional)"],
  now: ["立即整理", "Organize now"], dryRun: ["只读预演", "Preview changes"], runs: ["最近整理", "Recent organization runs"],
  preferences: ["整理偏好", "Organization preferences"], schedule: ["每日整理", "Daily organization"],
  enable: ["启用定时整理", "Enable scheduled organization"], time: ["时间", "Time"], timezone: ["时区", "Time zone"],
  scheduling: ["正在整理 Wiki…", "Organizing Wiki…"], noRuns: ["暂无整理记录", "No organization runs yet"],
  succeeded: ["已完成", "Completed"], failed: ["失败", "Failed"], skipped: ["已跳过", "Skipped"],
  engine_unavailable: ["暂无支持工具调用的就绪引擎", "No ready engine supports tools"],
  no_new_material: ["没有新增素材", "No new material"], organize_busy: ["已有整理任务在运行", "Organization is already running"],
  engine_failed: ["整理引擎执行失败", "Organization engine failed"], organize_interrupted: ["整理已中断", "Organization interrupted"],
  savedSchedule: ["定时设置已保存", "Schedule saved"], scheduleUnavailable: ["可手动整理 Wiki。", "Manual organization is available."],
  previewReady: ["预演完成，建议见下方。", "Preview complete. See the proposals below."],
  organizationDone: ["整理已完成。", "Organization complete."],
  noEngines: ["配置支持工具调用的引擎后即可整理。", "Set up a tool-enabled engine to organize the Wiki."],
  noMaterial: ["工作区保留核心记忆、Wiki 页和近期素材，预演仅展示建议。", "The workspace contains core notes, Wiki pages, and recent material. Preview shows proposed changes."],
  memory_revision_conflict: ["页面已更新，请重新打开后再编辑或回滚。", "The page changed. Reopen it before editing or rolling back."],
  memory_page_exists: ["此路径已有页面。", "A page already exists at this path."],
  invalid_memory_frontmatter: ["请检查 Markdown 中的 YAML 元数据格式。", "Check the YAML frontmatter in the Markdown."],
};

export const memoryTabs = { wiki: labels.wiki, history: labels.history, organize: labels.organize };
const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const docPath = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const titleText = page => page.title || page.path;
const link = (path, text) => '<button type="button" class="lm-wiki-link" data-open="' + html(path) + '">' + html(text) + '</button>';
const diff = value => value.split("\n").map(line => {
  const tone = line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" : "position";
  return '<span class="lm-wiki-diff-' + tone + '">' + html(line) + '</span>';
}).join("\n");

function inline(raw) {
  return html(raw).replace(/\[\[([a-z0-9_-]+\/[a-z0-9_-]+)\]\]/g, (_, path) => link("wiki/" + path + ".md", path))
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function markdown(raw) {
  const content = raw.replace(/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/, "")
    .replace(/^<!-- loom-memory [^\n]+ -->\n?/gm, "");
  const sections = content.split(/^\x60\x60\x60[^\n]*$/m);
  return sections.map((part, index) => index % 2 ? "<pre>" + html(part.trim()) + "</pre>" : part.trim().split(/\n\s*\n/).filter(Boolean).map(block => {
    if (/^[-*] /m.test(block) && block.split("\n").every(line => /^[-*] /.test(line)))
      return "<ul>" + block.split("\n").map(line => "<li>" + inline(line.slice(2)) + "</li>").join("") + "</ul>";
    return block.split("\n").map(line => {
      const heading = /^(#{1,4}) (.*)$/.exec(line);
      if (heading) {
        const level = heading[1].length + 1;
        return "<h" + level + ">" + inline(heading[2]) + "</h" + level + ">";
      }
      return line.startsWith("> ") ? "<blockquote>" + inline(line.slice(2)) + "</blockquote>" : "<p>" + inline(line) + "</p>";
    }).join("");
  }).join("")).join("");
}

export function createWikiView(sdk, api, rerender, showTab) {
  const t = key => labels[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const date = value => value ? new Date(value).toLocaleString(sdk.locale) : "";
  const button = (key, attrs, variant = "") => `<button type="button" class="lm-btn ${variant}" ${attrs}>${html(t(key))}</button>`;
  const banner = (text, failed) => text ? `<div class="lm-banner ${failed ? "is-error" : "is-ok"}" role="status">${html(t(text))}</div>` : "";
  let pages, active, selected = "USER.md", tag = "", draft, dirty = false, message = "", failed = false, loading = false, request = 0;
  let historyPage, historyPath = "", organization, runStatus, running = false;

  async function select(path) {
    const version = ++request;
    loading = true;
    try {
      selected = path;
      const page = await api("page?" + new URLSearchParams({ path }));
      if (version === request) active = page;
    } finally { if (version === request) loading = false; }
  }
  async function refresh(tab) {
    if (tab === "wiki") {
      const reply = await api("pages?includeArchived=true");
      pages = reply.pages;
      if (!draft && pages.length) await select(pages.some(page => page.path === selected) ? selected : pages[0].path);
    }
    if (tab === "history") await loadHistory();
    if (tab === "organize") organization = await api("organize");
  }
  async function loadHistory(before) {
    const params = new URLSearchParams();
    if (historyPath) params.set("path", historyPath);
    if (before) params.set("before", before);
    const data = await api("revisions?" + params);
    historyPage = before ? { entries: [...historyPage.entries, ...data.entries], nextBefore: data.nextBefore } : data;
  }
  function pageButtons(rows) {
    return rows.map(page => `<button type="button" data-open="${html(page.path)}" class="lm-wiki-page"
      aria-current="${selected === page.path && !draft?.creating ? "page" : "false"}">${html(titleText(page))}</button>`).join("");
  }
  let renderedPage;
  function wiki() {
    const items = pages ?? [];
    const categories = new Map();
    for (const page of items.filter(item => item.layer === "wiki" && !item.archived && (!tag || item.tags.includes(tag)))) {
      categories.set(page.category, [...(categories.get(page.category) ?? []), page]);
    }
    const tags = [...new Set(items.filter(page => !page.archived).flatMap(page => page.tags))].sort();
    const archive = items.filter(page => page.archived && (!tag || page.tags.includes(tag)));
    const directory = `<aside class="lm-card lm-wiki-directory" aria-label="${html(t("wiki"))}">
      <div class="lm-card-head"><h2>${html(t("wiki"))}</h2>${button("newPage", "data-new", "lm-btn-sm")}</div>
      <label class="lm-field">${html(t("tag"))}<select class="lm-select" data-tag><option value="">${html(t("allTags"))}</option>
      ${tags.map(item => `<option ${item === tag ? "selected" : ""}>${html(item)}</option>`).join("")}</select></label>
      <div class="lm-wiki-group"><h3>${html(t("core"))}</h3>${pageButtons(items.filter(page => page.layer === "core"))}</div>
      ${[...categories].map(([category, rows]) => `<div class="lm-wiki-group"><h3>${html(category)}</h3>${pageButtons(rows)}</div>`).join("")}
      ${tag && !categories.size ? `<p class="lm-help">${html(t("noPages"))}</p>` : ""}
      ${archive.length ? `<details class="lm-wiki-group" ${active?.archived ? "open" : ""}><summary>${html(t("archive"))} · ${archive.length}</summary>${pageButtons(archive)}</details>` : ""}
      </aside>`;
    const detail = draft ? editor() : active && !loading ? preview(active) : `<p class="lm-empty">${html(t(pages && !loading ? "choose" : "loading"))}</p>`;
    const pageKey = draft ? "editor/" + (draft.path ?? "new") : active?.path;
    const enter = pageKey && renderedPage && renderedPage !== pageKey;
    renderedPage = pageKey;
    return `<div class="lm-wiki-layout">${directory}<section class="lm-card lm-wiki-detail${enter ? " lm-enter" : ""}">${banner(message, failed)}${detail}</section></div>`;
  }
  function preview(page) {
    return `<header class="lm-wiki-doc-head"><div><span class="lm-help">${html(page.path)}</span><h2>${html(titleText(page))}</h2></div>
      <div class="lm-actions">${page.archived ? button("restore", "data-restore") : button("edit", "data-edit", "lm-btn-primary")}
      ${!page.archived && page.layer === "wiki" ? button("archive", "data-archive") : ""}
      ${button("history", "data-page-history")}</div></header>
      <div class="lm-actions lm-wiki-tags">${[page.category, ...page.tags, page.archived ? t("archived") : ""].filter(Boolean).map(value =>
        `<span class="lm-badge">${html(value)}</span>`).join("")}</div>
      ${page.summary ? `<p class="lm-subtitle lm-wiki-summary">${html(page.summary)}</p>` : ""}
      <div class="lm-wiki-body" aria-label="${html(t("preview"))}">${markdown(page.content)}</div>
      ${page.backlinks.length ? `<footer class="lm-wiki-backlinks"><h3>${html(t("backlinks"))}</h3>${page.backlinks.map(item => link(item.path, titleText(item))).join(" ")}</footer>` : ""}`;
  }
  function field(key, value, attrs = "") {
    return `<label class="lm-field">${html(t(key))}<input class="lm-input" name="${key}" value="${html(value)}" ${attrs}></label>`;
  }
  const slugAttributes = 'required maxlength="64" pattern="[a-z0-9][a-z0-9_\\-]{0,63}"';
  function editor() {
    const { creating, layer, title, category, slug, tags, summary, content, path } = draft;
    return `<form data-page-form><div class="lm-wiki-doc-head"><div><span class="lm-help">${html(path)}</span>
      <h2>${html(t(creating ? "newPage" : "edit"))}</h2></div><div class="lm-actions">
      ${button("cancel", "data-cancel")}<button class="lm-btn lm-btn-primary">${html(t("save"))}</button></div></div>
      ${layer === "core" ? "" : `<div class="lm-wiki-fields">${creating ? field("category", category, slugAttributes) + field("slug", slug, slugAttributes) : ""}
      ${field("title", title, 'maxlength="120"')}${field("tags", tags, 'maxlength="640"')}${field("summary", summary, 'maxlength="360"')}</div>`}
      <label class="lm-field">${html(t("markdown"))}<textarea class="lm-textarea lm-wiki-source" name="content" rows="17" maxlength="512000">${html(content)}</textarea></label></form>`;
  }
  function history() {
    return `<section class="lm-card"><div class="lm-wiki-doc-head"><h2>${html(t("history"))}</h2>
      ${historyPath ? button("allPages", "data-all-revisions") : ""}</div>
      ${banner(message, failed)}${historyPath ? `<p class="lm-help">${html(historyPath)}</p>` : ""}
      ${historyPage?.entries.length ? historyPage.entries.map(row => `<article class="lm-wiki-revision">
        <div class="lm-wiki-doc-head"><div><strong>${html(row.path)}</strong><div class="lm-help">${html(t(row.action))} · ${html(date(row.createdAt))} · ${html(row.actor)}</div></div>
        ${row.restorable ? button("rollback", 'data-rollback="' + row.id + '"', "lm-btn-sm") : ""}</div>
        ${row.diff ? `<details><summary>${html(t("diff"))}</summary><pre>${diff(row.diff)}</pre></details>` : ""}</article>`).join("") :
      `<p class="lm-empty">${html(t("noHistory"))}</p>`}
      ${historyPage?.nextBefore ? button("more", "data-more-revisions") : ""}</section>`;
  }
  function organize() {
    const data = organization;
    if (!data) return `<p class="lm-empty">${html(t("loading"))}</p>`;
    const { schedule, engines, preferences } = data;
    const disabled = running || !engines.length;
    const rows = runStatus ? [runStatus, ...data.history.filter(row => row.startedAt !== runStatus.startedAt)] : data.history;
    return `<div class="lm-wiki-organize"><section class="lm-card"><div class="lm-wiki-doc-head"><h2>${html(t("organize"))}</h2>
      <div class="lm-actions">${button("dryRun", "data-organize-preview " + (disabled ? "disabled" : ""))}
      ${button("now", "data-organize-now " + (disabled ? "disabled" : ""), "lm-btn-primary")}</div></div>
      <p class="lm-subtitle">${html(t(disabled && !engines.length ? "noEngines" : running ? "scheduling" : "noMaterial"))}</p>
      ${banner(message, failed)}
      <form data-preferences><h3>${html(t("preferences"))}</h3><div class="lm-wiki-fields">
        <label class="lm-field">${html(t("engine"))}<select class="lm-select" name="engine">
        <option value="">${html(t("automatic"))}</option>${engines.map(engine =>
          `<option value="${html(engine.id)}" ${preferences.engine === engine.id ? "selected" : ""}>${html(engine.name ?? engine.id)}</option>`).join("")}
        </select></label>${field("model", preferences.model, preferences.engine ? 'maxlength="160"' : 'maxlength="160" disabled')}</div>
        <button class="lm-btn">${html(t("save"))}</button></form>
      ${schedule.available ? `<form data-schedule><h3>${html(t("schedule"))}</h3>
        <label class="lm-switch"><input name="enabled" type="checkbox" class="lm-toggle" role="switch" ${schedule.enabled ? "checked" : ""}>${html(t("enable"))}</label>
        <div class="lm-wiki-fields">${field("time", schedule.time, 'type="time" required')}${field("timezone", schedule.timezone, 'required maxlength="80"')}</div>
        <button class="lm-btn">${html(t("save"))}</button></form>` : ""}
      </section><section class="lm-card"><h2>${html(t("runs"))}</h2>
      ${rows.length ? rows.map(row => `<article class="lm-wiki-revision"><div class="lm-actions">
        <strong>${html(t(row.status))}</strong>${row.dryRun ? `<span class="lm-badge">${html(t("dryRun"))}</span>` : ""}
        <small class="lm-help">${html(date(row.finishedAt))}</small></div>
        ${row.reason || row.summary ? `<p>${html(row.reason ? t(row.reason) : row.summary)}</p>` : ""}
        ${row.changes?.length ? `<ul>${row.changes.map(item => `<li>${html(item.path)} · #${item.id}</li>`).join("")}</ul>` : ""}</article>`).join("") :
      `<p class="lm-empty">${html(t("noRuns"))}</p>`}</section></div>`;
  }
  function resetStatus() { message = ""; failed = false; }
  function perform(fn) {
    resetStatus();
    Promise.resolve().then(fn).then(rerender, error => { message = error.code ?? error.message; failed = true; rerender(); });
  }
  async function canLeave() {
    return !dirty || confirmDestructive(document.body, {
      title: t("discard"), subject: draft?.title || active?.path || t("wiki"),
      cancel: t("cancel"), signal: sdk.signal,
    });
  }
  function discard() { draft = null; dirty = false; }
  function bind(root) {
    const on = (selector, listener) => root.querySelectorAll(selector).forEach(element => { element.onclick = () => listener(element); });
    on("[data-open]", async element => {
      if (!await canLeave()) return;
      discard();
      if (element.closest("[data-results]")) { selected = element.dataset.open; showTab("wiki"); return; }
      perform(() => select(element.dataset.open));
    });
    on("[data-new]", async () => { if (await canLeave()) { resetStatus(); draft = { creating: true, layer: "wiki" }; dirty = false; rerender(); } });
    on("[data-edit]", () => { resetStatus(); draft = { ...active, tags: active.tags.join(", ") }; rerender(); });
    on("[data-cancel]", async () => { if (await canLeave()) { discard(); resetStatus(); rerender(); } });
    on("[data-page-history]", () => { historyPath = active.path; showTab("history"); });
    on("[data-all-revisions]", () => { historyPath = ""; perform(() => loadHistory()); });
    on("[data-more-revisions]", () => perform(() => loadHistory(historyPage.nextBefore)));
    on("[data-rollback]", async element => {
      if (!await confirmDestructive(root,{title:t("rollback"),subject:element.dataset.rollback,details:t("rollbackConfirm"),cancel:t("cancel"),signal:sdk.signal})) return;
      perform(async () => { await api("revisions/" + element.dataset.rollback + "/rollback", "POST", {}); await loadHistory(); message = "rolledBack"; });
    });
    for (const [name, action, result] of [["data-archive", "archive", "archived"], ["data-restore", "restore", "restored"]]) {
      on("[" + name + "]", async () => {
        if (action === "archive" && !await confirmDestructive(root,{title:t("archive"),subject:active.path,details:t("confirmArchive"),cancel:t("cancel"),signal:sdk.signal})) return;
        perform(async () => {
          const next = await api("pages/reorganize", "POST", { action, from: active.path });
          active = next; selected = next.path;
          await refresh("wiki");
          message = result;
        });
      });
    }
    const filters = root.querySelector("[data-tag]");
    if (filters) filters.onchange = () => { tag = filters.value; rerender(); };
    const pageForm = root.querySelector("[data-page-form]");
    if (pageForm) {
      pageForm.oninput = () => { Object.assign(draft, Object.fromEntries(new FormData(pageForm))); dirty = true; };
      pageForm.onsubmit = event => {
        event.preventDefault();
        pageForm.oninput();
        const { category, slug, creating, layer, title, summary, tags, content, hash } = draft;
        const path = creating && docPath.test(category) && docPath.test(slug) ? `wiki/${category}/${slug}.md` : draft.path;
        perform(async () => {
          active = await api("page", "PUT", { path, content, expectedHash: hash, createOnly: creating || undefined,
            ...(layer === "wiki" && { title, summary, tags: (tags || "").split(",").map(value => value.trim()).filter(Boolean) }) });
          selected = active.path; draft = null; dirty = false; await refresh("wiki"); message = "saved";
        });
      };
    }
    const preferences = root.querySelector("[data-preferences]");
    if (preferences) {
      preferences.elements.engine.onchange = () => { preferences.elements.model.disabled = !preferences.elements.engine.value; };
      preferences.onsubmit = event => {
        event.preventDefault();
        perform(async () => {
          organization.preferences = await api("organize/preferences", "PUT", Object.fromEntries(new FormData(preferences)));
          message = "saved";
        });
      };
    }
    const schedule = root.querySelector("[data-schedule]");
    if (schedule) schedule.onsubmit = event => {
      event.preventDefault();
      perform(async () => {
        organization.schedule = await api("organize/schedule", "PUT", {
          enabled: schedule.elements.enabled.checked, time: schedule.elements.time.value, timezone: schedule.elements.timezone.value,
        });
        message = "savedSchedule";
      });
    };
    function run(dryRun) {
      if (running) return;
      running = true; rerender();
      perform(async () => {
        try {
          runStatus = await api("organize/run", "POST", { dryRun, force: dryRun });
          organization = await api("organize");
          if (runStatus.status === "succeeded") message = dryRun ? "previewReady" : "organizationDone";
        }
        finally { running = false; }
      });
    }
    on("[data-organize-preview]", () => run(true));
    on("[data-organize-now]", () => run(false));
  }
  return { refresh, bind, canLeave, discard, resetStatus, render: tab => ({ wiki, history, organize })[tab]() };
}
