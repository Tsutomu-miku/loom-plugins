const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
export function mount(container, sdk) {
  const words = (zh, en) => sdk.locale === "en" ? en : zh;
  let engines = [], catalog = new Map(), failure = new Set(), loading = true;
  const query = path => sdk.apiFetch(path, { method: "GET" });
  async function refresh(force = false) {
    loading = true; render();
    try {
      engines = (await query("engines")).engines;
      await Promise.all(engines.filter(engine => engine.status !== "unavailable").map(async engine => {
        try {
          const { models } = await query("engines/" + encodeURIComponent(engine.id) + "/models" + (force ? "?refresh=true" : ""));
          catalog.set(engine.id, models); failure.delete(engine.id);
        } catch { failure.add(engine.id); }
      }));
    } catch { failure.add(""); }
    finally { loading = false; render(); }
  }
  function render() {
    if (sdk.signal.aborted) return;
    container.innerHTML = '<section class="lm-page"><header class="lm-page-head"><div><h1 class="lm-title">' +
      words("AI 引擎", "AI Engines") + '</h1><p class="lm-subtitle">' + words("从本机引擎读取模型和推理档位。", "Models and reasoning options from local engines.") +
      '</p></div><button class="lm-btn" data-refresh' + (loading ? " disabled" : "") + '>' + words("刷新模型目录", "Refresh model catalog") + '</button></header>' +
      (loading ? '<p class="lm-banner is-info">' + words("正在读取模型目录…", "Reading model catalog…") + '</p>' : "") +
      (failure.has("") ? '<p class="lm-banner is-error">' + words("无法读取引擎。", "Could not read engines.") + '</p>' : "") +
      '<div class="lm-grid-2">' + engines.map(engine => {
        const status = engine.status === "ready" && !failure.has(engine.id);
        return '<section class="lm-card"><header class="lm-card-head"><h2>' + escape(engine.name) + '</h2><div class="lm-actions">' +
          (engine.version ? '<span class="lm-tag">' + escape(engine.version) + '</span>' : "") +
          '<span class="lm-badge ' + (status ? "is-ok" : "is-warn") + '">' + (status ? words("已就绪", "Ready") : engine.status === "unconfigured" ? words("缺少凭据", "Credentials required") : words("不可用", "Unavailable")) + '</span></div></header>' +
          (failure.has(engine.id) ? '<p class="lm-banner is-error">' + words("无法读取模型。", "Could not read models.") + '</p>' : "") +
          '<div class="lm-list">' + (catalog.get(engine.id) ?? []).map(model => '<div class="lm-row"><div class="lm-row-main"><strong>' + escape(model.name) + '</strong><p class="lm-help">' +
            escape(model.id) + '</p></div><div class="lm-actions">' +
            (model.isDefault ? '<span class="lm-badge is-info">' + words("默认", "Default") + '</span>' : "") +
            (model.efforts ?? []).map(effort => '<span class="lm-badge">' + escape(effort.name) + '</span>').join("") + '</div></div>').join("") +
          '</div></section>';
      }).join("") + '</div></section>';
    container.querySelector("[data-refresh]").onclick = () => refresh(true);
  }
  const stop = sdk.onLocaleChange(render);
  void refresh();
  return () => { stop(); container.replaceChildren(); };
}
