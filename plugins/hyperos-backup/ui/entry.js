import { usePluginStyles, pageHead, emptyState } from "./generated-styles.js";

export function mountPage(container, sdk) {
  usePluginStyles(container, sdk, "hyperos-backup", import.meta.url);
  const t = (zh, en) => (sdk.locale?.startsWith("en") ? en : zh);
  const date = (value) =>
    new Date(value).toLocaleString(sdk.locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const size = (n) => {
    const i = Math.min(
      4,
      Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)),
    );
    return (
      (n / 1024 ** i).toFixed(i ? 2 : 0) +
      " " +
      ["B", "KiB", "MiB", "GiB", "TiB"][i]
    );
  };
  const labels = {
    pending: t("写入结束 · 待校验", "Written · unchecked"),
    unfinished: t("写入未完成", "Unfinished"),
    manifest: t("清单异常", "Invalid manifest"),
    checking: t("校验中…", "Checking…"),
    failed: t("文件不匹配", "File mismatch"),
    interrupted: t("校验中断", "Interrupted"),
    changed: t("备份已变化", "Backup changed"),
    checked: t("文件结构通过", "Structure checked"),
  };
  const root = document.createElement("section");
  root.className = "lm-page hv";
  root.innerHTML =
    pageHead({
      title: t("澎湃备份", "HyperOS backups"),
      embedded: sdk.embedded,
      subtitle: t(
        "从手机的「备份与恢复 → 智能存储」发起备份，在这里核对收到的文件。",
        "Start a backup in Smart Storage on your phone, then check the received files here.",
      ),
      actions:
        '<button class="lm-btn" data-refresh>' +
        t("刷新", "Refresh") +
        "</button>",
    }) +
    '<div class="hv-summary" hidden></div><div class="hv-list"></div><p class="lm-subtitle" role="status"></p>';
  container.replaceChildren(root);
  const refresh = root.querySelector("[data-refresh]");
  const summary = root.querySelector(".hv-summary");
  const list = root.querySelector(".hv-list");
  const note = root.querySelector('[role="status"]');
  let timer,
    disposed = false;
  const rows = new Map();

  function render(data) {
    const items = data.rows || [];
    summary.hidden = !items.length;
    if (!items.length) {
      rows.clear();
      const [title, description] =
        data.status === "setup"
          ? [
              t("连接 HyperVault", "Connect HyperVault"),
              t(
                "在 Loom 服务中配置 LOOM_HYPERVAULT_URL 和 LOOM_HYPERVAULT_PASSWORD_FILE。请勿填入小米账号密码。",
                "Set LOOM_HYPERVAULT_URL and LOOM_HYPERVAULT_PASSWORD_FILE on Loom. Do not use your Xiaomi password.",
              ),
            ]
          : data.status === "ready"
            ? [
                t("尚无手机备份", "No backups yet"),
                t(
                  "在 HyperVault 中配对手机，完成首次备份后刷新。",
                  "Pair your phone in HyperVault and refresh after your first backup.",
                ),
              ]
            : [
                t("接收端暂不可用", "Receiver unavailable"),
                t(
                  "检查服务地址、登录凭据和网络后刷新。",
                  "Check the service address, credentials and network, then refresh.",
                ),
              ];
      list.innerHTML = emptyState({ title, description });
      return;
    }
    const metrics = [
      [t("备份记录", "Snapshots"), items.length],
      [
        t("待校验", "Unchecked"),
        items.filter((r) => r.state === "pending").length,
      ],
      [
        t("未完成或异常", "Incomplete or errors"),
        items.filter(
          (r) => !["pending", "checking", "checked"].includes(r.state),
        ).length,
      ],
    ];
    summary.innerHTML = metrics
      .map(
        ([title, n]) =>
          '<div class="lm-card"><span>' +
          title +
          "</span><strong>" +
          n +
          "</strong></div>",
      )
      .join("");
    list.querySelector(".lm-empty")?.remove();
    const ids = new Set(items.map((r) => r.id));
    for (const [id, row] of rows)
      if (!ids.has(id)) {
        row.remove();
        rows.delete(id);
      }
    items.forEach((item, index) => {
      let row = rows.get(item.id);
      if (!row) {
        row = document.createElement("article");
        row.className = "lm-card hv-snapshot";
        row.innerHTML =
          '<div><strong></strong><div class="hv-meta"></div><div class="hv-info"></div></div><span></span><button class="lm-btn"></button>';
        row.querySelector("button").onclick = () => load(item.id);
        rows.set(item.id, row);
      }
      if (list.children[index] !== row)
        list.insertBefore(row, list.children[index] || null);
      row.querySelector("strong").textContent =
        item.device +
        " · " +
        (item.kind === "full" ? t("整机", "Device") : t("应用", "Apps"));
      row.querySelector(".hv-meta").textContent =
        date(item.time) + " · " + size(item.bytes);
      row.querySelector(".hv-info").textContent = item.checkedAt
        ? t("校验于 ", "Checked ") +
          date(item.checkedAt) +
          (item.state === "checked"
            ? " · " +
              t("摘要覆盖 ", "Digests ") +
              item.digests +
              "/" +
              item.total
            : "")
        : "";
      const badge = row.querySelector("span");
      badge.textContent = labels[item.state];
      badge.className =
        "lm-badge " +
        (item.state === "checked"
          ? "is-ok"
          : ["checking", "pending"].includes(item.state)
            ? "is-info"
            : "is-warn");
      const button = row.querySelector("button");
      button.disabled = data.busy || item.state === "unfinished";
      button.textContent = item.checkedAt
        ? t("重新校验", "Recheck")
        : t("校验", "Verify");
    });
    note.textContent = t(
      "只核对清单声明的文件、分片及可用摘要。校验通过后仍需在手机上试恢复。重启 Loom 会清除校验记录。",
      "Only listed files, chunks and available digests are checked. Test a restore on your phone. Results reset when Loom restarts.",
    );
  }

  async function load(id, poll = false) {
    if (disposed || refresh.disabled) return;
    clearTimeout(timer);
    refresh.disabled = true;
    if (!poll) note.textContent = t("正在读取…", "Loading…");
    try {
      let rejected = false;
      if (id) {
        root
          .querySelectorAll("article button")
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
      note.textContent = "";
      render(data);
      if (rejected)
        note.textContent = t(
          "未能启动校验，请检查当前状态后重试。",
          "Could not start verification. Check status and try again.",
        );
      if (data.busy) timer = setTimeout(() => load(null, true), 4000);
    } catch {
      if (!disposed) {
        note.textContent = "";
        render({ status: "offline" });
      }
    } finally {
      refresh.disabled = false;
    }
  }
  refresh.onclick = () => load();
  void load();
  return () => {
    disposed = true;
    clearTimeout(timer);
    root.remove();
  };
}
