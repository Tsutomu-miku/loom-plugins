import { useState } from "react";
import { Badge, Button, Card, Skeleton, useSDK } from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Field,
  Toggle,
  useActions,
  useRead,
  values,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import { levels, localZone, signalChanged } from "./links";
type Rule = { category: string; minimum: string; mode: string; channels: string[] };
type Settings = {
  desktop: boolean;
  runFailed: boolean;
  approvalRequested: boolean;
  quietStart: string;
  quietEnd: string;
  quietZone: string;
  cooldown: number;
  rules: Rule[];
  mutes: { id: string; source: string; category: string; titleContains: string }[];
};
type Channel = { id: string; name: string };
type Prefs = {
  settings: Settings;
  categories: string[];
  channels: (Channel & { status: string; capabilities: { send: boolean } })[];
};
type Approval = {
  enabled: boolean;
  supported: boolean;
  channelReady: boolean;
  channelId: string;
  channels: Channel[];
};
type Props = { t: Translate };
function Approvals({ t }: Props) {
  const a = useActions(t),
    q = useRead<Approval>("weixin-approvals", 10000),
    [selected, set] = useState("");
  const d = q.data,
    list = d?.channels || [],
    id =
      list.find((c) => c.id === selected)?.id ?? list.find((c) => c.id === d?.channelId)?.id ?? list[0]?.id;
  function update(enabled: boolean) {
    a.write("weixin-approvals", "PUT", { enabled, channelId: id });
  }
  return (
    <Card className="nc-approval">
      <header className="nc-approval-head">
        <h2>{t("weixinApproval")}</h2>
        <Badge tone={d?.channelReady ? "ok" : "neutral"}>
          {t(a.busy ? "weixinSaving" : d?.channelReady ? "weixinEnabled" : "weixinDisabled")}
        </Badge>
        {d && (
          <div className="nc-approval-controls">
            {!!list.length &&
              (d.channelReady ? (
                list.find((c) => c.id === d.channelId)?.name
              ) : (
                <>
                  <Choice
                    label={t("weixinChannel")}
                    options={list.map((c) => [c.id, c.name])}
                    value={id}
                    change={set}
                  />
                  <Button
                    variant="primary"
                    aria-label={t("weixinEnableLabel")}
                    disabled={a.busy || !d.supported}
                    onClick={() => update(true)}
                  >
                    {t("weixinEnable")}
                  </Button>
                </>
              ))}
            {d.enabled && (
              <Button disabled={a.busy} aria-label={t("weixinDisableLabel")} onClick={() => update(false)}>
                {t("weixinDisable")}
              </Button>
            )}
          </div>
        )}
      </header>
      <Failure error={q.error} retry={q.refetch} />
      <p className="lm-help">{t("weixinApprovalHelp")}</p>
      {d &&
        (d.channelReady ? (
          <ul className="nc-approval-commands">
            {["approvals", "approve", "reject"].map((k, i) => (
              <li key={k}>
                <code>
                  /{k}
                  {i ? " <" + t("weixinCode") + ">" : ""}
                </code>
                {t(["weixinListCommand", "weixinApproveCommand", "weixinRejectCommand"][i])}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {t(
              !d.supported
                ? "weixinUnsupported"
                : !list.length
                  ? "weixinMissing"
                  : d.enabled
                    ? "weixinChanged"
                    : "",
            )}
          </p>
        ))}
    </Card>
  );
}
type Result = { ok: boolean; deliveries: { channelId: string; name: string; text: string }[] };
function Digest({ t }: Props) {
  const sdk = useSDK(),
    a = useActions(t),
    q = useRead<{ available: boolean; time: string; timezone: string; enabled: boolean }>(
      "digest/schedule",
      10000,
    );
  const [ai, setAI] = useState(false),
    [result, setResult] = useState<Result & { dryRun: boolean }>(),
    [enabled, setEnabled] = useState<boolean>();
  function send(dryRun: boolean) {
    a.run(async () => {
      const r = await sdk.apiFetch<Result>("digest", { method: "POST", body: { dryRun, useAi: ai } });
      setResult({ ...r, dryRun });
      if (!dryRun) signalChanged();
    });
  }
  return (
    <Card className="nc-digest-settings">
      <h2>{t("daily")}</h2>
      <p className="lm-help">{t("dailyHelp")}</p>
      <div className="lm-actions">
        <Button disabled={a.busy} onClick={() => send(true)}>
          {t("digestPreview")}
        </Button>
        <Button disabled={a.busy} onClick={() => send(false)}>
          {t("digestSend")}
        </Button>
        <Toggle label={t("digestAI")} checked={ai} change={setAI} />
      </div>
      {result &&
        (!result.deliveries.length
          ? t("digestNone")
          : result.dryRun
            ? result.deliveries.map((r) => (
                <div key={r.channelId} className="nc-digest-preview">
                  <strong>{r.name || r.channelId}</strong>
                  <pre>{r.text}</pre>
                </div>
              ))
            : t(result.ok ? "digestSent" : "digestFailure"))}
      <Failure error={q.error} retry={q.refetch} />
      {q.data?.available && (
        <form
          className="nc-compact-form nc-digest-schedule"
          onSubmit={(e) => {
            e.preventDefault();
            a.write(
              "digest/schedule",
              "PUT",
              { ...values(e.currentTarget), enabled: enabled ?? q.data!.enabled },
              t("scheduleSaved"),
            );
          }}
        >
          <Toggle label={t("digestEnabled")} checked={enabled ?? q.data.enabled} change={setEnabled} />
          <Field name="time" type="time" required label={t("digestTime")} defaultValue={q.data.time} />
          <Field
            name="timezone"
            required
            label={t("digestZone")}
            maxLength={80}
            defaultValue={q.data.timezone}
          />
          <Button type="submit" disabled={a.busy}>
            {t("saveSchedule")}
          </Button>
        </form>
      )}
    </Card>
  );
}
export function Rules({ t }: Props) {
  const sdk = useSDK(),
    a = useActions(t),
    q = useRead<Prefs>("preferences", 10000),
    [draft, set] = useState<Settings>(),
    [permission, permit] = useState(globalThis.Notification?.permission);
  if (!q.data) return q.error ? <Failure error={q.error} retry={q.refetch} /> : <Skeleton className="h-20" />;
  const { settings, channels, categories } = q.data,
    available = channels.filter((c) => c.capabilities.send),
    d = draft ?? {
      ...settings,
      quietZone: settings.quietZone ?? (settings.quietStart && settings.quietEnd ? "UTC" : localZone),
    };
  const opts = (keys: string[]): [string, string][] =>
    [...new Set(keys)].map((k) => [k, t(k === "*" ? "all" : k)]);
  const keys = ["source", "category", "titleContains"] as const;
  return (
    <div className="nc-preferences">
      <Approvals t={t} />
      <Failure error={q.error} retry={q.refetch} />
      <form
        className="nc-rules"
        onSubmit={(e) => {
          e.preventDefault();
          a.write("preferences", "PUT", { ...d, mutes: settings.mutes }, t("saved"), signalChanged);
        }}
      >
        <Card>
          <h2>{t("webSettings")}</h2>
          <div className="nc-web-options">
            {(["desktop", "runFailed", "approvalRequested"] as const).map((k) => (
              <Toggle label={t(k)} key={k} checked={d[k]} change={(v) => set({ ...d, [k]: v })} />
            ))}
          </div>
          <div className="nc-web-footer">
            <p className="lm-help">
              {t(
                permission === "granted"
                  ? "desktopGranted"
                  : permission === "denied"
                    ? "desktopDenied"
                    : "desktopHttps",
              )}
            </p>
            <Button
              disabled={!globalThis.isSecureContext || !globalThis.Notification}
              onClick={() => a.run(async () => permit(await Notification.requestPermission()))}
            >
              {t("permission")}
            </Button>
          </div>
        </Card>
        <Card>
          <h2>{t("external")}</h2>
          <div className="lm-actions">
            {available.length ? (
              available.map((c) => (
                <Badge key={c.id} tone={c.status === "ready" ? "ok" : "neutral"}>
                  {c.name} · {t(c.status)}
                </Badge>
              ))
            ) : (
              <>
                {t("noChannels")}
                <Button onClick={() => sdk.navigate("/plugins")}>{t("manage")}</Button>
              </>
            )}
          </div>
          {d.rules.map((r, i) => {
            function patch(changes: Partial<Rule>) {
              set({ ...d, rules: d.rules.map((v, j) => (j === i ? { ...v, ...changes } : v)) });
            }
            return (
              <div className="lm-row nc-rule" key={i}>
                {(["category", "minimum", "mode"] as const).map((k) => (
                  <label className="lm-field" key={k}>
                    {t(k)}
                    <Choice
                      label={t(k)}
                      options={opts(
                        k === "category"
                          ? ["*", ...categories, r.category]
                          : k === "minimum"
                            ? levels
                            : ["instant", "digest"],
                      )}
                      value={r[k] ?? "instant"}
                      change={(v) => patch({ [k]: v })}
                    />
                  </label>
                ))}
                <div className="nc-choose">
                  {t("choose")}
                  {[...new Set([...available.map((c) => c.id), ...r.channels])].map((id) => (
                    <Toggle
                      key={id}
                      label={available.find((c) => c.id === id)?.name || t("inactive") + " · " + id}
                      checked={r.channels.includes(id)}
                      change={(b) =>
                        patch({ channels: b ? [...r.channels, id] : r.channels.filter((k) => k !== id) })
                      }
                    />
                  ))}
                </div>
                <Button onClick={() => set({ ...d, rules: d.rules.filter((_, j) => j !== i) })}>
                  {t("remove")}
                </Button>
              </div>
            );
          })}
          <Button
            disabled={d.rules.length >= 32}
            onClick={() =>
              set({
                ...d,
                rules: [...d.rules, { category: "*", minimum: "info", mode: "instant", channels: [] }],
              })
            }
          >
            {t("add")}
          </Button>
        </Card>
        <Card>
          <h2>{t("quietSettings")}</h2>
          <div className="nc-time">
            {(["quietStart", "quietEnd"] as const).map((k) => (
              <Field
                key={k}
                label={t(k)}
                type="time"
                value={d[k]}
                onChange={(e) => set({ ...d, [k]: e.target.value })}
              />
            ))}
            <Choice
              label={t("quietZone")}
              value={d.quietZone}
              change={(quietZone) => set({ ...d, quietZone })}
              options={opts([localZone, d.quietZone, "UTC"])}
            />
            <Field
              label={t("dedup")}
              type="number"
              min={0}
              max={3600}
              required
              value={Number.isFinite(d.cooldown) ? d.cooldown : ""}
              onChange={(e) => set({ ...d, cooldown: e.target.valueAsNumber })}
            />
          </div>
          <p className="lm-help">{t("quietHelp")}</p>
        </Card>
        <div className="nc-save-rules">
          <Button type="submit" busy={a.busy} variant="primary">
            {t("save")}
          </Button>
        </div>
      </form>
      <Digest t={t} />
      <Card className="nc-mute-settings">
        <h2>{t("muteTitle")}</h2>
        {settings.mutes.map((m) => (
          <div key={m.id} className="lm-row">
            {keys.map((k) => m[k] && <Badge key={k}>{m[k]}</Badge>)}
            <Button onClick={() => a.write("mutes/" + m.id, "DELETE", undefined, undefined, signalChanged)}>
              {t("unmute")}
            </Button>
          </div>
        ))}
        {!settings.mutes.length && t("muteEmpty")}
        <p className="lm-help">{t("muteHelp")}</p>
        <form
          className="nc-compact-form"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            a.write("mutes", "POST", values(form), undefined, () => {
              form.reset();
              signalChanged();
            });
          }}
        >
          {keys.map((k, i) => (
            <Field
              key={k}
              name={k}
              label={t(["muteSource", "muteCategory", "muteContains"][i])}
              maxLength={[128, 64, 120][i]}
            />
          ))}
          <Button type="submit" disabled={a.busy}>
            {t("addMute")}
          </Button>
        </form>
      </Card>
    </div>
  );
}
