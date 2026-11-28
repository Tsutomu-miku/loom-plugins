import QRCode from "qrcode";

const copy = {
  title: ["通知中心", "Notifications"],
  channels: ["渠道", "Channels"], add: ["添加渠道", "Add channel"], edit: ["编辑", "Edit"],
  remove: ["删除", "Delete"], removeConfirm: ["删除此通知渠道？", "Delete this notification channel?"],
  test: ["发送测试消息", "Send test message"], enabled: ["已启用", "Enabled"], disabled: ["已停用", "Disabled"],
  name: ["名称", "Name"], type: ["渠道类型", "Channel type"], save: ["保存", "Save"],
  cancel: ["取消", "Cancel"], close: ["关闭", "Close"], noChannels: ["还没有渠道", "No channels configured"],
  sendRules: ["通知规则", "Notification rules"], runFailed: ["控制面运行失败", "Control-plane run failures"],
  approvalRequested: ["有新的待审批运行", "New approval requests"], boardRuns: ["任务看板运行结束", "Task board run completion"],
  quietStart: ["静默开始（UTC）", "Quiet hours start (UTC)"], quietEnd: ["静默结束（UTC）", "Quiet hours end (UTC)"],
  cooldown: ["去重间隔（秒）", "Deduplication window (seconds)"], history: ["最近投递", "Recent deliveries"],
  noHistory: ["暂无投递记录", "No deliveries yet"], accepted: ["渠道已接受", "Accepted by channel"],
  failed: ["投递失败", "Delivery failed"], saved: ["已保存", "Saved"],
  appId: ["QQ AppID", "QQ AppID"], appSecret: ["QQ AppSecret", "QQ AppSecret"],
  openid: ["目标 OpenID（可选）", "Target OpenID (optional)"], targetType: ["目标类型", "Recipient type"],
  user: ["私聊", "Direct message"], group: ["群聊", "Group"],
  token: ["渠道令牌或签名密钥", "Channel token or signing secret"], target: ["接收者", "Recipient"],
  corpId: ["企业 ID", "Company ID"], agentId: ["应用 ID", "Agent ID"],
  url: ["地址", "Endpoint URL"], unchanged: ["已保存，留空沿用", "Stored. Leave blank to keep it."],
  weixinBind: ["扫码绑定", "Scan to bind"], weixinRebind: ["重新绑定", "Rebind"],
  weixinRetry: ["重新获取二维码", "Get a new QR code"],
  weixinQr: ["微信绑定二维码", "WeChat pairing QR code"],
  weixinPollFailed: ["暂时无法查看扫码状态，正在重试。", "Could not check pairing status. Retrying."],
  weixinQrFailed: ["二维码加载失败，请重新获取。", "Could not load the QR code. Try again."],
  weixinScan: ["请用微信扫描二维码并确认。", "Scan the QR code in WeChat and confirm."],
  weixinScanned: ["已扫码，请在微信中确认。", "Code scanned. Confirm in WeChat."],
  weixinCode: ["输入微信显示的验证码", "Enter the verification code shown in WeChat"],
  weixinExpired: ["当前二维码已失效，请关闭后重新绑定。", "The QR code expired. Close and start binding again."],
  weixinActivate: ["读取激活消息", "Read activation message"],
  weixinActivateHint: ["请先从绑定的微信账号给机器人发送一条消息，然后点击读取激活消息。", "Send the bot a message from the bound WeChat account, then read the activation message."],
  weixinNoMessage: ["还没有收到激活消息，可重试。", "No activation message yet. You can retry."],
  weixinReady: ["微信已激活", "WeChat conversation is active"],
  qqBind: ["绑定 QQ 目标", "Pair QQ recipient"],
  qqHint: ["把此配对码私发给机器人，或在群里 @ 机器人并发送此配对码。", "DM this code to the bot, or mention the bot with the code in a group."],
  qqLimit: ["QQ 可能拒绝没有近期互动或超额的主动消息。", "QQ may reject proactive messages without recent interaction or when a limit is reached."],
  pairing: ["正在等待配对消息…", "Waiting for the pairing message…"],
  loading: ["请求中…", "Working…"],
  ready: ["可发送", "Ready"], setup: ["待绑定或激活", "Pairing or activation required"],
  timeout: ["渠道请求超时", "Channel request timed out"],
  network_error: ["无法连接渠道", "Could not connect to channel"],
  provider_rejected: ["渠道拒绝了请求，请检查配置或接收范围", "Provider rejected the request. Check the configuration and recipient."],
  qq_proactive_denied: ["QQ 拒绝主动消息，请先与机器人互动并检查授权", "QQ rejected the proactive message. Interact with the bot and check its permissions."],
  weixin_delivery_unconfirmed: ["微信未返回消息编号，手机端收件未确认", "WeChat returned no message ID. Receipt on the phone is unconfirmed."],
  qq_pairing_timeout: ["配对超时，请重新生成配对码", "Pairing timed out. Generate a new code."],
};
const typeNames = {
  "weixin-ilink": "微信 iLink", "qq-bot": "QQ Bot", wxpusher: "WxPusher", pushplus: "PushPlus",
  serverchan: "Server酱³", "wecom-app": "WeCom", "qq-onebot": "OneBot v11", "feishu-webhook": "Feishu", "generic-webhook": "Webhook",
};
const fields = {
  "weixin-ilink": [], "qq-bot": ["appId", "appSecret", "openid", "targetType"],
  wxpusher: ["token", "target"], pushplus: ["token", "target"], serverchan: ["token"],
  "wecom-app": ["corpId", "agentId", "token", "target", "url"],
  "qq-onebot": ["url", "token", "target", "targetType"], "feishu-webhook": ["url", "token"], "generic-webhook": ["url", "token"],
};
const secretFields = new Set(["token", "appSecret", "url"]);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

export function mount(container, sdk) {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("./style.css", import.meta.url).href;
  document.head.append(style);
  let data, message = "", messageError = false;
  const t = key => copy[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const typeTitle = type => type === "weixin-ilink" && sdk.locale === "en" ? "WeChat iLink" : typeNames[type];
  const call = (path, method = "GET", body, signal) => sdk.apiResponse(path, { method, body }, signal).then(response => response.json());
  const notice = (key, error = false) => { message = key; messageError = error; };
  const button = (text, attributes = "", variant = "lm-btn-sm") => `<button type="button" class="lm-btn ${variant}" ${attributes}>${escape(t(text))}</button>`;
  const labelInput = (key, html) => `<label class="lm-field"><span class="lm-label">${escape(t(key))}</span>${html}</label>`;
  function refresh() {
    return call("settings").then(result => { data = result; render(); });
  }
  function report(error) {
    if (sdk.signal.aborted) return;
    notice(error?.message ?? "failed", true);
    render();
  }
  function setDialog(title, body, footer = "") {
    const current = container.querySelector("dialog");
    current?.close();
    current?.remove();
    const dialog = document.createElement("dialog");
    dialog.className = "lm-dialog";
    dialog.setAttribute("aria-label", t(title));
    dialog.innerHTML = `<header class="lm-dialog-head"><h2>${escape(t(title))}</h2>
      <button type="button" class="lm-btn lm-btn-sm lm-btn-ghost lm-dialog-close" data-close aria-label="${escape(t("close"))}">×</button>
      </header><div class="lm-dialog-body">${body}<p role="status" data-feedback hidden></p></div>
      ${footer ? `<footer class="lm-dialog-foot">${footer}</footer>` : ""}`;
    container.append(dialog);
    const controller = new AbortController();
    dialog.addEventListener("close", () => { controller.abort(); dialog.remove(); }, { once: true });
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    dialog.showModal();
    const feedback = (value, error = false) => {
      if (controller.signal.aborted) return;
      const node = dialog.querySelector("[data-feedback]");
      node.textContent = value ? t(value) : "";
      node.hidden = !value;
      node.className = error ? "lm-alert is-error" : "lm-help";
    };
    return { dialog, signal: controller.signal, feedback };
  }
  function editChannel(existing) {
    const { dialog, signal, feedback } = setDialog(existing ? "edit" : "add", `<form id="ntf-editor" class="ntf-fields">
      ${labelInput("name", `<input class="lm-input" name="name" maxlength="80" required value="${escape(existing?.name)}">`)}
      ${labelInput("type", `<select class="lm-select" aria-label="${escape(t("type"))}" name="type" ${existing ? "disabled" : ""}>${Object.keys(typeNames).map(type => `<option value="${type}" ${type === existing?.type ? "selected" : ""}>${escape(typeTitle(type))}</option>`).join("")}</select>`)}
      <div data-fields class="ntf-fields"></div>
      <label class="lm-check"><input type="checkbox" name="enabled" ${existing?.enabled !== false ? "checked" : ""}> ${escape(t("enabled"))}</label>
      </form>`, `<button class="lm-btn lm-btn-primary" form="ntf-editor">${escape(t("save"))}</button>`);
    const form = dialog.querySelector("form"), select = form.elements.type;
    const renderFields = () => {
      dialog.querySelector("[data-fields]").innerHTML = fields[select.value].map(key => {
        if (key === "targetType") return labelInput(key, `<select class="lm-select" name="${key}"><option value="user">${escape(t("user"))}</option><option value="group" ${existing?.config[key] === "group" ? "selected" : ""}>${escape(t("group"))}</option></select>`);
        const secret = secretFields.has(key);
        return labelInput(key, `<input class="lm-input" autocomplete="off" name="${key}" type="${secret ? "password" : "text"}" placeholder="${secret && existing?.stored.includes(key) ? escape(t("unchanged")) : ""}" value="${secret ? "" : escape(existing?.config[key])}">`);
      }).join("") + (select.value === "qq-bot" ? `<p class="lm-help">${escape(t("qqLimit"))}</p>` : "");
    };
    select.onchange = renderFields;
    renderFields();
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = dialog.querySelector("[form=ntf-editor]");
      submit.disabled = true;
      try {
        const type = select.value;
        const config = Object.fromEntries(fields[type].flatMap(key => {
          const value = form.elements[key].value.trim();
          return secretFields.has(key) && !value ? [] : [[key, value]];
        }));
        await call(existing ? "channels/" + existing.id : "channels", existing ? "PUT" : "POST",
          { name: form.elements.name.value, enabled: form.elements.enabled.checked, type, config }, signal);
        dialog.close();
        notice("saved");
        await refresh();
      } catch (error) { feedback(error.message, true); }
      finally { submit.disabled = false; }
    };
  }
  function bindWeixin(id) {
    const { dialog, signal, feedback } = setDialog("weixinBind", `<p>${escape(t("weixinScan"))}</p>
      <div data-qr class="ntf-qr"></div><form hidden data-code>
      ${labelInput("weixinCode", '<input class="lm-input" name="code" inputmode="numeric" maxlength="8" required>')}
      <button class="lm-btn lm-btn-primary">${escape(t("save"))}</button></form>`,
      button("weixinRetry", "data-retry"));
    const retry = dialog.querySelector("[data-retry]");
    const qr = dialog.querySelector("[data-qr]");
    const form = dialog.querySelector("[data-code]");
    let attempt;
    async function loadQr() {
      attempt?.abort();
      const controller = new AbortController();
      attempt = controller;
      const pairingSignal = AbortSignal.any([signal, controller.signal]);
      form.hidden = true;
      retry.disabled = true;
      qr.replaceChildren();
      feedback("loading");
      try {
        const response = await call(`weixin/${id}/qr`, "POST", {}, pairingSignal);
        if (typeof response.qr !== "string" || !response.qr.trim()) throw new Error("weixinQrFailed");
        const canvas = document.createElement("canvas");
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", t("weixinQr"));
        const modules = QRCode.create(response.qr, { errorCorrectionLevel: "M" }).modules.size;
        const scale = Math.max(1, Math.floor(264 / (modules + 8)));
        await QRCode.toCanvas(canvas, response.qr, { scale, margin: 4, errorCorrectionLevel: "M" });
        if (pairingSignal.aborted) return;
        qr.replaceChildren(canvas);
        feedback("");
        retry.disabled = false;
        let code;
        while (!pairingSignal.aborted) {
          let result;
          try {
            result = await call(`weixin/${id}/status`, "POST", code ? { code } : {}, pairingSignal);
          } catch (error) {
            if (pairingSignal.aborted) return;
            if (!["network_error", "timeout", "Failed to fetch"].includes(error.message)) throw error;
            feedback("weixinPollFailed", true);
            await new Promise(resolve => setTimeout(resolve, 1400));
            continue;
          }
          feedback("");
          code = undefined;
          if (result.status === "confirmed") {
            dialog.close();
            await refresh();
            if (!sdk.signal.aborted) activateWeixin(id);
            return;
          }
          if (["expired", "verify_code_blocked", "binded_redirect"].includes(result.status)) {
            throw new Error("weixinExpired");
          }
          if (["need_verifycode", "confirmed_but_need_verifycode"].includes(result.status)) {
            form.hidden = false;
            code = await new Promise(resolve => {
              const abort = () => resolve(undefined);
              form.onsubmit = event => {
                event.preventDefault();
                pairingSignal.removeEventListener("abort", abort);
                resolve(form.elements.code.value);
              };
              pairingSignal.addEventListener("abort", abort, { once: true });
            });
            if (pairingSignal.aborted) return;
            form.hidden = true;
          }
          if (result.status === "scaned") feedback("weixinScanned");
          if (!pairingSignal.aborted) await new Promise(resolve => setTimeout(resolve, 800));
        }
      } catch (error) {
        if (pairingSignal.aborted) return;
        qr.replaceChildren();
        const problem = error?.message;
        feedback(copy[problem] ? problem : "weixinQrFailed", true);
      } finally {
        if (attempt === controller) retry.disabled = false;
      }
    }
    retry.onclick = () => void loadQr();
    void loadQr();
  }
  function activateWeixin(id) {
    const { dialog, signal, feedback } = setDialog("weixinActivate", `<p>${escape(t("weixinActivateHint"))}</p>`,button("weixinActivate", "data-activate", "lm-btn-primary"));
    const retry = dialog.querySelector("[data-activate]");
    retry.onclick = async () => {
      retry.disabled = true;
      feedback("loading");
      try {
        const response = await call(`weixin/${id}/activate`, "POST", {}, signal);
        if (response.ready) {
          dialog.close();
          notice("weixinReady");
          await refresh();
        } else feedback("weixinNoMessage");
      } catch (error) { feedback(error.message, true); }
      finally { retry.disabled = false; }
    };
  }
  async function bindQq(id) {
    const { dialog, signal, feedback } = setDialog("qqBind",
      `<p>${escape(t("qqHint"))}</p><strong data-code class="ntf-pair-code"></strong><p>${escape(t("qqLimit"))}</p>`);
    try {
      const result = await call(`qq/${id}/challenge`, "POST", {}, signal);
      dialog.querySelector("[data-code]").textContent = result.code;
      feedback("pairing");
      await call(`qq/${id}/bind`, "POST", {}, signal);
      dialog.close();
      notice("saved");
      await refresh();
    } catch (error) { feedback(error.message, true); }
  }
  function render() {
    if (sdk.signal.aborted) return;
    const section = container.querySelector(".loom-notify") ?? container.appendChild(document.createElement("section"));
    section.className = "loom-notify lm-page";
    const state = message ? `<p role="status" class="lm-alert ${messageError ? "is-error" : "is-info"}">${escape(t(message))}</p>` : "";
    if (!data) {
      section.innerHTML = `<h1 class="lm-title">${escape(t("title"))}</h1>${state || `<p>${escape(t("loading"))}</p>`}`;
      return;
    }
    section.innerHTML = `<header class="lm-page-head"><h1 class="lm-title">${escape(t("title"))}</h1>${button("add", "data-add", "lm-btn-primary")}</header>
      ${state}<section class="lm-card"><h2 class="lm-card-head">${escape(t("channels"))}</h2>
      ${data.channels.map(item => `<article class="lm-row" data-id="${item.id}">
        <div class="lm-row-main"><strong>${escape(item.name)}</strong><p class="lm-help">${escape(typeTitle(item.type))}
          · ${escape(t(item.enabled ? item.ready ? "ready" : "setup" : "disabled"))}</p></div>
        <div class="lm-actions">
          ${item.type === "weixin-ilink" ? button(item.bound ? "weixinRebind" : "weixinBind", "data-weixin") : ""}
          ${item.type === "weixin-ilink" && item.bound ? button("weixinActivate", "data-activate") : ""}
          ${item.type === "qq-bot" ? button("qqBind", "data-qq") : ""}
          ${button("test", `data-test ${!item.enabled || !item.ready ? "disabled" : ""}`)}
          ${button("edit", "data-edit")}${button("remove", "data-remove")}
        </div>
      </article>`).join("") || `<p class="lm-help">${escape(t("noChannels"))}</p>`}</section>
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("sendRules"))}</h2><form data-rules>
        <div class="lm-check-row">${["runFailed", "approvalRequested", "boardRuns"].map(key =>
          `<label class="lm-check"><input type="checkbox" name="${key}" ${data.settings[key] ? "checked" : ""}> ${escape(t(key))}</label>`).join("")}</div>
        <div class="ntf-settings-fields">${["quietStart", "quietEnd"].map(key => labelInput(key,
          `<input class="lm-input" type="time" name="${key}" value="${escape(data.settings[key])}">`)).join("")}
        ${labelInput("cooldown", `<input class="lm-input" type="number" name="cooldown" min="0" max="3600" value="${data.settings.cooldown}">`)}
        <button class="lm-btn">${escape(t("save"))}</button></div>
      </form></section>
      <section class="lm-card"><h2 class="lm-card-head">${escape(t("history"))}</h2>
      ${data.history.map(item => `<article class="lm-row"><div class="lm-row-main"><strong>${escape(item.name)}</strong>
        <p class="lm-help">${escape(new Date(item.at).toLocaleString(sdk.locale))} · ${item.latencyMs} ms</p></div>
        <span class="lm-badge ${item.ok ? "is-ok" : "is-danger"}">${escape(t(item.ok ? "accepted" : item.error || "failed"))}</span></article>`).join("") ||
        `<p class="lm-help">${escape(t("noHistory"))}</p>`}</section>`;
    section.querySelector("[data-add]").onclick = () => editChannel();
    const rules = section.querySelector("[data-rules]");
    rules.onsubmit = async event => {
      event.preventDefault();
      const payload = Object.fromEntries([...rules.querySelectorAll("input")].map(input =>
        [input.name, input.type === "checkbox" ? input.checked : input.type === "number" ? input.valueAsNumber : input.value]));
      try { await call("settings", "PUT", payload); notice("saved"); await refresh(); } catch (error) { report(error); }
    };
    for (const row of section.querySelectorAll("[data-id]")) {
      const item = data.channels.find(channel => channel.id === row.dataset.id);
      for (const [selector, handler] of Object.entries({
        "[data-edit]": () => editChannel(item),
        "[data-weixin]": () => bindWeixin(item.id),
        "[data-activate]": () => activateWeixin(item.id),
        "[data-qq]": () => bindQq(item.id),
        "[data-test]": async button => {
          button.disabled = true; button.textContent = t("loading");
          const result = await call(`channels/${item.id}/test`, "POST", {});
          notice(result.ok ? "accepted" : result.delivered[0]?.error ?? "failed", !result.ok);
          await refresh();
        },
        "[data-remove]": async () => {
          const { dialog, signal, feedback } = setDialog("remove", `<p>${escape(t("removeConfirm"))}</p>`,
            button("cancel", "data-cancel") + button("remove", "data-remove-confirm", "lm-btn-danger"));
          dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
          const confirm = dialog.querySelector("[data-remove-confirm]");
          confirm.onclick = async () => {
            confirm.disabled = true;
            try {
              await call("channels/" + item.id, "DELETE", undefined, signal);
              dialog.close();
              notice("saved");
              await refresh();
            } catch (error) { feedback(error.message, true); }
            finally { confirm.disabled = false; }
          };
        },
      })) {
        const action = row.querySelector(selector);
        if (action) action.onclick = () => Promise.resolve().then(() => handler(action)).catch(report);
      }
    }
  }
  const stop = sdk.onLocaleChange(render);
  render();
  void refresh().catch(report);
  return () => { stop(); container.querySelector("dialog")?.close(); style.remove(); container.replaceChildren(); };
}
