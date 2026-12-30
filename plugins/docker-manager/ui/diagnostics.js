export function diagnostics({ ctx, t, node, button, show, open, dialog, formatError }) {
  function status(data) {
    return node("p", [
      t(data.state), data.healthStatus && t(data.healthStatus), t("exit") + " " + (data.exitCode ?? "—"),
      t("restarts") + " " + (data.restartCount ?? 0), data.oomKilled && t("oom"),
    ].filter(Boolean).join(" · "), "dm-diagnostics-status");
  }
  const targetQuery = row => new URLSearchParams({ target: row.targetKey, ...(row.containerId && { containerId: row.containerId }) });
  const field = (section, key, value) => {
    const item = node("div");
    item.append(node("dt", key), node("dd", String(value || "—")));
    section.append(item);
  };
  const keyValues = rows => {
    const list = node("dl", undefined, "dm-keyvalues");
    for (const [label, value] of rows) field(list, label, value);
    return list;
  };
  function section(title, data, empty = !data.childElementCount) {
    const group = node("section", undefined, "dm-detail-section");
    group.append(node("h3", t(title)), empty ? node("p", t("noData"), "dm-muted") : data);
    return group;
  }
  const pairs = rows => keyValues(rows.map(({ key, value }) => [key, value]));
  function fallbackCopy(text) {
    const field = node("textarea");
    field.value = text;
    field.readOnly = true;
    field.className = "dm-copy-field";
    dialog.append(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    return copied;
  }

  function detailsView(data) {
    const date = value => {
      const time = new Date(value);
      return value && time.getUTCFullYear() > 1 ? time.toLocaleString() : "—";
    };
    const health = data.healthcheck, mount = data.mounts.map(item => [
      item.destination, [item.type, item.source, item.writable ? "RW" : "RO"].filter(Boolean).join(" · "),
    ]);
    const entries = [
      status(data),
      section("basic", keyValues([
        [t("image"), data.image], [t("containerId"), data.id],
        [t("createdAt"), date(data.createdAt)], [t("startedAt"), date(data.startedAt)],
        [t("restartPolicy"), [data.restartPolicy.name, data.restartPolicy.maximumRetryCount || ""].filter(Boolean).join(" · ")],
        [t("command"), data.command.join(" ")], [t("entrypoint"), data.entrypoint.join(" ")],
      ])),
      section("ports", keyValues(data.ports.map(port => [
        port.containerPort, port.hostPort ? [port.host, port.hostPort].filter(Boolean).join(":") : "",
      ]))),
      section("mounts", keyValues(mount)),
      section("networks", keyValues(data.networks.map(net => [net.name, [net.ip, net.ip6, net.gateway].filter(Boolean).join(" · ")]))),
      section("healthcheck", keyValues(health ? [
        [t("command"), health.test.join(" ")],
        [t("interval"), health.intervalNs ? health.intervalNs / 1e9 + " s" : ""],
        [t("timeoutShort"), health.timeoutNs ? health.timeoutNs / 1e9 + " s" : ""],
        [t("retries"), String(health.retries ?? "—")],
      ] : [])),
      section("environment", pairs(data.environment)),
      section("labels", pairs(data.labels)),
    ];
    if (data.healthLog.length) entries.push(section("healthlog", node("pre", data.healthLog.map(line =>
      [date(line.start), line.output].filter(Boolean).join(" · ")).join("\n"), "dm-log"), false));
    return entries;
  }

  function load(title, path, view) {
    let active = true, data, failure;
    const paint = () => show(title(), data ? view(data) : [
      node("p", failure ? formatError(failure) : t("loadingShort"), "dm-muted"),
    ]);
    open(paint, () => { active = false; });
    void ctx.apiFetch(path).then(result => { data = result; }, error => { failure = error.message; }).then(() => {
      if (active && dialog.open) paint();
    });
  }

  function logs(row) {
    let active = true, watching = false, timer, serial = 0, entries = [], cursor, payload, failure;
    let tail = 100, query = "", timestamps = false, statusBox, logBox, healthBox, logsShown = false;
    const filtered = () => entries.filter(line => !query || line.text.toLowerCase().includes(query.trim().toLowerCase()));
    const line = entry => (timestamps && entry.timestamp ? entry.timestamp + " " : "") + entry.text;
    function repaint() {
      if (!active || !logBox) return;
      if (payload) {
        statusBox.replaceChildren(status(payload));
        if (!logsShown) { logBox.classList.add("lm-enter"); logsShown = true; }
      } else {
        const placeholder = node("p", failure ? formatError(failure) : t("loadingShort"), "dm-log-loading");
        placeholder.setAttribute("role", "status");
        if (!failure) {
          const skeleton = node("span", undefined, "lm-skeleton");
          skeleton.setAttribute("aria-hidden", "true");
          placeholder.append(skeleton);
        }
        statusBox.replaceChildren(placeholder);
      }
      if (payload && failure) statusBox.append(node("p", formatError(failure), "lm-banner is-warn"));
      const pin = watching && logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 35;
      logBox.textContent = payload ? filtered().map(line).join("\n") || t("noLogs") : "";
      if (pin) logBox.scrollTop = logBox.scrollHeight;
      const health = payload?.healthLog ?? [];
      healthBox.replaceChildren(...(health.length ?
        [node("h3", t("healthlog")), node("pre", health.join("\n"), "dm-log")] : []));
    }
    async function fetchLogs(reset = false) {
      const order = ++serial;
      clearTimeout(timer);
      const params = targetQuery(row);
      params.set("tail", tail);
      if (timestamps) params.set("timestamps", "1");
      if (!reset && Number.isSafeInteger(cursor)) params.set("since", cursor);
      try {
        const next = await ctx.apiFetch("/logs?" + params);
        if (!active || order !== serial) return;
        const batch = next.entries ?? next.lines.map(text => ({ text, timestamp: null }));
        if (reset) entries = batch;
        else {
          const known = new Set(entries.map(item => (item.timestamp ?? "") + "\n" + item.text));
          entries = entries.concat(batch.filter(item => !known.has((item.timestamp ?? "") + "\n" + item.text))).slice(-tail);
        }
        cursor = next.cursor ?? (reset ? undefined : cursor);
        payload = next;
        failure = undefined;
      } catch (error) {
        if (!active || order !== serial) return;
        failure = error.message;
      }
      repaint();
      if (watching) timer = setTimeout(fetchLogs, 2000);
    }
    const checkbox = (label, initial, change) => {
      const control = node("label", undefined, "lm-switch dm-log-option");
      const input = node("input");
      input.type = "checkbox"; input.className="lm-toggle"; input.setAttribute("role","switch");
      input.checked = initial;
      input.onchange = () => change(input.checked);
      control.append(input, node("span", t(label)));
      return control;
    };
    const paint = () => {
      const controls = node("div", undefined, "dm-log-controls");
      const size = node("select", undefined, "lm-select dm-filter");
      size.setAttribute("aria-label", t("lines"));
      for (const value of [100, 300, 1000]) size.append(new Option(value, value));
      size.value = tail;
      size.onchange = () => { tail = Number(size.value); void fetchLogs(true); };
      const search = node("input", undefined, "lm-input dm-log-search");
      search.type = "search";
      search.placeholder = t("filterLog");
      search.setAttribute("aria-label", t("filterLog"));
      search.value = query;
      search.oninput = () => { query = search.value; repaint(); };
      controls.append(
        checkbox("follow", watching, checked => {
          watching = checked;
          clearTimeout(timer);
          if (watching) { logBox.scrollTop = logBox.scrollHeight; void fetchLogs(); }
        }),
        size, search,
        checkbox("timestamps", timestamps, checked => { timestamps = checked; repaint(); }),
        button("copy", async () => {
          const text = filtered().map(line).join("\n");
          try {
            if (navigator.clipboard) await navigator.clipboard.writeText(text);
            else if (!fallbackCopy(text)) throw new Error();
            ctx.toast(t("copied"));
          } catch {
            if (fallbackCopy(text)) ctx.toast(t("copied"));
            else ctx.toast(t("failed"));
          }
        }),
      );
      statusBox = node("div", undefined, "dm-log-status");
      logBox = node("pre", undefined, "dm-log dm-log-stream");
      logBox.tabIndex = 0;
      logBox.setAttribute("aria-label", t("logs"));
      healthBox = node("div", undefined, "dm-log-health");
      show(t("logs") + " · " + row.containerName, [statusBox, controls, logBox, healthBox],
        [button("reload", () => void fetchLogs(true))]);
      repaint();
    };
    open(paint, () => { active = false; clearTimeout(timer); });
    void fetchLogs(true);
  }
  return {
    logs,
    details: row => load(() => t("details") + " · " + row.containerName, "/inspect?" + targetQuery(row), detailsView),
    compose: stack => load(() => t("composeFile") + " · " + stack, "/stacks/" + encodeURIComponent(stack) + "/compose",
      data => [node("p", t("composeRedacted"), "dm-muted"), ...data.files.flatMap(file => [
        node("h3", file.path, "dm-file-path"), node("pre", file.content, "dm-log dm-log-stream"),
      ])]),
  };
}
