import { useState } from "react";
import { Cable, Plus, ExternalLink, Trash2, Plug } from "lucide-react";
import {
  Tabs,
  Badge,
  Button,
  Card,
  EmptyState,
  Skeleton,
  mountPlugin,
  useSDK,
  type SDK,
} from "@loom/plugin-ui";
import {
  Workbench,
  Choice,
  Failure,
  useText,
  useRead,
  useActions,
} from "../../../packages/plugin-ui/workbench";
import { words, kinds, display, message, writeModeLabel, type Connection, type Check } from "./model";
import { Editor } from "./editor";
import { Capabilities } from "./capabilities";
function Page() {
  const t = useText(words),
    sdk = useSDK(),
    ops = useActions(t);
  const [tab, select] = useState("list"),
    [filter, show] = useState(""),
    [id, pick] = useState(""),
    [editor, edit] = useState<Connection | null>();
  const q = useRead<{ connections: Connection[] }>(
    "connections",
    tab === "list" && editor === undefined && !ops.busy && !ops.confirmation ? 20000 : 0,
  );
  const rows = q.data?.connections ?? [],
    current = rows.find((r) => r.id === id) ?? rows.find((r) => r.enabled) ?? rows[0],
    shown = rows.filter((r) => !filter || r.driver === filter);
  const title = t("外部连接器", "Connectors"),
    panel = t("能力面板", "Capability workbench");
  function card(row: Connection) {
    const last = row.lastCheck,
      link = row.webUrl || row.baseUrl,
      path = "connections/" + row.id;
    const state = row.needsCredentials
      ? t("待填写凭据", "Credentials needed")
      : !row.enabled
        ? t("已停用", "Disabled")
        : !last
          ? t("待测试", "Untested")
          : last.ok
            ? t("在线", "Online")
            : t("连接失败", "Offline");
    const detail = row.needsCredentials
      ? t("编辑连接器，填写凭据后启用。", "Edit and enter credentials before enabling.")
      : last?.ok
        ? [last.version, last.latencyMs && last.latencyMs + " ms"].filter(Boolean).join(" · ")
        : last && message(t, last.error);
    return (
      <Card key={row.id} className="con-card">
        <header className="lm-card-head">
          <div className="con-card-heading">
            <span className="con-symbol">
              <Plug />
            </span>
            <h2>{row.name}</h2>
          </div>
          <Badge>{display(t, row.driver)}</Badge>
        </header>
        <div className="con-status">
          <Badge
            tone={
              row.needsCredentials ? "warn" : !row.enabled || !last ? "neutral" : last.ok ? "ok" : "danger"
            }
          >
            {state}
          </Badge>
          {detail}
        </div>
        <div className="con-tags">
          {row.enabled && row.showInDashboard && <Badge>{t("显示到看板", "On dashboard")}</Badge>}
          <Badge>{writeModeLabel(t, row.writeMode)}</Badge>
          <Badge>{row.useProxy ? t("环境代理", "Environment proxy") : t("直连", "Direct")}</Badge>
        </div>
        <footer className="con-card-actions">
          {/^https?:\/\//i.test(link) && (
            <Button asChild>
              <a href={link} target="_blank" rel="noopener noreferrer">
                {t("打开原版", "Open original")}
                <ExternalLink />
              </a>
            </Button>
          )}
          <Button
            disabled={ops.busy}
            onClick={() =>
              ops.run(async () => {
                const result = await sdk.apiFetch<Check>(path + "/test", { method: "POST" });
                sdk.toast(result.ok ? t("连接成功", "Connected") : message(t, result.error), {
                  tone: result.ok ? "success" : "error",
                });
                await q.refetch();
              })
            }
          >
            <Cable />
            {t("测试连接", "Test connection")}
          </Button>
          <Button
            onClick={() => {
              pick(row.id);
              select("tools");
            }}
          >
            {panel}
          </Button>
          <Button onClick={() => edit(row)}>{t("编辑", "Edit")}</Button>
          <Button
            className="con-remove"
            variant="destructive"
            aria-label={t("删除", "Delete") + " " + row.name}
            onClick={() =>
              ops.ask(t("删除连接器", "Delete connector"), row.name, () =>
                ops.write(path, "DELETE", undefined, t("连接器已移除", "Connector removed")),
              )
            }
          >
            <Trash2 />
          </Button>
        </footer>
      </Card>
    );
  }
  return (
    <section className="lm-page con-page">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{title}</h1>}
        <Button variant="primary" onClick={() => edit(null)}>
          <Plus />
          {t("添加连接器", "Add connector")}
        </Button>
      </header>
      <Failure error={q.error} retry={q.refetch} />
      {q.isLoading && <Skeleton className="h-32" />}
      <Tabs.Root value={tab} onValueChange={select}>
        <Tabs.List className="lm-tabs" aria-label={title}>
          <Tabs.Trigger className="lm-tab" value="list">
            {t("已接入工具", "Connected tools")}
          </Tabs.Trigger>
          <Tabs.Trigger className="lm-tab" value="tools">
            {panel}
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content className="con-panel" value="list">
          <div className="lm-segmented con-filters">
            {["", ...kinds].map((k) => (
              <button type="button" key={k} aria-pressed={filter === k} onClick={() => show(k)}>
                {k ? display(t, k) : t("全部", "All")}
              </button>
            ))}
          </div>
          {shown.length ? (
            <div className="lm-grid-2 con-connections">{shown.map(card)}</div>
          ) : (
            q.data && <EmptyState title={t("暂无连接器", "No connectors yet")} icon={Cable} />
          )}
        </Tabs.Content>
        <Tabs.Content className="con-panel" forceMount hidden={tab !== "tools"} value="tools">
          <header className="lm-card-head">
            {current && (
              <Choice
                label={t("连接器", "Connector")}
                value={current.id}
                change={pick}
                options={rows.map((r) => [r.id, r.name])}
              />
            )}
            <Button asChild>
              <a href="/capabilities/connectors">
                {t("打开宿主能力中心", "Open host capabilities")}
                <ExternalLink />
              </a>
            </Button>
          </header>
          {current ? (
            <Capabilities key={current.id} row={current} edit={() => edit(current)} />
          ) : (
            <EmptyState title={t("先添加连接器", "Add a connector first")} icon={Plug} />
          )}
        </Tabs.Content>
      </Tabs.Root>
      {editor !== undefined && (
        <Editor record={editor ?? undefined} focus={tab === "tools"} close={() => edit(undefined)} />
      )}
      {ops.confirmation}
    </section>
  );
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "connectors",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
