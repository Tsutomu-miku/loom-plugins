import { icon } from "./icons.js";

const kinds = [
  [/jellyfin|plex|emby|music|player|播放|媒体库|影音/i, "brand", "play"],
  [/qbittorrent|qbit|transmission|deluge|aria2|download|下载/i, "info", "download"],
  [/moviepilot|sonarr|radarr|security|影视|防护/i, "ok", "shield"],
  [/mihomo|clash|proxy|gateway|代理|网关/i, "neutral", "globe"],
  [/backup|备份/i, "info", "backup"],
  [/terminal|shell|ssh|console|终端|控制台/i, "neutral", "terminal"],
  [/immich|photo|album|相册|照片/i, "brand", "photo"],
  [/storage|drive|minio|disk|存储|硬盘/i, "info", "disk"],
];

export function serviceIcon({ name, url, group }) {
  // Names take precedence over URLs and groups, which can refer to multiple kinds of service.
  const match = [name, url, group].map(value => kinds.find(([pattern]) => pattern.test(value ?? ""))).find(Boolean);
  const [, tone, glyph] = match ?? [null, "neutral", "link"];
  return '<span class="nas-shortcut-icon is-' + tone + '" aria-hidden="true">' + icon(glyph) + "</span>";
}
