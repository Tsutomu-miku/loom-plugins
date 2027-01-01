import { useState } from "react";
import { Cpu, MemoryStick, HardDrive, Thermometer, Plus, RefreshCw, type LucideIcon } from "lucide-react";
import { Button, Card, Skeleton, Tabs, mountPlugin, useSDK, type SDK } from "@loom/plugin-ui";
import {
  Failure,
  Workbench,
  useRead,
  useActions,
  useText,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import { bytes, percent, scalar, tone, status, uptime } from "./format";
import { Hero, Trends } from "./charts";
import { Banner, Cloud, Services, Plugins, overviewCards } from "./services";
import { Meter, Pool, Ring, Storage } from "./storage";
import { Configure } from "./settings";
import type { History, Overview } from "./types";
function Widget() {
  const t = useText(),
    sdk = useSDK(),
    d = useRead<Overview & { raidDegraded: boolean }>("/status", 10000).data,
    m = d?.metrics;
  const title =
    t("主机监控", "Host Monitor") + (d?.raidDegraded ? t(" · 数据 RAID 降级", " · Data RAID degraded") : "");
  return (
    <Button
      className="nas-pill"
      aria-label={title}
      title={title}
      onClick={() => sdk.navigate("/p/nas-dashboard")}
    >
      <span className={"nas-dot is-" + (d?.raidDegraded ? "danger" : m ? status(m, d.alerts) : "neutral")} />
      <b className="nas-pill-label">{t("主机", "Host")}</b>
      <span className="nas-pill-prefix">CPU</span>
      {percent(m?.cpu.pct)}
      <span className="nas-pill-extra">MEM {percent(m?.memory?.pct)}</span>
      <span className="nas-pill-extra">{scalar(m?.temperature.primaryC, "°C")}</span>
      {d?.raidDegraded && <strong className="nas-raid-warning">RAID</strong>}
    </Button>
  );
}
function Metrics({ o, t }: { o: Overview; t: Translate }) {
  const { cpu, memory, network, diskIo: io, temperature, disks, arrays } = o.metrics;
  const cells: [string, LucideIcon, string, string, string, string, string, number?][] = [
    [
      "cpu",
      Cpu,
      t("CPU 负载", "CPU load"),
      percent(cpu.pct),
      t("负载 ", "Load ") + scalar(cpu.load[0], "", 2),
      t("用户 ", "User ") +
        percent(cpu.breakdown.userPct) +
        t(" · 系统 ", " · System ") +
        percent(cpu.breakdown.systemPct),
      cpu.load.join(" / ") + " · IOwait " + percent(cpu.breakdown.iowaitPct),
      cpu.pct,
    ],
    [
      "memory",
      MemoryStick,
      t("内存占用", "Memory use"),
      percent(memory?.pct),
      bytes(memory?.total),
      t("活跃 ", "Active ") +
        bytes(memory?.activeUsedBytes) +
        t(" · 缓存 ", " · Cache ") +
        bytes(memory?.cacheBytes),
      "Swap " + bytes(memory?.swapUsed) + " / " + bytes(memory?.swapTotal),
      memory?.pct,
    ],
    [
      "disk",
      HardDrive,
      t("磁盘吞吐", "Disk I/O"),
      bytes(io.readBytesPerSec, true),
      arrays.find((a) => a.role === "data")?.level?.toUpperCase() || "",
      t("读 ", "Read ") +
        bytes(io.readBytesPerSec, true) +
        t(" · 写 ", " · Write ") +
        bytes(io.writeBytesPerSec, true),
      "IOPS " +
        scalar(io.readIops + io.writeIops, "", 1) +
        " · " +
        disks.length +
        t(" 块物理盘", " physical drives"),
    ],
    [
      "temperature",
      Thermometer,
      t("封装温度", "CPU temperature"),
      scalar(temperature.primaryC, "°C", 1),
      "",
      t("阈值 ", "Alert at ") + scalar(o.alerts.temperature, "°C"),
      "RX " +
        bytes(network.rxBytesPerSec, true) +
        " TX " +
        bytes(network.txBytesPerSec, true) +
        " · " +
        temperature.sensors.map((s) => s.label + " " + scalar(s.celsius, "°C")).join(" · "),
      temperature.primaryC,
    ],
  ];
  return (
    <div className="nas-metrics">
      {cells.map(([k, Icon, label, v, aside, summary, detail, n]) => {
        const state = tone(n, o.alerts[k as "cpu" | "memory" | "temperature"]);
        return (
          <Card
            key={k}
            className={"nas-kpi nas-metric-" + k + " is-" + state}
            title={summary + " · " + detail}
          >
            <div className="nas-kpi-body">
              <header>
                <h2>
                  <Icon className="nas-icon" />
                  {label}
                </h2>
                <small className="nas-metric-aside">{aside}</small>
              </header>
              <div className="nas-value">
                {v.split(" ")[0]} <small>{v.split(" ")[1]}</small>
              </div>
              <p className="nas-metric-summary">{summary}</p>
            </div>
            {k === "temperature" ? (
              <Meter n={n} color={state} label={label} />
            ) : (
              k !== "disk" && <Ring n={n} />
            )}
          </Card>
        );
      })}
    </div>
  );
}
function Page() {
  const sdk = useSDK(),
    t = useText(),
    a = useActions(t);
  const [tab, switchTo] = useState("overview"),
    [dimension, select] = useState("compute"),
    [range, setRange] = useState("live"),
    [window, setWindow] = useState("live"),
    [group, filter] = useState(""),
    [adding, add] = useState(false);
  const q = useRead<Overview>("/overview?locale=" + t("zh", "en"), tab === "settings" ? 0 : 10000),
    o = q.data,
    m = o?.metrics;
  const history = useRead<History>(
    tab === "history"
      ? "/history?window=" + window
      : tab === "overview" && range !== "live"
        ? "/history?window=" + range
        : "",
    10000,
  );
  const nav = ["overview", "storage", "history", "settings"],
    titles = [t("总览", "Overview"), t("存储", "Storage"), t("趋势", "Trends"), t("设置", "Settings")];
  const state =
    m && o
      ? m.arrays.some((r) => r.role === "data" && (r.degraded || r.health === "degraded"))
        ? "danger"
        : status(m, o.alerts)
      : "neutral";
  const { cards, plugins } = o ? overviewCards(o) : { cards: [], plugins: [] };
  const navigate = (path: string) => sdk.navigate(path);
  return (
    <Tabs.Root
      value={tab}
      onValueChange={(v) => {
        add(false);
        switchTo(v);
      }}
      className="lm-page nas-page"
    >
      <header className="lm-page-head nas-host-head">
        <div className="nas-host-title">
          {!sdk.embedded && <h1 className="lm-title">{t("主机监控", "Host Monitor")}</h1>}
          <span className={"nas-badge is-" + state}>
            <span className={"nas-dot is-" + state} />
            {o?.node || "NAS"}
          </span>
          <p className="nas-host-spec nas-mono">
            {m &&
              [
                m.cpu.model?.replaceAll("(R)", "").split(" @")[0],
                m.cpu.cores && m.cpu.cores + "C",
                m.host?.kernel && "Linux " + m.host.kernel,
                uptime(m.uptimeSeconds, t),
              ]
                .filter(Boolean)
                .join(" · ")}
          </p>
        </div>
        <div className="nas-host-actions">
          <Tabs.List className="lm-segmented nas-view-switch">
            {nav.map((k, i) => (
              <Tabs.Trigger key={k} value={k} aria-pressed={tab === k}>
                {titles[i]}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Button onClick={() => a.client.invalidateQueries()}>
            <RefreshCw />
            {t("刷新", "Refresh")}
          </Button>
        </div>
      </header>
      <Failure error={q.error || history.error} retry={() => a.client.invalidateQueries()} />
      {o?.historyFault && (
        <p className="lm-banner is-warn">
          {t("历史记录暂时无法写入。", "Historical samples could not be saved.")}
        </p>
      )}
      <Tabs.Content value={tab}>
        {tab === "settings" ? (
          <Configure t={t} adding={adding} close={() => add(false)} />
        ) : tab === "history" ? (
          <Trends
            t={t}
            data={history.data}
            window={window}
            change={setWindow}
            threshold={o?.alerts.temperature ?? 80}
          />
        ) : !m || !o ? (
          <Skeleton className="h-20" />
        ) : tab === "storage" ? (
          <Storage t={t} metrics={m} />
        ) : (
          <>
            <Banner t={t} traffic={o.cloudTraffic} navigate={navigate} />
            <Metrics o={o} t={t} />
            <Hero
              t={t}
              overview={o}
              window={range}
              selected={dimension}
              select={select}
              change={setRange}
              history={history.data}
              loading={history.isLoading}
              error={!!history.error}
            />
            <Cloud t={t} traffic={o.cloudTraffic} labels={o.appLabels} navigate={navigate} />
            <div className="nas-cockpit">
              <Pool t={t} metrics={m} open={() => switchTo("storage")} />
              <div className="nas-cockpit-side">
                <Services
                  t={t}
                  cards={cards}
                  group={group}
                  change={filter}
                  navigate={navigate}
                  proxyApp={(s) => a.run(() => sdk.openProxyApp(s))}
                  tools={
                    <div className="nas-tools">
                      <Button
                        busy={a.busy}
                        disabled={!o.shortcuts.length}
                        onClick={() => a.write("/services/check", "POST")}
                      >
                        {t("探活", "Check")}
                      </Button>
                      <Button
                        disabled={o.shortcuts.length >= 50}
                        onClick={() => {
                          add(true);
                          switchTo("settings");
                        }}
                      >
                        <Plus />
                        {t("添加服务", "Add service")}
                      </Button>
                    </div>
                  }
                />
                <Plugins t={t} plugins={plugins} navigate={navigate} />
              </div>
            </div>
          </>
        )}
      </Tabs.Content>
    </Tabs.Root>
  );
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "nas-dashboard",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
export function mountWidget(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "nas-dashboard",
    import.meta.url,
    <Workbench>
      <Widget />
    </Workbench>,
  );
}
