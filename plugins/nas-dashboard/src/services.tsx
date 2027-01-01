import {
  ArrowUpRight,
  Link,
  Play,
  Download,
  Shield,
  Globe,
  Archive,
  Terminal,
  Image,
  HardDrive,
  Network,
  Boxes,
} from "lucide-react";
import { Card } from "@loom/plugin-ui";
import type { Translate } from "../../../packages/plugin-ui/workbench";
import { Meter } from "./storage";
import type { Overview, Summary, Probe, Shortcut, Traffic } from "./types";
type Item = Partial<Omit<Shortcut, "url">> & {
  name: string;
  connector?: boolean;
  accessScope?: string;
  summary?: Summary;
  probe?: Probe;
  url?: URL | null;
};
const kinds = [
  [/jellyfin|plex|emby|music|player|播放|媒体库|影音/i, "brand", "play"],
  [/qbittorrent|qbit|transmission|deluge|aria2|download|下载/i, "info", "download"],
  [/moviepilot|sonarr|radarr|security|影视|防护/i, "ok", "shield"],
  [/mihomo|clash|proxy|gateway|代理|网关/i, "neutral", "globe"],
  [/backup|备份/i, "info", "backup"],
  [/terminal|shell|ssh|console|终端|控制台/i, "neutral", "terminal"],
  [/immich|photo|album|相册|照片/i, "brand", "photo"],
  [/storage|drive|minio|disk|存储|硬盘/i, "info", "disk"],
] as const;
export function ServiceIcon({ name, url, group }: { name: string; url?: string; group?: string }) {
  const match = [name, url, group].map((v) => kinds.find(([pattern]) => pattern.test(v || ""))).find(Boolean);
  const Icon = match
    ? {
        play: Play,
        download: Download,
        shield: Shield,
        globe: Globe,
        backup: Archive,
        terminal: Terminal,
        photo: Image,
        disk: HardDrive,
      }[match[2]]
    : Link;
  return (
    <span className={"nas-shortcut-icon is-" + (match?.[1] || "neutral")}>
      <Icon />
    </span>
  );
}
const connectorGroup = "connectors";
const titleKey = (title: string) =>
  String(title ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
export const localRoute = (value?: string) => (/^\/(?!\/)[a-z0-9_./-]*$/i.test(value ?? "") ? value : "");
const tones = new Set(["ok", "warn", "danger", "info", "neutral"]);
export const safeTone = (value: string) => (tones.has(value) ? value : "neutral");
const states = new Map<string, [string, string]>([
  ["ok", ["在线", "Online"]],
  ["danger", ["离线", "Offline"]],
  ["warn", ["异常", "Warning"]],
  ["disabled", ["探活已关闭", "Checks disabled"]],
  ["pending", ["待探活", "First check pending"]],
]);

function httpUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function overviewCards(overview: Overview) {
  const cards: Item[] = [],
    connectors = new Map<string, Summary[]>(),
    claimed = new Set();
  const services = overview.summaries.filter((row) => row.pluginId === connectorGroup);
  const plugins = overview.summaries.filter((row) => row.pluginId !== connectorGroup);
  for (const row of services) {
    const key = titleKey(row.title);
    connectors.set(key, [...(connectors.get(key) ?? []), row]);
  }
  const probes = new Map(overview.services.services.map((result) => [result.id, result]));
  for (const bookmark of overview.shortcuts) {
    const matches = connectors.get(titleKey(bookmark.name));
    const summary = matches?.length === 1 && !claimed.has(matches[0]) ? matches[0] : undefined;
    if (summary) claimed.add(summary);
    cards.push({
      ...bookmark,
      accessScope: overview.accessScope,
      summary,
      probe: probes.get(bookmark.id),
      url: httpUrl(bookmark.url),
    });
  }
  for (const summary of services) {
    if (!claimed.has(summary)) {
      cards.push({ name: summary.title, connector: true, summary });
    }
  }
  return { cards, plugins };
}

type Actions = { navigate?: (s: string) => void; proxyApp?: (s: string) => void };
function localClick(navigate?: Actions["navigate"]) {
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (navigate && !e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      navigate(e.currentTarget.pathname);
    }
  };
}
function ShortcutCard({ t, item, navigate, proxyApp }: Actions & { t: Translate; item: Item }) {
  const { summary, probe, name, group, url } = item;
  const isPublic = item.accessScope === "public";
  const linked = isPublic && item.proxyAvailable && /^[a-z0-9][a-z0-9-]{1,31}$/.test(item.proxySlug ?? "");
  const portUrl = linked && item.proxyPort ? httpUrl(item.proxyUrl || "") : null;
  const proxy = linked
    ? item.proxyPort
      ? portUrl?.protocol === "https:" && Number(portUrl.port) === item.proxyPort
        ? portUrl.href
        : ""
      : "/proxy/" + item.proxySlug + "/"
    : "";
  const reachable = !isPublic || Boolean(proxy);
  const scope = isPublic
    ? proxy
      ? t("外网可用", "Public") + (portUrl ? " :" + item.proxyPort : "")
      : t("仅局域网", "LAN only")
    : "";
  const bandwidth =
    proxy && item.highBandwidth ? t("可能消耗较多云端流量", "May use significant cloud traffic") : "";
  const online = probe?.status === "online";
  const state = summary
    ? safeTone(summary.status)
    : online
      ? "ok"
      : probe?.status === "offline"
        ? "danger"
        : "neutral";
  const label = t(
    ...(states.get(state) ??
      states.get(summary ? "" : probe?.status || "") ?? ["状态未知", "Status unknown"]),
  );
  const meta = group ? group + (url?.port ? " · :" + url.port : "") : url?.host || "";
  const detail = summary?.subtitle ?? meta;
  const latency = Number.isFinite(probe?.latencyMs) ? t("延迟 ", "Latency ") + probe!.latencyMs + " ms" : "";
  const tooltip = [name, label, detail, scope, bandwidth, latency].filter(Boolean).join(" · ");
  const visibleStatus = state === "danger" || state === "warn";
  const metrics = summary?.metrics.slice(0, 2) ?? [];
  const route = localRoute(summary?.route),
    props = { className: "nas-shortcut" + (reachable ? "" : " is-lan-only"), title: tooltip };
  const content = (
    <>
      <div className="nas-service-heading">
        <ServiceIcon name={name} url={url?.hostname} group={group} />
        <strong>{name}</strong>
        <span role="img" className={"nas-service-state is-" + state} aria-label={label}>
          <span className={"nas-dot is-" + state} />
          {visibleStatus && label}
        </span>
        {reachable && (url || proxy || route) && <ArrowUpRight />}
      </div>
      {metrics.length ? (
        <dl className="nas-service-metrics">
          {metrics.map((m) => (
            <div key={m.label}>
              <dt>{m.label}</dt>
              <dd className={"is-" + safeTone(m.tone)}>{m.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <small className="nas-service-meta">{detail}</small>
      )}
      {scope && (
        <small className="nas-service-scope">
          {scope} {bandwidth}
        </small>
      )}
    </>
  );
  if (!reachable)
    return (
      <div {...props} aria-disabled="true">
        {content}
      </div>
    );
  if (proxy && item.proxyGated)
    return (
      <button {...props} data-proxy-app="" value={item.proxySlug} onClick={() => proxyApp?.(item.proxySlug!)}>
        {content}
      </button>
    );
  if (proxy || url)
    return (
      <a {...props} href={proxy || url?.href} target="_blank" rel="noopener noreferrer">
        {content}
      </a>
    );
  return route ? (
    <a {...props} href={route} data-navigate="" onClick={localClick(navigate)}>
      {content}
    </a>
  ) : (
    <div {...props}>{content}</div>
  );
}
export function Services({
  t,
  cards,
  group,
  change,
  tools,
  ...actions
}: Actions & {
  t: Translate;
  cards: Item[];
  group?: string;
  change?: (v: string) => void;
  tools?: React.ReactNode;
}) {
  const groups = [...new Set(cards.flatMap((i) => (i.group ? ["group:" + i.group] : [])))].sort();
  if (cards.some((i) => i.connector)) groups.push(connectorGroup);
  const selected = groups.length > 1 && group && groups.includes(group) ? group : "";
  return (
    <Card className="nas-section nas-panel">
      <header className="nas-section-head">
        <h2>
          <Link />
          {t("快捷服务", "Service shortcuts")}
        </h2>
        {tools}
      </header>
      {groups.length > 1 && (
        <div className="lm-segmented">
          {["", ...groups].map((k) => (
            <button key={k} aria-pressed={k === selected} onClick={() => change?.(k)}>
              {k === connectorGroup ? t("连接器", "Connectors") : k.slice(6) || t("全部", "All")}
            </button>
          ))}
        </div>
      )}
      <div className="nas-shortcuts">
        {cards
          .filter((i) => !selected || selected === (i.connector ? connectorGroup : "group:" + i.group))
          .map((i) => (
            <ShortcutCard key={i.id ?? i.summary?.id} item={i} t={t} {...actions} />
          ))}
      </div>
      {!cards.length &&
        t(
          "添加常用服务或在连接器中开启「展示在看板」。",
          "Add a shortcut or enable Show in Dashboard on a connector.",
        )}
    </Card>
  );
}
export function Plugins({ t, plugins, navigate }: Actions & { t: Translate; plugins: Summary[] }) {
  return (
    <Card className="nas-section nas-panel">
      <header className="nas-section-head">
        <h2>
          <Boxes />
          {t("Loom 插件状态", "Loom plugin status")}
        </h2>
      </header>
      <div className="nas-plugin-list">
        {plugins.map((c, i) => {
          const route = localRoute(c.route),
            title = [
              c.subtitle,
              ...(c.items?.map((v) => [v.label, v.detail].filter(Boolean).join(" · ")) || []),
            ]
              .filter(Boolean)
              .join(" · ");
          const content = (
            <>
              <span className="nas-plugin-name">
                <span className={"nas-dot is-" + safeTone(c.status)} />
                <strong>{c.title}</strong>
              </span>
              <span className="nas-plugin-stats">
                {c.metrics.map((m) => (
                  <span key={m.label}>
                    {m.label} <strong className={"is-" + safeTone(m.tone)}>{m.value}</strong>
                  </span>
                ))}
                {route && <ArrowUpRight />}
              </span>
            </>
          );
          const id = c.pluginId + (c.id ?? i);
          return route ? (
            <a key={id} className="nas-summary-row" title={title} href={route} onClick={localClick(navigate)}>
              {content}
            </a>
          ) : (
            <div key={id} className="nas-summary-row" title={title}>
              {content}
            </div>
          );
        })}
        {!plugins.length && t("当前没有插件提供摘要。", "No summaries available.")}
      </div>
    </Card>
  );
}
const gb = (n: number) => (n / 1e9).toFixed(2) + " GB";
type CloudProps = Actions & { t: Translate; traffic?: Traffic; labels?: Record<string, string> };
export function Banner({ t, traffic: d, navigate }: CloudProps) {
  if (!d || ["normal", "unconfigured"].includes(d.level)) return null;
  return (
    <div
      role="status"
      className={"lm-banner nas-cloud-banner " + (d.level === "warning" ? "is-warn" : "is-error")}
    >
      <strong>
        {d.blocked
          ? t("本月套餐已用完，公网反代已熔断。", "Allowance exhausted. Public proxying is paused.")
          : d.level === "warning"
            ? t("本月公网流量已达到预警线。", "Monthly public traffic reached its warning threshold.")
            : d.level === "critical"
              ? t("本月公网流量已达到高危线。", "Monthly public traffic reached its critical threshold.")
              : t("本月公网流量已达到套餐上限。", "Monthly public traffic reached its allowance.")}
      </strong>
      <a href="/p/proxy" onClick={localClick(navigate)}>
        {t("查看流量", "View traffic")}
      </a>
    </div>
  );
}
export function Cloud({ t, traffic: d, labels, navigate }: CloudProps) {
  if (!d) return null;
  return (
    <Card className="nas-panel nas-cloud">
      <header className="nas-section-head">
        <h2>
          <Network />
          {t("云端流量与配额", "Cloud traffic and allowance")}
        </h2>
        <a href="/p/proxy" onClick={localClick(navigate)}>
          {t("查看明细 / 调整配额", "Details / Edit allowance")}
        </a>
      </header>
      {d.quotaBytes ? (
        <>
          <div className="nas-cloud-usage">
            <strong>{gb(d.usedBytes)}</strong> / {gb(d.quotaBytes)} <strong>{d.usedPct.toFixed(1)}%</strong>
          </div>
          <Meter
            n={d.usedPct}
            color={
              d.level === "warning" ? "warn" : ["critical", "exceeded"].includes(d.level) ? "danger" : "ok"
            }
            label={t("公网流量占比", "Public traffic usage")}
          />
          <div className="nas-cloud-foot">
            <span>
              {t("剩余", "Remaining")} {gb(d.remainingBytes)} ·{" "}
              {t(d.period.daysRemaining + " 天后重置", "Resets in " + d.period.daysRemaining + " days")} ·{" "}
              {t("预计周期用量", "Projected cycle usage")} {gb(d.projectedBytes)}
            </span>
            <div>
              {d.apps.slice(0, 3).map((i) => (
                <span key={i.appKey} className="nas-cloud-chip">
                  {labels?.[i.appKey] ??
                    (i.appKey === "loom:web"
                      ? t("Loom 控制台", "Loom console")
                      : i.appKey === "loom:terminal"
                        ? t("Loom 终端", "Loom terminal")
                        : i.appKey.replace(/^proxy:/, ""))}{" "}
                  <strong>{gb(i.bytes)}</strong>
                </span>
              ))}
            </div>
          </div>
        </>
      ) : (
        t(
          "配置腾讯云月度流量套餐以开启配额监控与提醒。",
          "Set your Tencent Cloud monthly allowance to enable monitoring and alerts.",
        )
      )}
    </Card>
  );
}
