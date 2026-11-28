const words = {
  chat: ["对话", "Chat"], persona: ["人设与指令", "Persona and commands"], security: ["渠道与安全", "Channels and safety"],
  title: ["Loom Bot", "Loom Bot"], about: ["延续网页、微信和 QQ 对话，按需要调用已装插件。", "Continue conversations across web, WeChat and QQ and use installed plugins."],
  add: ["新建对话", "New conversation"], empty: ["选一个对话，或新建一个开始聊天。", "Select or create a conversation."],
  message: ["输入消息", "Message"], send: ["发送", "Send"], stop: ["停止", "Stop"], working: ["正在生成回复…", "Writing a reply…"],
  archive: ["归档记忆并开新会话", "Archive memories and start fresh"], remove: ["删除对话", "Delete conversation"],
  confirm: ["删除此对话及消息记录？", "Delete this conversation and its messages?"], cancel: ["取消", "Cancel"],
  user: ["你", "You"], web: ["网页", "Web"], weixin: ["微信", "WeChat"], qq: ["QQ", "QQ"],
  tool: ["Loom 调用", "Loom calls"], approval: ["待人工审批", "Pending human approval"], approvals: ["打开审批队列", "Open approvals"],
  save: ["保存设置", "Save settings"], saved: ["已保存", "Saved"], soul: ["人设", "Persona"],
  reset: ["恢复默认人设", "Restore default persona"], commands: ["快捷指令", "Commands"],
  channels: ["双向渠道接管", "Inbound channels"], none: ["暂无可接管的渠道。", "No inbound channels are available."],
  defaultContact: ["允许已绑定的默认私聊", "Allow the bound default direct conversation"],
  allow: ["允许的发送者或对话 ID（逗号或换行分隔）", "Allowed sender or conversation IDs (comma or line separated)"],
  engine: ["默认基座", "Default engine"], model: ["模型（选填）", "Model (optional)"],
  write: ["允许受控写入", "Allow write actions"], rule: ["高危动作始终由 Loom 管理员审批。", "Confirm actions always require approval in Loom."],
  remember: ["自动提炼记忆", "Extract memories automatically"], installed: ["可用", "Available"],
  unavailable: ["未启用", "Unavailable"], dependencies: ["协作插件", "Companion plugins"],
  succeeded: ["成功", "Succeeded"], failed: ["失败", "Failed"], running: ["运行中", "Running"],
  queued: ["已排队", "Queued"], timed_out: ["超时", "Timed out"], rejected: ["已拒绝", "Rejected"],
  stopped: ["回复已停止。", "Reply stopped."], engine_timeout: ["基座响应超时。", "The engine timed out."],
  codex_authentication_required: ["需要可用的 Codex 登录凭据。", "Codex authentication is required."],
  dsh_credential_required: ["DSH 未找到 DeepSeek 凭据。", "DSH could not find DeepSeek credentials."],
  dsh_failed: ["DSH 执行失败，请检查基座和模型设置。", "DSH failed. Check the engine and model settings."],
  codex_failed: ["Codex 执行失败。", "Codex failed."],
  codex_sandbox_unavailable: ["当前环境无法启动 Codex 沙箱。", "The Codex sandbox is unavailable in this environment."],
  codex_binary_missing: ["未找到 Codex CLI。", "Codex CLI is missing."],
  dsh_binary_missing: ["未找到 DSH CLI。", "DSH CLI is missing."],
  empty_engine_reply: ["基座没有返回文本。", "The engine returned no text."],
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const engineOptions = value => ["codex", "dsh"].map(item =>
  '<option value="' + item + '"' + (value === item ? " selected" : "") + '>' + (item === "codex" ? "Codex" : "DSH") + '</option>').join("");

export function mount(container, sdk) {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("./style.css", import.meta.url).href;
  document.head.append(style);
  let view = "chat", notice = "", sessions = [], active, thread, settingsData, version = 0;
  const sending = new Set();
  const drafts = new Map();
  const t = key => words[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const query = (path, method = "GET", body) => sdk.apiFetch(path, { method, body });
  const sessionPath = id => "sessions/" + encodeURIComponent(id);
  const btn = (label, attrs, variant = "") => '<button type="button" class="lm-btn ' + variant + '" ' + attrs + '>' + escape(t(label)) + '</button>';
  const error = failure => { if (!sdk.signal.aborted) { notice = failure.message; render(); } };
  const checked = value => value ? " checked" : "";
  const h = value => escape(t(value));

  function sources(data) {
    const source = data.platform ?? data.source;
    return '<span class="lm-badge">' + h(source) + '</span>';
  }
  function renderMessage(record) {
    const calls = record.tools ?? [];
    const actionCalls = calls.filter(tool => tool.tool === "invoke_action");
    const toolTags = (actionCalls.length ? actionCalls : calls).map(tool => {
      const label = escape(tool.action ?? tool.tool);
      if (tool.status === "pending_approval") return '<div class="lm-row"><div class="lm-row-main"><strong>' + h("approval") + '</strong><br>' + label +
        ' · <code>' + escape(tool.runId) + '</code></div><a class="lm-btn lm-btn-sm" href="/approvals">' + h("approvals") + '</a></div>';
      return '<div class="lm-row"><span>' + label + '</span><span class="lm-badge">' + escape(tool.status ? t(tool.status) : tool.tool) + '</span></div>';
    });
    const tools = toolTags.length ? '<details class="loom-bot-tools"><summary>' + h("tool") + ' · ' + toolTags.length + '</summary>' + toolTags.join("") + '</details>' : "";
    return '<article class="loom-bot-message ' + (record.role === "user" ? "is-user" : "") +
      '"><strong>' + h(record.role === "user" ? "user" : "title") + '</strong><div class="loom-bot-text">' +
      escape(record.content.split("\n").map(t).join("\n")) + '</div>' + tools + '</article>';
  }
  function chat() {
    const selected = thread?.session?.id === active ? thread?.session : undefined;
    const busy = active && (sending.has(active) || thread?.busy);
    return '<div class="loom-bot-chat"><aside class="lm-card loom-bot-sessions"><div class="lm-card-head">' +
      btn("add", "data-create", "lm-btn-primary") + '</div><div class="lm-list">' +
      sessions.map(session => '<button class="loom-bot-session" data-session="' + escape(session.id) + '" aria-pressed="' +
        String(session.id === active) + '"><strong>' + escape(session.title) + '</strong>' + sources(session) + '</button>').join("") +
      '</div></aside><section class="lm-card loom-bot-conversation">' +
      (selected ? '<div class="lm-card-head"><h2 title="' + escape(selected.title) + '">' + escape(selected.title) +
        '</h2><div class="lm-actions"><select class="lm-select" data-engine aria-label="' + h("engine") + '"' +
        (busy ? " disabled" : "") + '>' + engineOptions(selected.engine) + '</select>' + btn("archive", "data-archive" + (busy ? " disabled" : ""), "lm-btn-sm") +
        btn("remove", "data-delete" + (busy ? " disabled" : ""), "lm-btn-sm") + '</div></div>' +
        '<div class="loom-bot-messages">' + thread.messages.map(renderMessage).join("") +
        (busy ? '<p class="lm-subtitle" role="status">' + h("working") + '</p>' : "") + '</div>' +
        '<form data-message class="loom-bot-composer"><textarea name="text" rows="2" maxlength="16000" required class="lm-textarea" aria-label="' + h("message") +
        '" placeholder="' + h("message") + '"' + (busy ? " disabled" : "") + '>' + escape(drafts.get(active)) +
        '</textarea><div class="lm-actions">' + (busy ? btn("stop", "data-stop") : '<button class="lm-btn lm-btn-primary">' + h("send") + '</button>') +
        '</div></form>' : '<p class="lm-empty">' + h("empty") + '</p>') + '</section></div>';
  }
  function settingsPanel() {
    if (!settingsData) return '<p class="lm-empty">…</p>';
    const data = settingsData.settings;
    if (view === "persona") return '<form class="lm-card" data-persona><div class="lm-card-head"><h2>' + h("soul") +
      '</h2></div><textarea class="lm-textarea loom-bot-wide" aria-label="' + h("soul") + '" name="soul" maxlength="6000" rows="7">' +
      escape(data.soul) + '</textarea><div class="lm-actions" style="margin-top:8px"><button class="lm-btn lm-btn-primary">' + h("save") +
      '</button>' + btn("reset", "data-reset") + '</div></form><section class="lm-card"><div class="lm-card-head"><h2>' + h("commands") +
      '</h2></div><div class="lm-actions">' + ["/remember", "/memory", "/new", "/engine codex|dsh", "/tools", "/help"]
        .map(command => '<code class="lm-badge">' + escape(command) + '</code>').join("") + '</div></section>';
    const toggle = (name, label, state) => '<label class="lm-check"><input type="checkbox" name="' + name + '"' + checked(state) + '> ' + h(label) + '</label>';
    return '<form class="loom-bot-settings" data-security><section class="lm-card"><header class="lm-card-head"><h2>' + h("channels") +
      '</h2></header>' + (settingsData.channels.length ? settingsData.channels.map(channel =>
        '<div class="lm-row"><div class="lm-row-main"><label class="lm-check"><input type="checkbox" name="channel" value="' + escape(channel.id) + '"' +
        checked(data.enabledChannels.includes(channel.id)) + '> ' + escape(channel.name) + '</label> <span class="lm-badge">' + escape(channel.status) +
        '</span></div><label class="lm-check"><input type="checkbox" name="defaultContact" value="' + escape(channel.id) + '"' +
        checked(data.allowDefault.includes(channel.id)) + '> ' + h("defaultContact") + '</label></div>').join("") :
        '<p class="lm-empty">' + h("none") + '</p>') + '<label class="lm-field"><span class="lm-label">' + h("allow") +
      '</span><textarea name="allow" rows="3" class="lm-textarea">' + escape(data.allowedSenders.join("\n")) + '</textarea></label></section>' +
      '<section class="lm-card"><div class="lm-card-head"><h2>' + h("engine") + '</h2></div><div class="loom-bot-settings">' +
      '<label class="lm-field"><span class="lm-label">' + h("engine") + '</span><select class="lm-select" name="engine">' +
      engineOptions(data.engine) + '</select></label>' +
      ["codex", "dsh"].map(engine => '<label class="lm-field"><span class="lm-label">' + (engine === "codex" ? "Codex" : "DSH") + ' · ' +
        h("model") + '</span><input class="lm-input" name="' + engine + 'Model" maxlength="120" value="' + escape(data[engine + "Model"]) + '"></label>').join("") +
      toggle("write", "write", data.mcpAllowWrite) + '<p class="lm-subtitle">' + h("rule") + '</p>' +
      toggle("remember", "remember", data.autoRemember) + '</div></section><section class="lm-card"><div class="lm-card-head"><h2>' +
      h("dependencies") + '</h2></div><div class="lm-actions">' +
      [["Channels", settingsData.channelsInstalled], ["Memory", settingsData.memory], ["Notification Center", settingsData.notify], ["Task Board", settingsData.taskBoard]]
        .map(([name, online]) => '<span class="lm-badge ' + (online ? "is-ok" : "") + '">' + name + ' · ' + h(online ? "installed" : "unavailable") + '</span>').join("") +
      '</div></section><div><button class="lm-btn lm-btn-primary">' + h("save") + '</button></div></form>';
  }

  async function loadChat(selected = active) {
    const request = ++version;
    const data = await query("sessions");
    const id = data.sessions.some(session => session.id === selected) ? selected : data.sessions[0]?.id;
    const next = id ? await query(sessionPath(id)) : undefined;
    if (request !== version || sdk.signal.aborted) return;
    active = id; sessions = data.sessions; thread = next;
    render();
  }
  async function loadSettings() {
    settingsData = await query("settings");
    render();
  }
  async function saveSettings(value) {
    const result = await query("settings", "PUT", value);
    settingsData.settings = result.settings;
    notice = "saved";
    render();
  }
  async function send(text) {
    const id = active;
    if (!id || sending.has(id) || !text.trim()) return;
    sending.add(id);
    drafts.delete(id);
    notice = "";
    if (thread?.session?.id === id) thread.messages = [...thread.messages, { role: "user", content: text }];
    render();
    try { await query(sessionPath(id) + "/messages", "POST", { text }); }
    catch (failure) { drafts.set(id, text); error(failure); }
    finally { sending.delete(id); await loadChat(active).catch(error); }
  }

  function render() {
    if (sdk.signal.aborted) return;
    container.innerHTML = '<section class="lm-page"><header class="lm-page-head"><div><h1 class="lm-title">Loom Bot</h1><p class="lm-subtitle">' + h("about") +
      '</p></div></header><nav class="lm-actions" aria-label="Loom Bot">' + ["chat", "persona", "security"].map(tab =>
        btn(tab, 'data-view="' + tab + '" aria-pressed="' + String(view === tab) + '"', view === tab ? "lm-btn-primary" : "")).join("") +
      '</nav><div role="status"' + (notice ? "" : " hidden") + '>' + h(notice) + '</div>' + (view === "chat" ? chat() : settingsPanel()) +
      '<dialog class="lm-dialog"><form method="dialog"><div class="lm-dialog-head"><h2>' + h("remove") +
      '</h2></div><div class="lm-dialog-body">' + h("confirm") + '</div><div class="lm-dialog-foot">' +
      '<button class="lm-btn" value="cancel">' + h("cancel") + '</button><button class="lm-btn lm-btn-danger" value="confirm">' + h("remove") +
      '</button></div></form></dialog></section>';
    for (const button of container.querySelectorAll("[data-view]")) button.onclick = () => {
      view = button.dataset.view; notice = "";
      if (view === "chat") loadChat().catch(error); else loadSettings().catch(error);
      render();
    };
    const bind = (selector, handler) => {
      const item = container.querySelector(selector);
      if (item) item.onclick = () => Promise.resolve().then(handler).catch(error);
    };
    for (const button of container.querySelectorAll("[data-session]")) button.onclick = () => loadChat(button.dataset.session).catch(error);
    bind("[data-create]", async () => { const session = await query("sessions", "POST", {}); await loadChat(session.id); });
    bind("[data-archive]", () => send("/new"));
    bind("[data-stop]", () => query(sessionPath(active) + "/stop", "POST", {}));
    const dialog = container.querySelector("dialog");
    let removeId;
    bind("[data-delete]", () => { removeId = active; dialog.returnValue = ""; dialog.showModal(); });
    dialog.onclose = () => {
      if (dialog.returnValue === "confirm" && removeId) query(sessionPath(removeId), "DELETE").then(() => loadChat()).catch(error);
    };
    const composer = container.querySelector("[data-message]");
    if (composer) {
      composer.text.oninput = () => drafts.set(active, composer.text.value);
      composer.onsubmit = event => { event.preventDefault(); send(composer.text.value).catch(error); };
    }
    const engine = container.querySelector("[data-engine]");
    if (engine) engine.onchange = () => send("/engine " + engine.value).catch(error);
    const messages = container.querySelector(".loom-bot-messages");
    if (messages) messages.scrollTop = messages.scrollHeight;
    const persona = container.querySelector("[data-persona]");
    if (persona) {
      persona.soul.oninput = () => { settingsData.settings.soul = persona.soul.value; };
      persona.onsubmit = event => { event.preventDefault(); saveSettings({ soul: persona.soul.value }).catch(error); };
      bind("[data-reset]", () => { persona.soul.value = settingsData.defaultSoul; settingsData.settings.soul = settingsData.defaultSoul; });
    }
    const security = container.querySelector("[data-security]");
    if (security) security.onsubmit = event => {
      event.preventDefault();
      const form = new FormData(security);
      saveSettings({
        engine: form.get("engine"), codexModel: form.get("codexModel"), dshModel: form.get("dshModel"),
        enabledChannels: form.getAll("channel"), allowDefault: form.getAll("defaultContact"),
        allowedSenders: form.get("allow").split(/[\s,，]+/).filter(Boolean),
        autoRemember: form.has("remember"), mcpAllowWrite: form.has("write"),
      }).catch(error);
    };
  }

  const off = sdk.onLocaleChange(render);
  const poll = setInterval(() => {
    if (view === "chat" && !document.hidden && (thread?.busy && !sending.has(active) || !container.contains(document.activeElement) && !sending.size))
      loadChat().catch(error);
  }, 3500);
  render();
  loadChat().catch(error);
  return () => { off(); clearInterval(poll); style.remove(); container.replaceChildren(); };
}
