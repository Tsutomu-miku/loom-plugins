import { bytes, esc, percent, scalar, tone } from "./format.js";
import { icon } from "./icons.js";
import { ioBars, ring } from "./visuals.js";

const media = { hdd: "HDD", ssd: "SSD", nvme: "NVMe SSD", unknown: "—" };
const isOnline = disk => ["running", "live", "active"].includes(disk.state);
const ioText = (read, write) => "↓ " + bytes(read, true) + " / ↑ " + bytes(write, true);
const iopsText = io => scalar(io.readIops, "", 1) + " / " + scalar(io.writeIops, "", 1);
const number = value => scalar(value, "", 1);
const diskModel = disk => disk.model?.toLowerCase().startsWith(disk.vendor?.toLowerCase() ?? "\0")
  ? disk.model : [disk.vendor, disk.model].filter(Boolean).join(" ") || "—";
const raidLevel = array => array.level.toUpperCase().replace(/^RAID(\d+)$/, "RAID $1");
const failure = array => array.health === "degraded" || array.degraded > 0;
const arrayColor = array => failure(array) ? "danger" : array.health === "rebuilding" ? "warn" : "ok";
const health = (t, array) => array.health === "degraded" ? t("降级", "Degraded") :
  array.health === "rebuilding" ? t("同步中", "Syncing") : t("健康", "Healthy");
const count = array => array.activeDisks + "/" + array.raidDisks;
const bitmap = array => array.bitmap && array.bitmap.length <= 24 ? " [" + array.bitmap + "]" : "";
const muted = text => '<span class="nas-muted">' + esc(text) + "</span>";
const mono = text => '<span class="nas-mono">' + esc(text) + "</span>";
const stack = (first, second) => '<div class="nas-cell-stack">' + first + second + "</div>";
const badge = (value, color = "neutral", description) =>
  '<span class="nas-badge is-' + color + '"' + (description ? ' role="img" aria-label="' + esc(description) +
    '" title="' + esc(description) + '"' : '') + '><span class="nas-dot is-' + color +
    '" aria-hidden="true"></span>' + esc(value) + "</span>";
export const tabButton = (label, target) =>
  '<button class="lm-btn nas-text-btn" type="button" data-tab value="' + target + '">' + esc(label) + ' <span aria-hidden="true">→</span></button>';
const section = (label, content, action = "", style = "") =>
  '<section class="lm-card nas-storage-section ' + style + '"><header class="lm-card-head"><h2>' + esc(label) +
  "</h2>" + action + "</header>" + content + "</section>";
export function progress(value, color, label, extra = "") {
  if (!Number.isFinite(value)) return "";
  const percent = Math.max(0, Math.min(100, value));
  return '<div class="lm-progress ' + extra + '" role="progressbar" aria-valuenow="' + percent + '" aria-label="' + esc(label) +
    '"><span class="lm-progress-bar is-' + color + '" data-meter-fill="' + percent + '"></span></div>';
}

export function raidBadge(t, array, compact = false) {
  const level = raidLevel(array);
  const details = [array.name, level, count(array) + bitmap(array), health(t, array)].join(" · ");
  return badge(compact ? level : details, arrayColor(array), compact ? details : undefined);
}

function driveState(t, disk) {
  return badge(isOnline(disk) ? t("在线", "Online") : disk.state || t("未知", "Unknown"),
    isOnline(disk) ? "ok" : disk.state ? "warn" : "neutral");
}

function table(headers, rows, kind, empty) {
  if (!rows.length) return '<p class="nas-muted nas-empty">' + esc(empty) + "</p>";
  return '<div class="lm-table-wrap nas-table-wrap" tabindex="0" role="region" aria-label="' + esc(headers[0]) +
    '"><table class="lm-table ' + kind + '"><thead><tr>' + headers.map(title => '<th scope="col">' + esc(title) + "</th>").join("") +
    "</tr></thead><tbody>" + rows.map(row => "<tr>" + row.map(cell => "<td>" + cell + "</td>").join("") + "</tr>").join("") +
    "</tbody></table></div>";
}

function diskTable(t, disks, arrays) {
  const label = t("设备", "Device"), mediaLabel = t("介质", "Media"), model = t("厂商与型号", "Vendor & model");
  const capacity = t("容量", "Capacity"), arrayLabel = t("阵列", "Arrays"), io = t("实时读 / 写", "Read / write");
  const state = t("状态", "State"), activity = t("繁忙度", "Busy");
  const headers = [
    label, mediaLabel, model, t("固件", "Firmware"), capacity, arrayLabel, state, io, "IOPS (R/W)",
    t("繁忙度 / 延迟", "Busy / latency"), t("累计读 / 写", "Total read / write"),
  ];
  const dataNames = new Set(arrays.filter(array => array.role === "data").map(array => array.name));
  const rows = disks.map(disk => {
    const stats = disk.io;
    const rate = stack(mono("↓ " + bytes(stats.readBytesPerSec, true)), mono("↑ " + bytes(stats.writeBytesPerSec, true)));
    const utilization = '<div class="nas-util">' + mono(percent(stats.utilPct)) +
      progress(stats.utilPct, tone(stats.utilPct, 90), activity) + "</div>";
    const memberships = '<div class="nas-memberships">' + disk.arrays.map(name => '<span class="nas-tag' +
      (dataNames.has(name) ? " is-data" : "") + '">' + esc(name) + "</span>").join("") + (!disk.arrays.length ? "—" : "") + "</div>";
    return [stack(mono(disk.name), disk.transport ? muted(disk.transport.toUpperCase()) : ""), esc(media[disk.media]),
      esc(diskModel(disk)), mono(disk.firmware ?? "—"), mono(bytes(disk.sizeBytes)), memberships, driveState(t, disk),
      rate, mono(iopsText(stats)),
      stack(utilization, muted(scalar(stats.avgLatencyMs, " ms", 2))),
      stack(mono("↓ " + bytes(stats.totalReadBytes)), mono("↑ " + bytes(stats.totalWriteBytes)))];
  });
  return table(headers, rows, "nas-drive-table", t("当前未检测到物理磁盘。", "No physical disks detected."));
}

function driveBays(t, disks) {
  if (!disks.length) return '<p class="nas-muted nas-empty">' + t("当前未检测到物理磁盘。", "No physical disks detected.") + "</p>";
  const activity = t("繁忙度", "Busy");
  const rates = disks.map(disk => [disk.io.readBytesPerSec, disk.io.writeBytesPerSec]);
  const peak = Math.max(1, ...rates.flat().filter(Number.isFinite));
  return '<ul class="nas-drive-bays">' + disks.map((disk, index) => {
    const [read, write] = rates[index];
    const { utilPct } = disk.io;
    const online = isOnline(disk);
    const state = online ? t("在线", "Online") : disk.state || t("未知", "Unknown");
    const temperature = Number.isFinite(disk.temperatureC) ? scalar(disk.temperatureC, "°C") : "";
    const status = online ? "ok" : disk.state ? "warn" : "neutral";
    const meta = [diskModel(disk), ...disk.arrays].join(" · ");
    return '<li class="nas-drive-bay" title="' + esc(meta) + '"><header><strong class="nas-bay-name nas-mono">' +
      esc("Bay " + (index + 1) + " · " + disk.name) + '</strong><span class="nas-bay-led is-' + status +
      '" title="' + esc(state) + '"><span class="nas-dot is-' + status + '" aria-hidden="true"></span>' +
      esc(temperature || state) + '</span></header><div class="nas-bay-slot">' + icon("disk") +
      '<span class="nas-mono">' + esc(bytes(disk.sizeBytes)) + '</span>' + ioBars([[read, write]], peak) +
      '</div><div class="nas-bay-rates nas-mono"><span title="' + t("读取", "Read") + '">↓' + esc(bytes(read, true)) +
      '</span><span title="' + t("写入", "Write") + '">↑' + esc(bytes(write, true)) +
      '</span></div><div class="nas-bay-util">' + progress(utilPct, tone(utilPct, 90), disk.name + " " + activity) +
      '<span class="nas-mono" title="' + activity + '">' + esc(percent(utilPct)) + '</span></div></li>';
  }).join("") + "</ul>";
}

function capacityBar(t, volume) {
  if (![volume?.total, volume?.used, volume?.available].every(Number.isFinite) || volume.total <= 0) return "";
  const { total } = volume;
  const used = Math.max(0, Math.min(total, volume.used));
  const available = Math.max(0, Math.min(total - used, volume.available));
  // statfs distinguishes free blocks from blocks available to the caller.
  const parts = [
    [t("已用", "Used"), used, "used"], [t("保留", "Reserved"), total - used - available, "reserved"],
    [t("可用", "Available"), available, "free"],
  ];
  const description = parts.map(([label, value]) => label + " " + bytes(value)).join(" · ");
  let offset = 0;
  const shapes = parts.map(([, amount, tone]) => {
    const width = amount / total * 100;
    const rect = '<rect class="nas-cap-' + tone + '" x="' + offset.toFixed(3) + '" width="' + width.toFixed(3) + '" height="6"/>';
    offset += width;
    return width > 0 ? rect : "";
  }).join("");
  return '<svg class="nas-capacity-bar" viewBox="0 0 100 6" role="img" aria-label="' + esc(description) +
    '" preserveAspectRatio="none">' + shapes + '</svg><div class="nas-capacity-legend">' +
    parts.map(([label, , tone]) => '<span class="nas-cap-' + tone + '">' + label + '</span>').join("") + '</div>';
}

export function storageOverview(t, { arrays, volumes, disks }) {
  const primary = volumes[0];
  const identity = primary ? [primary.label, primary.device, primary.fsType, primary.path].filter(Boolean).join(" · ") : "";
  const raids = arrays.filter(array => array.role === "data");
  const amount = (label, value) => "<div><dt>" + label + "</dt><dd>" + esc(bytes(value)) + "</dd></div>";
  return '<section class="lm-card nas-panel nas-storage-overview"><header class="nas-section-head"><h2>' + icon("disk") +
    t("存储池与物理盘", "Storage pool & physical drives") + '</h2>' +
    '<div class="nas-storage-actions"><div class="nas-pool-raids">' + raids.map(array => raidBadge(t, array)).join("") + '</div>' +
    tabButton(t("存储详情", "Storage details"), "storage") + '</div></header><div class="nas-pool-hero">' +
    '<div class="nas-pool-ring" title="' + esc(identity) + '">' + ring(primary?.pct) +
    '<strong class="nas-mono">' + esc(percent(primary?.pct)) + '</strong></div><div class="nas-pool-info">' +
    '<dl class="nas-pool-capacity">' + amount(t("已用", "Used"), primary?.used) + amount(t("可用", "Available"), primary?.available) +
    amount(t("总容量", "Capacity"), primary?.total) + '</dl>' + capacityBar(t, primary) + '</div></div>' +
    driveBays(t, disks) + '</section>';
}

function raidCard(t, array, byName) {
  const slots = Array.from({ length: array.raidDisks }, (_, slot) => {
    const member = array.members.find(row => row.slot === slot && row.up) ??
      array.members.find(row => row.slot === slot);
    return { member, slot };
  });
  for (const member of array.members) if (member.slot === null ||
      !slots.some(slot => slot.member === member)) slots.push({ member });
  const state = (member, slot) => !member ? [t("空缺", "Missing"), "danger"] :
    member.faulty ? [t("故障", "Faulty"), "danger"] :
    member.up ? [t("正常", "Online"), "ok"] :
    member.spare && slot === undefined ? [t("备用", "Spare"), "neutral"] :
    [array.health === "rebuilding" ? t("同步中", "Syncing") : t("离线", "Offline"), "warn"];
  const members = slots.map(({ member, slot }) => {
    const [label, color] = state(member, slot);
    const model = byName.get(member?.disk)?.model;
    return '<li class="nas-bay is-' + color + '"' + (model ? ' title="' + esc(model) + '"' : "") + ">" +
      '<span class="nas-bay-index">' + (slot === undefined ? t("额外成员", "Extra member") : t("盘位 ", "Slot ") + (slot + 1)) + "</span>" +
      mono(member?.partition ?? "—") + badge(label, color) + "</li>";
  }).join("");
  return section(array.name + " · " + raidLevel(array),
    '<div class="nas-raid-kpis"><strong>' + esc(count(array) + bitmap(array)) + '</strong>' +
    mono(bytes(array.sizeBytes)) + muted("Chunk " + (array.chunkBytes ? bytes(array.chunkBytes) : "—")) +
    muted(array.syncAction === "idle" ? t("同步空闲", "Sync idle") : array.syncAction) + "</div>" +
    '<ul class="nas-bays">' + members + "</ul>" +
    (Number.isFinite(array.syncPct) && array.health === "rebuilding" ? '<div class="nas-sync">' +
      muted(t("同步进度 ", "Sync progress ") + percent(array.syncPct)) + progress(array.syncPct, "warn", t("同步进度", "Sync progress")) + "</div>" : "") +
    '<div class="nas-raid-io">' + mono(ioText(array.io.readBytesPerSec, array.io.writeBytesPerSec)) +
    muted("IOPS " + iopsText(array.io)) + "</div>", badge(health(t, array), arrayColor(array)), "nas-raid");
}

export function storagePage(t, { arrays, disks, volumes, diskIo }) {
  const data = arrays.filter(array => array.role === "data"), system = arrays.filter(array => array.role === "system");
  const byName = new Map(disks.map(disk => [disk.name, disk]));
  const byMedia = Object.keys(media).filter(key => key !== "unknown")
    .map(key => [media[key], disks.filter(disk => disk.media === key).length])
    .filter(([, n]) => n).map(([label, n]) => n + " " + label).join(" / ");
  const info = (label, value, detail) => '<div><dt>' + esc(label) + "</dt><dd>" + esc(value) + "</dd>" + muted(detail) + "</div>";
  const volumeRows = volumes.map(volume => [
    esc(volume.label || t("存储卷", "Volume")), mono(volume.path), mono(volume.device ?? "—"), esc(volume.fsType ?? "—"),
    mono(bytes(volume.used)), mono(bytes(volume.available)), mono(bytes(volume.total)),
    '<div class="nas-util">' + mono(percent(volume.pct)) +
      progress(volume.pct, tone(volume.pct, 85), t("使用率", "Used")) + "</div>",
  ]);
  return '<div class="nas-storage-page"><dl class="lm-card nas-storage-strip">' +
    info(t("物理磁盘", "Physical drives"), disks.length, byMedia) +
    info(t("物理总容量", "Raw capacity"), bytes(disks.reduce((sum, disk) => sum + disk.sizeBytes, 0)), "") +
    (data.length ? info(t("健康数据阵列", "Healthy data arrays"), data.filter(array => array.health === "healthy").length + " / " + data.length, "") : "") +
    info(t("磁盘聚合吞吐", "Aggregate disk I/O"), ioText(diskIo.readBytesPerSec, diskIo.writeBytesPerSec),
      "IOPS " + number((diskIo.readIops ?? 0) + (diskIo.writeIops ?? 0))) + "</dl>" +
    (arrays.length ? '<section class="nas-section"><h2 class="nas-section-title">' + t("存储阵列", "Storage arrays") + '</h2>' +
    (data.length ? '<div class="lm-grid-2 nas-raid-grid">' + data.map(array => raidCard(t, array, byName)).join("") + "</div>" : "") +
    (system.length ? '<details class="lm-card nas-system"><summary>' + t("系统内部阵列", "Internal system arrays") + " (" + system.length +
      ')</summary><p class="nas-muted">' + t("系统与交换空间使用的阵列，不计入数据阵列告警。", "System and swap arrays are excluded from data RAID alerts.") +
      '</p><div class="nas-system-grid">' + system.map(array => '<div>' + mono(array.name) + " " +
      muted(raidLevel(array) + " · " + count(array)) + " " + badge(health(t, array), arrayColor(array)) + "</div>").join("") +
      "</div></details>" : "") + "</section>" : "") +
    section(t("物理硬盘明细", "Physical drive details"), diskTable(t, disks, arrays) +
      '<p class="nas-storage-source nas-muted">' + t("数据来自只读 Linux sysfs / procfs。盘面 SMART 与盘温需另接宿主机探针。",
        "Source: read-only Linux sysfs / procfs. Drive SMART and disk temperature require a separate host probe.") + "</p>") +
    section(t("存储卷挂载", "Mounted volumes"), table([
      t("名称", "Name"), t("挂载路径", "Mount path"), t("设备源", "Device"), t("文件系统", "Filesystem"),
      t("已用", "Used"), t("可用", "Available"), t("总容量", "Total"), t("使用率", "Usage"),
    ], volumeRows, "nas-mount-table", t("暂无存储卷。", "No configured volumes."))) + "</div>";
}
