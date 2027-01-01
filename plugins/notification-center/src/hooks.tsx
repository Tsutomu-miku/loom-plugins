const labels = {
  title: ["入站 Webhook", "Inbound webhooks"],
  add: ["新建 Webhook", "New webhook"],
  help: [
    "接收外部工具消息，按分类规则投递。新建入口仅允许内网访问。",
    "Receive messages from external tools and route them by category. New hooks are LAN-only.",
  ],
  empty: ["暂无入站 Webhook", "No inbound webhooks"],
  loading: ["正在读取…", "Loading…"],
  reload: ["刷新", "Refresh"],
  edit: ["编辑", "Edit"],
  test: ["测试收件箱", "Test inbox"],
  rotate: ["重置密钥", "Rotate key"],
  remove: ["删除", "Delete"],
  enabled: ["已启用", "Enabled"],
  disabled: ["已停用", "Disabled"],
  enable: ["启用", "Enable"],
  disable: ["停用", "Disable"],
  public: ["允许公网", "Public access"],
  lan: ["仅内网", "LAN only"],
  name: ["名称", "Name"],
  category: ["通知分类", "Category"],
  source: ["来源名称", "Source label"],
  level: ["默认级别", "Default severity"],
  url: ["默认链接（选填）", "Default link (optional)"],
  event: ["仅接收此事件类型（选填）", "Only accept this event type (optional)"],
  eventHelp: [
    "例如 notice.message。使用 MoviePilot 钉钉通知渠道时留空。",
    "For example, notice.message. Leave blank for MoviePilot’s DingTalk channel.",
  ],
  useHttps: ["通过公网调用时请使用 HTTPS。", "Use HTTPS for public requests."],
  info: ["信息", "Info"],
  warn: ["警告", "Warning"],
  error: ["错误", "Error"],
  count: ["接收次数", "Requests"],
  never: ["尚未触发", "Never triggered"],
  cancel: ["取消", "Cancel"],
  save: ["保存", "Save"],
  close: ["关闭", "Close"],
  oneTime: ["请现在保存密钥。关闭后只能重置。", "Save the key now. After closing, you can only rotate it."],
  copyHeader: ["复制 Header 调用命令", "Copy header command"],
  copyUrl: ["复制内网兼容 URL", "Copy LAN compatibility URL"],
  copyKey: ["复制密钥", "Copy key"],
  logged: [
    "兼容 URL 包含密钥。请勿分享日志中的完整地址。",
    "The compatibility URL contains the key. Keep it out of shared logs.",
  ],
  copied: ["已复制", "Copied"],
  copyFailed: ["请复制选中的内容", "Copy the selected value"],
  sent: ["测试消息已进入收件箱", "Test message added to the inbox"],
  failure: ["操作失败，请刷新后重试。", "Request failed. Refresh and try again."],
  invalid_payload: ["消息格式无效", "Invalid message"],
  rate_limited: ["超过接收限额", "Rate limit reached"],
  delivery_failed: ["部分渠道投递失败", "A channel delivery failed"],
  notification_failed: ["通知保存失败", "Could not save notification"],
  confirmRotate: ["重置后旧密钥立即失效。", "The old key stops working immediately."],
  confirmRemove: ["删除后此入口立即失效。", "This webhook stops accepting messages after deletion."],
};
import { useState } from "react";
import { Badge, Button, Card, Input, useSDK } from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Field,
  Modal,
  Toggle,
  useActions,
  useRead,
  useText,
  values,
} from "../../../packages/plugin-ui/workbench";
import { levels, signalChanged } from "./links";
type Hook = {
  id: string;
  name: string;
  category: string;
  sourceLabel: string;
  enabled: boolean;
  allowPublic: boolean;
  triggerCount: number;
  lastTriggeredAt?: number;
  lastError?: string;
  defaultLevel: string;
  defaultUrl: string;
  eventType: string;
};
type Key = { hook: Hook; secret: string };
function Reveal({ hook, secret }: Key) {
  const t = useText(labels),
    sdk = useSDK();
  const path = `/api/v1/p/notification-center/hooks/${hook.id}`;
  const lan = "http://debian-runtime:3090" + path;
  const endpoint = hook.allowPublic && location.protocol === "https:" ? location.origin + path : lan;
  const values = {
    copyHeader: `curl -X POST '${endpoint}' -H 'X-Webhook-Token: ${secret}' -H 'Content-Type: application/json' -d '{"title":"Webhook test"}'`,
    copyUrl: lan + "/" + secret,
    copyKey: secret,
  };
  return (
    <>
      <p role="status">{t("oneTime")}</p>
      {Object.entries(values).map(([k, v]) => (
        <div key={k} className="lm-actions">
          <Input aria-label={t(k)} readOnly value={v} onFocus={(e) => e.target.select()} />
          <Button
            onClick={async (e) => {
              const node = e.currentTarget.previousElementSibling as HTMLInputElement;
              try {
                await navigator.clipboard.writeText(v);
                sdk.toast(t("copied"));
              } catch {
                node.focus();
                node.select();
                sdk.toast(t(document.execCommand("copy") ? "copied" : "copyFailed"));
              }
            }}
          >
            {t(k)}
          </Button>
        </div>
      ))}
      <p>{t("logged")}</p>
    </>
  );
}
export function Hooks() {
  const sdk = useSDK(),
    t = useText(labels),
    a = useActions(t),
    q = useRead<{ hooks: Hook[] }>("hooks");
  const [edit, set] = useState<Partial<Hook>>(),
    [key, reveal] = useState<Key>();
  function close() {
    if (!a.busy) {
      set(undefined);
      reveal(undefined);
    }
  }
  function save(path: string, body: Record<string, unknown>, method: "PUT" | "POST" = "POST") {
    a.run(async () => {
      const result = await sdk.apiFetch<Key>(path, { method, body });
      set(undefined);
      if (result.secret) reveal(result);
      await q.refetch();
    });
  }
  return (
    <Card className="nc-hooks">
      <header className="lm-card-head">
        <div>
          <h2>{t("title")}</h2>
          <p>{t("help")}</p>
        </div>
        <div className="lm-actions">
          <Button onClick={() => q.refetch()}>{t("reload")}</Button>
          <Button variant="primary" onClick={() => set({})}>
            {t("add")}
          </Button>
        </div>
      </header>
      <Failure error={q.error} retry={q.refetch} />
      {q.data?.hooks.map((h) => {
        const path = "hooks/" + h.id;
        return (
          <article key={h.id} className="lm-row nc-hook-row">
            <div className="lm-row-main">
              <strong>{h.name}</strong>
              <div className="lm-actions">
                <Badge tone={h.enabled ? "ok" : "neutral"}>{t(h.enabled ? "enabled" : "disabled")}</Badge>
                <Badge tone={h.allowPublic ? "warn" : "neutral"}>{t(h.allowPublic ? "public" : "lan")}</Badge>
                {h.category} · {h.sourceLabel}
              </div>
              <small>
                {t("count")} {h.triggerCount} ·{" "}
                {h.lastTriggeredAt ? new Date(h.lastTriggeredAt).toLocaleString(sdk.locale) : t("never")}{" "}
                {h.lastError && t(h.lastError)}
              </small>
            </div>
            <div className="lm-actions">
              <Button onClick={() => a.write(path, "PUT", { enabled: !h.enabled })}>
                {t(h.enabled ? "disable" : "enable")}
              </Button>
              <Button onClick={() => set(h)}>{t("edit")}</Button>
              <Button onClick={() => a.write(path + "/test", "POST", {}, t("sent"), signalChanged)}>
                {t("test")}
              </Button>
              <Button onClick={() => a.ask(t("confirmRotate"), h.name, () => save(path + "/rotate", {}))}>
                {t("rotate")}
              </Button>
              <Button onClick={() => a.ask(t("confirmRemove"), h.name, () => a.write(path, "DELETE"))}>
                {t("remove")}
              </Button>
            </div>
          </article>
        );
      })}
      {!q.data?.hooks.length && t(q.isLoading ? "loading" : "empty")}
      {a.confirmation}
      {key && (
        <Modal title={t("title")} close={close}>
          <Reveal {...key} />
        </Modal>
      )}
      {edit && (
        <Modal title={t(edit.id ? "edit" : "add")} close={close}>
          <form
            className="nc-hook-editor"
            onSubmit={(e) => {
              e.preventDefault();
              save(
                edit.id ? "hooks/" + edit.id : "hooks",
                { ...values(e.currentTarget), allowPublic: !!edit.allowPublic },
                edit.id ? "PUT" : "POST",
              );
            }}
          >
            <Field label={t("name")} name="name" required maxLength={80} defaultValue={edit.name} />
            <Field label={t("source")} name="sourceLabel" defaultValue={edit.sourceLabel} maxLength={128} />
            <Field
              label={t("category")}
              name="category"
              required
              defaultValue={edit.category ?? "media"}
              maxLength={64}
            />
            <Choice
              name="defaultLevel"
              label={t("level")}
              value={edit.defaultLevel ?? "info"}
              change={(defaultLevel) => set({ ...edit, defaultLevel })}
              options={levels.map((v) => [v, t(v)])}
            />
            <Field label={t("url")} name="defaultUrl" maxLength={400} defaultValue={edit.defaultUrl} />
            <Field label={t("event")} name="eventType" maxLength={64} defaultValue={edit.eventType} />
            <p>{t("eventHelp")}</p>
            <Toggle
              label={t("public")}
              checked={!!edit.allowPublic}
              change={(allowPublic) => set({ ...edit, allowPublic })}
            />
            <p>{t("useHttps")}</p>
            <div className="lm-actions">
              <Button onClick={close}>{t("cancel")}</Button>
              <Button type="submit" variant="primary" busy={a.busy}>
                {t("save")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  );
}
