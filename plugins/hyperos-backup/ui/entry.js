import {
  usePluginStyles,
  pageHead,
  emptyState,
  playPluginMotion,
} from "./generated-styles.js";

const icons = {
  refresh:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  phone:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 18h.01"/></svg>',
  apps:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  drive:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M5.45 5.11 3 14h18l-2.45-8.89A2 2 0 0 0 16.62 4H7.38a2 2 0 0 0-1.93 1.11Z"/><path d="M7 17h.01M11 17h.01"/></svg>',
  shield:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>',
  alert:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
  layers:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/></svg>',
  info:
    '<svg class="hv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>',
  chevron:
    '<svg class="hv-svg hv-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
};

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );

const attentionStates = new Set([
  "unfinished",
  "manifest",
  "failed",
  "interrupted",
  "changed",
]);

export function mountPage(container, sdk) {
  usePluginStyles(container, sdk, "hyperos-backup", import.meta.url);
  const t = (zh, en) => (sdk.locale?.startsWith("en") ? en : zh);
  const date = (value) =>
    new Date(value).toLocaleString(sdk.locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const size = (n) => {
    const value = Math.max(0, Number(n) || 0);
    if (!value) return "0 B";
    const i = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
    return (
      (value / 1024 ** i).toFixed(i ? (value / 1024 ** i >= 100 ? 1 : 2) : 0) +
      " " +
      ["B", "KiB", "MiB", "GiB", "TiB"][i]
    );
  };

  const stateMeta = () => ({
    pending: {
      label: t("待校验", "Unchecked"),
      tone: "is-info",
      detail: t(
        "写入已完成，点击右侧按钮核对文件结构与摘要",
        "Transfer finished. Verify structure and available digests.",
      ),
    },
    checking: {
      label: t("校验中…", "Checking…"),
      tone: "is-info",
      live: true,
      detail: t(
        "正在逐项核对清单、分片与文件摘要…",
        "Verifying manifest entries, chunks and digests…",
      ),
    },
    checked: {
      label: t("结构通过", "Verified"),
      tone: "is-ok",
      detail: "",
    },
    unfinished: {
      label: t("写入未完成", "Incomplete"),
      tone: "is-warn",
      detail: t(
        "尚未收到结束标记，请等待手机备份完成或重新发起",
        "End marker missing. Wait for the phone to finish or retry.",
      ),
    },
    manifest: {
      label: t("清单异常", "Invalid manifest"),
      tone: "is-danger",
      detail: t(
        "descript.xml 缺失或损坏，建议在手机端重新备份",
        "descript.xml is missing or unreadable. Run a fresh backup.",
      ),
    },
    failed: {
      label: t("文件不匹配", "Mismatch"),
      tone: "is-danger",
      detail: t(
        "部分文件大小或摘要与清单不一致，请勿依赖此份备份",
        "Size or digest mismatch against manifest. Do not rely on this copy.",
      ),
    },
    interrupted: {
      label: t("校验中断", "Interrupted"),
      tone: "is-warn",
      detail: t(
        "上次校验意外中断，可重新发起核对",
        "Previous verification stopped early. Run it again.",
      ),
    },
    changed: {
      label: t("备份已变化", "Changed"),
      tone: "is-warn",
      detail: t(
        "校验期间文件发生变动，请重新校验以确认一致性",
        "Snapshot changed during verification. Recheck to confirm.",
      ),
    },
  });

  const root = document.createElement("section");
  root.className = "lm-page hv";
  root.innerHTML =
    pageHead({
      title: t("澎湃备份", "HyperOS Backups"),
      embedded: sdk.embedded,
      subtitle: t(
        "管理独立 HyperVault 接收端上的小米手机备份，按需校验清单、分片与摘要。",
        "Inspect Xiaomi phone backups on HyperVault and verify manifests, chunks and digests.",
      ),
      actions:
        '<span class="lm-badge hv-conn" data-conn aria-live="polite"><span class="dot"></span><span data-conn-text>' +
        esc(t("检查中…", "Checking…")) +
        "</span></span>" +
        '<button type="button" class="lm-btn hv-refresh" data-refresh>' +
        icons.refresh +
        "<span>" +
        esc(t("刷新", "Refresh")) +
        "</span></button>",
    }) +
    '<div class="lm-banner is-warn" data-notice role="status" hidden></div>' +
    '<div class="hv-summary" data-summary hidden></div>' +
    '<div class="hv-toolbar" data-toolbar hidden>' +
    '<div class="lm-segmented hv-filters" role="tablist" aria-label="' +
    esc(t("按状态筛选", "Filter by status")) +
    '" data-filters></div>' +
    '<div class="hv-toolbar-meta" data-toolbar-meta></div>' +
    "</div>" +
    '<div class="hv-groups" data-groups></div>' +
    '<footer class="hv-foot" data-foot hidden>' +
    '<div class="hv-footnote">' +
    icons.info +
    "<p>" +
    esc(
      t(
        "校验仅核对清单声明的文件、分片及可用摘要；通过后仍建议在手机端试恢复。重启 Loom 会重置内存中的校验记录。",
        "Verification checks listed files, chunks and available digests. Test a real restore on your phone; in-memory check records reset when Loom restarts.",
      ),
    ) +
    "</p></div>" +
    '<details class="lm-card hv-guide"><summary>' +
    '<span class="hv-guide-title">' +
    icons.phone +
    "<span>" +
    esc(t("如何在小米手机发起备份", "How to start a backup on your phone")) +
    "</span></span>" +
    icons.chevron +
    '</summary><ol class="hv-steps">' +
    "<li><strong>" +
    esc(t("连接同一局域网并打开智能存储", "Open Smart Storage on LAN")) +
    "</strong><span>" +
    esc(
      t(
        "在小米手机进入「设置 → 更多设置 → 备份与恢复 → 手机备份恢复 → 智能存储」。",
        "Go to Settings → Additional settings → Back up and restore → Smart Storage.",
      ),
    ) +
    "</span></li><li><strong>" +
    esc(t("选择已配对的 HyperVault 设备", "Pick your paired HyperVault")) +
    "</strong><span>" +
    esc(
      t(
        "选择整机或指定应用数据开始写入，写入期间保持局域网连接稳定。",
        "Choose full device or app data and keep your phone on the local network until complete.",
      ),
    ) +
    "</span></li><li><strong>" +
    esc(t("回到此页核对完整性", "Verify integrity here")) +
    "</strong><span>" +
    esc(
      t(
        "备份出现「待校验」后点击「开始校验」，逐项核对分片与摘要覆盖率。",
        "Once marked Unchecked, run Verify to confirm chunks and digest coverage.",
      ),
    ) +
    "</span></li></ol></details></footer>";

  container.replaceChildren(root);

  const refreshBtn = root.querySelector("[data-refresh]");
  const connBadge = root.querySelector("[data-conn]");
  const connText = root.querySelector("[data-conn-text]");
  const noticeEl = root.querySelector("[data-notice]");
  const summaryEl = root.querySelector("[data-summary]");
  const toolbarEl = root.querySelector("[data-toolbar]");
  const filtersEl = root.querySelector("[data-filters]");
  const toolbarMetaEl = root.querySelector("[data-toolbar-meta]");
  const groupsEl = root.querySelector("[data-groups]");
  const footEl = root.querySelector("[data-foot]");

  let timer;
  let disposed = false;
  let loading = false;
  let activeFilter = "all";
  let lastData = null;
  let noticeMessage = "";
  let noticeTone = "is-warn";

  function setNotice(message = "", tone = "is-warn") {
    noticeMessage = message;
    noticeTone = tone;
    noticeEl.textContent = message;
    noticeEl.className = "lm-banner " + tone;
    noticeEl.hidden = !message;
  }

  function updateConnection(data) {
    const status = data?.status;
    const busy = Boolean(data?.busy);
    const dot = connBadge.querySelector(".dot");
    if (status === "ready" && busy) {
      connBadge.className = "lm-badge is-info hv-conn";
      dot.className = "dot lm-status-live";
      connText.textContent = t("正在校验…", "Verifying…");
    } else if (status === "ready") {
      connBadge.className = "lm-badge is-ok hv-conn";
      dot.className = "dot";
      connText.textContent = t("接收端在线", "Receiver online");
    } else if (status === "setup") {
      connBadge.className = "lm-badge hv-conn";
      dot.className = "dot";
      connText.textContent = t("待配置", "Setup needed");
    } else {
      connBadge.className = "lm-badge is-warn hv-conn";
      dot.className = "dot";
      connText.textContent = t("接收端离线", "Receiver offline");
    }
  }

  function matchesFilter(item) {
    if (activeFilter === "pending")
      return item.state === "pending" || item.state === "checking";
    if (activeFilter === "checked") return item.state === "checked";
    if (activeFilter === "attention") return attentionStates.has(item.state);
    return true;
  }

  function renderSummary(items) {
    const devices = new Set(items.map((r) => r.device || t("未命名设备", "Unnamed")));
    const fullCount = items.filter((r) => r.kind === "full").length;
    const appCount = items.length - fullCount;
    const totalBytes = items.reduce((sum, r) => sum + (Number(r.bytes) || 0), 0);
    const latestTime = items.reduce(
      (max, r) => (r.time && (!max || new Date(r.time) > new Date(max)) ? r.time : max),
      "",
    );
    const verifiedCount = items.filter((r) => r.state === "checked").length;
    const pendingCount = items.filter(
      (r) => r.state === "pending" || r.state === "checking",
    ).length;
    const attentionCount = items.filter((r) => attentionStates.has(r.state)).length;

    const cards = [
      {
        tone: "brand",
        icon: icons.layers,
        label: t("备份记录", "Snapshots"),
        value: String(items.length),
        caption: t(
          devices.size + " 台设备 · 整机 " + fullCount + " / 应用 " + appCount,
          devices.size + " devices · " + fullCount + " full / " + appCount + " app",
        ),
      },
      {
        tone: "info",
        icon: icons.drive,
        label: t("总占用空间", "Total size"),
        value: size(totalBytes),
        caption: latestTime
          ? t("最近写入 ", "Latest ") + date(latestTime)
          : t("暂无时间记录", "No timestamp"),
      },
      {
        tone: verifiedCount > 0 && pendingCount === 0 ? "ok" : "neutral",
        icon: icons.shield,
        label: t("结构已通过", "Verified"),
        value: String(verifiedCount),
        caption: pendingCount
          ? t(pendingCount + " 份待校验", pendingCount + " awaiting check")
          : t("完整备份均已核对", "All complete backups checked"),
      },
      {
        tone: attentionCount > 0 ? "warn" : "ok",
        icon: icons.alert,
        label: t("需关注", "Attention"),
        value: String(attentionCount),
        caption: attentionCount
          ? t("存在未完成或校验异常项", "Incomplete or failed items")
          : t("所有备份状态正常", "Everything looks healthy"),
        emphasis: attentionCount > 0,
      },
    ];

    summaryEl.innerHTML = cards
      .map(
        (card) =>
          '<article class="lm-card hv-kpi' +
          (card.emphasis ? " is-emphasis" : "") +
          '">' +
          '<header class="hv-kpi-head">' +
          '<span class="hv-squircle is-' +
          card.tone +
          '">' +
          card.icon +
          "</span>" +
          "<span>" +
          esc(card.label) +
          "</span>" +
          "</header>" +
          '<strong class="hv-kpi-value">' +
          esc(card.value) +
          "</strong>" +
          '<p class="hv-kpi-caption">' +
          esc(card.caption) +
          "</p></article>",
      )
      .join("");
  }

  function renderFilters(items, busy) {
    const counts = {
      all: items.length,
      pending: items.filter((r) => r.state === "pending" || r.state === "checking")
        .length,
      checked: items.filter((r) => r.state === "checked").length,
      attention: items.filter((r) => attentionStates.has(r.state)).length,
    };
    const defs = [
      ["all", t("全部", "All")],
      ["pending", t("待校验", "Unchecked")],
      ["checked", t("已通过", "Verified")],
      ["attention", t("需关注", "Attention")],
    ];
    filtersEl.innerHTML = defs
      .map(
        ([key, label]) =>
          '<button type="button" role="tab" data-filter="' +
          key +
          '" aria-selected="' +
          String(activeFilter === key) +
          '">' +
          esc(label) +
          '<span class="hv-filter-count">' +
          counts[key] +
          "</span></button>",
      )
      .join("");
    for (const btn of filtersEl.querySelectorAll("[data-filter]")) {
      btn.onclick = () => {
        const next = btn.dataset.filter;
        if (next === activeFilter) return;
        activeFilter = next;
        if (lastData) {
          renderList(lastData, true);
          renderFilters(lastData.rows || [], Boolean(lastData.busy));
        }
      };
    }
    toolbarMetaEl.innerHTML = busy
      ? '<span class="lm-badge is-info"><span class="dot lm-status-live"></span>' +
        esc(t("正在执行串行校验，完成后自动刷新", "Verification in progress…")) +
        "</span>"
      : "";
  }

  function renderRow(item, busy) {
    const states = stateMeta();
    const meta = states[item.state] ?? states.pending;
    const isFull = item.kind === "full";
    const kindLabel = isFull
      ? t("整机备份", "Device backup")
      : t("应用备份", "App backup");
    const canVerify = item.state !== "unfinished";
    const isChecking = item.state === "checking";
    const isPrimary = item.state === "pending";
    const btnLabel = isChecking
      ? t("校验中…", "Checking…")
      : item.checkedAt
        ? t("重新校验", "Recheck")
        : t("开始校验", "Verify");

    const hasCoverage =
      item.state === "checked" && Number.isFinite(item.total) && item.total > 0;
    const digestPct = hasCoverage
      ? Math.round(((Number(item.digests) || 0) / item.total) * 100)
      : 0;

    let subline = "";
    if (item.checkedAt) {
      subline =
        '<div class="hv-check-line"><span>' +
        esc(t("校验于 ", "Checked ") + date(item.checkedAt)) +
        "</span>" +
        (hasCoverage
          ? '<span class="hv-digest-chip"><span>' +
            esc(
              t("摘要覆盖 ", "Digests ") +
                item.digests +
                "/" +
                item.total,
            ) +
            '</span><progress class="lm-progress is-ok hv-digest-bar" max="100" value="' +
            digestPct +
            '" aria-label="' +
            esc(t("摘要覆盖率", "Digest coverage")) +
            '"></progress></span>'
          : "") +
        "</div>";
    } else if (meta.detail) {
      subline = '<p class="hv-row-note">' + esc(meta.detail) + "</p>";
    }

    return (
      '<article class="hv-row" data-snapshot="' +
      esc(item.id) +
      '">' +
      '<div class="hv-row-main">' +
      '<span class="hv-squircle is-' +
      (isFull ? "brand" : "info") +
      '">' +
      (isFull ? icons.phone : icons.apps) +
      "</span>" +
      '<div class="hv-row-body">' +
      '<div class="hv-row-title">' +
      "<strong>" +
      esc(kindLabel) +
      "</strong>" +
      '<span class="lm-tag">' +
      esc(size(item.bytes)) +
      "</span>" +
      '<time class="hv-time">' +
      esc(date(item.time)) +
      "</time>" +
      "</div>" +
      subline +
      "</div></div>" +
      '<div class="hv-row-actions">' +
      '<span class="lm-badge ' +
      meta.tone +
      '"><span class="dot' +
      (meta.live ? " lm-status-live" : "") +
      '"></span>' +
      esc(meta.label) +
      "</span>" +
      (canVerify
        ? '<button type="button" class="lm-btn lm-btn-sm' +
          (isPrimary ? " lm-btn-primary" : "") +
          '" data-verify="' +
          esc(item.id) +
          '"' +
          (busy ? " disabled" : "") +
          ">" +
          esc(btnLabel) +
          "</button>"
        : '<span class="hv-pending-hint">' +
          esc(t("等待完成", "Waiting")) +
          "</span>") +
      "</div></article>"
    );
  }

  function renderList(data, animate = false) {
    const items = data.rows || [];
    const filtered = items.filter(matchesFilter);
    if (!filtered.length) {
      groupsEl.innerHTML =
        '<div class="lm-card">' +
        emptyState({
          icon: icons.layers,
          title: t("此筛选下暂无备份", "No matching backups"),
          description: t(
            "当前状态分组里没有备份记录，可切回「全部」查看。",
            "No snapshots match this filter. Switch back to All to inspect every backup.",
          ),
          action:
            '<button type="button" class="lm-btn" data-reset-filter>' +
            esc(t("显示全部", "Show all")) +
            "</button>",
        }) +
        "</div>";
      const reset = groupsEl.querySelector("[data-reset-filter]");
      if (reset) {
        reset.onclick = () => {
          activeFilter = "all";
          renderList(data, true);
          renderFilters(items, Boolean(data.busy));
        };
      }
      return;
    }

    const grouped = new Map();
    for (const item of filtered) {
      const name = item.device || t("智能存储设备", "Smart Storage Device");
      let entry = grouped.get(name);
      if (!entry) {
        entry = { name, bytes: 0, items: [] };
        grouped.set(name, entry);
      }
      entry.bytes += Number(item.bytes) || 0;
      entry.items.push(item);
    }

    groupsEl.innerHTML = [...grouped.values()]
      .map(
        (group) =>
          '<section class="lm-card hv-group">' +
          '<header class="hv-group-head">' +
          '<div class="hv-group-title">' +
          '<span class="hv-squircle is-neutral">' +
          icons.phone +
          "</span>" +
          "<div><h2>" +
          esc(group.name) +
          '</h2><p class="hv-group-meta">' +
          esc(
            t(
              group.items.length + " 份记录 · 共 " + size(group.bytes),
              group.items.length +
                " snapshots · " +
                size(group.bytes) +
                " total",
            ),
          ) +
          "</p></div></div></header>" +
          '<div class="hv-rows">' +
          group.items.map((item) => renderRow(item, Boolean(data.busy))).join("") +
          "</div></section>",
      )
      .join("");

    for (const btn of groupsEl.querySelectorAll("[data-verify]")) {
      btn.onclick = () => load(btn.dataset.verify);
    }
    if (animate && typeof matchMedia === "function") {
      playPluginMotion(
        groupsEl,
        [
          { opacity: 0, transform: "translateY(6px)" },
          { opacity: 1, transform: "none" },
        ],
        "--dur-base",
      );
    }
  }

  function render(data) {
    lastData = data;
    updateConnection(data);
    const items = data.rows || [];
    const hasItems = items.length > 0;
    summaryEl.hidden = !hasItems;
    toolbarEl.hidden = !hasItems;
    footEl.hidden = !hasItems && data.status !== "ready";

    if (!hasItems) {
      const [icon, title, description, action] =
        data.status === "setup"
          ? [
              icons.drive,
              t("连接 HyperVault 接收端", "Connect HyperVault"),
              t(
                "在 Loom 服务环境中配置 LOOM_HYPERVAULT_URL 与 LOOM_HYPERVAULT_PASSWORD_FILE 后即可查看与校验备份。请勿填入小米账号密码。",
                "Set LOOM_HYPERVAULT_URL and LOOM_HYPERVAULT_PASSWORD_FILE on Loom to inspect backups. Never enter your Xiaomi account password.",
              ),
              "",
            ]
          : data.status === "ready"
            ? [
                icons.phone,
                t("尚无手机备份", "No phone backups yet"),
                t(
                  "接收端已在线。请在小米手机的「备份与恢复 → 智能存储」完成首次备份后刷新。",
                  "Receiver is online. Start your first backup from Smart Storage on your phone, then refresh.",
                ),
                '<button type="button" class="lm-btn lm-btn-primary" data-empty-refresh>' +
                  esc(t("刷新列表", "Refresh")) +
                  "</button>",
              ]
            : [
                icons.alert,
                t("接收端暂不可用", "Receiver unavailable"),
                t(
                  "无法连接到 HyperVault，请检查服务地址、登录凭据与局域网连通性后重试。",
                  "Could not reach HyperVault. Check the service URL, credentials and network, then retry.",
                ),
                '<button type="button" class="lm-btn" data-empty-refresh>' +
                  esc(t("重试连接", "Retry")) +
                  "</button>",
              ];
      groupsEl.innerHTML =
        '<div class="lm-card">' +
        emptyState({ icon, title, description, action }) +
        "</div>";
      const btn = groupsEl.querySelector("[data-empty-refresh]");
      if (btn) btn.onclick = () => load();
      return;
    }

    renderSummary(items);
    renderFilters(items, Boolean(data.busy));
    renderList(data);
  }

  async function load(id, poll = false) {
    if (disposed || loading) return;
    clearTimeout(timer);
    loading = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add("is-spinning");
    if (!poll && !id) setNotice("");
    try {
      let rejected = false;
      if (id) {
        groupsEl
          .querySelectorAll("[data-verify]")
          .forEach((b) => (b.disabled = true));
        try {
          await sdk.apiFetch("/verify", { method: "POST", body: { id } });
        } catch {
          rejected = true;
        }
      }
      if (poll && (await sdk.apiFetch("/progress")).busy) {
        if (!disposed) timer = setTimeout(() => load(null, true), 4000);
        return;
      }
      const data = await sdk.apiFetch("/snapshots");
      if (disposed) return;
      render(data);
      if (rejected) {
        setNotice(
          t(
            "未能启动校验：当前可能有其他校验正在进行，或该备份已变更。",
            "Could not start verification. Another check may be running or the snapshot changed.",
          ),
          "is-warn",
        );
      } else if (noticeMessage && noticeTone === "is-warn") {
        setNotice("");
      }
      if (data.busy) timer = setTimeout(() => load(null, true), 4000);
    } catch {
      if (!disposed) {
        render({ status: "offline" });
      }
    } finally {
      loading = false;
      refreshBtn.disabled = false;
      refreshBtn.classList.remove("is-spinning");
    }
  }

  refreshBtn.onclick = () => load();
  const offLocale = sdk.onLocaleChange?.(() => {
    if (lastData) render(lastData);
  });
  void load();
  return () => {
    disposed = true;
    clearTimeout(timer);
    offLocale?.();
    root.remove();
  };
}
