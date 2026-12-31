import { patch } from "./generated-patch.js";
import { usePluginStyles, pageHead } from "./generated-styles.js";
const words = {
  title: ["邮箱上下文", "Mail context"], messages: ["同步邮件", "Synced mail"], accounts: ["邮箱配置", "Accounts"],
  add: ["添加邮箱", "Add account"], edit: ["编辑", "Edit"], close: ["取消", "Cancel"], save: ["保存", "Save"],
  test: ["测试连接", "Test connection"], testOk: ["TLS 连接与只读文件夹验证通过。", "TLS connection and read-only mailbox verified."],
  sync: ["立即同步", "Sync now"], syncBusy: ["正在同步…", "Syncing…"],
  mail_synced: ["同步完成", "Sync complete"], enabled: ["已启用", "Enabled"], disabled: ["已停用", "Disabled"],
  enable: ["启用", "Enable"], disable: ["停用", "Disable"], clear: ["清空归档", "Clear archive"],
  clearQuestion: ["清空这个邮箱在 Loom 中的摘要与归档？", "Clear the cached messages and archive for this account?"],
  cleared: ["已清空该邮箱的 Loom 归档。", "The account's Loom archive was cleared."],
  clearLocal: ["已清空本地摘要。长期记忆服务不可用。", "Local summaries cleared. The memory service is unavailable."],
  noAccounts: ["添加邮箱后即可同步只读摘要。", "Add an account to sync mail summaries."],
  noMessages: ["暂无符合条件的邮件。", "No matching messages."], moreMessages: ["加载更多邮件", "Load more messages"],
  waiting: ["尚未同步", "Never synced"], search: ["搜索", "Search"], keywords: ["主题或正文", "Subject or body"],
  sender: ["发件人", "Sender"], all: ["全部邮箱", "All accounts"], any: ["全部分类", "All categories"],
  billing: ["账单", "Billing"], ops: ["告警与安全", "Operations"], delivery: ["订单与物流", "Delivery"], mail: ["普通", "General"],
  label: ["邮箱名称", "Account name"], host: ["IMAP 主机", "IMAP host"], port: ["TLS 端口", "TLS port"],
  username: ["用户名", "Username"], password: ["授权码或密码", "App password or password"],
  retainPassword: ["留空保留现有授权码", "Leave blank to keep the stored password"],
  folder: ["文件夹", "Folder"], interval: ["同步间隔（分钟）", "Sync interval (minutes)"],
  retentionDays: ["保留天数", "Retention (days)"], proxy: ["HTTP(S) CONNECT 代理（可选）", "HTTP(S) CONNECT proxy (optional)"],
  notify: ["转发匹配邮件到通知中心", "Forward matching mail to notifications"], keyword: ["通知关键词", "Notification keyword"],
  noticeTags: ["通知分类", "Notification categories"], schedule: ["自动同步", "Scheduled sync"],
  archiveUnavailable: ["长期记忆不可用，近期摘要仍可在这里浏览。", "Memory is unavailable. Recent summaries are still available here."],
  readOnly: ["通过 TLS 以只读方式访问邮箱。", "Accesses the mailbox read-only over TLS."],
  mail_invalid_account: ["请检查邮箱配置与同步范围。", "Check the account settings and sync range."],
  mail_invalid_password: ["请填写有效的邮箱授权码或密码。", "Enter a valid app password or password."],
  mail_invalid_proxy: ["请填写不含路径或凭据的 HTTP(S) 代理地址。", "Enter an HTTP(S) proxy without a path or credentials."],
  mail_credentials_unavailable: ["无法读取此邮箱的加密凭据。", "The encrypted account credentials are unavailable."],
  mail_proxy_failed: ["无法通过指定代理建立连接。", "Could not connect through the configured proxy."],
  mail_login_failed: ["邮箱拒绝登录，请检查用户名和授权码。", "The mailbox rejected the username or password."],
  mail_folder_unavailable: ["无法以只读方式打开指定文件夹。", "Could not open the selected folder read-only."],
  mail_connection_timeout: ["邮箱连接超时。", "The mailbox connection timed out."],
  mail_connection_failed: ["无法验证 TLS 或连接至邮箱。", "Could not establish a trusted TLS connection."],
  mail_sync_busy: ["此邮箱正在同步，请稍后重试。", "This account is syncing. Try again after it finishes."],
  mail_account_limit: ["已达到邮箱数量上限。", "The account limit was reached."],
  mail_sync_failed: ["邮件同步未完成，请检查配置。", "The mail sync could not complete. Check the account settings."],
};
const categories = ["billing", "ops", "delivery", "mail"];
const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const stamp = (value, locale) => value ? new Date(value).toLocaleString(locale) : "";

export function mount(container, sdk) {
  usePluginStyles(container, sdk, "mail-source", import.meta.url);
  let tab = "messages", accounts = [], rows = [], archiveAvailable = true, message, activeDialog, busy = false, revision = 0, nextOffset;
  let filter = { accountId: "", q: "", sender: "", tags: "" };
  const t = key => words[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const call = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const accountPath = id => "accounts/" + encodeURIComponent(id);
  const button = (key, attrs, variant = "") => '<button type="button" class="lm-btn lm-btn-sm ' + variant + '" ' + attrs +
    (busy ? " disabled" : "") + '>' + escape(t(key)) + "</button>";
  function formField(key, name, value = "", attrs = "", type = "text") {
    return '<label class="lm-field"><span class="lm-label">' + escape(t(key)) + '</span><input class="lm-input" type="' +
      type + '" name="' + name + '" value="' + escape(value) + '" ' + attrs + "></label>";
  }
  const option = (value, label, current) => '<option value="' + escape(value) + '"' + (value === current ? " selected" : "") + ">" +
    escape(label) + "</option>";

  function mailPanel() {
    if (!accounts.length) return '<section class="lm-card"><p class="lm-empty">' + t("noAccounts") + "</p>" +
      button("add", 'data-tab-to="accounts"', "lm-btn-primary") + "</section>";
    const selected = accounts.find(item => item.id === filter.accountId) ?? (accounts.length === 1 ? accounts[0] : undefined);
    return '<form class="lm-card mail-filters" data-search><label class="lm-field"><span class="lm-label">' +
      t("accounts") + '</span><select class="lm-select" name="accountId">' +
      option("", t("all"), filter.accountId) + accounts.map(account => option(account.id, account.label, filter.accountId)).join("") +
      '</select></label>' + formField("keywords", "q", filter.q, "maxlength=280") + formField("sender", "sender", filter.sender, "maxlength=160") +
      '<label class="lm-field"><span class="lm-label">' + t("noticeTags") + '</span><select class="lm-select" name="tags">' +
      option("", t("any"), filter.tags) + categories.map(tag => option(tag, t(tag), filter.tags)).join("") + '</select></label>' +
      '<div class="lm-actions"><button class="lm-btn lm-btn-primary">' + t("search") + '</button>' +
      (selected ? button(selected.busy ? "syncBusy" : "sync", 'data-sync="' + escape(selected.id) + '"', "lm-btn-ghost") : "") +
      '</div></form><section class="lm-card lm-list" data-mail-items>' +
      (rows.length ? rows.map(row => '<details class="mail-message" data-key="' + escape(row.id) + '"><summary><div><strong>' + escape(row.title) + '</strong><small>' +
        escape(row.sender) + '</small></div><div class="lm-actions">' + row.tags.map(tag => '<span class="lm-badge">' + escape(t(tag)) + '</span>').join("") +
        '<time>' + escape(stamp(row.occurredAt, sdk.locale)) + '</time></div></summary><p>' + escape(row.content || "—") + '</p></details>').join("")
        : '<p class="lm-empty">' + t("noMessages") + "</p>") +
      (nextOffset != null ? button("moreMessages", "data-more-messages", "lm-btn-ghost") : "") + '</section>';
  }

  function accountsPanel() {
    return '<section class="lm-card"><div class="lm-card-head"><h2>' + t("accounts") + "</h2>" + button("add", "data-add", "lm-btn-primary") +
      '</div><p class="lm-help">' + t("readOnly") + '</p><div class="lm-list">' +
      (accounts.length ? accounts.map(account => {
        const id = escape(account.id);
        return '<div class="lm-row lm-setting-row mail-account"><div class="lm-row-main"><strong>' + escape(account.label) +
          '</strong><p class="lm-help">' + escape(account.host + ":" + account.port + " · " + account.folder) + '</p><div class="lm-actions"><span class="lm-badge ' +
          (account.enabled ? "is-ok" : "") + '">' + t(account.enabled ? "enabled" : "disabled") + '</span><small class="lm-help">' +
          escape(stamp(account.lastSyncAt, sdk.locale) || t("waiting")) + (account.status && account.status !== "mail_synced" ? " · " + escape(t(account.status)) : "") + '</small></div></div>' +
          '<div class="lm-actions">' + button("test", 'data-test="' + id + '"') + button("edit", 'data-edit="' + id + '"') +
          button(account.enabled ? "disable" : "enable", 'data-toggle="' + id + '"') +
          button("clear", 'data-clear="' + id + '"', "lm-btn-danger") + '</div></div>';
      }).join("") : '<p class="lm-empty">' + t("noAccounts") + '</p>') + '</div></section>';
  }

  async function refresh() {
    const request = ++revision;
    const [settings, entries] = await Promise.all([call("accounts"),
      tab === "messages" ? call("messages?" + new URLSearchParams(filter)) : Promise.resolve({ items: [] })]);
    if (request !== revision || sdk.signal.aborted) return;
    accounts = settings.accounts;
    archiveAvailable = settings.archiveAvailable;
    rows = entries.items;
    nextOffset = entries.nextOffset;
    render();
  }
  function banner(text, error = false) { message = { text, error }; render(); }
  function explain(error) { return t(words[error?.message] ? error.message : "mail_sync_failed"); }
  async function run(action, done) {
    if (busy) return;
    busy = true;
    message = undefined;
    render();
    try { await action(); await refresh(); if (done) banner(t(done)); }
    catch (error) { banner(explain(error), true); }
    finally { busy = false; render(); }
  }
  function dialog(title, body, action, label = "save", variant = "lm-btn-primary") {
    const view = document.createElement("dialog");
    view.className = "lm-dialog mail-dialog";
    view.innerHTML = '<form><header class="lm-dialog-head"><h2>' + escape(t(title)) + '</h2></header><div class="lm-dialog-body">' +
      body + '<p class="lm-banner is-error" data-error hidden role="alert"></p></div><footer class="lm-dialog-foot">' +
      button("close", "data-close autofocus") + '<button class="lm-btn ' + variant + '">' + escape(t(label)) + "</button></footer></form>";
    activeDialog = view;
    container.append(view);
    view.querySelector("[data-close]").onclick = () => view.close();
    view.addEventListener("close", () => { activeDialog = undefined; view.remove(); render(); }, { once: true });
    view.querySelector("form").onsubmit = async event => {
      event.preventDefault();
      const submit = event.submitter;
      submit.disabled = true;
      try {
        await action(new FormData(event.currentTarget));
        await refresh();
        view.close();
      } catch (failure) {
        const alert = view.querySelector("[data-error]");
        alert.textContent = explain(failure);
        alert.hidden = false;
      } finally { submit.disabled = false; }
    };
    view.showModal();
  }
  function edit(account = {}) {
    const keyHint = account.hasPassword ? ' placeholder="' + escape(t("retainPassword")) + '"' : " required";
    const fields = '<div class="mail-config-grid">' +
      formField("label", "label", account.label, "required maxlength=80") + formField("host", "host", account.host, "required maxlength=253") +
      formField("port", "port", account.port ?? 993, "required min=1 max=65535", "number") +
      formField("username", "username", account.username, "required maxlength=160 autocomplete=username") +
      formField("password", "password", "", "maxlength=512 autocomplete=new-password" + keyHint, "password") +
      formField("folder", "folder", account.folder ?? "INBOX", "required maxlength=200") +
      formField("interval", "interval", account.interval ?? 15, "required min=5 max=60", "number") +
      formField("retentionDays", "retentionDays", account.retentionDays ?? 365, "required min=7 max=365", "number") + '</div>' +
      formField("proxy", "proxy", account.proxy, "maxlength=500", "url") +
      '<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="enabled"' + (account.enabled ? " checked" : "") + ">" + t("schedule") + '</label>' +
      '<details class="mail-notify"' + (account.notify ? " open" : "") + '><summary>' + t("notify") +
      '</summary><label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="notify"' + (account.notify ? " checked" : "") + ">" + t("enable") + '</label>' +
      '<fieldset><legend>' + t("noticeTags") + '</legend><div class="lm-actions">' + categories.map(tag =>
        '<label class="lm-check"><input type="checkbox" name="noticeTags" value="' + tag + '"' + (account.noticeTags?.includes(tag) ? " checked" : "") +
        ">" + t(tag) + '</label>').join("") + '</div></fieldset>' + formField("keyword", "keyword", account.keyword, "maxlength=120") + '</details>';
    dialog(account.id ? "edit" : "add", fields, async form => {
      const input = Object.fromEntries(form);
      input.enabled = form.has("enabled");
      input.notify = form.has("notify");
      input.noticeTags = form.getAll("noticeTags");
      for (const field of ["port", "interval", "retentionDays"]) input[field] = Number(input[field]);
      await call(account.id ? accountPath(account.id) : "accounts", account.id ? "PUT" : "POST", input);
    });
  }
  function render() {
    if (sdk.signal.aborted || activeDialog?.open) return;
    patch(container, '<section class="lm-page mail-source-page">' + pageHead({title:t("title"),embedded:sdk.embedded}) + '<div class="lm-tabs">' + ["messages", "accounts"].map(key => '<button class="lm-tab" type="button" data-tab="' +
        key + '" aria-pressed="' + (key === tab) + '">' + t(key) + "</button>").join("") + '</div>' +
      (!archiveAvailable ? '<p class="lm-banner is-info">' + t("archiveUnavailable") + '</p>' : "") +
      (message ? '<p role="status" class="lm-banner is-' + (message.error ? "error" : "ok") + '">' + escape(message.text) + "</p>" : "") +
      (tab === "messages" ? mailPanel() : accountsPanel()) + '</section>');
    for (const button of container.querySelectorAll("[data-tab],[data-tab-to]")) button.onclick = () => {
      tab = button.dataset.tab ?? button.dataset.tabTo;
      message = undefined;
      render();
      refresh().catch(error => banner(explain(error), true));
    };
    const search = container.querySelector("[data-search]");
    if (search) {
      const readFilters = () => {
        filter = Object.fromEntries(new FormData(search));
        refresh().catch(error => banner(explain(error), true));
      };
      search.onsubmit = event => { event.preventDefault(); readFilters(); };
      search.elements.namedItem("accountId").onchange = readFilters;
    }
    const add = container.querySelector("[data-add]");
    if (add) add.onclick = () => edit();
    const more = container.querySelector("[data-more-messages]");
    if (more) more.onclick = async event => {
      event.currentTarget.disabled = true;
      const request = revision, offset = nextOffset;
      try {
        const page = await call("messages?" + new URLSearchParams({ ...filter, offset }));
        if (request !== revision || sdk.signal.aborted) return;
        rows = [...new Map([...rows, ...page.items].map(row => [row.dedupKey, row])).values()];
        nextOffset = page.nextOffset;
        render();
      } catch (error) { banner(explain(error), true); }
    };
    const sync = container.querySelector("[data-sync]");
    if (sync) sync.onclick = () =>
      run(() => call(accountPath(sync.dataset.sync) + "/sync", "POST", {}), "mail_synced");
    for (const row of accounts) for (const action of ["edit", "toggle", "test", "clear"]) {
      const node = container.querySelector('[data-' + action + '="' + row.id + '"]');
      if (!node) continue;
      node.onclick = () => {
        if (action === "edit") return edit(row);
        if (action === "toggle") return run(() => call(accountPath(row.id), "PUT", { enabled: !row.enabled }));
        if (action === "test") return run(() => call(accountPath(row.id) + "/test", "POST", {}), "testOk");
        dialog("clear", '<p>' + t("clearQuestion") + '</p><strong>' + escape(row.label) + '</strong>', async () => {
          const result = await call(accountPath(row.id) + "/archive", "DELETE");
          message = { text: t(result.archiveAvailable ? "cleared" : "clearLocal"), error: false };
        }, "clear", "lm-btn-destructive");
      };
    }
  }
  const off = sdk.onLocaleChange(render);
  render();
  refresh().catch(error => banner(explain(error), true));
  return () => { off(); activeDialog?.close(); container.replaceChildren(); };
}
