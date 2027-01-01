import { HardDrive, ArrowDown, ArrowUp } from "lucide-react";
import { Card, Button, Badge } from "@loom/plugin-ui";
import type { Translate } from "../../../packages/plugin-ui/workbench";
import { percent, scalar, bytes, tone } from "./format";
import type { Metrics, Raid, IO } from "./types";
type Props = { t: Translate; metrics: Metrics };
export function Meter({ n, label, color }: { n?: number; label: string; color: string }) {
  if (n == null || !Number.isFinite(n)) return null;
  const pct = Math.min(100, Math.max(0, n));
  return (
    <div className="lm-progress" role="progressbar" aria-valuenow={pct} aria-label={label}>
      <span className={"lm-progress-bar is-" + color} style={{ width: pct + "%" }} />
    </div>
  );
}
export function Ring({ n }: { n?: number }) {
  return (
    <div
      className="nas-ring"
      aria-hidden
      style={{ background: "conic-gradient(var(--nas-line) " + (n || 0) + "%, var(--bg-selected) 0)" }}
    />
  );
}
function ArrayBadge({ r, t }: { r: Raid; t: Translate }) {
  const danger = r.degraded || r.health === "degraded",
    sync = r.health === "rebuilding";
  return (
    <Badge tone={danger ? "danger" : sync ? "warn" : r.health === "healthy" ? "ok" : "neutral"}>
      {r.name} · {r.level.toUpperCase()} · {r.activeDisks}/{r.raidDisks} {r.bitmap} ·{" "}
      {danger
        ? t("降级", "Degraded")
        : sync
          ? t("重建中", "Rebuilding")
          : r.health === "healthy"
            ? t("正常", "Healthy")
            : r.health}
    </Badge>
  );
}
export function Pool({ t, metrics: m, open }: Props & { open?: () => void }) {
  const v = m.volumes[0],
    reserved = v && Math.max(0, v.total - v.used - v.available);
  return (
    <Card className="nas-panel nas-storage-overview">
      <header className="nas-section-head">
        <h2>
          <HardDrive />
          {t("存储池与物理盘", "Storage pool & physical drives")}
        </h2>
        <div className="nas-storage-actions">
          {m.arrays
            .filter((r) => r.role === "data")
            .map((r) => (
              <ArrayBadge key={r.name} r={r} t={t} />
            ))}
          <Button value="storage" onClick={open}>
            {t("存储详情", "Storage details")}
          </Button>
        </div>
      </header>
      {v && (
        <div className="nas-pool-hero">
          <div className="nas-pool-ring" title={[v.label, v.device, v.fsType, v.path].join(" · ")}>
            <Ring n={v.pct} />
            <strong>{percent(v.pct)}</strong>
          </div>
          <div className="nas-pool-info">
            <dl className="nas-pool-capacity">
              {[v.used, v.available, v.total].map((n, i) => (
                <div key={i}>
                  <dt>{[t("已用", "Used"), t("可用", "Available"), t("总容量", "Capacity")][i]}</dt>
                  <dd>{bytes(n)}</dd>
                </div>
              ))}
            </dl>
            {v.total > 0 && Number.isFinite(reserved) && (
              <>
                <div className="nas-capacity-bar flex">
                  <div
                    style={{ width: (100 * v.used) / v.total + "%", background: "var(--nas-primary-line)" }}
                  />
                  <div
                    style={{
                      width: (100 * reserved) / v.total + "%",
                      background: "var(--nas-secondary-line)",
                    }}
                  />
                </div>
                <div className="nas-capacity-legend">
                  <span className="nas-cap-used">{t("已用", "Used")}</span>
                  <span className="nas-cap-reserved">
                    {t("保留", "Reserved")} {bytes(reserved)}
                  </span>
                  <span className="nas-cap-free">{t("可用", "Available")}</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <ul className="nas-drive-bays">
        {m.disks.map((d, i) => {
          const online = ["running", "live", "active"].includes(d.state),
            label = online ? t("在线", "Online") : d.state;
          return (
            <li key={d.name} className="nas-drive-bay" title={[d.model, ...d.arrays].join(" · ")}>
              <header>
                <span>
                  {t("盘位 ", "Bay ")}
                  {i + 1} · {d.name}
                </span>
                <span className={online ? "is-ok" : "is-warn"}>
                  {Number.isFinite(d.temperatureC) ? scalar(d.temperatureC, "°C") : label}
                </span>
              </header>
              <div className="nas-bay-slot">
                <HardDrive />
                {bytes(d.sizeBytes)}
              </div>
              <div className="nas-bay-rates nas-mono">
                <span>
                  <ArrowDown aria-label={t("读取", "Read")} />
                  {bytes(d.io.readBytesPerSec, true)}
                </span>
                <span>
                  <ArrowUp aria-label={t("写入", "Write")} />
                  {bytes(d.io.writeBytesPerSec, true)}
                </span>
              </div>
              <div className="nas-bay-util">
                <Meter n={d.io.utilPct} color={tone(d.io.utilPct, 90)} label={t("繁忙度", "Busy")} />
                {percent(d.io.utilPct)}
              </div>
            </li>
          );
        })}
      </ul>
      {!m.disks.length && t("当前未检测到物理磁盘。", "No physical disks detected.")}
    </Card>
  );
}
const rates = (io: IO) => bytes(io.readBytesPerSec, true) + " / " + bytes(io.writeBytesPerSec, true);
const iops = (io: IO) => scalar(io.readIops, "", 1) + " / " + scalar(io.writeIops, "", 1);
function RaidCard({ r, t, metrics: m }: Props & { r: Raid }) {
  const slots = Array.from(
    { length: r.raidDisks },
    (_, i) => r.members.find((s) => s.slot === i && s.up) ?? r.members.find((s) => s.slot === i),
  );
  slots.push(...r.members.filter((s) => !slots.includes(s)));
  return (
    <Card className="nas-storage-section nas-raid">
      <ArrayBadge r={r} t={t} />
      <div className="nas-raid-kpis">
        {bytes(r.sizeBytes)} · Chunk {bytes(r.chunkBytes)} · {r.syncAction}
      </div>
      <ul className="nas-bays">
        {slots.map((s, i) => (
          <li key={i} className="nas-bay" title={m.disks.find((d) => d.name === s?.disk)?.model}>
            {i < r.raidDisks ? t("盘位 ", "Slot ") + (i + 1) : t("额外成员", "Extra member")} ·{" "}
            {s?.partition ?? "—"}
            <Badge tone={!s || s.faulty ? "danger" : s.up ? "ok" : "warn"}>
              {!s
                ? t("空缺", "Missing")
                : s.faulty
                  ? t("故障", "Faulty")
                  : s.up
                    ? t("正常", "Online")
                    : s.spare
                      ? t("备用", "Spare")
                      : r.health === "rebuilding"
                        ? t("同步中", "Syncing")
                        : t("离线", "Offline")}
            </Badge>
          </li>
        ))}
      </ul>
      {r.health === "rebuilding" && (
        <>
          {percent(r.syncPct)}
          <Meter n={r.syncPct} color="warn" label={t("同步进度", "Sync progress")} />
        </>
      )}
      <div className="nas-raid-io">
        {rates(r.io)} · IOPS {iops(r.io)}
      </div>
    </Card>
  );
}
export function Storage({ metrics: m, t }: Props) {
  const data = m.arrays.filter((r) => r.role === "data"),
    system = m.arrays.filter((r) => r.role === "system");
  return (
    <div className="nas-storage-page">
      <dl className="lm-card nas-storage-strip">
        {[
          [t("物理磁盘", "Physical drives"), m.disks.length],
          [t("物理总容量", "Raw capacity"), bytes(m.disks.reduce((n, d) => n + d.sizeBytes, 0))],
          [
            t("健康数据阵列", "Healthy data arrays"),
            data.filter((r) => r.health === "healthy").length + " / " + data.length,
          ],
          [t("磁盘聚合吞吐", "Aggregate disk I/O"), rates(m.diskIo) + " · IOPS " + iops(m.diskIo)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="lm-grid-2 nas-raid-grid">
        {data.map((r) => (
          <RaidCard key={r.name} t={t} r={r} metrics={m} />
        ))}
      </div>
      {!!system.length && (
        <details className="lm-card nas-system">
          <summary>
            {t("系统内部阵列", "Internal system arrays")} ({system.length})
          </summary>
          <p>
            {t(
              "系统与交换空间使用的阵列，不计入数据阵列告警。",
              "System and swap arrays are excluded from data RAID alerts.",
            )}
          </p>
          {system.map((r) => (
            <ArrayBadge r={r} key={r.name} t={t} />
          ))}
        </details>
      )}
      <Card className="nas-storage-section">
        <h2>{t("物理硬盘明细", "Physical drive details")}</h2>
        <div className="nas-table-wrap" tabIndex={0}>
          <table className="lm-table nas-drive-table">
            <thead>
              <tr>
                {[
                  t("设备", "Device"),
                  t("介质", "Media"),
                  t("厂商与型号", "Vendor & model"),
                  t("固件", "Firmware"),
                  t("容量", "Capacity"),
                  t("阵列", "Arrays"),
                  t("状态", "State"),
                  t("实时读 / 写", "Read / write"),
                  "IOPS (R/W)",
                  t("繁忙度 / 延迟", "Busy / latency"),
                  t("累计读 / 写", "Total read / write"),
                ].map((s) => (
                  <th key={s}>{s}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.disks.map((d) => (
                <tr key={d.name}>
                  <td>
                    {d.name} {d.transport}
                  </td>
                  <td>{d.media?.toUpperCase()}</td>
                  <td>
                    {d.vendor} {d.model}
                  </td>
                  <td>{d.firmware}</td>
                  <td>{bytes(d.sizeBytes)}</td>
                  <td>{d.arrays.join(", ")}</td>
                  <td>
                    {d.state} {scalar(d.temperatureC, "°C")}
                  </td>
                  <td>{rates(d.io)}</td>
                  <td>{iops(d.io)}</td>
                  <td>
                    {percent(d.io.utilPct)} / {scalar(d.io.avgLatencyMs, " ms", 2)}
                    <Meter n={d.io.utilPct} color={tone(d.io.utilPct, 90)} label={d.name} />
                  </td>
                  <td>
                    {bytes(d.io.totalReadBytes)} / {bytes(d.io.totalWriteBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="nas-muted">
          {t(
            "数据来自只读 Linux sysfs / procfs。盘面 SMART 与盘温需另接宿主机探针。",
            "Source: read-only Linux sysfs / procfs. Drive SMART and temperature require a host probe.",
          )}
        </p>
      </Card>
      <Card className="nas-storage-section">
        <h2>{t("存储卷挂载", "Mounted volumes")}</h2>
        <div className="nas-table-wrap" tabIndex={0}>
          <table className="lm-table">
            <thead>
              <tr>
                {[
                  t("名称", "Name"),
                  t("挂载路径", "Mount path"),
                  t("设备源", "Device"),
                  t("文件系统", "Filesystem"),
                  t("已用", "Used"),
                  t("可用", "Available"),
                  t("总容量", "Capacity"),
                  t("使用率", "Usage"),
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.volumes.map((v) => (
                <tr key={v.path}>
                  <td>{v.label}</td>
                  <td>{v.path}</td>
                  <td>{v.device}</td>
                  <td>{v.fsType}</td>
                  <td>{bytes(v.used)}</td>
                  <td>{bytes(v.available)}</td>
                  <td>{bytes(v.total)}</td>
                  <td>
                    {percent(v.pct)}
                    <Meter n={v.pct} color={tone(v.pct, 85)} label={v.path} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
