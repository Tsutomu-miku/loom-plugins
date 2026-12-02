// Names take precedence over URLs and groups so shared service categories do not mask individual icons.
const icons = [
  [/jellyfin|plex|emby|music|player|播放|媒体库|影音/i, "brand",
    '<path d="M7 4v16l13-8z"/>'],
  [/qbittorrent|qbit|transmission|deluge|aria2|download|下载/i, "info",
    '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>'],
  [/moviepilot|sonarr|radarr|security|影视|防护/i, "ok",
    '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'],
  [/mihomo|clash|proxy|gateway|代理|网关/i, "neutral",
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>'],
  [/terminal|shell|ssh|console|终端|控制台/i, "neutral",
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>'],
  [/immich|photo|album|相册|照片/i, "brand",
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m3 17 4-4 3 3 4-5 7 7"/>'],
  [/storage|drive|backup|minio|disk|存储|硬盘|备份/i, "info",
    '<path d="m6 4-3 9h18l-3-9z"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01m4 0h.01"/>'],
];
const generic = [null, "neutral",
  '<path d="M10 14a4 4 0 0 0 6 .2l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6m.3 2.9a4 4 0 0 0-6-.2l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6"/>'];

export function serviceIcon({ name, url, group }) {
  const match = [name, url, group].map(value => icons.find(([pattern]) => pattern.test(value ?? ""))).find(Boolean);
  const [, tone, shape] = match ?? generic;
  return '<span class="nas-shortcut-icon is-' + tone +
    '" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round">' + shape + "</svg></span>";
}
