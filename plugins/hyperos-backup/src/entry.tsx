import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Smartphone, ShieldCheck, RefreshCw, HardDrive } from "lucide-react";
import { Badge, Button, Card, EmptyState, Skeleton, mountPlugin, type SDK, useSDK } from "@loom/plugin-ui";
import { Workbench, useText, useActions, Failure, Navigation } from "../../../packages/plugin-ui/workbench";
type Snapshot = {
  id: string;
  device: string;
  state: string;
  kind: string;
  time: string;
  bytes: number;
  checkedAt?: string;
  total: number;
  digests: number;
};
type Result = { status: string; rows?: Snapshot[]; busy: boolean };
function size(bytes: number) {
  const n = Math.max(0, bytes || 0),
    k = Math.min(4, Math.floor(Math.log2(n || 1) / 10));
  return +(n / 1024 ** k).toFixed(2) + " " + ["B", "KB", "MB", "GB", "TB"][k];
}
function Page() {
  const t = useText(),
    sdk = useSDK(),
    a = useActions(t),
    [filter, set] = useState("all");
  const q = useQuery({
    queryKey: ["snapshots"],
    queryFn: async ({ client }) => {
      const prev = client.getQueryData<Result>(["snapshots"]);
      if (prev?.busy && (await sdk.apiFetch<{ busy: boolean }>("progress")).busy) return prev;
      return sdk.apiFetch<Result>("snapshots");
    },
    refetchInterval: (q) => (q.state.data?.busy ? 4000 : false),
  });
  const date = (s: string) => new Date(s).toLocaleString(sdk.locale);
  const stateMeta = () => ({
    pending: {
      label: t("待校验", "Unchecked"),
      tone: "is-info",
      detail: t(
        "写入已完成，点击右侧按钮核对文件结构与摘要",
        "Transfer finished. Verify structure and available digests.",
      ),
    },
    checking: {
      label: t("校验中…", "Checking…"),
      tone: "is-info",
      live: true,
      detail: t("正在逐项核对清单、分片与文件摘要…", "Verifying manifest entries, chunks and digests…"),
    },
    checked: {
      label: t("结构通过", "Verified"),
      tone: "is-ok",
      detail: "",
    },
    unfinished: {
      label: t("写入未完成", "Incomplete"),
      tone: "is-warn",
      detail: t(
        "尚未收到结束标记，请等待手机备份完成或重新发起",
        "End marker missing. Wait for the phone to finish or retry.",
      ),
    },
    manifest: {
      label: t("清单异常", "Invalid manifest"),
      tone: "is-danger",
      detail: t(
        "descript.xml 缺失或损坏，建议在手机端重新备份",
        "descript.xml is missing or unreadable. Run a fresh backup.",
      ),
    },
    failed: {
      label: t("文件不匹配", "Mismatch"),
      tone: "is-danger",
      detail: t(
        "部分文件大小或摘要与清单不一致，请勿依赖此份备份",
        "Size or digest mismatch against manifest. Do not rely on this copy.",
      ),
    },
    interrupted: {
      label: t("校验中断", "Interrupted"),
      tone: "is-warn",
      detail: t("上次校验意外中断，可重新发起核对", "Previous verification stopped early. Run it again."),
    },
    changed: {
      label: t("备份已变化", "Changed"),
      tone: "is-warn",
      detail: t(
        "校验期间文件发生变动，请重新校验以确认一致性",
        "Snapshot changed during verification. Recheck to confirm.",
      ),
    },
  });

  const states: Record<string, { label: string; detail: string; tone: string }> = stateMeta();
  const data = q.data,
    rows = data?.rows ?? [],
    ready = data?.status === "ready";
  const category = (r: Snapshot) =>
    r.state === "checked" ? "checked" : ["checking", "pending"].includes(r.state) ? "pending" : "attention";
  const labels: Record<string, string> = {
    all: t("全部", "All"),
    pending: t("待校验", "Pending"),
    checked: t("已校验", "Checked"),
    attention: t("需关注", "Attention"),
  };
  const groups = new Map<string, Snapshot[]>();
  for (const r of rows)
    if (filter === "all" || category(r) === filter) {
      const name = r.device || t("智能存储设备", "Smart storage");
      groups.set(name, [...(groups.get(name) ?? []), r]);
    }
  return (
    <section className="lm-page stack">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{t("澎湃备份", "HyperOS Backups")}</h1>}
        <div className="lm-actions">
          {data && (
            <Badge tone={ready ? "ok" : "warn"}>
              {ready
                ? data.busy
                  ? t("正在校验", "Verifying")
                  : t("接收端在线", "Receiver online")
                : data.status === "setup"
                  ? t("待配置", "Setup needed")
                  : t("接收端离线", "Offline")}
            </Badge>
          )}
          <Button busy={q.isFetching} onClick={() => q.refetch()}>
            <RefreshCw />
            {t("刷新", "Refresh")}
          </Button>
        </div>
      </header>
      <Failure error={q.error} retry={q.refetch} />
      {q.isLoading && <Skeleton />}
      {data && !rows.length && (
        <EmptyState
          icon={HardDrive}
          title={
            ready
              ? t("尚无手机备份", "No backups yet")
              : data.status === "setup"
                ? t("连接 HyperVault 接收端", "Connect HyperVault")
                : t("接收端暂不可用", "Receiver unavailable")
          }
          description={
            data.status === "setup"
              ? t(
                  "在服务环境配置 LOOM_HYPERVAULT_URL 和 LOOM_HYPERVAULT_PASSWORD_FILE，请勿填写小米账号密码。",
                  "Configure LOOM_HYPERVAULT_URL and LOOM_HYPERVAULT_PASSWORD_FILE on the server. Never use a Xiaomi password.",
                )
              : undefined
          }
        />
      )}
      {rows.length > 0 && (
        <>
          <Card className="form-grid">
            <h2>
              <HardDrive />
              {size(rows.reduce((sum, r) => sum + r.bytes, 0))}
            </h2>
            <span>
              {t("整机备份", "Full device")} · {rows.filter((r) => r.kind === "full").length}
            </span>
            <span>
              {t("应用备份", "Apps")} · {rows.filter((r) => r.kind !== "full").length}
            </span>
          </Card>
          <Navigation
            tabs={Object.keys(labels)}
            t={(k) => labels[k] + " " + rows.filter((r) => k === "all" || category(r) === k).length}
            value={filter}
            change={set}
          />
          {!groups.size && <Button onClick={() => set("all")}>{t("查看全部备份", "Show all")}</Button>}
        </>
      )}
      {[...groups].map(([device, items]) => (
        <Card key={device} className="hv-group">
          <div className="lm-card-head">
            <h2>
              <Smartphone />
              {device}
            </h2>
            {size(items.reduce((sum, r) => sum + r.bytes, 0))}
          </div>
          {items.map((r) => {
            const meta = states[r.state] ?? states.pending;
            return (
              <div key={r.id} className="lm-row">
                <div className="lm-row-main">
                  <strong>
                    {r.kind === "full" ? t("整机", "Full device") : t("应用", "Apps")} · {size(r.bytes)}
                  </strong>
                  {date(r.time)}
                  <p className="lm-help">{r.id}</p>
                  <p>{meta.detail}</p>
                  {r.checkedAt && (
                    <small>
                      {t("校验于", "Checked")} {date(r.checkedAt)}
                    </small>
                  )}
                  {r.state === "checked" && r.total > 0 && (
                    <p>
                      {t("摘要覆盖", "Digest coverage")} {r.digests}/{r.total} (
                      {Math.round((r.digests * 100) / r.total)}%)
                    </p>
                  )}
                </div>
                <Badge
                  tone={category(r) === "attention" ? "warn" : category(r) === "checked" ? "ok" : "neutral"}
                >
                  {meta.label}
                </Badge>
                {r.state !== "unfinished" && (
                  <Button
                    disabled={a.busy || data?.busy || !ready || r.state === "checking"}
                    onClick={() =>
                      a.run(async () => {
                        try {
                          await sdk.apiFetch("verify", { method: "POST", body: { id: r.id } });
                        } finally {
                          await q.refetch();
                        }
                      })
                    }
                  >
                    <ShieldCheck />
                    {r.checkedAt ? t("重新校验", "Recheck") : t("开始校验", "Verify")}
                  </Button>
                )}
              </div>
            );
          })}
        </Card>
      ))}
      <p className="lm-help">
        {t(
          "校验仅核对清单、分片和可用摘要。请在手机试恢复。Loom 重启会清空内存中的校验记录。",
          "Checks cover listed files, chunks and available digests. Test a restore on your phone. Restarting Loom resets verification records.",
        )}
      </p>
      <details className="lm-card">
        <summary>{t("如何在小米手机发起备份", "Start a phone backup")}</summary>
        {t(
          "手机和设备连接同一局域网。在设置的更多设置中打开备份与恢复，进入手机备份恢复下的智能存储。选择已配对的 HyperVault，备份整机或指定应用，完成后刷新并校验。",
          "On the same LAN, open Smart Storage under Additional settings, Back up and restore. Select the paired HyperVault and back up the device or selected apps. Refresh and verify here.",
        )}
      </details>
    </section>
  );
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "hyperos-backup",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
