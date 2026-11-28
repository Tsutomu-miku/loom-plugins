const strings = {
  title: ["Docker 更新管理", "Docker Updates"],
  compose: ["Compose", "Compose"],
  standalone: ["独立容器", "Standalone"],
  check: ["检查更新", "Check for updates"],
  batch: ["批量更新", "Update in sequence"],
  settings: ["设置", "Settings"],
  reload: ["刷新列表", "Refresh inventory"],
  all: ["全部", "All"],
  attention: ["需关注", "Needs attention"],
  guarded: ["已保护", "Protected"],
  search: ["搜索容器或镜像", "Search containers or images"],
  name: ["容器", "Container"],
  image: ["镜像", "Image"],
  status: ["更新状态", "Update status"],
  protection: ["保护", "Protection"],
  actions: ["操作", "Actions"],
  select: ["选择", "Select"],
  update: ["更新", "Update"],
  rollback: ["切回旧版", "Switch back"],
  logs: ["查看日志", "View logs"],
  retry: ["重试", "Retry"],
  cancel: ["取消", "Cancel"],
  close: ["关闭", "Close"],
  save: ["保存", "Save"],
  confirm: ["确认执行", "Confirm"],
  confirmUpdate: ["确认更新", "Confirm update"],
  confirmRollback: ["确认切回旧版", "Confirm switch back"],
  retained: [
    "旧镜像会保留。独立容器的旧实例会保留为原名加 -prev。启动异常时会保留新版现场。",
    "The old image is kept. Standalone containers keep the old instance under its name with -prev appended. Startup failures leave the new container available for inspection.",
  ],
  rollbackNote: [
    "切回会重启容器并继续使用当前数据。请先确认旧版可以读取当前数据。",
    "Switching back restarts the container and keeps the current data. Verify that the older version can read it.",
  ],
  proxy: ["使用 NAS 代理", "Use NAS proxy"],
  direct: ["直连 Registry", "Direct to registry"],
  proxyUrl: ["代理地址", "Proxy address"],
  defaultProxy: ["使用 Agent 默认地址", "Use the agent default"],
  timeout: ["拉取超时（秒）", "Pull timeout (seconds)"],
  protectAll: ["保护全部", "Protect all"],
  unprotectAll: ["取消全部保护", "Clear protection"],
  selfLock: [
    "防止更新工作台或 Agent 导致中断",
    "Locked to keep the workbench and agent online",
  ],
  locked: ["已锁定", "Locked"],
  yes: ["已开启", "On"],
  no: ["已关闭", "Off"],
  loading: ["正在读取容器…", "Loading containers…"],
  empty: ["没有匹配的容器", "No matching containers"],
  unavailable: ["无法读取容器列表", "Could not load the container list"],
  running: ["运行中", "Running"],
  exited: ["已停止", "Stopped"],
  created: ["已创建", "Created"],
  restarting: ["重启中", "Restarting"],
  paused: ["已暂停", "Paused"],
  dead: ["已终止", "Dead"],
  healthy: ["健康", "Healthy"],
  unhealthy: ["不健康", "Unhealthy"],
  unchecked: ["未检查", "Unchecked"],
  up_to_date: ["已是最新", "Up to date"],
  update_available: ["有更新", "Update available"],
  pinned: ["固定摘要", "Pinned digest"],
  local_only: ["本地镜像", "Local image"],
  error: ["检查失败", "Check failed"],
  pulling: ["1/4 拉取镜像", "1/4 Pulling image"],
  tagging: ["2/4 设置镜像标签", "2/4 Tagging images"],
  recreating: ["3/4 切换容器", "3/4 Switching container"],
  observing: ["4/4 观察状态", "4/4 Watching status"],
  updated: ["已更新", "Updated"],
  restored: ["已切回旧版", "Previous version restored"],
  starting: ["仍在启动", "Still starting"],
  check_logs: ["启动异常 · 请看日志", "Startup issue · check logs"],
  failed: ["操作失败", "Operation failed"],
  approval: ["等待审批", "Awaiting approval"],
  checked: ["镜像检查完成", "Image check complete"],
  noLogs: ["暂时没有日志", "No logs yet"],
  exit: ["退出码", "Exit code"],
  restarts: ["重启次数", "Restarts"],
  oom: ["内存耗尽", "Out of memory"],
  healthlog: ["健康检查日志", "Health check logs"],
  previous: ["旧镜像", "Previous image"],
  proxy_unreachable: ["无法连接代理", "Proxy unreachable"],
  timeout_error: ["请求超时", "Request timed out"],
  rate_limited: ["Registry 限流", "Registry rate limit"],
  auth_required: [
    "Registry 要求登录或拒绝访问",
    "Registry requires authentication or denied access",
  ],
  platform_unavailable: ["Registry 没有匹配架构", "No matching image platform"],
  registry_error: ["Registry 查询失败", "Registry request failed"],
  invalid_proxy_url: [
    "请输入合法的 HTTP、HTTPS 或 SOCKS5 代理地址",
    "Enter a valid HTTP, HTTPS or SOCKS5 proxy URL",
  ],
  host_self_lock: ["该容器已锁定", "Container is locked"],
  service_protected: [
    "请先关闭该容器的保护",
    "Turn off protection for this container first",
  ],
  target_image_changed: [
    "远端镜像已变更，请重新检查",
    "Remote image changed. Check again first.",
  ],
  current_image_changed: [
    "当前镜像已变更，请重新检查",
    "Current image changed. Check again first.",
  ],
  previous_version_missing: ["旧版已不可用", "Previous version is unavailable"],
  previous_container_name_occupied: [
    "旧实例名称已被占用，请先检查现有容器",
    "The previous name is occupied. Inspect the existing container first.",
  ],
  another_docker_change_running: [
    "有容器正在切换，请稍后重试",
    "Another container change is in progress",
  ],
  auto_remove_container: [
    "该容器设置了退出即删除，停止时无法保留旧实例",
    "Docker removes this container on exit, so the old instance cannot be kept",
  ],
  agent_unavailable: [
    "无法连接 NAS Docker Agent",
    "Cannot reach the NAS Docker Agent",
  ],
};
const delay = () => new Promise((resolve) => setTimeout(resolve, 650));
const short = (id) => id?.replace(/^sha256:/, "").slice(0, 10) || "—";

export function mountPage(root, ctx) {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = new URL("./style.css", import.meta.url).href;
  document.head.append(css);
  let locale = ctx.locale;
  const t = (id) => strings[id]?.[locale === "en" ? 1 : 0] ?? id;
  const formatError = (id) =>
    id === "timeout" ? t("timeout_error") : strings[id] ? t(id) : t("failed");
  const lookup = new Map();
  const jobs = new Map();
  const chosen = new Set();
  let rows = [];
  let prefs;
  let busy;
  let statusFilter = "all";
  let source = "all";
  let search = "";
  let dialogView;
  let loaded = false;
  let loadError;
  let disposed = false;

  const node = (tag, text, className) => {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    if (className) item.className = className;
    return item;
  };
  const button = (
    label,
    handler,
    { disabled = false, primary = false, title } = {},
  ) => {
    const item = node("button", t(label), primary ? "lm-btn lm-btn-primary" : "lm-btn lm-btn-sm");
    item.type = "button";
    item.disabled = disabled;
    if (title) item.title = title;
    item.addEventListener("click", handler);
    return item;
  };
  root.replaceChildren();
  const shell = node("section", undefined, "docker-simple");
  const page = node("div", undefined, "lm-page");
  const dialog = node("dialog", undefined, "lm-dialog lm-dialog--lg");
  root.append(shell);
  shell.append(page, dialog);
  dialog.addEventListener("close", () => {
    dialogView = undefined;
  });
  function show(title, body, controls = []) {
    dialog.replaceChildren();
    dialog.setAttribute("aria-label", title);
    const header = node("header", undefined, "lm-dialog-head");
    const close = button("close", () => dialog.close());
    close.textContent = "×";
    close.setAttribute("aria-label", t("close"));
    close.classList.add("lm-btn-ghost", "lm-dialog-close");
    header.append(node("h2", title), close);
    const bodyBox = node("div", undefined, "lm-dialog-body dm-dialog-body");
    bodyBox.append(...body);
    dialog.append(header, bodyBox);
    if (controls.length) {
      const footer = node("footer", undefined, "lm-dialog-foot");
      footer.append(...controls);
      dialog.append(footer);
    }
    if (!dialog.open) dialog.showModal();
  }
  function open(view) {
    dialogView = view;
    view();
  }

  async function refresh() {
    try {
      [rows, prefs] = await Promise.all([
        ctx.apiFetch("/inventory"),
        ctx.apiFetch("/settings"),
      ]);
      loadError = undefined;
    } catch (error) {
      loadError = error.message;
    } finally {
      loaded = true;
      render();
    }
  }
  function checked(row) {
    const check = lookup.get(row.targetKey);
    return check?.imageId === row.imageId ? check : null;
  }
  function protectedTarget(row) {
    return row.protected || row.selfLocked;
  }
  function actionable(row) {
    return !protectedTarget(row) && checked(row)?.status === "update_available";
  }
  function availableRows() {
    const available = rows.filter(actionable);
    return chosen.size
      ? available.filter((row) => chosen.has(row.targetKey))
      : available;
  }

  async function execute(action, input, row) {
    const isCheck = action === "check_updates";
    const key = row?.targetKey;
    if (!isCheck)
      jobs.set(key, {
        phase: action === "apply_update" ? "pulling" : "tagging",
      });
    render();
    try {
      let run = await ctx.invokeAction(
        "docker-manager." + action,
        input,
        false,
        true,
      );
      while (!disposed && ["queued", "running"].includes(run.status)) {
        if (!isCheck) {
          const job = await ctx
            .apiFetch("/jobs/" + run.run_id)
            .catch(() => null);
          if (job) {
            jobs.set(key, job);
            render();
          }
        }
        await delay();
        run = await ctx.getRun(run.run_id);
      }
      if (disposed) return;
      if (run.status === "pending_approval") {
        if (!isCheck) jobs.set(key, { phase: "approval" });
        ctx.toast(t("approval"));
      } else if (isCheck && run.result?.ok) {
        for (const item of run.result.data.items) {
          lookup.set(item.targetKey, item);
          jobs.delete(item.targetKey);
        }
        ctx.toast(t("checked"));
      } else if (!isCheck && run.result?.data?.phase) {
        const result = run.result.data;
        const phase =
          result.phase === "updated" && action === "rollback_previous"
            ? "restored"
            : result.phase;
        jobs.set(key, { ...result, phase });
        lookup.delete(key);
        ctx.toast(result.error ? formatError(result.error) : t(phase));
      } else {
        ctx.toast(formatError(run.result?.summary));
        if (!isCheck)
          jobs.set(key, { phase: "failed", error: run.result?.summary });
      }
    } catch (error) {
      if (key) jobs.set(key, { phase: "failed", error: error.message });
      ctx.toast(formatError(error.message));
    }
  }
  async function operate(action, targets) {
    if (busy) return;
    busy = action;
    try {
      if (action === "check_updates") {
        const [targetKey] = targets;
        await execute(action, targetKey ? { targetKey } : {});
      } else
        for (const row of targets) {
          if (disposed) break;
          const check = checked(row);
          await execute(
            action,
            {
              targetKey: row.targetKey,
              ...(action === "apply_update" && {
                expectedCurrentImageId: row.imageId,
                expectedContainerId: row.containerId,
                targetImageId: check?.targetImageId,
              }),
            },
            row,
          );
          chosen.delete(row.targetKey);
          await refresh();
        }
    } finally {
      busy = undefined;
      if (!disposed) await refresh();
    }
  }
  function confirmChange(action, targets) {
    const isUpdate = action === "apply_update";
    open(() => {
      const list = node("ul");
      for (const row of targets) {
        const target = isUpdate
          ? checked(row)?.targetImageId
          : row.previousVersion;
        list.append(
          node(
            "li",
            row.containerName +
              " · " +
              row.image +
              " · " +
              short(row.imageId) +
              " → " +
              short(target),
          ),
        );
      }
      const details = isUpdate
        ? [node("p", t(prefs?.useProxy ? "proxy" : "direct"))]
        : [];
      show(
        t(isUpdate ? "confirmUpdate" : "confirmRollback"),
        [
          list,
          ...details,
          node("p", t(isUpdate ? "retained" : "rollbackNote")),
        ],
        [
          button("cancel", () => dialog.close()),
          button(
            "confirm",
            () => {
              dialog.close();
              void operate(action, targets);
            },
            { primary: true },
          ),
        ],
      );
    });
  }
  async function protect(targetKey, value) {
    try {
      await ctx.apiFetch("/protection", {
        method: "PUT",
        body: { targetKey, protected: value },
      });
      await refresh();
    } catch (error) {
      ctx.toast(formatError(error.message));
    }
  }
  function openSettings() {
    if (!prefs) return;
    const draft = { ...prefs };
    open(() => {
      const grid = node("div", undefined, "dm-form");
      const field = (label, input) => {
        const checkbox = input.type === "checkbox";
        const row = node("label", undefined, checkbox ? "lm-check" : "lm-field");
        if (checkbox) row.append(input, t(label));
        else {
          input.classList.add("lm-input");
          row.append(node("span", t(label), "lm-label"), input);
        }
        grid.append(row);
      };
      const useProxy = node("input");
      useProxy.type = "checkbox";
      useProxy.checked = draft.useProxy;
      useProxy.onchange = () => {
        draft.useProxy = useProxy.checked;
      };
      field("proxy", useProxy);
      const proxyUrl = node("input");
      proxyUrl.type = "url";
      proxyUrl.value = draft.proxyUrl;
      proxyUrl.placeholder =
        prefs.capabilities?.defaultProxyUrl || t("defaultProxy");
      proxyUrl.oninput = () => {
        draft.proxyUrl = proxyUrl.value;
      };
      field("proxyUrl", proxyUrl);
      const timeout = node("input");
      timeout.type = "number";
      timeout.min = "1";
      timeout.max = "1800";
      timeout.value = draft.pullTimeoutSec;
      timeout.oninput = () => {
        draft.pullTimeoutSec = timeout.valueAsNumber;
      };
      field("timeout", timeout);
      const protection = node("div", undefined, "lm-actions");
      protection.append(
        button("protectAll", () => void protect(undefined, true)),
        button("unprotectAll", () => void protect(undefined, false)),
        node("span", t("selfLock"), "dm-muted"),
      );
      show(
        t("settings"),
        [grid, protection],
        [
          button("cancel", () => dialog.close()),
          button(
            "save",
            async () => {
              if (!proxyUrl.reportValidity() || !timeout.reportValidity())
                return;
              try {
                await ctx.apiFetch("/settings", {
                  method: "PUT",
                  body: {
                    useProxy: draft.useProxy,
                    proxyUrl: draft.proxyUrl.trim(),
                    pullTimeoutSec: draft.pullTimeoutSec,
                  },
                });
                lookup.clear();
                dialog.close();
                await refresh();
              } catch (error) {
                ctx.toast(formatError(error.message));
              }
            },
            { primary: true },
          ),
        ],
      );
    });
  }
  function showLogs(row) {
    let payload;
    let failure;
    const renderLogs = () => {
      const body = [];
      if (payload) {
        const fields = [
          t(payload.state),
          payload.healthStatus && t(payload.healthStatus),
          t("exit") + " " + (payload.exitCode ?? "—"),
          t("restarts") + " " + payload.restartCount,
          payload.oomKilled && t("oom"),
        ].filter(Boolean);
        body.push(
          node("p", fields.join(" · ")),
          node("pre", payload.lines.join("\n") || t("noLogs"), "dm-log"),
        );
        if (payload.healthLog.length)
          body.push(
            node("h3", t("healthlog")),
            node("pre", payload.healthLog.join("\n"), "dm-log"),
          );
      } else
        body.push(node("p", failure ? formatError(failure) : t("loading")));
      show(t("logs") + " · " + row.containerName, body, [
        button("reload", fetchLogs),
      ]);
    };
    const fetchLogs = async () => {
      try {
        payload = await ctx.apiFetch(
          "/logs?" + new URLSearchParams({ target: row.targetKey }),
        );
      } catch (error) {
        failure = error.message;
      }
      if (dialogView === renderLogs && dialog.open) renderLogs();
    };
    open(renderLogs);
    void fetchLogs();
  }
  function stateOf(row) {
    return (
      jobs.get(row.targetKey)?.phase ??
      checked(row)?.status ??
      row.lastUpdate?.phase ??
      "unchecked"
    );
  }
  function matches(row) {
    const state = stateOf(row);
    return (
      (source === "all" || row.sourceType === source) &&
      (!search ||
        (row.containerName + " " + row.image + " " + (row.stack ?? ""))
          .toLowerCase()
          .includes(search.trim().toLowerCase())) &&
      (statusFilter === "all" ||
        (statusFilter === "guarded" && protectedTarget(row)) ||
        (statusFilter === "attention" &&
          (["error", "failed", "check_logs", "starting"].includes(state) ||
            row.healthStatus === "unhealthy")) ||
        state === statusFilter)
    );
  }
  function badge(id) {
    const tone = ["updated", "restored", "running", "healthy"].includes(id) ? "is-ok"
      : ["starting", "update_available", "locked"].includes(id) ? "is-warn"
      : ["check_logs", "error", "failed", "unhealthy"].includes(id) ? "is-danger" : "";
    return node("span", t(id), "lm-badge " + tone);
  }
  function filter(labels, value, onChange) {
    const select = node("select", undefined, "lm-select dm-filter");
    select.setAttribute("aria-label", t(labels[0]));
    for (const label of labels) {
      const option = node("option", t(label));
      option.value = label;
      select.append(option);
    }
    select.value = value;
    select.onchange = () => {
      onChange(select.value);
      render();
    };
    return select;
  }

  function tableRow(row) {
    const result = jobs.get(row.targetKey);
    const state = stateOf(row);
    const tr = node("tr");
    tr.dataset.target = row.targetKey;
    const pick = node("td");
    const box = node("input");
    box.type = "checkbox";
    box.setAttribute("aria-label", t("select") + " " + row.containerName);
    box.checked = chosen.has(row.targetKey);
    box.disabled = !actionable(row) || Boolean(busy);
    box.onchange = () => {
      if (box.checked) chosen.add(row.targetKey);
      else chosen.delete(row.targetKey);
      render();
    };
    const pickLabel = node("label", undefined, "lm-check");
    pickLabel.append(box);
    pick.append(pickLabel);
    const container = node("td");
    container.append(
      node("strong", row.containerName),
      node("div", undefined, "dm-secondary"),
    );
    const sub = container.lastChild;
    sub.append(badge(row.sourceType), badge(row.state));
    if (row.healthStatus && row.healthStatus !== "starting")
      sub.append(badge(row.healthStatus));
    const image = node("td");
    const tag = node("code", row.image);
    tag.title = row.image;
    const version = checked(row)?.targetImageId;
    image.append(
      tag,
      node(
        "small",
        short(row.imageId) +
          (version && version !== row.imageId ? " → " + short(version) : ""),
        "dm-muted",
      ),
    );
    if (row.canRollback)
      image.append(
        node(
          "small",
          t("previous") + " " + short(row.previousVersion),
          "lm-banner is-error",
        ),
      );
    const progress = node("td");
    progress.append(badge(state));
    const error =
      result?.error ?? checked(row)?.errorCode ?? row.lastUpdate?.error;
    if (error)
      progress.append(
        node(
          "small",
          formatError(error) +
            (strings[error] || error === "timeout" ? "" : " (" + error + ")"),
          "dm-muted",
        ),
      );
    if (state === "error")
      progress.append(
        button("retry", () => void operate("check_updates", [row.targetKey]), {
          disabled: Boolean(busy),
        }),
      );
    const permission = node("td");
    if (row.selfLocked) {
      permission.append(badge("locked"));
      permission.title = t("selfLock");
    } else {
      const toggle = button(
        row.protected ? "yes" : "no",
        () => void protect(row.targetKey, !row.protected),
        { disabled: Boolean(busy) },
      );
      toggle.className = "lm-switch";
      toggle.title = t(row.protected ? "yes" : "no");
      const track = node("span", undefined, "lm-switch-track");
      track.setAttribute("aria-hidden", "true");
      toggle.replaceChildren(track);
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-checked", String(row.protected));
      toggle.setAttribute(
        "aria-label",
        t("protection") + " · " + row.containerName,
      );
      permission.append(toggle);
    }
    const operations = node("td");
    const buttons = node("div", undefined, "lm-actions");
    buttons.append(
      button("update", () => confirmChange("apply_update", [row]), {
        disabled: !actionable(row) || Boolean(busy),
      }),
      button("logs", () => showLogs(row)),
    );
    if (row.canRollback)
      buttons.append(
        button("rollback", () => confirmChange("rollback_previous", [row]), {
          disabled: protectedTarget(row) || Boolean(busy),
        }),
      );
    operations.append(buttons);
    tr.append(pick, container, image, progress, permission, operations);
    return tr;
  }

  function render() {
    if (disposed) return;
    const activeSearch =
      document.activeElement?.classList.contains("dm-search");
    const cursor = activeSearch ? document.activeElement.selectionStart : null;
    const head = node("header", undefined, "lm-page-head");
    const controls = node("div", undefined, "lm-actions");
    const bulk = availableRows();
    const batch = button("batch", () => confirmChange("apply_update", bulk), {
      disabled: !bulk.length || Boolean(busy),
    });
    batch.textContent += " (" + bulk.length + ")";
    controls.append(
      button("check", () => void operate("check_updates", []), {
        primary: true,
        disabled: !rows.length || Boolean(busy),
      }),
      batch,
      button("settings", openSettings, { disabled: !prefs || Boolean(busy) }),
      button("reload", () => void refresh(), { disabled: Boolean(busy) }),
    );
    head.append(node("h1", t("title"), "lm-title"), controls);
    const filters = node("div", undefined, "dm-filters");
    const input = node("input", undefined, "lm-input dm-search");
    input.type = "search";
    input.placeholder = t("search");
    input.setAttribute("aria-label", t("search"));
    input.value = search;
    input.oninput = () => {
      search = input.value;
      render();
    };
    filters.append(
      input,
      filter(
        ["all", "update_available", "attention", "guarded"],
        statusFilter,
        (item) => {
          statusFilter = item;
        },
      ),
      filter(["all", "compose", "standalone"], source, (item) => {
        source = item;
      }),
    );
    page.replaceChildren(head, filters);
    if (busy === "check_updates")
      page.append(node("p", t("loading"), "lm-banner is-info"));
    if (loadError)
      page.append(
        node(
          "p",
          t("unavailable") + " · " + formatError(loadError),
          "dm-muted",
        ),
      );
    if (!loaded && !loadError) page.append(node("p", t("loading"), "lm-banner is-info"));
    if (activeSearch) {
      input.focus();
      try {
        input.setSelectionRange(cursor, cursor);
      } catch {
        /* search control */
      }
    }
    const visible = rows
      .filter(matches)
      .sort(
        (a, b) =>
          (a.stack ?? "\uffff").localeCompare(b.stack ?? "\uffff") ||
          a.containerName.localeCompare(b.containerName),
      );
    if (loaded && !loadError && !visible.length)
      page.append(node("p", t("empty"), "lm-empty"));
    const groups = new Map();
    for (const row of visible) {
      const group = row.sourceType === "compose" ? row.stack : null;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(row);
    }
    for (const [group, members] of groups) {
      const section = node("section", undefined, "dm-group");
      const heading = node(
        "h2",
        group ? t("compose") + " · " + group : t("standalone"),
        "lm-card-head",
      );
      const table = node("table", undefined, "lm-table dm-grid");
      const widths = node("colgroup");
      for (const token of [
        "pick",
        "name",
        "image",
        "state",
        "protect",
        "actions",
      ])
        widths.append(node("col", undefined, "dm-col-" + token));
      const header = node("thead");
      const line = node("tr");
      for (const label of [
        "",
        "name",
        "image",
        "status",
        "protection",
        "actions",
      ])
        line.append(node("th", label ? t(label) : ""));
      header.append(line);
      const body = node("tbody");
      body.append(...members.map(tableRow));
      table.append(widths, header, body);
      const scroller = node("div", undefined, "lm-table-wrap");
      scroller.append(table);
      section.append(heading, scroller);
      page.append(section);
    }
  }

  const unsubscribe = ctx.onLocaleChange((value) => {
    locale = value;
    render();
    dialogView?.();
  });
  render();
  void refresh();
  return () => {
    disposed = true;
    unsubscribe?.();
    css.remove();
    root.replaceChildren();
  };
}
