const shapes = {
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/><rect x="10" y="10" width="4" height="4" rx=".5"/>',
  memory: '<rect x="3" y="6" width="18" height="11" rx="2"/><path d="M7 17v3m5-3v3m5-3v3M7 10v3m5-3v3m5-3v3"/>',
  disk: '<path d="m6 4-3 9h18l-3-9z"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01m4 0h.01"/>',
  temp: '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM12 9v8"/>',
  network: '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="5" height="5" rx="1"/><rect x="17" y="17" width="5" height="5" rx="1"/><path d="M12 7v5m-7 5v-5h14v5"/>',
  trend: '<path d="M3 3v18h18M6 15l4-5 4 3 6-7"/>',
  boxes: '<rect x="3" y="4" width="7" height="7" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="3" y="15" width="7" height="6" rx="1"/><rect x="14" y="15" width="7" height="6" rx="1"/>',
  tasks: '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3h6v2m-6 8 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9Zm-8 12a2 2 0 0 0 4 0"/>',
  receipt: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8m-8 4h8m-8 4h4"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m-4 0a7 7 0 0 1 12-5l3 5m-1 0a7 7 0 0 1-12 5l-3-5"/>',
  open: '<path d="M7 17 17 7M7 7h10v10"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m3 17 4-4 3 3 4-5 7 7"/>',
  backup: '<path d="M4 9h16v11H4zm-1-5h18v5H3zm7 9h4"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 .2l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6m.3 2.9a4 4 0 0 0-6-.2l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6"/>',
};

export function icon(name) {
  return '<svg class="nas-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" ' +
    'stroke-linecap="round" stroke-linejoin="round">' + shapes[name] + "</svg>";
}

const pluginIcons = { "task-board": "tasks", scheduler: "clock", "docker-manager": "boxes",
  "notification-center": "bell", subscriptions: "receipt" };

export function pluginIcon(id) {
  return '<span class="nas-plugin-icon">' + icon(Object.hasOwn(pluginIcons, id) ? pluginIcons[id] : "boxes") + "</span>";
}
