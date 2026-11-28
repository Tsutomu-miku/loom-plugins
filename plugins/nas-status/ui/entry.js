const statusMessages = {
  "zh-CN": {
    online: "节点在线",
    offline: "节点不可用",
    checking: "正在检查节点",
    unknown: "节点状态暂不可用",
  },
  en: {
    online: "Node online",
    offline: "Node offline",
    checking: "Checking node status",
    unknown: "Node status is unavailable",
  },
};

export function mountStatus(container, ctx) {
  const badge = document.createElement("span");
  badge.className = "node-state";
  const dot = document.createElement("span");
  dot.className = "dot";
  const label = document.createTextNode("NAS");
  badge.append(dot, label);
  container.append(badge);
  let state = "checking";
  function render(locale) {
    badge.title = (statusMessages[locale] ?? statusMessages["zh-CN"])[state];
    badge.setAttribute("aria-label", `${label.data} · ${badge.title}`);
  }
  render(ctx.locale);
  const unsubscribe = ctx.onLocaleChange(render);
  void ctx
    .apiFetch("/status")
    .then((status) => {
      if (ctx.signal.aborted) return;
      state = status.online ? "online" : "offline";
      dot.classList.toggle("online", status.online);
      dot.classList.toggle("offline", !status.online);
      label.data = status.label ?? "NAS";
      render(ctx.locale);
    })
    .catch(() => {
      if (ctx.signal.aborted) return;
      state = "unknown";
      dot.classList.add("offline");
      render(ctx.locale);
    });
  return () => {
    unsubscribe();
    badge.remove();
  };
}
