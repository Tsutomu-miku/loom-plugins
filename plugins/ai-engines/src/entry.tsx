import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cpu, RotateCcw, RefreshCw, Wrench } from "lucide-react";
import { Badge, Button, Card, EmptyState, Skeleton, mountPlugin, type SDK, useSDK } from "@loom/plugin-ui";
import { Workbench, useText, useActions, Failure } from "../../../packages/plugin-ui/workbench";
type Engine = { id: string; name: string; status: string; version?: string };
type Tool = {
  id: string;
  name: string;
  latest?: string;
  installed?: string;
  previous?: string;
  command?: string;
  resolvedPath?: string;
  canRollback: boolean;
  updateAvailable: boolean;
  error?: string;
};
type Model = { id: string; name: string; isDefault: boolean; efforts?: { name: string }[] };
function Page() {
  const sdk = useSDK(),
    t = useText(),
    a = useActions(t),
    [pending, setPending] = useState(false);
  const tools = useQuery({
    queryKey: ["toolchain"],
    queryFn: () => sdk.apiFetch<{ tools: Tool[] }>("toolchain"),
    refetchInterval: a.busy ? false : 15000,
    refetchOnWindowFocus: true,
  });
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: async ({ client }) => {
      const force = !!client.getQueryData(["catalog"]);
      const { engines } = await sdk.apiFetch<{ engines: Engine[] }>("engines");
      return Promise.all(
        engines.map(async (engine) => {
          if (engine.status === "unavailable") return { ...engine, models: [], failed: false };
          try {
            return {
              ...engine,
              ...(await sdk.apiFetch<{ models: Model[] }>(
                "engines/" + encodeURIComponent(engine.id) + "/models" + (force ? "?refresh=true" : ""),
              )),
              failed: false,
            };
          } catch {
            return { ...engine, models: [], failed: true };
          }
        }),
      );
    },
  });
  function request(tool: Tool, op: "upgrade" | "rollback") {
    const version = op === "upgrade" ? tool.latest : tool.previous;
    if (!version) return;
    a.ask(
      t("提交工具变更审批", "Request tool approval"),
      tool.name +
        " " +
        version +
        " · " +
        t(
          "这会更改本机默认安装，影响其他服务。",
          "This changes the default installation for other services.",
        ),
      () =>
        a.run(async () => {
          const run = await sdk.invokeAction("ai-engines.toolchain_" + op, { tool: tool.id, version });
          if (run.status !== "pending_approval") throw Error(t("未能提交审批", "Approval request failed"));
          setPending(true);
        }),
    );
  }
  return (
    <section className="lm-page stack">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{t("AI 引擎", "AI Engines")}</h1>}
        <Button
          busy={catalog.isFetching}
          onClick={() => {
            void catalog.refetch();
            void tools.refetch();
          }}
        >
          <RefreshCw />
          {t("刷新模型目录", "Refresh model catalog")}
        </Button>
      </header>
      <Card className="stack">
        <div className="lm-card-head">
          <h2>
            <Wrench />
            {t("本机工具链", "Local toolchain")}
          </h2>
          <Button
            busy={a.busy}
            onClick={() =>
              a.run(async () => {
                try {
                  const result = await sdk.apiFetch("toolchain/check", { method: "POST", body: {} });
                  a.client.setQueryData(["toolchain"], result);
                } catch (e) {
                  if (e instanceof Error && e.message === "update_proxy_required")
                    throw Error(t("运行环境未配置更新代理", "Update proxy required"));
                  throw e;
                }
              })
            }
          >
            {t("检查新版本", "Check for updates")}
          </Button>
        </div>
        <p className="lm-help">
          {t(
            "Loom、Multica 和终端共享 PATH 上的默认安装。运行中的服务重启后生效。",
            "Loom, Multica and terminals share CLI versions on PATH. Restart services to use changes.",
          )}
        </p>
        {pending && (
          <a href="/approvals" role="status">
            {t("已提交，打开审批队列", "Submitted. Open approvals")}
          </a>
        )}
        <Failure error={tools.error} retry={tools.refetch} />
        {tools.isLoading && <Skeleton />}
        <div className="lm-list">
          {tools.data?.tools.map((row) => (
            <div className="lm-row" key={row.id}>
              <div className="lm-row-main">
                <strong>{row.name}</strong>
                <p className="lm-help">
                  {t("当前", "Installed")} {row.installed ?? "—"} · {t("最新", "Latest")} {row.latest ?? "—"}{" "}
                  {row.error && t("检查失败", "Check failed")}
                </p>
                <code title={row.resolvedPath}>{row.command}</code>
              </div>
              <div className="lm-actions">
                {row.updateAvailable && (
                  <Button variant="primary" disabled={a.busy} onClick={() => request(row, "upgrade")}>
                    {t("升级", "Upgrade")}
                  </Button>
                )}
                {row.canRollback && (
                  <Button disabled={a.busy} onClick={() => request(row, "rollback")}>
                    <RotateCcw />
                    {t("回滚至", "Restore")} {row.previous}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Failure error={catalog.error} retry={catalog.refetch} />
      {catalog.isLoading && <Skeleton />}
      {catalog.data?.length === 0 && <EmptyState icon={Cpu} title={t("暂无引擎", "No engines")} />}
      <div className="lm-grid-2">
        {catalog.data?.map((e) => (
          <Card key={e.id} className="ae-engine">
            <header className="lm-card-head">
              <h2>
                <Cpu />
                {e.name}
              </h2>
              <span>{tools.data?.tools.find((tool) => tool.id === e.id)?.installed ?? e.version}</span>
              {e.status === "ready" && !e.failed ? (
                <Badge tone="ok">{t("已就绪", "Ready")}</Badge>
              ) : (
                <Badge tone="warn">
                  {e.failed
                    ? t("无法读取模型", "Could not read models")
                    : e.status === "unconfigured"
                      ? t("缺少凭据", "Credentials required")
                      : t("不可用", "Unavailable")}
                </Badge>
              )}
            </header>
            {e.models.map((m) => (
              <div className="lm-row" key={m.id}>
                <div className="lm-row-main">
                  <strong>{m.name}</strong>
                  <small>{m.id}</small>
                </div>
                <div className="lm-actions">
                  {m.isDefault && <Badge tone="brand">{t("默认", "Default")}</Badge>}
                  {m.efforts?.map((f) => (
                    <Badge key={f.name}>{f.name}</Badge>
                  ))}
                </div>
              </div>
            ))}
          </Card>
        ))}
      </div>
      {a.confirmation}
    </section>
  );
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "ai-engines",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
