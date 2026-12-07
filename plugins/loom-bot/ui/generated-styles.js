// The normal workbench owns declared styles. Keep standalone and older hosts usable.
export function usePluginStyles(container, sdk, id, entry) {
  container.setAttribute?.("data-loom-plugin", id);
  if (sdk.stylesManaged) return;
  const url = new URL("./style.css", entry);
  url.search = new URL(entry).search;
  const links = document.head.querySelectorAll?.('link[rel="stylesheet"]') ?? [];
  if ([...links].some(link => link.href === url.href)) return;
  for (const old of links) {
    if (old.dataset?.loomFallback === id && new URL(old.href).pathname === url.pathname) old.remove();
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url.href;
  link.setAttribute?.("data-loom-fallback", id);
  document.head.append(link);
}

export function keepTabPanel(previous, replacement, enter) {
  if (!replacement) return;
  const panel = previous ?? replacement;
  if (previous && previous !== replacement) {
    for (const attr of [...panel.attributes]) {
      if (!replacement.hasAttribute(attr.name)) panel.removeAttribute(attr.name);
    }
    for (const attr of replacement.attributes) panel.setAttribute(attr.name, attr.value);
    panel.replaceChildren(...replacement.childNodes);
    replacement.replaceWith(panel);
  }
  if (enter) playPluginMotion(panel, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], "--dur-base");
  return panel;
}

const running = new WeakMap();

export function playPluginMotion(element, keyframes, durationToken) {
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  if (preference.matches) return;
  const style = getComputedStyle(element);
  const time = style.getPropertyValue(durationToken).trim();
  const duration = parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
  const easing = style.getPropertyValue("--ease-out").trim();
  if (!(duration > 0) || !easing) return;
  running.get(element)?.cancel();
  const animation = element.animate(keyframes, { duration, easing });
  running.set(element, animation);
  const cancel = () => animation.cancel();
  preference.addEventListener("change", cancel);
  const finish = () => {
    preference.removeEventListener("change", cancel);
    if (running.get(element) === animation) running.delete(element);
  };
  void animation.finished.then(finish, finish);
}
