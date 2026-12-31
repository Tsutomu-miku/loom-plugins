import {patch} from "../ui/patch.js";
import { usePluginStyles } from "../ui/styles.js";
import QRCode from "qrcode";

const copy = {
  weixinTitle: ["微信渠道", "WeChat channel"],
  feishuTitle: ["飞书应用机器人", "Feishu app bot"],
  feishuWebhook: ["飞书群 Webhook", "Feishu group webhook"],
  feishuHelp: ["收发消息 · 在飞书自建应用中启用机器人，选择长连接，订阅 im.message.receive_v1。支持私聊和群内 @，接入对话需在 Loom Bot 安全设置中授权。", "Two-way · Enable the bot in your Feishu app. Subscribe to im.message.receive_v1 via persistent connection for DMs and group mentions. Authorize senders in Loom Bot security."],
  feishuPush: ["仅推送 · 使用群自定义机器人的 Webhook 地址。开启签名校验时填写签名密钥。", "Send only · Use a group bot webhook URL and its signing secret if signing is enabled."],
  feishuTarget: ["默认接收人或群（ou_ 或 oc_ 开头）", "Default Open ID (ou_) or Chat ID (oc_)"],
  feishuHint: ["开启入站后，默认接收人可留空。保存并连通后点击「私聊配对」，或填入此应用的 Open ID 或群 Chat ID。", "Leave the recipient empty for DM pairing after connecting, or enter this app’s Open ID or a group Chat ID."],
  feishuPair: ["私聊配对", "Pair via DM"],
  feishuPairHint: ["请在 90 秒内将下方配对码私发给飞书机器人，绑定为默认接收人。请勿转发或发到群里。", "DM this code to the bot within 90 seconds to bind the default recipient. Do not share it."],
  feishuExpired: ["配对码已过期，请重新配对。", "Code expired. Start pairing again."],
  invalid_feishu_app: ["请检查飞书 App ID（cli_ 开头）", "Check the Feishu App ID (cli_ prefix)"],
  feishu_new_app_required: ["更换应用请新建渠道，避免沿用原有授权", "Create a new channel when changing apps to keep authorizations separate."],
  duplicate_feishu_listener: ["这个应用已有入站连接", "This app already has a listener."],
  feishu_auth_failed: ["请检查飞书 App ID 和 App Secret", "Check Feishu App ID and App Secret."],
  feishu_bot_unavailable: ["请在飞书应用中启用机器人", "Enable the bot in Feishu."],
  feishu_not_ready: ["请先开启入站接收，等待连接就绪", "Enable inbound messages and wait for the connection."],
  feishu_target_required: ["关闭入站时请填写默认接收人或群", "Enter a default recipient for send-only channels."],
  feishu_connection_failed: ["飞书长连接失败，正在重试", "Retrying Feishu connection."],
  feishu_rejected: ["飞书未确认发送，请检查权限和接收范围", "Feishu did not confirm delivery. Check permissions and recipient scope."],
  invalid_target: ["接收人或群 ID 格式有误", "Invalid recipient or group ID."],
  missing_appid: ["请填写 App ID", "App ID required"],
  missing_appsecret: ["请填写 App Secret", "App Secret required"],
  qqTitle: ["QQ 渠道", "QQ channel"],
  webhookTitle: ["Webhook 渠道", "Webhook channels"],
  receive: ["入站接收", "Receive messages"],
  listening: ["正在监听入站", "Listening for messages"],
  receiveOff: ["未开启入站", "Receiving is off"],
  waitingReceive: ["正在连接", "Connecting"],
  mainTitle: ["通信渠道", "Channels"],
  signingSecret: ["OneBot 上报签名密钥", "OneBot event signing secret"],
  onebotHint: ["将下方上报地址填入 OneBot，配置相同的签名密钥。", "Configure the reporting URL and the same signing secret in OneBot."],
  weak_signing_secret: ["签名密钥至少 16 个字符", "Use a signing secret of at least 16 characters"],
  signing_secret_required: ["接收 OneBot 消息需要签名密钥", "A signing secret is required for OneBot reports"],
  duplicate_qq_listener: ["该 AppID 已启用 Gateway 接收", "This AppID already has an active Gateway listener"],
  unbind: ["解绑", "Unbind"],
  unbindConfirm: ["解除该微信渠道绑定？", "Unbind this WeChat channel?"],
  inbound: ["最近接收", "Last received"],
  lastPoll: ["最近轮询成功", "Last successful poll"], pollFailures: ["连续失败", "Consecutive failures"],
  outbound: ["最近发送", "Last sent"],
  history: ["最近投递", "Recent deliveries"],
  reply: ["回复", "Reply"], targeted: ["指定会话", "Targeted"], default: ["默认接收人", "Default recipient"],
  age: ["凭据已使用", "Context age"], unknownAge: ["凭据时间未知", "Context age unknown"],
  typingTicket: ["输入态凭证", "Typing ticket"],
  typingStart: ["开始输入态", "Typing started"],
  typingStop: ["停止输入态", "Typing stopped"],
  connecting: ["连接中", "Connecting"],
  multiPurpose: ["可供通知中心或其他插件独立使用。", "Available to the notification center and other plugins."],
  channels: ["渠道", "Channels"], add: ["添加渠道", "Add channel"], edit: ["编辑", "Edit"],
  remove: ["删除", "Delete"], removeConfirm: ["删除此通知渠道？", "Delete this notification channel?"],
  test: ["发送测试消息", "Send test message"], enabled: ["已启用", "Enabled"], disabled: ["已停用", "Disabled"],
  name: ["名称", "Name"], type: ["渠道类型", "Channel type"], save: ["保存", "Save"],
  cancel: ["取消", "Cancel"], close: ["关闭", "Close"], noChannels: ["还没有渠道", "No channels configured"],
  accepted: ["渠道已接受", "Accepted by channel"],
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
  "feishu-bot": "Feishu App", "weixin-ilink": "微信 iLink", "qq-bot": "QQ Bot", wxpusher: "WxPusher", pushplus: "PushPlus",
  serverchan: "Server酱³", "wecom-app": "WeCom", "qq-onebot": "OneBot v11", "feishu-webhook": "Feishu", "generic-webhook": "Webhook",
};
const fields = {
  "feishu-bot": ["appId", "appSecret", "target"],
  "weixin-ilink": [], "qq-bot": ["appId", "appSecret", "openid", "targetType"],
  wxpusher: ["token", "target"], pushplus: ["token", "target"], serverchan: ["token"],
  "wecom-app": ["corpId", "agentId", "token", "target", "url"],
  "qq-onebot": ["url", "token", "target", "targetType", "signingSecret"], "feishu-webhook": ["url", "token"], "generic-webhook": ["url", "token"],
};
const secretFields = new Set(["token", "appSecret", "url", "signingSecret"]);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

const optionsByPlatform = {
  weixin: ["weixin-ilink"],
  feishu: ["feishu-bot"],
  qq: ["qq-bot", "qq-onebot"],
  webhook: ["wxpusher", "pushplus", "serverchan", "wecom-app", "feishu-webhook", "generic-webhook"],
};

function mountProvider(container, sdk, platform, feishuHook = false) {
  const app = platform === "feishu";
  const typeOptions = feishuHook ? ["feishu-webhook"] : optionsByPlatform[platform];
  let data, message = "", messageError = false;
  const t = key => copy[key]?.[sdk.locale === "en" ? 1 : 0] ?? key;
  const typeTitle = type => type === "weixin-ilink" && sdk.locale === "en" ? "WeChat iLink" : typeNames[type];
  const call = (path, method = "GET", body, signal) => sdk.apiResponse(platform + "/" + path, { method, body }, signal).then(response => response.json());
  const notice = (key, error = false) => { message = key; messageError = error; };
  const button = (text, attributes = "", variant = "lm-btn-sm") => `<button type="button" class="lm-btn ${variant}" ${attributes}>${escape(t(text))}</button>`;
  const fieldName = key => app ? ({ appId: "App ID", appSecret: "App Secret", target: t("feishuTarget") }[key] ?? t(key)) : t(key);
  const labelInput = (key, html) => `<label class="lm-field"><span class="lm-label">${escape(fieldName(key))}</span>${html}</label>`;
  function history(item) {
    if (!item.recentOutbound?.length) return "";
    return `<details class="lm-help"><summary>${escape(t("history"))} (${item.recentOutbound.length})</summary>
      ${item.recentOutbound.map(row => {
        const age = row.contextAgeSeconds;
        const context = item.type !== "weixin-ilink" ? "" : Number.isSafeInteger(age)
          ? t("age") + " " + Math.floor(age / 3600) + "h " + Math.floor(age % 3600 / 60) + "m" : t("unknownAge");
        const fields = [new Date(row.at).toLocaleString(sdk.locale), t(row.kind), t(row.ok ? "accepted" : "failed"),
          row.error, row.latencyMs + " ms", context, "#" + row.deliveryId.slice(0, 8)];
        return `<p>${escape(fields.filter(Boolean).join(" · "))}</p>`;
      }).join("")}</details>`;
  }
  function refresh() {
    return call("settings").then(result => { data = result; if (feishuHook) data.channels = result.channels.filter(item => item.type === "feishu-webhook"); render(); });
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
      node.className = error ? "lm-banner is-error" : "lm-help";
    };
    return { dialog, signal: controller.signal, feedback };
  }
  function editChannel(existing) {
    const { dialog, signal, feedback } = setDialog(existing ? "edit" : "add", `<form id="ntf-editor" class="ntf-fields">
      ${labelInput("name", `<input class="lm-input" name="name" maxlength="80" required value="${escape(existing?.name)}">`)}
      ${labelInput("type", `<select class="lm-select" aria-label="${escape(t("type"))}" name="type" ${existing ? "disabled" : ""}>${typeOptions.map(type => `<option value="${type}" ${type === existing?.type ? "selected" : ""}>${escape(typeTitle(type))}</option>`).join("")}</select>`)}
      <div data-fields class="ntf-fields"></div>
      <div class="lm-check-row">
      <label class="lm-switch"><input type="checkbox" role="switch" class="lm-toggle" name="enabled" ${existing?.enabled !== false ? "checked" : ""}> ${escape(t("enabled"))}</label>${platform !== "webhook" ? `<label class="lm-switch"><input type="checkbox" class="lm-toggle" role="switch" name="receive" ${(existing?.receive ?? (app || platform === "weixin")) ? "checked" : ""}> ${escape(t("receive"))}</label>` : ""}
      </div>
      </form>`, `<button class="lm-btn lm-btn-primary" form="ntf-editor">${escape(t("save"))}</button>`);
    const form = dialog.querySelector("form"), select = form.elements.type;
    const renderFields = () => {
      dialog.querySelector("[data-fields]").innerHTML = fields[select.value].map(key => {
        if (key === "targetType") return labelInput(key, `<select class="lm-select" name="${key}"><option value="user">${escape(t("user"))}</option><option value="group" ${existing?.config[key] === "group" ? "selected" : ""}>${escape(t("group"))}</option></select>`);
        const secret = secretFields.has(key);
        return labelInput(key, `<input class="lm-input" autocomplete="off" name="${key}" ${app && (key === "appId" || (key === "appSecret" && !existing)) ? "required" : ""} ${app && key === "appId" && existing ? "readonly" : ""} type="${secret ? "password" : "text"}" placeholder="${secret && existing?.stored.includes(key) ? escape(t("unchanged")) : ""}" value="${secret ? "" : escape(existing?.config[key])}">`);
      }).join("") + (app ? `<p class="lm-help">${escape(t("feishuHint"))}</p>` : "") + (select.value === "qq-bot" ? `<p class="lm-help">${escape(t("qqLimit"))}</p>` : "");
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
          { name: form.elements.name.value, enabled: form.elements.enabled.checked, receive: form.elements.receive?.checked, type, config }, signal);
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
        await QRCode.toCanvas(canvas, response.qr, { scale, margin: 4, errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#ffffff" } });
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
  async function pairFeishu(id) {
    const { dialog, signal, feedback } = setDialog("feishuPair",
      `<p>${escape(t("feishuPairHint"))}</p><strong class="ntf-pair-code" data-code></strong>`);
    try {
      const result = await call("channels/" + id + "/pair", "POST", {}, signal);
      dialog.addEventListener("close", () => {
        void call("channels/" + id + "/pair/" + result.challengeId, "DELETE").catch(() => {});
      }, { once: true });
      dialog.querySelector("[data-code]").textContent = result.code;
      const until = Date.now() + 90000;
      while (!signal.aborted && Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        if (signal.aborted) return;
        const current = await call("settings", "GET", undefined, signal);
        if (current.channels.some(item => item.id === id && item.ready)) {
          dialog.close();
          notice("saved");
          await refresh();
          return;
        }
      }
      dialog.querySelector("[data-code]").textContent = "";
      feedback("feishuExpired", true);
    } catch (error) { feedback(error.message, true); }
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
  function confirmChannel(action, prompt, name, submit) {
    const { dialog, signal, feedback } = setDialog(action, `<p>${escape(t(prompt))}</p><strong>${escape(name)}</strong>`,
      button("cancel", "data-cancel autofocus") + button(action, "data-confirm", "lm-btn-destructive"));
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    const confirm = dialog.querySelector("[data-confirm]");
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        await submit(signal);
        dialog.close();
        notice("saved");
        await refresh();
      } catch (error) { feedback(error.message, true); }
      finally { confirm.disabled = false; }
    };
  }
  function render() {
    if (sdk.signal.aborted) return;
    const section = container.querySelector(".loom-notify") ?? container.appendChild(document.createElement("section"));
    section.className = "loom-notify lm-page";
    const state = message ? `<p role="status" class="lm-banner ${messageError ? "is-error" : "is-info"}">${escape(t(message))}</p>` : "";
    if (!data) {
      section.innerHTML = `${state || `<p>${escape(t("loading"))}</p>`}`;
      return;
    }
    patch(section, `${state}<section class="lm-card"><header class="lm-card-head"><h2>${escape(t(feishuHook ? "feishuWebhook" : platform + "Title"))}</h2>${button("add", "data-add", "lm-btn-primary")}</header>
      ${app || feishuHook ? `<p class="lm-help">${escape(t(app ? "feishuHelp" : "feishuPush"))}</p>` : ""}
      ${data.channels.map(item => `<article class="lm-row lm-setting-row" data-key="${escape(item.id)}" data-id="${escape(item.id)}">
        <div class="lm-row-main"><strong>${escape(item.name)}</strong>
          <p class="lm-help">${escape(typeTitle(item.type))}
          <span class="lm-badge ${item.enabled&&item.ready?"is-ok":""}">${escape(t(item.enabled ? item.ready ? "ready" : "setup" : "disabled"))}</span>
          ${platform !== "webhook" ? " · " + escape(t(!item.receive ? "receiveOff" : item.connection === "ready" || item.type === "qq-onebot" ? "listening" : "waitingReceive")) : ""}</p>
          ${item.receiveError ? `<p class="lm-help">${escape(t(item.receiveError))}</p>` : ""}
          <details class="ntf-diagnostics"><summary>${sdk.locale==="en"?"Connection diagnostics":"连接诊断"}</summary>
          ${item.polling?.lastSuccess ? `<p class="lm-help">${escape(t("lastPoll"))} · ${escape(new Date(item.polling.lastSuccess).toLocaleString(sdk.locale))}</p>` : ""}
          ${item.polling?.failures ? `<p class="lm-help">${escape(t("pollFailures"))} · ${escape(item.polling.failures)}${item.polling.lastFailure?.providerCode !== undefined ? " · " + escape(item.polling.lastFailure.providerCode) : ""}</p>` : ""}
          ${item.endpoint ? `<p class="lm-help">${escape(t("onebotHint"))}</p><code>${escape(location.origin+item.endpoint)}</code>` : ""}
          ${item.lastInbound?.at ? `<p class="lm-help">${escape(t("inbound"))} · ${escape(new Date(item.lastInbound.at).toLocaleString(sdk.locale))}</p>` : ""}
          ${item.lastOutbound?.at ? `<p class="lm-help">${escape(t("outbound"))} · ${escape(new Date(item.lastOutbound.at).toLocaleString(sdk.locale))} · ${escape(t(item.lastOutbound.ok ? "accepted" : item.lastOutbound.error || "failed"))}</p>` : ""}
          ${history(item)}
          ${[["ticket", "typingTicket"], ["start", "typingStart"], ["stop", "typingStop"]].map(([phase, caption]) => {
            const info = item.lastTyping?.[phase];
            return info?.at ? `<p class="lm-help">${escape(t(caption))} · ${escape(new Date(info.at).toLocaleString(sdk.locale))} · ${escape(t(info.ok ? "accepted" : info.error || "failed"))}</p>` : "";
          }).join("")}</details>
        </div>
        <div class="lm-actions">
          ${platform !== "webhook" ? `<label class="lm-switch"><input type="checkbox" role="switch" class="lm-toggle" data-receive ${item.receive ? "checked" : ""}> ${escape(t("receive"))}</label>` : ""}
          ${item.type === "weixin-ilink" ? button(item.bound ? "weixinRebind" : "weixinBind", "data-weixin") : ""}
          ${item.type === "weixin-ilink" && item.bound ? button("weixinActivate", "data-activate") + button("unbind", "data-unbind") : ""}
          ${app && !item.ready && item.receive && item.enabled ? button("feishuPair", "data-feishu") : ""}
          ${item.type === "qq-bot" ? button("qqBind", "data-qq") : ""}
          ${button("test", `data-test ${!item.enabled || !item.ready ? "disabled" : ""}`)}
          ${button("edit", "data-edit")}${button("remove", "data-remove")}
        </div>
      </article>`).join("") || `<p class="lm-empty">${escape(t("noChannels"))}</p>`}</section>`);
    section.querySelector("[data-add]").onclick = () => editChannel();
    for (const row of section.querySelectorAll("[data-id]")) {
      const item = data.channels.find(channel => channel.id === row.dataset.id);
      const receive = row.querySelector("[data-receive]");
      if (receive) receive.onchange = async () => {
        receive.disabled = true;
        try { await call("channels/" + item.id + "/receive", "PATCH", { receive: receive.checked }); await refresh(); }
        catch (failure) { receive.checked = item.receive; report(failure); }
        finally { receive.disabled = false; }
      };
      for (const [selector, handler] of Object.entries({
        "[data-edit]": () => editChannel(item),
        "[data-weixin]": () => bindWeixin(item.id),
        "[data-activate]": () => activateWeixin(item.id),
        "[data-feishu]": () => pairFeishu(item.id),
        "[data-qq]": () => bindQq(item.id),
        "[data-test]": async button => {
          button.disabled = true; button.textContent = t("loading");
          const result = await call(`channels/${item.id}/test`, "POST", {});
          notice(result.ok ? "accepted" : result.error ?? "failed", !result.ok);
          await refresh();
        },
        "[data-unbind]": () => confirmChannel("unbind", "unbindConfirm", item.name, async signal => {
          await call(`weixin/${item.id}/unbind`, "POST", {}, signal);
        }),
        "[data-remove]": () => confirmChannel("remove", "removeConfirm", item.name, async signal => {
          await call("channels/" + item.id, "DELETE", undefined, signal);
        }),
      })) {
        const action = row.querySelector(selector);
        if (action) action.onclick = () => Promise.resolve().then(() => handler(action)).catch(report);
      }
    }
  }
  const stop = sdk.onLocaleChange(render);
  const timer = setInterval(() => {
    if (!document.hidden && !container.contains(document.activeElement) && !container.querySelector("details[open]")) void refresh().catch(report);
  }, 10000);
  render();
  void refresh().catch(report);
  return () => { clearInterval(timer); stop(); container.querySelector("dialog")?.close(); container.replaceChildren(); };
}

export function mount(container, sdk) {
  usePluginStyles(container, sdk, "channels", import.meta.url);
  const tabs = document.createElement("div");
  tabs.className = "lm-tabs";
  tabs.setAttribute("role", "group");
  const panel = document.createElement("div");
  const page = document.createElement("section");
  page.className = "lm-page";
  const header = document.createElement("header"), title = document.createElement("h1"), subtitle = document.createElement("p");
  title.className = "lm-title"; subtitle.className = "lm-subtitle";
  header.className = "lm-page-head";
  if (!sdk.embedded) header.append(title);
  header.append(subtitle); page.append(header, tabs, panel); container.replaceChildren(page);
  let platform, dispose, controller;
  function show(next) {
    const language = sdk.locale === "en" ? 1 : 0;
    title.textContent = copy.mainTitle[language]; subtitle.textContent = copy.multiPurpose[language];
    if (next !== platform) {
      controller?.abort();
      dispose?.();
      controller = new AbortController();
      platform = next;
      const scoped = { ...sdk, get locale() { return sdk.locale; }, signal: AbortSignal.any([sdk.signal, controller.signal]) };
      if (platform === "feishu") {
        const bot = document.createElement("div"), hook = document.createElement("div");
        panel.className = "lm-page";
        panel.replaceChildren(bot, hook);
        const stopBot = mountProvider(bot, scoped, platform);
        const stopHook = mountProvider(hook, scoped, "webhook", true);
        dispose = () => { stopBot(); stopHook(); panel.replaceChildren(); panel.className = ""; };
      } else dispose = mountProvider(panel, scoped, platform);
    }
    tabs.replaceChildren(...Object.entries({ weixin: sdk.locale === "en" ? "WeChat" : "微信", qq: "QQ", feishu: sdk.locale === "en" ? "Feishu" : "飞书", webhook: "Webhook" }).map(([kind, label]) => {
      const button = document.createElement("button");
      button.className = "lm-tab";
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-pressed", String(kind === platform));
      button.classList.toggle("active", kind === platform);
      button.onclick = () => show(kind);
      return button;
    }));
  }
  const stop = sdk.onLocaleChange(() => show(platform));
  show("weixin");
  return () => { stop(); controller.abort(); dispose?.(); container.replaceChildren(); };
}
