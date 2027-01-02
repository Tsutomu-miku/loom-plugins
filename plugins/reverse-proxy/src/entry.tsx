import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Globe,
  ExternalLink,
  Plus,
  RefreshCw,
  ShieldCheck,
  ChartColumn,
  ArrowDown,
  ArrowUp,
  Trash2,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Skeleton,
  ToggleGroup,
  mountPlugin,
  useSDK,
  type SDK,
} from "@loom/plugin-ui";
import {
  Workbench,
  Choice,
  Toggle,
  Field,
  useText,
  useActions,
  Failure,
  Modal,
  values,
} from "../../../packages/plugin-ui/workbench";

const defaults = {
  enabled: true,
  allowPublic: false,
  stripPrefix: true,
  insecureTls: false,
  preserveHost: false,
  highBandwidth: false,
};
type App = typeof defaults & {
  slug: string;
  name: string;
  targetUrl: string;
  ingressMode: string;
  publicPort?: number;
  entryUrl?: string;
  authMode: string;
  notes: string;
};
type Test = { reachable: boolean; httpStatus?: number; latencyMs?: number };
type Stats = {
  publicEnabled: boolean;
  activeSessions: number;
  notifyAvailable: boolean;
  accessScope: string;
  apps: App[];
  traffic: {
    blocked: boolean;
    apps: { appKey: string; bytes: number; ingressBytes: number; egressBytes: number }[];
    daily: { date: string; bytes: number }[];
    period: { id: string; daysRemaining: number };
    level: string;
    usedBytes: number;
    quotaBytes: number;
    usedPct: number;
    remainingBytes: number;
    projectedBytes: number;
    estimatedCloudEgressBytes: number;
    settings: { [key: string]: number | boolean | string; autoBlockOnQuota: boolean };
  };
};
const gb = (n: number) => (Number.isFinite(n) ? (n / 1e9).toFixed(2) + " GB" : "—");
const pct = (n: number) => (Number.isFinite(n) ? n.toFixed(1) + "%" : "—");
function Editor({ app, close }: { app: App | null; close: () => void }) {
  const t = useText(),
    ops = useActions(t),
    sdk = useSDK();
  const [flags, set] = useState(() =>
    Object.fromEntries(Object.keys(defaults).map((k) => [k, (app ?? defaults)[k as keyof typeof defaults]])),
  );
  const [mode, select] = useState(app?.ingressMode ?? "path"),
    [auth, login] = useState(app?.ingressMode === "port" ? app.authMode : "native"),
    [error, fail] = useState(false);
  const port = mode === "port";
  const labels: Record<string, string> = {
    enabled: t("启用应用", "Enable app"),
    allowPublic: t("允许外网访问", "Allow public access"),
    stripPrefix: t("移除转发路径前缀", "Strip proxy prefix"),
    insecureTls: t("允许自签 TLS", "Allow self-signed TLS"),
    preserveHost: t("保留请求 Host", "Preserve incoming Host"),
    highBandwidth: t("标记大流量应用", "High bandwidth"),
  };
  function save(form: HTMLFormElement) {
    const { name, slug, targetUrl, publicPort, notes } = values(form);
    const body = {
      name,
      slug,
      targetUrl,
      notes,
      ...flags,
      stripPrefix: !port && flags.stripPrefix,
      ingressMode: mode,
      authMode: port ? auth : "loom",
      ...(port && { publicPort: Number(publicPort) }),
    };
    void ops.run(async () => {
      try {
        await sdk.apiFetch("apps/" + encodeURIComponent(slug), { method: "PUT", body });
      } catch {
        fail(true);
        return;
      }
      close();
      await ops.client.invalidateQueries();
      sdk.toast(t("应用已保存", "App saved"));
    });
  }
  return (
    <Modal
      title={app ? t("编辑反代应用", "Edit proxy app") : t("新增反代应用", "Add proxy app")}
      close={() => !ops.busy && close()}
    >
      <form
        className="rp-form grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
      >
        <Field
          label={t("应用名称", "App name")}
          name="name"
          defaultValue={app?.name}
          required
          maxLength={100}
        />
        <Field
          label={t("路径名", "Path slug")}
          name="slug"
          defaultValue={app?.slug}
          readOnly={!!app}
          required
          pattern="[a-z0-9][a-z0-9\-]{1,31}"
        />
        <Field
          label={t("内网目标地址", "Private target URL")}
          name="targetUrl"
          defaultValue={app?.targetUrl}
          required
          type="url"
          maxLength={512}
          placeholder="http://"
        />
        <div className="lm-field">
          {t("入口模式", "Ingress mode")}
          <Choice
            label={t("入口模式", "Ingress mode")}
            value={mode}
            change={select}
            options={[
              ["path", t("路径模式", "Path")],
              ["port", t("独立端口", "Dedicated port")],
            ]}
          />
        </div>
        {port && (
          <>
            <Field
              label={t("公网端口", "Public port")}
              name="publicPort"
              type="number"
              required
              defaultValue={app?.publicPort}
              min={1024}
              max={65535}
            />
            <div className="lm-field">
              {t("鉴权方式", "Authentication")}
              <Choice
                label={t("鉴权方式", "Authentication")}
                value={auth}
                change={login}
                options={[
                  ["native", t("应用原生登录", "Native app login")],
                  ["loom", t("Loom 前置登录", "Loom sign-in")],
                ]}
              />
            </div>
            <p>
              {t(
                "请先在公网网关接入对应端口。原生登录会公开应用的登录页及无需登录的接口。",
                "Configure the public gateway first. Native login exposes sign-in and unauthenticated endpoints.",
              )}
            </p>
          </>
        )}
        <div className="rp-checks">
          {Object.entries(labels).map(([k, label]) => (
            <Toggle
              key={k}
              label={label}
              checked={!!flags[k] && !(port && k === "stripPrefix")}
              change={(v) => set({ ...flags, [k]: v })}
              disabled={port && k === "stripPrefix"}
            />
          ))}
        </div>
        <Field label={t("备注", "Notes")} name="notes" defaultValue={app?.notes} maxLength={1000} />
        <p>
          {t(
            "外网访问计入云端套餐。路径模式可设置 Base URL 为 /proxy/<路径名>/，浏览器沙箱可能限制同源存储、认证或 WebSocket。",
            "Public access uses the cloud allowance. Use /proxy/<slug>/ as the base URL. Sandboxing can restrict storage, authentication and WebSocket.",
          )}
        </p>
        {error && (
          <p role="alert">{t("保存失败，请检查地址和端口。", "Check the target address and port.")}</p>
        )}
        <div className="lm-actions justify-end">
          <Button onClick={close} disabled={ops.busy}>
            {t("取消", "Cancel")}
          </Button>
          <Button variant="primary" type="submit" busy={ops.busy}>
            {t("保存", "Save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function Apps({ data }: { data: Stats }) {
  const t = useText(),
    ops = useActions(t),
    sdk = useSDK();
  const [editor, edit] = useState<App | null>(),
    [tests, test] = useState<Record<string, Test>>({});
  const { publicEnabled, accessScope, traffic } = data;
  const toggle = () =>
    ops.write(
      "settings",
      "PUT",
      { publicEnabled: !publicEnabled },
      t("外网反代设置已更新", "Public proxy updated"),
    );
  return (
    <>
      <div className="rp-controls">
        <div>
          <span>
            <ShieldCheck /> {t("外网反代", "Public proxy")}
          </span>
          <Button
            aria-pressed={publicEnabled}
            disabled={ops.busy}
            onClick={() =>
              publicEnabled
                ? toggle()
                : ops.ask(
                    t("开启外网反代", "Enable public proxying"),
                    t(
                      "允许外网访问的应用将可通过当前公网入口打开。",
                      "Public apps will be reachable from the public gateway.",
                    ),
                    toggle,
                    false,
                  )
            }
          >
            {publicEnabled ? t("已开启", "On") : t("已关闭", "Off")}
          </Button>
        </div>
        <div>
          <span>
            {t("活跃会话", "Active sessions")}
            <strong>{data.activeSessions}</strong>
          </span>
          <Button
            disabled={ops.busy}
            onClick={() =>
              ops.ask(
                t("注销全部反代会话", "Revoke all proxy sessions"),
                t(
                  "所有反代连接将断开。重新登录工作台可签发新的会话。",
                  "All connections will close. Sign in again to obtain a new session.",
                ),
                () => ops.write("sessions", "DELETE", undefined, t("反代会话已注销", "Sessions revoked")),
              )
            }
          >
            {t("注销全部", "Revoke all")}
          </Button>
        </div>
        <div>
          <span>
            {t("本月用量", "Monthly usage")}
            <strong>
              {gb(traffic.usedBytes)} / {traffic.quotaBytes ? gb(traffic.quotaBytes) : "—"}
            </strong>
          </span>
        </div>
      </div>
      <Card className="rp-card">
        <header>
          <h2>{t("应用", "Apps")}</h2>
          <Button variant="primary" onClick={() => edit(null)}>
            <Plus />
            {t("添加应用", "Add app")}
          </Button>
        </header>
        {!data.apps.length && <EmptyState title={t("还没有应用", "No apps yet")} icon={Globe} />}
        {data.apps.map((app) => {
          const { slug, entryUrl, ...rest } = app,
            path = "apps/" + encodeURIComponent(slug),
            result = tests[slug],
            port = app.ingressMode === "port",
            url = port ? (entryUrl ?? "") : "/proxy/" + slug + "/";
          const open =
            app.enabled &&
            url &&
            ((!port && accessScope !== "public") || (app.allowPublic && publicEnabled && !traffic.blocked));
          const amount = traffic.apps.find((a) => a.appKey === "proxy:" + slug)?.bytes ?? 0;
          return (
            <article key={slug} className="rp-app">
              <div>
                <span className="rp-mark">
                  <Globe size={21} />
                </span>
                <strong>{app.name}</strong>
                <code>{url || ":" + app.publicPort}</code>
                <small>{app.targetUrl}</small>
              </div>
              <div className="rp-app-meta">
                <Badge>{port ? t("独立端口", "Dedicated port") : t("路径", "Path")}</Badge>
                <Badge>
                  {app.authMode === "native" ? t("原生登录", "Native login") : t("Loom 登录", "Loom sign-in")}
                </Badge>
                <Badge tone={app.allowPublic ? "ok" : "neutral"}>
                  {app.allowPublic ? t("外网可用", "Public enabled") : t("仅局域网", "LAN only")}
                </Badge>
                {app.highBandwidth && <Badge tone="warn">{t("大流量", "High bandwidth")}</Badge>}
                <small>
                  {gb(amount)}{" "}
                  {result &&
                    (result.reachable
                      ? [t("可连接", "Reachable"), result.httpStatus, result.latencyMs, "ms"].join(" ")
                      : t("无法连接", "Unreachable"))}
                </small>
                <progress
                  aria-label={app.name}
                  max={Math.max(traffic.quotaBytes || traffic.usedBytes || 0, amount, 1)}
                  value={amount}
                />
              </div>
              <div className="rp-actions">
                <Button
                  disabled={ops.busy}
                  aria-pressed={app.enabled}
                  onClick={() => ops.write(path, "PUT", { slug, ...rest, enabled: !app.enabled })}
                >
                  {app.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}
                </Button>
                {open &&
                  (port && app.authMode === "loom" ? (
                    <Button onClick={() => ops.run(() => sdk.openProxyApp(slug))}>
                      <ExternalLink />
                      {t("打开", "Open")}
                    </Button>
                  ) : (
                    <Button asChild>
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        <ExternalLink />
                        {t("打开", "Open")}
                      </a>
                    </Button>
                  ))}
                <Button
                  disabled={ops.busy}
                  onClick={() =>
                    ops.run(async () => {
                      const info = await sdk.apiFetch<Test>(path + "/test", { method: "POST" });
                      test({ ...tests, [slug]: info });
                    })
                  }
                >
                  {t("测试", "Test")}
                </Button>
                <Button onClick={() => edit(app)} disabled={ops.busy}>
                  {t("编辑", "Edit")}
                </Button>
                <Button
                  aria-label={t("删除", "Delete") + " " + app.name}
                  disabled={ops.busy}
                  variant="destructive"
                  onClick={() =>
                    ops.ask(t("删除反代应用", "Delete proxy app"), app.name + " · " + url, () =>
                      ops.write(path, "DELETE"),
                    )
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            </article>
          );
        })}
      </Card>
      {editor !== undefined && <Editor app={editor} close={() => edit(undefined)} />}
      {ops.confirmation}
    </>
  );
}
function Traffic({ data, days, setDays }: { data: Stats; days: number; setDays: (n: number) => void }) {
  const t = useText(),
    ops = useActions(t),
    tr = data.traffic,
    s = tr.settings;
  const [block, setBlock] = useState(s.autoBlockOnQuota);
  const limits: [string, string, number?, number?, number?][] = [
    ["monthlyQuotaGb", t("月度配额（GB）", "Monthly allowance (GB)"), 0, undefined, 0.01],
    ["resetDay", t("每月重置日（UTC+8）", "Monthly reset day (UTC+8)"), 1, 28],
    [
      "calibrationOffsetGb",
      t("本周期校准偏移（GB）", "Current cycle adjustment (GB)"),
      undefined,
      undefined,
      0.001,
    ],
    ["warnPct", t("预警（%）", "Warning (%)"), 1, 99],
    ["criticalPct", t("高危（%）", "Critical (%)"), 1, 99],
    ["dailySpikeGb", t("单日激增（GB，0 关闭）", "Daily spike (GB, 0 disables)"), 0, undefined, 0.01],
  ];
  const high = Math.max(1e9, ...tr.daily.map((d) => d.bytes));
  return (
    <>
      <Card className="rp-card">
        <header>
          <h2>
            <ChartColumn /> {t("当月套餐", "Monthly allowance")}
          </h2>
          <Badge>{tr.period.id}</Badge>
        </header>
        <div className="rp-number">
          <strong>{gb(tr.usedBytes)}</strong> / {tr.quotaBytes ? gb(tr.quotaBytes) : t("未配置", "Unset")}
          <strong>{pct(tr.usedPct)}</strong>
        </div>
        <progress
          className={
            tr.level === "warning"
              ? "is-warn"
              : ["critical", "exceeded"].includes(tr.level)
                ? "is-danger"
                : ""
          }
          aria-label={t("套餐使用率", "Allowance usage")}
          max={100}
          value={Math.min(100, tr.usedPct ?? 0)}
        />
        <div className="rp-kpi">
          <span>
            {t("剩余", "Remaining")} <strong>{gb(tr.remainingBytes)}</strong>
          </span>
          <span>
            {t("距重置", "Reset in")}{" "}
            <strong>
              {tr.period.daysRemaining} {t("天", "days")}
            </strong>
          </span>
          <span>
            {t("预计周期用量", "Projected usage")} <strong>{gb(tr.projectedBytes)}</strong>
          </span>
        </div>
        <p className="secondary">
          {t(
            "按上传与下载字节相加估算腾讯云双向中转出向流量，协议开销及其他流量以账单为准。",
            "Both uploads and downloads count toward estimated relay egress. Your bill includes overhead and other traffic.",
          )}
        </p>
      </Card>
      <div className="rp-bento">
        <Card className="rp-card">
          <header>
            <h2>{t("日用量", "Daily usage")}</h2>
            <ToggleGroup
              label={t("天数", "Days")}
              labels={[7, 30].map((n) => n + t(" 天", " days"))}
              value={days === 7 ? 0 : 1}
              change={(i) => setDays(i ? 30 : 7)}
            />
          </header>
          <small>{gb(high)}</small>
          <div className="rp-bars">
            {tr.daily.map(({ date, bytes }, i) => (
              <div key={date} aria-label={date + " " + gb(bytes)} title={date + " · " + gb(bytes)}>
                <span style={{ height: Math.max(1, (100 * bytes) / high) + "%" }} />
                {i % Math.ceil(tr.daily.length / 5) === 0 && <small>{date.slice(5)}</small>}
              </div>
            ))}
          </div>
        </Card>
        <Card className="rp-card">
          <header>
            <h2>{t("分应用用量", "Usage by app")}</h2>
          </header>
          {!tr.apps.length && <p>{t("暂无公网流量", "No public traffic yet")}</p>}
          {tr.apps.map((a) => (
            <div key={a.appKey} className="rp-rank-row">
              <span>
                {a.appKey === "loom:web"
                  ? t("Loom 控制台", "Loom console")
                  : a.appKey === "loom:terminal"
                    ? t("Loom 终端", "Loom terminal")
                    : (data.apps.find((v) => "proxy:" + v.slug === a.appKey)?.name ?? a.appKey.slice(6))}
              </span>
              <progress max={Math.max(tr.estimatedCloudEgressBytes, 1)} value={a.bytes} />
              <strong>{gb(a.bytes)}</strong>
              <small>
                {pct(tr.estimatedCloudEgressBytes ? (100 * a.bytes) / tr.estimatedCloudEgressBytes : 0)}{" "}
                <ArrowUp />
                {gb(a.ingressBytes)} <ArrowDown />
                {gb(a.egressBytes)}
              </small>
            </div>
          ))}
        </Card>
      </div>
      <form
        className="lm-card rp-card rp-form"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = Object.entries(values(e.currentTarget)).map(([k, v]) => [k, Number(v)]);
          void ops.write(
            "settings",
            "PUT",
            { ...Object.fromEntries(fields), autoBlockOnQuota: block },
            t("套餐与提醒已保存", "Allowance and alerts saved"),
          );
        }}
      >
        <header>
          <h2>{t("套餐与提醒", "Allowance and alerts")}</h2>
          <Badge tone={data.notifyAvailable ? "ok" : "warn"}>
            {data.notifyAvailable
              ? t("通知中心已连接", "Notifications connected")
              : t("通知中心未连接", "Notifications unavailable")}
          </Badge>
        </header>
        <div className="rp-fields">
          {limits.map(([k, label, min, max, step]) => (
            <Field
              key={k}
              label={label}
              name={k}
              type="number"
              defaultValue={Number(s[k])}
              required
              min={min}
              max={max}
              step={step ?? 1}
            />
          ))}
        </div>
        <Toggle
          label={t("达到套餐上限时暂停公网反代", "Pause public proxying at the allowance")}
          checked={block}
          change={setBlock}
        />
        <footer>
          <Button type="submit" variant="primary" busy={ops.busy}>
            {t("保存设置", "Save settings")}
          </Button>
        </footer>
      </form>
    </>
  );
}
function Page() {
  const t = useText(),
    sdk = useSDK(),
    [tab, select] = useState(0),
    [days, setDays] = useState(7);
  const query = useQuery({
    queryKey: ["overview", days],
    queryFn: () => sdk.apiFetch<Stats>("overview?days=" + days),
    placeholderData: keepPreviousData,
  });
  const title = t("反代应用", "Proxy apps");
  return (
    <section className="lm-page rp-page">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{title}</h1>}
        <Button onClick={() => query.refetch()}>
          <RefreshCw />
          {t("刷新", "Refresh")}
        </Button>
      </header>
      <div className="rp-tabs">
        <ToggleGroup
          label={title}
          labels={[title, t("云端流量与提醒", "Cloud traffic and alerts")]}
          value={tab}
          change={select}
        />
      </div>
      <Failure error={query.error} retry={query.refetch} />
      {query.isLoading && <Skeleton className="h-32" />}
      {query.data && (
        <div className="rp-panel">
          {tab ? <Traffic data={query.data} days={days} setDays={setDays} /> : <Apps data={query.data} />}
        </div>
      )}
    </section>
  );
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "reverse-proxy",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
