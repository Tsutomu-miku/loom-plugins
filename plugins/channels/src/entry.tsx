import { Switch } from "@loom/plugin-ui";
import { useEffect, useState, useRef } from "react";
import { Radio, Plus, Trash2, Pencil } from "lucide-react";
import {
  Button,
  Card,
  EmptyState,
  Skeleton,
  Badge,
  mountPlugin,
  type SDK,
  useSDK,
  useToast,
} from "@loom/plugin-ui";
import {
  Workbench,
  useText,
  useActions,
  Failure,
  Navigation,
  Choice,
  Modal,
  Field,
  Toggle,
  useRead,
  values,
} from "../../../packages/plugin-ui/workbench";
import QRCode from "qrcode";

const copy = {
  weixinTitle: ["微信渠道", "WeChat channel"],
  feishuTitle: ["飞书应用机器人", "Feishu app bot"],
  feishuWebhook: ["飞书群 Webhook", "Feishu group webhook"],
  feishuHelp: [
    "收发消息 · 在飞书自建应用中启用机器人，选择长连接，订阅 im.message.receive_v1。支持私聊和群内 @，接入对话需在 Loom Bot 安全设置中授权。",
    "Two-way · Enable the bot in your Feishu app. Subscribe to im.message.receive_v1 via persistent connection for DMs and group mentions. Authorize senders in Loom Bot security.",
  ],
  feishuPush: [
    "仅推送 · 使用群自定义机器人的 Webhook 地址。开启签名校验时填写签名密钥。",
    "Send only · Use a group bot webhook URL and its signing secret if signing is enabled.",
  ],
  feishuTarget: ["默认接收人或群（ou_ 或 oc_ 开头）", "Default Open ID (ou_) or Chat ID (oc_)"],
  feishuHint: [
    "开启入站后，默认接收人可留空。保存并连通后点击「私聊配对」，或填入此应用的 Open ID 或群 Chat ID。",
    "Leave the recipient empty for DM pairing after connecting, or enter this app’s Open ID or a group Chat ID.",
  ],
  feishuPair: ["私聊配对", "Pair via DM"],
  feishuPairHint: [
    "请在 90 秒内将下方配对码私发给飞书机器人，绑定为默认接收人。请勿转发或发到群里。",
    "DM this code to the bot within 90 seconds to bind the default recipient. Do not share it.",
  ],
  feishuExpired: ["配对码已过期，请重新配对。", "Code expired. Start pairing again."],
  invalid_feishu_app: ["请检查飞书 App ID（cli_ 开头）", "Check the Feishu App ID (cli_ prefix)"],
  feishu_new_app_required: [
    "更换应用请新建渠道，避免沿用原有授权",
    "Create a new channel when changing apps to keep authorizations separate.",
  ],
  duplicate_feishu_listener: ["这个应用已有入站连接", "This app already has a listener."],
  feishu_auth_failed: ["请检查飞书 App ID 和 App Secret", "Check Feishu App ID and App Secret."],
  feishu_bot_unavailable: ["请在飞书应用中启用机器人", "Enable the bot in Feishu."],
  feishu_not_ready: [
    "请先开启入站接收，等待连接就绪",
    "Enable inbound messages and wait for the connection.",
  ],
  feishu_target_required: [
    "关闭入站时请填写默认接收人或群",
    "Enter a default recipient for send-only channels.",
  ],
  feishu_connection_failed: ["飞书长连接失败，正在重试", "Retrying Feishu connection."],
  feishu_rejected: [
    "飞书未确认发送，请检查权限和接收范围",
    "Feishu did not confirm delivery. Check permissions and recipient scope.",
  ],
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
  onebotHint: [
    "将下方上报地址填入 OneBot，配置相同的签名密钥。",
    "Configure the reporting URL and the same signing secret in OneBot.",
  ],
  weak_signing_secret: ["签名密钥至少 16 个字符", "Use a signing secret of at least 16 characters"],
  signing_secret_required: [
    "接收 OneBot 消息需要签名密钥",
    "A signing secret is required for OneBot reports",
  ],
  duplicate_qq_listener: [
    "该 AppID 已启用 Gateway 接收",
    "This AppID already has an active Gateway listener",
  ],
  unbind: ["解绑", "Unbind"],
  unbindConfirm: ["解除该微信渠道绑定？", "Unbind this WeChat channel?"],
  inbound: ["最近接收", "Last received"],
  lastPoll: ["最近轮询成功", "Last successful poll"],
  pollFailures: ["连续失败", "Consecutive failures"],
  outbound: ["最近发送", "Last sent"],
  history: ["最近投递", "Recent deliveries"],
  reply: ["回复", "Reply"],
  targeted: ["指定会话", "Targeted"],
  default: ["默认接收人", "Default recipient"],
  age: ["凭据已使用", "Context age"],
  unknownAge: ["凭据时间未知", "Context age unknown"],
  typingTicket: ["输入态凭证", "Typing ticket"],
  typingStart: ["开始输入态", "Typing started"],
  typingStop: ["停止输入态", "Typing stopped"],
  connecting: ["连接中", "Connecting"],
  multiPurpose: [
    "可供通知中心或其他插件独立使用。",
    "Available to the notification center and other plugins.",
  ],
  channels: ["渠道", "Channels"],
  add: ["添加渠道", "Add channel"],
  edit: ["编辑", "Edit"],
  remove: ["删除", "Delete"],
  removeConfirm: ["删除此通知渠道？", "Delete this notification channel?"],
  test: ["发送测试消息", "Send test message"],
  enabled: ["已启用", "Enabled"],
  disabled: ["已停用", "Disabled"],
  name: ["名称", "Name"],
  type: ["渠道类型", "Channel type"],
  save: ["保存", "Save"],
  cancel: ["取消", "Cancel"],
  close: ["关闭", "Close"],
  noChannels: ["还没有渠道", "No channels configured"],
  accepted: ["渠道已接受", "Accepted by channel"],
  failed: ["投递失败", "Delivery failed"],
  saved: ["已保存", "Saved"],
  appId: ["QQ AppID", "QQ AppID"],
  appSecret: ["QQ AppSecret", "QQ AppSecret"],
  openid: ["目标 OpenID（可选）", "Target OpenID (optional)"],
  targetType: ["目标类型", "Recipient type"],
  user: ["私聊", "Direct message"],
  group: ["群聊", "Group"],
  token: ["渠道令牌或签名密钥", "Channel token or signing secret"],
  target: ["接收者", "Recipient"],
  corpId: ["企业 ID", "Company ID"],
  agentId: ["应用 ID", "Agent ID"],
  url: ["地址", "Endpoint URL"],
  unchanged: ["已保存，留空沿用", "Stored. Leave blank to keep it."],
  weixinBind: ["扫码绑定", "Scan to bind"],
  weixinRebind: ["重新绑定", "Rebind"],
  weixinRetry: ["重新获取二维码", "Get a new QR code"],
  weixinQr: ["微信绑定二维码", "WeChat pairing QR code"],
  weixinPollFailed: ["暂时无法查看扫码状态，正在重试。", "Could not check pairing status. Retrying."],
  weixinQrFailed: ["二维码加载失败，请重新获取。", "Could not load the QR code. Try again."],
  weixinScan: ["请用微信扫描二维码并确认。", "Scan the QR code in WeChat and confirm."],
  weixinScanned: ["已扫码，请在微信中确认。", "Code scanned. Confirm in WeChat."],
  weixinCode: ["输入微信显示的验证码", "Enter the verification code shown in WeChat"],
  weixinExpired: [
    "当前二维码已失效，请关闭后重新绑定。",
    "The QR code expired. Close and start binding again.",
  ],
  weixinActivate: ["读取激活消息", "Read activation message"],
  weixinActivateHint: [
    "请先从绑定的微信账号给机器人发送一条消息，然后点击读取激活消息。",
    "Send the bot a message from the bound WeChat account, then read the activation message.",
  ],
  weixinNoMessage: ["还没有收到激活消息，可重试。", "No activation message yet. You can retry."],
  weixinReady: ["微信已激活", "WeChat conversation is active"],
  qqBind: ["绑定 QQ 目标", "Pair QQ recipient"],
  qqHint: [
    "把此配对码私发给机器人，或在群里 @ 机器人并发送此配对码。",
    "DM this code to the bot, or mention the bot with the code in a group.",
  ],
  qqLimit: [
    "QQ 可能拒绝没有近期互动或超额的主动消息。",
    "QQ may reject proactive messages without recent interaction or when a limit is reached.",
  ],
  pairing: ["正在等待配对消息…", "Waiting for the pairing message…"],
  loading: ["请求中…", "Working…"],
  ready: ["可发送", "Ready"],
  setup: ["待绑定或激活", "Pairing or activation required"],
  timeout: ["渠道请求超时", "Channel request timed out"],
  network_error: ["无法连接渠道", "Could not connect to channel"],
  provider_rejected: [
    "渠道拒绝了请求，请检查配置或接收范围",
    "Provider rejected the request. Check the configuration and recipient.",
  ],
  qq_proactive_denied: [
    "QQ 拒绝主动消息，请先与机器人互动并检查授权",
    "QQ rejected the proactive message. Interact with the bot and check its permissions.",
  ],
  weixin_delivery_unconfirmed: [
    "微信未返回消息编号，手机端收件未确认",
    "WeChat returned no message ID. Receipt on the phone is unconfirmed.",
  ],
  qq_pairing_timeout: ["配对超时，请重新生成配对码", "Pairing timed out. Generate a new code."],
};
const typeNames: Record<string, string> = {
  "feishu-bot": "Feishu App",
  "weixin-ilink": "微信 iLink",
  "qq-bot": "QQ Bot",
  wxpusher: "WxPusher",
  pushplus: "PushPlus",
  serverchan: "Server酱³",
  "wecom-app": "WeCom",
  "qq-onebot": "OneBot v11",
  "feishu-webhook": "Feishu",
  "generic-webhook": "Webhook",
};
const fields: Record<string, string[]> = {
  "feishu-bot": ["appId", "appSecret", "target"],
  "weixin-ilink": [],
  "qq-bot": ["appId", "appSecret", "openid", "targetType"],
  wxpusher: ["token", "target"],
  pushplus: ["token", "target"],
  serverchan: ["token"],
  "wecom-app": ["corpId", "agentId", "token", "target", "url"],
  "qq-onebot": ["url", "token", "target", "targetType", "signingSecret"],
  "feishu-webhook": ["url", "token"],
  "generic-webhook": ["url", "token"],
};
const secretFields = new Set(["token", "appSecret", "url", "signingSecret"]);
const optionsByPlatform: Record<string, string[]> = {
  weixin: ["weixin-ilink"],
  feishu: ["feishu-bot"],
  qq: ["qq-bot", "qq-onebot"],
  webhook: ["wxpusher", "pushplus", "serverchan", "wecom-app", "feishu-webhook", "generic-webhook"],
};

type EventInfo = { at: string; ok: boolean; error?: string };
type Channel = {
  id: string;
  type: string;
  name: string;
  config: Record<string, string>;
  stored: string[];
  ready: boolean;
  bound: boolean;
  receive: boolean;
  enabled: boolean;
  connection: string;
  receiveError?: string;
  endpoint?: string;
  lastInbound?: EventInfo;
  lastOutbound?: EventInfo;
  lastTyping?: Record<string, EventInfo>;
  polling?: { lastSuccess?: string; failures?: number; lastFailure?: { providerCode: number } };
  recentOutbound?: (EventInfo & {
    contextAgeSeconds?: number;
    deliveryId: string;
    kind: string;
    latencyMs: number;
  })[];
};
function Diagnostics({ item: x }: { item: Channel }) {
  const t = useText(copy),
    sdk = useSDK(),
    stamp = (v: string) => new Date(v).toLocaleString(sdk.locale);
  return (
    <details className="lm-help">
      <summary>{t("连接诊断", "Connection diagnostics")}</summary>
      {x.polling?.lastSuccess && (
        <p>
          {t("lastPoll")} · {stamp(x.polling.lastSuccess)}
        </p>
      )}
      {!!x.polling?.failures && (
        <p>
          {t("pollFailures")} · {x.polling.failures} {x.polling.lastFailure?.providerCode}
        </p>
      )}
      {x.endpoint && (
        <p>
          {t("onebotHint")} <code>{location.origin + x.endpoint}</code>
        </p>
      )}
      {x.lastInbound && (
        <p>
          {t("inbound")} · {stamp(x.lastInbound.at)}
        </p>
      )}
      {x.lastOutbound && (
        <p>
          {t("outbound")} · {stamp(x.lastOutbound.at)} ·{" "}
          {t(x.lastOutbound.ok ? "accepted" : x.lastOutbound.error || "failed")}
        </p>
      )}
      {[
        ["ticket", "typingTicket"],
        ["start", "typingStart"],
        ["stop", "typingStop"],
      ].map(([phase, key]) => {
        const info = x.lastTyping?.[phase];
        return (
          info && (
            <p key={phase}>
              {t(key)} · {stamp(info.at)} · {t(info.ok ? "accepted" : info.error || "failed")}
            </p>
          )
        );
      })}
      {!!x.recentOutbound?.length && (
        <details>
          <summary>
            {t("history")} ({x.recentOutbound.length})
          </summary>
          {x.recentOutbound.map((r) => (
            <p key={r.deliveryId}>
              {[
                stamp(r.at),
                t(r.kind),
                t(r.ok ? "accepted" : "failed"),
                r.error,
                r.latencyMs + " ms",
                x.type === "weixin-ilink"
                  ? typeof r.contextAgeSeconds === "number"
                    ? t("age") +
                      " " +
                      Math.floor(r.contextAgeSeconds / 3600) +
                      "h " +
                      Math.floor((r.contextAgeSeconds % 3600) / 60) +
                      "m"
                    : t("unknownAge")
                  : "",
                "#" + r.deliveryId.slice(0, 8),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ))}
        </details>
      )}
    </details>
  );
}
type Mode = "weixinBind" | "weixinActivate" | "qqBind" | "feishuPair";
function Pair({
  mode,
  id,
  done,
  close,
}: {
  mode: Mode;
  id: string;
  done: (activate?: boolean) => void;
  close: () => void;
}) {
  const t = useText(copy),
    sdk = useSDK(),
    qr = useRef<HTMLCanvasElement>(null),
    [attempt, retry] = useState(0),
    [msg, status] = useState(""),
    [code, show] = useState(""),
    [visible, display] = useState(false);
  const [verify, ask] = useState<(code: string) => void>(),
    a = useActions(t);
  useEffect(() => {
    if (mode === "weixinActivate") return;
    const c = new AbortController(),
      signal = c.signal;
    let revoke = "";
    const request = async (path: string, body?: Record<string, string>) => {
      const r = await sdk.apiResponse(path, { method: body ? "POST" : "GET", body }, signal);
      return r.json() as Promise<{
        qr?: string;
        code: string;
        status: string;
        challengeId: string;
        channels: Channel[];
      }>;
    };
    const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const go = async () => {
      status("loading");
      display(false);
      ask(undefined);
      if (mode === "qqBind") {
        const result = await request("qq/qq/" + id + "/challenge", {});
        signal.throwIfAborted();
        show(result.code);
        status("pairing");
        await request("qq/qq/" + id + "/bind", {});
        if (!signal.aborted) done();
        return;
      }
      if (mode === "feishuPair") {
        const path = "feishu/channels/" + id + "/pair",
          r = await request(path, {});
        revoke = path + "/" + encodeURIComponent(r.challengeId);
        if (signal.aborted) {
          void sdk.apiFetch(revoke, { method: "DELETE" }).catch(() => {});
          return;
        }
        show(r.code);
        status("");
        const deadline = Date.now() + 90000;
        while (Date.now() < deadline) {
          await delay(2000);
          signal.throwIfAborted();
          const cur = await request("feishu/settings");
          if (cur.channels.some((x) => x.id === id && x.ready)) {
            if (!signal.aborted) done();
            return;
          }
        }
        show("");
        status("feishuExpired");
        return;
      }
      const base = "weixin/weixin/" + id + "/",
        r = await request(base + "qr", {});
      if (!r.qr?.trim() || !qr.current) throw Error("weixinQrFailed");
      signal.throwIfAborted();
      const n = QRCode.create(r.qr, { errorCorrectionLevel: "M" }).modules.size;
      await QRCode.toCanvas(qr.current, r.qr, {
        scale: Math.max(1, Math.floor(264 / (n + 8))),
        margin: 4,
        errorCorrectionLevel: "M",
      });
      signal.throwIfAborted();
      display(true);
      status("");
      let input = "";
      while (!signal.aborted) {
        let state: string;
        try {
          state = (await request(base + "status", input ? { code: input } : {})).status;
        } catch (e) {
          if (!(e instanceof Error) || !["network_error", "timeout", "Failed to fetch"].includes(e.message))
            throw e;
          status("weixinPollFailed");
          await delay(1400);
          continue;
        }
        signal.throwIfAborted();
        input = "";
        if (state === "confirmed") {
          done(true);
          return;
        }
        if (["expired", "verify_code_blocked", "binded_redirect"].includes(state))
          throw Error("weixinExpired");
        status(state === "scaned" ? "weixinScanned" : "");
        if (["need_verifycode", "confirmed_but_need_verifycode"].includes(state)) {
          input = await new Promise<string>((resolve) => {
            ask(() => resolve);
            signal.addEventListener("abort", () => resolve(""), { once: true });
          });
          if (signal.aborted) return;
          ask(undefined);
        }
        await delay(800);
      }
    };
    void go().catch((e) => {
      if (!signal.aborted) {
        display(false);
        status(e.message || "failed");
      }
    });
    return () => {
      c.abort();
      if (revoke) void sdk.apiFetch(revoke, { method: "DELETE" }).catch(() => {});
    };
  }, [sdk, mode, id, attempt, done]);
  return (
    <Modal title={t(mode)} close={close}>
      <div className="stack">
        <p>
          {t(
            {
              weixinBind: "weixinScan",
              weixinActivate: "weixinActivateHint",
              qqBind: "qqHint",
              feishuPair: "feishuPairHint",
            }[mode],
          )}
        </p>
        {mode === "qqBind" && <p>{t("qqLimit")}</p>}
        {code && <strong className="pair-code">{code}</strong>}
        {mode === "weixinBind" && (
          <>
            <canvas ref={qr} hidden={!visible} role="img" aria-label={t("weixinQr")} />
            {verify && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  verify(values(e.currentTarget).code);
                }}
              >
                <Field label={t("weixinCode")} name="code" required maxLength={8} inputMode="numeric" />
                <Button type="submit">{t("save")}</Button>
              </form>
            )}
            <Button onClick={() => retry(attempt + 1)}>{t("weixinRetry")}</Button>
          </>
        )}
        {mode === "weixinActivate" && (
          <Button
            variant="primary"
            busy={a.busy}
            onClick={() =>
              a.run(async () => {
                const r = await sdk.apiFetch<{ ready: boolean }>("weixin/weixin/" + id + "/activate", {
                  method: "POST",
                  body: {},
                });
                if (r.ready) done();
                else status("weixinNoMessage");
              })
            }
          >
            {t(mode)}
          </Button>
        )}
        <p role="status">{t(msg)}</p>
      </div>
    </Modal>
  );
}
import { useCallback } from "react";
function Provider({ platform, hook = false }: { platform: string; hook?: boolean }) {
  const t = useText(copy),
    sdk = useSDK(),
    toast = useToast(),
    a = useActions(t),
    base = platform + "/",
    app = platform === "feishu",
    opts = hook ? ["feishu-webhook"] : optionsByPlatform[platform];
  const q = useRead<{ channels: Channel[] }>(base + "settings");
  const [editing, edit] = useState<Channel | null>(),
    [type, choose] = useState(opts[0]),
    [target, select] = useState("user"),
    [pair, setPair] = useState<{ mode: Mode; id: string }>();
  const done = useCallback(
    (activate = false) => {
      setPair((old) => (activate && old ? { ...old, mode: "weixinActivate" } : undefined));
      void a.client.invalidateQueries();
    },
    [a.client],
  );
  const channels = q.data?.channels.filter((x) => !hook || x.type === "feishu-webhook") ?? [];
  function open(x: Channel | null) {
    edit(x);
    choose(x?.type ?? opts[0]);
    select(x?.config.targetType ?? "user");
  }
  const label = (v: string) => (v === "weixin-ilink" ? t("微信 iLink", "WeChat iLink") : typeNames[v]);
  return (
    <Card className="stack">
      <div className="lm-card-head">
        <h2>
          <Radio />
          {t(hook ? "feishuWebhook" : platform + "Title")}
        </h2>
        <Button variant="primary" onClick={() => open(null)}>
          <Plus />
          {t("add")}
        </Button>
      </div>
      {(app || hook) && <p className="lm-help">{t(app ? "feishuHelp" : "feishuPush")}</p>}
      <Failure error={q.error} retry={q.refetch} />
      {q.isLoading ? (
        <Skeleton />
      ) : (
        !channels.length && !q.error && <EmptyState icon={Radio} title={t("noChannels")} />
      )}
      {channels.map((x) => {
        const id = encodeURIComponent(x.id),
          path = base + "channels/" + id;
        const bind = (mode: Mode) => setPair({ mode, id });
        return (
          <article className="lm-row channel" key={id}>
            <div className="lm-row-main">
              <strong>{x.name}</strong>
              {label(x.type)}{" "}
              <Badge tone={x.enabled && x.ready ? "ok" : "neutral"}>
                {t(x.enabled ? (x.ready ? "ready" : "setup") : "disabled")}
              </Badge>
              {platform !== "webhook" && (
                <p>
                  {t(
                    !x.receive
                      ? "receiveOff"
                      : x.connection === "ready" || x.type === "qq-onebot"
                        ? "listening"
                        : "waitingReceive",
                  )}
                </p>
              )}
              {x.receiveError && <p>{t(x.receiveError)}</p>}
              <Diagnostics item={x} />
            </div>
            <div className="lm-actions">
              {platform !== "webhook" && (
                <Toggle
                  label={t("receive")}
                  checked={x.receive}
                  disabled={a.busy}
                  change={(receive) => a.write(path + "/receive", "PATCH", { receive })}
                />
              )}
              {x.type === "weixin-ilink" && (
                <>
                  <Button onClick={() => bind("weixinBind")}>
                    {t(x.bound ? "weixinRebind" : "weixinBind")}
                  </Button>
                  {x.bound && (
                    <>
                      <Button onClick={() => bind("weixinActivate")}>{t("weixinActivate")}</Button>
                      <Button
                        onClick={() =>
                          a.ask(t("unbind"), t("unbindConfirm") + " " + x.name, () =>
                            a.write(base + "weixin/" + id + "/unbind", "POST", {}),
                          )
                        }
                      >
                        {t("unbind")}
                      </Button>
                    </>
                  )}
                </>
              )}
              {app && !x.ready && x.enabled && x.receive && (
                <Button onClick={() => bind("feishuPair")}>{t("feishuPair")}</Button>
              )}
              {x.type === "qq-bot" && <Button onClick={() => bind("qqBind")}>{t("qqBind")}</Button>}
              <Button
                disabled={a.busy || !x.enabled || !x.ready}
                onClick={() =>
                  a.run(async () => {
                    const r = await sdk.apiFetch<{ ok: boolean; error?: string }>(path + "/test", {
                      method: "POST",
                      body: {},
                    });
                    toast(t(r.ok ? "accepted" : (r.error ?? "failed")), { tone: r.ok ? "success" : "error" });
                    await q.refetch();
                  })
                }
              >
                {t("test")}
              </Button>
              <Button onClick={() => open(x)}>
                <Pencil />
                {t("edit")}
              </Button>
              <Button
                variant="destructive"
                onClick={() =>
                  a.ask(t("remove"), t("removeConfirm") + " " + x.name, () => a.write(path, "DELETE"))
                }
              >
                <Trash2 />
                {t("remove")}
              </Button>
            </div>
          </article>
        );
      })}
      {editing !== undefined && (
        <Modal title={t(editing ? "edit" : "add")} close={() => edit(undefined)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const v = values(e.currentTarget),
                config: Record<string, string> = {};
              for (const k of fields[type]) {
                const value = v[k].trim();
                if (!secretFields.has(k) || value) config[k] = value;
              }
              void a.write(
                base + "channels" + (editing ? "/" + encodeURIComponent(editing.id) : ""),
                editing ? "PUT" : "POST",
                {
                  name: v.name,
                  enabled: !!v.enabled,
                  receive: platform === "webhook" ? undefined : !!v.receive,
                  type,
                  config,
                },
                t("saved"),
                () => edit(undefined),
              );
            }}
          >
            <Field name="name" required label={t("name")} defaultValue={editing?.name} maxLength={80} />
            {editing ? (
              <strong>{label(type)}</strong>
            ) : (
              <Choice
                label={t("type")}
                value={type}
                change={choose}
                options={opts.map((x) => [x, label(x)])}
              />
            )}
            <div key={type} className="stack">
              {fields[type].map((k) =>
                k === "targetType" ? (
                  <Choice
                    key={k}
                    name={k}
                    label={t(k)}
                    value={target}
                    change={select}
                    options={[
                      ["user", t("user")],
                      ["group", t("group")],
                    ]}
                  />
                ) : (
                  <Field
                    key={k}
                    name={k}
                    label={
                      app && k === "target"
                        ? t("feishuTarget")
                        : app && k === "appId"
                          ? "App ID"
                          : app && k === "appSecret"
                            ? "App Secret"
                            : t(k)
                    }
                    required={app && (k === "appId" || (!editing && k === "appSecret"))}
                    readOnly={app && k === "appId" && !!editing}
                    autoComplete="off"
                    type={secretFields.has(k) ? "password" : "text"}
                    placeholder={secretFields.has(k) && editing?.stored.includes(k) ? t("unchanged") : ""}
                    defaultValue={secretFields.has(k) ? "" : editing?.config[k]}
                  />
                ),
              )}
            </div>
            {app && <p>{t("feishuHint")}</p>}
            {type === "qq-bot" && <p>{t("qqLimit")}</p>}
            <label>
              <Switch name="enabled" defaultChecked={editing?.enabled !== false} />
              {t("enabled")}
            </label>
            {platform !== "webhook" && (
              <label>
                <Switch name="receive" defaultChecked={editing?.receive ?? (app || platform === "weixin")} />
                {t("receive")}
              </label>
            )}
            <Button variant="primary" type="submit" busy={a.busy}>
              {t("save")}
            </Button>
          </form>
        </Modal>
      )}
      {pair && <Pair {...pair} done={done} close={() => setPair(undefined)} />}
      {a.confirmation}
    </Card>
  );
}
function Page() {
  const sdk = useSDK(),
    t = useText(copy),
    [platform, set] = useState("weixin");
  const names: Record<string, string> = {
    weixin: t("微信", "WeChat"),
    qq: "QQ",
    feishu: t("飞书", "Feishu"),
    webhook: "Webhook",
  };
  return (
    <section className="lm-page stack">
      <header>
        {!sdk.embedded && <h1 className="lm-title">{t("mainTitle")}</h1>}
        <p className="lm-subtitle">{t("multiPurpose")}</p>
      </header>
      <Navigation tabs={Object.keys(names)} t={(k) => names[k]} value={platform} change={set} />
      <Provider key={platform} platform={platform} />
      {platform === "feishu" && <Provider platform="webhook" hook />}
    </section>
  );
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "channels",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
