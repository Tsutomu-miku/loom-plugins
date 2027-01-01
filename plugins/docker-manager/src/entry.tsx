export const stopped = (row: Container) => ["created", "exited", "dead"].includes(row.state);
export const needsAttention = (row: Container) =>
  row.healthStatus === "unhealthy" ||
  row.oomKilled ||
  ["dead", "restarting"].includes(row.state) ||
  (row.state === "exited" && Number.isInteger(row.exitCode) && row.exitCode !== 0);
export const mb = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < 1024 ** 2) return (value / 1024).toFixed(0) + " KiB";
  if (value < 1024 ** 3) return (value / 1024 ** 2).toFixed(0) + " MiB";
  return (value / 1024 ** 3).toFixed(1) + " GiB";
};
export const short = (id?: string) => id?.replace(/^sha256:/, "").slice(0, 10) || "—";
export const percent = (value: number) => (Number.isFinite(value) ? value.toFixed(1) + "%" : "—");
import { useState, type ReactNode } from "react";
import { Checkbox } from "radix-ui";
import {
  Activity,
  Box,
  Check,
  Download,
  FileCode,
  HardDrive,
  Info,
  Layers,
  Lock,
  Logs,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  Shield,
  Square,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Skeleton,
  Switch,
  Tabs,
  mountPlugin,
  useSDK,
  type SDK,
  type Json,
} from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Modal,
  Workbench,
  useActions,
  useRead,
  useText,
} from "../../../packages/plugin-ui/workbench";
import { strings } from "./labels";
import { Compose, Inspect, LogView } from "./diagnostics";
import { SettingsForm, type Settings, type Connection } from "./settings";
type Job = { phase: string; error?: string };
type Update = {
  targetKey: string;
  imageId: string;
  targetImageId: string;
  status: string;
  errorCode?: string;
};
type Container = {
  targetKey: string;
  containerId: string;
  containerName: string;
  image: string;
  imageId: string;
  sourceType: string;
  stack?: string;
  ports?: number[];
  healthStatus?: string;
  state: string;
  exitCode?: number;
  oomKilled: boolean;
  protected: boolean;
  selfLocked: boolean;
  restoreOnly: boolean;
  canRollback: boolean;
  previousVersion?: string;
  lastUpdate?: Job;
};
type Resource = {
  name: string;
  id: string;
  repoTags: string[];
  sizeBytes: number;
  created: number;
  dangling: boolean;
  inUse: boolean;
  isPrevTag: boolean;
  driver: string;
  mountpoint: string;
  usedBy: string[];
  scope: string;
  subnets: { subnet: string; gateway: string }[];
  containers: { name: string; ip: string; ip6: string }[];
};
type Stat = { containerId: string; cpuPercent: number; memUsageBytes: number };
const guarded = (r: Container) => r.protected || r.selfLocked;
const tabs: Record<string, LucideIcon> = {
  containers: Box,
  images: Layers,
  volumes: HardDrive,
  networks: Network,
};
function IconButton({
  title,
  icon: Icon,
  disabled,
  click,
}: {
  title: string;
  icon: LucideIcon;
  disabled?: boolean;
  click: () => void;
}) {
  return (
    <Button aria-label={title} title={title} disabled={disabled} className="dm-icon-button" onClick={click}>
      <Icon />
    </Button>
  );
}
function Dashboard() {
  const sdk = useSDK(),
    t = useText(strings),
    a = useActions(t);
  const [tab, setTab] = useState("containers"),
    [search, find] = useState(new URLSearchParams(location.search).get("container") || ""),
    [filter, status] = useState("all"),
    [source, changeSource] = useState("all");
  const [modal, show] = useState<{ title: string; body: ReactNode }>(),
    [checks, setChecks] = useState<Record<string, Update>>({}),
    [jobs, setJobs] = useState<Record<string, Job>>({}),
    [selected, choose] = useState<string[]>([]);
  const inventory = useRead<Container[]>("/inventory"),
    rows = inventory.data ?? [],
    settings = useRead<Settings>("/settings"),
    prefs = settings.data,
    connection = useRead<Connection>("/connection"),
    manage = !!prefs?.capabilities?.management;
  const images = useRead<Resource[]>(manage ? "/images" : ""),
    other = useRead<Resource[]>(manage && ["networks", "volumes"].includes(tab) ? "/" + tab : ""),
    assets = tab === "images" ? images : other;
  const stats = useRead<Stat[]>(manage && tab === "containers" && rows.length ? "/stats" : "", 5000);
  const refresh = () => a.client.invalidateQueries();
  function reset() {
    choose([]);
    setChecks({});
    setJobs({});
    show(undefined);
    a.client.removeQueries({ type: "inactive" });
  }
  const checked = (r: Container) =>
    checks[r.targetKey]?.imageId === r.imageId ? checks[r.targetKey] : undefined;
  const actionable = (r: Container) =>
    !guarded(r) && !r.restoreOnly && checked(r)?.status === "update_available";
  const state = (r: Container) =>
    jobs[r.targetKey]?.phase ?? checked(r)?.status ?? r.lastUpdate?.phase ?? "unchecked";
  const batch = rows.filter((r) => actionable(r) && (!selected.length || selected.includes(r.targetKey)));
  const job = (k: string, v: Job) => setJobs((old) => ({ ...old, [k]: v }));
  async function execute(action: string, input: Json, key?: string) {
    if (key) job(key, { phase: action === "apply_update" ? "pulling" : "tagging" });
    try {
      let run = await sdk.invokeAction("docker-manager." + action, input, false, true);
      while (!sdk.signal.aborted && ["queued", "running"].includes(run.status)) {
        if (key) {
          const j = await sdk.apiFetch<Job>("/jobs/" + run.run_id).catch(() => null);
          if (j) job(key, j);
        }
        await new Promise((resolve) => setTimeout(resolve, 650));
        if (sdk.signal.aborted) return;
        run = await sdk.getRun(run.run_id);
      }
      if (sdk.signal.aborted) return;
      const result = run.result;
      if (run.status === "pending_approval") {
        if (key) job(key, { phase: "approval" });
        sdk.toast(t("approval"));
        return;
      }
      if (action === "check_updates" && result?.ok) {
        const updates = result.data?.items as Update[];
        setChecks((old) => ({ ...old, ...Object.fromEntries(updates.map((u) => [u.targetKey, u])) }));
        setJobs((old) =>
          Object.fromEntries(Object.entries(old).filter(([id]) => !updates.some((u) => u.targetKey === id))),
        );
        sdk.toast(t("checked"));
        return;
      }
      if (key && result?.data?.phase) {
        const data = result.data as Job,
          phase = action === "rollback_previous" && data.phase === "updated" ? "restored" : data.phase;
        job(key, { ...data, phase });
        setChecks((old) => {
          const next = { ...old };
          delete next[key];
          return next;
        });
        sdk.toast(t(data.error || phase));
        return;
      }
      const failed = (result?.data?.items as { ok: boolean; containerName: string }[] | undefined)
        ?.filter((i) => !i.ok)
        .map((i) => i.containerName);
      if (!result?.ok && key) job(key, { phase: "failed", error: result?.summary });
      sdk.toast([t(result?.ok ? "done" : result?.summary || "failed"), ...(failed || [])].join(" · "));
    } catch (e) {
      if (key) job(key, { phase: "failed", error: (e as Error).message });
      if (!sdk.signal.aborted) sdk.toast(t((e as Error).message), { tone: "error" });
    } finally {
      if (!sdk.signal.aborted) await refresh();
    }
  }
  function operation(action: string, input: Json, subject: string, note: string) {
    a.ask(t("confirm") + " · " + subject, t(note), () => a.run(() => execute(action, input)));
  }
  function update(targets: Container[], rollback = false) {
    const description = targets
      .map((r) =>
        [
          r.containerName,
          r.image,
          short(r.imageId),
          short(rollback ? r.previousVersion : checked(r)?.targetImageId),
        ].join(" · "),
      )
      .join("\n");
    a.ask(
      t(rollback ? "confirmRollback" : "confirmUpdate"),
      description +
        "\n" +
        (rollback ? t("rollbackNote") : t(prefs?.useProxy ? "proxy" : "direct") + " · " + t("retained")),
      () =>
        a.run(async () => {
          for (const r of targets) {
            if (sdk.signal.aborted) break;
            const targetKey = r.targetKey;
            await execute(
              rollback ? "rollback_previous" : "apply_update",
              {
                targetKey,
                ...(!rollback && {
                  expectedCurrentImageId: r.imageId,
                  expectedContainerId: r.containerId,
                  targetImageId: checked(r)?.targetImageId,
                }),
              },
              targetKey,
            );
            choose((old) => old.filter((id) => id !== targetKey));
          }
        }),
    );
  }
  function row(r: Container) {
    const { targetKey: k, containerId, containerName: name } = r,
      id = { targetKey: k, containerId },
      target = new URLSearchParams({ target: k, ...(containerId && { containerId }) }).toString();
    const check = checked(r),
      s = state(r),
      error = jobs[k]?.error ?? check?.errorCode ?? r.lastUpdate?.error,
      stat = stats.data?.find((i) => i.containerId === containerId),
      locked = r.selfLocked || r.restoreOnly || a.busy,
      ports = [...new Set(r.ports)];
    const life = (op: string, icon: LucideIcon) => (
      <IconButton
        title={t(op)}
        icon={icon}
        disabled={locked || (op !== "start" && guarded(r))}
        click={() =>
          operation("container_lifecycle", { ...id, operation: op }, t(op) + " · " + name, "containerChange")
        }
      />
    );
    return (
      <article key={k} className="dm-container-row">
        <Checkbox.Root
          className="dm-pick"
          disabled={!actionable(r) || a.busy}
          checked={selected.includes(k)}
          aria-label={t("select") + " " + name}
          onCheckedChange={(b) => choose(b ? [...selected, k] : selected.filter((id) => id !== k))}
        >
          <Checkbox.Indicator>
            <Check />
          </Checkbox.Indicator>
        </Checkbox.Root>
        <div className="dm-container-name">
          <div className="dm-line">
            <i
              title={t(r.state)}
              className={
                "dm-dot is-" + (needsAttention(r) ? "danger" : r.state === "running" ? "ok" : "muted")
              }
            />
            <strong title={name}>{name}</strong>
          </div>
          <div className="dm-line">
            <Badge>{t(r.healthStatus || r.state)}</Badge>
            {!!ports.length && (
              <span className="dm-tag dm-port" title={ports.join(", ")}>
                {ports
                  .slice(0, 3)
                  .map((v) => ":" + v)
                  .join(" ")}
                {ports.length > 3 && " +" + (ports.length - 3)}
              </span>
            )}
          </div>
        </div>
        <div className="dm-container-image">
          <code title={r.image}>{r.image}</code>
          <small className="dm-muted">
            {short(r.imageId)}
            {check?.targetImageId && check.targetImageId !== r.imageId && " / " + short(check.targetImageId)}
          </small>
          {r.canRollback && (
            <small className="dm-muted dm-previous">
              {t("previous")} {short(r.previousVersion)}
            </small>
          )}
        </div>
        <div className="dm-container-progress">
          <Badge tone={error ? "danger" : s === "update_available" ? "brand" : "neutral"}>{t(s)}</Badge>
          {error && <small className="dm-muted">{t(error)}</small>}
          {s === "error" && (
            <Button disabled={a.busy} onClick={() => a.run(() => execute("check_updates", { targetKey: k }))}>
              {t("retry")}
            </Button>
          )}
        </div>
        <small className="dm-container-usage">
          {stat && r.state === "running"
            ? "CPU " + percent(stat.cpuPercent) + " · " + t("memory") + " " + mb(stat.memUsageBytes)
            : "—"}
        </small>
        <div className="dm-container-permission">
          {r.selfLocked ? (
            <Lock aria-label={t("selfLock")} />
          ) : (
            <Switch
              disabled={a.busy}
              aria-label={t("protection") + " · " + name}
              checked={r.protected}
              onCheckedChange={(b) => a.write("/protection", "PUT", { targetKey: k, protected: b })}
            />
          )}
        </div>
        <div className="dm-container-actions">
          {manage && (
            <>
              {stopped(r) ? life("start", Play) : life("stop", Square)}
              {life("restart", RefreshCw)}
            </>
          )}
          <IconButton
            icon={Logs}
            title={t("logs")}
            click={() => show({ title: t("logs") + " · " + name, body: <LogView target={target} /> })}
          />
          {manage && (
            <IconButton
              icon={Info}
              title={t("details")}
              click={() => show({ title: t("details") + " · " + name, body: <Inspect target={target} /> })}
            />
          )}
          <IconButton
            icon={Download}
            title={t("update")}
            disabled={a.busy || !actionable(r)}
            click={() => update([r])}
          />
          {r.canRollback && (
            <IconButton
              icon={RotateCcw}
              title={t("rollback")}
              disabled={a.busy || guarded(r)}
              click={() => update([r], true)}
            />
          )}
          {manage && stopped(r) && !r.selfLocked && !r.restoreOnly && (
            <IconButton
              icon={Trash2}
              title={t("delete")}
              disabled={a.busy || guarded(r)}
              click={() => operation("remove_container", id, name, "removeContainerNote")}
            />
          )}
        </div>
      </article>
    );
  }
  const groups = new Map<string, Container[]>();
  const groupOf = (r: Container) => (r.sourceType === "compose" ? r.stack || "" : "");
  for (const r of [...rows].sort(
    (a, b) =>
      (a.stack ?? "\uffff").localeCompare(b.stack ?? "\uffff") ||
      a.containerName.localeCompare(b.containerName),
  )) {
    if (
      (source !== "all" && source !== r.sourceType) ||
      ![r.containerName, r.image, r.stack].join(" ").toLowerCase().includes(search.trim().toLowerCase())
    )
      continue;
    if (
      filter !== "all" &&
      filter !== state(r) &&
      !(
        (filter === "guarded" && guarded(r)) ||
        (filter === "running" && r.state === "running") ||
        (filter === "exited" && stopped(r)) ||
        (filter === "attention" &&
          (needsAttention(r) || ["error", "failed", "check_logs", "starting"].includes(state(r))))
      )
    )
      continue;
    const group = groupOf(r);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(r);
  }
  function group([stack, list]: [string, Container[]]) {
    const all = rows.filter((r) => groupOf(r) === stack);
    return (
      <Card className="dm-group" key={stack}>
        <header className="dm-group-head">
          <h2>
            {stack ? <Layers /> : <Box />}
            {stack || t("standalone")}
            <small className="dm-group-count">
              {all.filter((r) => r.state === "running").length}/{all.length} {t("running")}
            </small>
          </h2>
          {manage && stack && (
            <div className="dm-stack-actions">
              <Button onClick={() => show({ title: stack, body: <Compose stack={stack} /> })}>
                <FileCode />
                {t("composeFile")}
              </Button>
              {["start", "stop", "restart"].map((op, i) => (
                <IconButton
                  key={op}
                  icon={[Play, Square, RefreshCw][i]}
                  title={t(op)}
                  disabled={
                    a.busy || (i === 0 ? all.every((r) => !stopped(r) || r.selfLocked) : all.some(guarded))
                  }
                  click={() =>
                    operation("stack_lifecycle", { stack, operation: op }, t(op) + " · " + stack, "stacking")
                  }
                />
              ))}
            </div>
          )}
        </header>
        <div className="dm-container-list">{list.map(row)}</div>
      </Card>
    );
  }
  const metrics: [LucideIcon, string, string, string][] = [
    [
      Activity,
      "containers",
      rows.filter((r) => r.state === "running").length + " / " + rows.length,
      t("running") + " / " + t("total"),
    ],
    [
      TriangleAlert,
      "attention",
      rows.filter(needsAttention).length + " / " + rows.filter(stopped).length,
      t("attention") + " / " + t("exited"),
    ],
    [
      Layers,
      "localImages",
      String(images.data?.length ?? "—"),
      images.data
        ? mb(images.data.reduce((n, i) => n + i.sizeBytes, 0)) +
          " · " +
          t("dangling") +
          " " +
          images.data.filter((i) => i.dangling).length
        : t("unavailableShort"),
    ],
    [
      Shield,
      "maintenance",
      rows.filter((r) => checked(r)?.status === "update_available").length +
        " / " +
        rows.filter(guarded).length,
      t(
        !prefs
          ? "unavailableShort"
          : !prefs.useProxy
            ? "direct"
            : prefs.capabilities?.proxyReachable
              ? "proxyReady"
              : "proxy_unreachable",
      ),
    ],
  ];
  const image = tab === "images",
    volume = tab === "volumes";
  return (
    <section className="lm-page docker-simple">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{t("title")}</h1>}
        {connection.data && (
          <Badge>{t(connection.data.activeMode === "agent" ? "agentConnection" : "localConnection")}</Badge>
        )}
      </header>
      <div className="dm-kpis">
        {metrics.map(([Icon, k, v, h]) => (
          <Card key={k} className="dm-kpi">
            <h2>
              <Icon />
              {t(k)}
            </h2>
            <strong className="dm-kpi-value">{v}</strong>
            <small className="dm-kpi-caption">{h}</small>
          </Card>
        ))}
      </div>
      <Failure error={inventory.error || settings.error || connection.error} retry={refresh} />
      <Tabs.Root value={tab} onValueChange={setTab}>
        <div className="dm-nav-row">
          <Tabs.List className="lm-segmented dm-tabs" aria-label={t("title")}>
            {Object.entries(tabs).map(([k, Icon]) => (
              <Tabs.Trigger key={k} value={k} aria-pressed={tab === k}>
                <Icon />
                {t(k)}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <div className="lm-actions dm-tools">
            <Button
              disabled={!connection.data || a.busy}
              onClick={() =>
                show({
                  title: t("connection"),
                  body: <SettingsForm connection={connection.data} reset={reset} />,
                })
              }
            >
              {t("connection")}
            </Button>
            <Button
              variant="primary"
              disabled={!rows.length}
              busy={a.busy}
              onClick={() => a.run(() => execute("check_updates", {}))}
            >
              <RefreshCw />
              {t("check")}
            </Button>
            <Button disabled={!batch.length || a.busy} onClick={() => update(batch)}>
              {t("batch")} ({batch.length})
            </Button>
            <Button
              disabled={!prefs || a.busy}
              onClick={() =>
                show({ title: t("settings"), body: <SettingsForm prefs={prefs} reset={reset} /> })
              }
            >
              <Settings2 />
              {t("settings")}
            </Button>
            <IconButton icon={RefreshCw} click={refresh} title={t("reload")} />
          </div>
        </div>
        <Tabs.Content value={tab} className="dm-panel">
          {tab === "containers" ? (
            <>
              <div className="dm-filters">
                <Input
                  type="search"
                  className="dm-search"
                  aria-label={t("search")}
                  placeholder={t("search")}
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
                <Choice
                  label={t("statusFilter")}
                  value={filter}
                  change={status}
                  options={["all", "running", "exited", "attention", "update_available", "guarded"].map(
                    (k) => [k, t(k === "all" ? "allStatuses" : k)],
                  )}
                />
                <Choice
                  label={t("sourceFilter")}
                  value={source}
                  change={changeSource}
                  options={["all", "compose", "standalone"].map((k) => [
                    k,
                    t(k === "all" ? "allSources" : k),
                  ])}
                />
              </div>
              {inventory.isLoading ? (
                <Skeleton className="h-20" />
              ) : groups.size ? (
                [...groups].map(group)
              ) : (
                <EmptyState icon={Box} title={t("empty")} />
              )}
            </>
          ) : (
            <Card className="dm-resource">
              <header className="dm-group-head">
                <h2>{t(tab)}</h2>
                <Button disabled={!manage} onClick={() => assets.refetch()}>
                  {t("reload")}
                </Button>
                {image && (
                  <Button
                    disabled={a.busy || !assets.data?.some((i) => i.dangling && !i.inUse && !i.isPrevTag)}
                    onClick={() => operation("prune_dangling_images", {}, t("prune"), "pruneNote")}
                  >
                    {t("prune")}
                  </Button>
                )}
              </header>
              <Failure error={assets.error} retry={assets.refetch} />
              {!manage || !assets.data?.length ? (
                <p className="dm-empty">
                  {t(!manage ? "agentUpgrade" : assets.isLoading ? "loadingShort" : "resourceEmpty")}
                </p>
              ) : (
                assets.data.map((r) => {
                  const title = image ? r.repoTags.join(" · ") || short(r.id) : r.name;
                  return (
                    <article className="dm-resource-row" key={r.id || r.name}>
                      <div>
                        <strong>{title}</strong>
                        <small className="dm-muted">
                          {image
                            ? [
                                short(r.id),
                                mb(r.sizeBytes),
                                new Date(r.created * 1000).toLocaleDateString(),
                              ].join(" · ")
                            : [r.driver, volume ? r.mountpoint : r.scope].join(" · ")}
                        </small>
                      </div>
                      <div className="dm-line">
                        {image || volume ? (
                          <>
                            <Badge>{t(r.inUse ? "inUse" : r.dangling ? "dangling" : "unused")}</Badge>
                            {r.isPrevTag && <Badge>{t("previous")}</Badge>}
                          </>
                        ) : (
                          r.subnets.map((n, i) => (
                            <Badge key={i}>
                              {n.subnet} {n.gateway}
                            </Badge>
                          ))
                        )}
                      </div>
                      <div className="dm-resource-meta">
                        {!image &&
                          (volume
                            ? r.usedBy
                            : r.containers.map((c) => [c.name, c.ip, c.ip6].filter(Boolean).join(" · "))
                          ).map((s) => (
                            <span key={s} className="dm-tag">
                              {s}
                            </span>
                          ))}
                      </div>
                      {(image || volume) && !r.inUse && !r.isPrevTag && (
                        <Button
                          disabled={a.busy}
                          onClick={() =>
                            operation(
                              image ? "remove_image" : "remove_volume",
                              image ? { id: r.id } : { name: r.name },
                              title,
                              image ? "removeImageNote" : "removeVolumeNote",
                            )
                          }
                        >
                          {t("delete")}
                        </Button>
                      )}
                    </article>
                  );
                })
              )}
            </Card>
          )}
        </Tabs.Content>
      </Tabs.Root>
      {modal && (
        <Modal title={modal.title} close={() => show(undefined)}>
          <div className="docker-simple">{modal.body}</div>
        </Modal>
      )}
      {a.confirmation}
    </section>
  );
}
export function mountLegacy(_node: HTMLElement, sdk: SDK) {
  queueMicrotask(() => {
    if (!sdk.signal.aborted) sdk.navigate("/p/docker");
  });
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "docker-manager",
    import.meta.url,
    <Workbench>
      <Dashboard />
    </Workbench>,
  );
}
