const paths = {
  box: '<path d="M21 8v8a2 2 0 0 1-1 1.7l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.7l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12m-4.5-7 9 5"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  disk: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 13h18m-14 3h.01M10 16h.01"/>',
  network: '<rect x="9" y="2" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="16" y="16" width="6" height="6" rx="1"/><path d="M12 8v4M5 16v-4h14v4"/>',
  activity: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  alert: '<path d="M10.3 4a2 2 0 0 1 3.4 0l7.8 13.8a2 2 0 0 1-1.7 3H4.2a2 2 0 0 1-1.7-3Z"/><path d="M12 9v4m0 4h.01"/>',
  shield: '<path d="M12 22c-5-2-8-5-8-10V5l8-3 8 3v7c0 5-3 8-8 10Z"/><path d="m9 12 2 2 4-4"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 1 1 8 0v4"/>',
  play: '<path d="m8 5 12 7-12 7z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  refresh: '<path d="M21 4v5h-5m-13 6v5h5M3 11a9 9 0 0 1 15-6l3 4M3 15l3 4a9 9 0 0 0 15-6"/>',
  logs: '<path d="m5 6 5 6-5 6m8 0h6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  rollback: '<path d="M3 11h11a5 5 0 0 1 0 10M3 11l5 5m-5-5 5-5"/>',
  delete: '<path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/>',
  file: '<path d="M6 2h8l5 5v15H6zM14 2v6h5M9 12h7m-7 4h7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>',
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("dm-icon");
  svg.innerHTML = paths[name] ?? paths.info;
  return svg;
}
