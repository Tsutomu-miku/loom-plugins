import { usePluginStyles, emptyState } from "./generated-styles.js";
const styleUrl = new URL("./style.css", import.meta.url).href;
const english = {
  订阅账单: "Subscriptions",
  "查看续费计划与原币种支出。": "Track renewals and spending by currency.",
  名称: "Name",
  金额: "Amount",
  币种: "Currency",
  周期: "Billing cycle",
  每月: "Monthly",
  每年: "Yearly",
  下次扣费日: "Next charge",
  添加订阅: "Add subscription",
  支出概览: "Spending overview",
  订阅: "Subscription",
  下次扣费: "Next charge",
  操作: "Actions",
  删除: "Delete",
  确认删除: "Confirm deletion",
  关闭: "Close",
  取消: "Cancel",
  已删除订阅: "Subscription deleted",
  已添加订阅: "Subscription added",
  "添加第一笔订阅以开始记录。": "Add your first subscription to get started.",
  请输入订阅详情: "Enter subscription details",
  "请检查名称、金额、币种、周期与扣费日":
    "Review the name, amount, currency, billing cycle, and next charge date",
  订阅未找到: "Subscription not found",
};
const format = (value, locale) =>
  Number(value).toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function mountPage(container, ctx) {
  usePluginStyles(container, ctx, "subscriptions", import.meta.url);
  const root = element("section", "", "subscriptions-panel lm-page");
  root.innerHTML = `<header class="lm-page-head"><div><h1 class="lm-title" data-label="订阅账单"></h1><p class="lm-subtitle" data-label="查看续费计划与原币种支出。"></p></div></header>
    <div class="subscriptions-overview">
    <form class="lm-card subscriptions-form">
      <label class="lm-field"><span class="lm-label" data-label="名称"></span><input class="lm-input" name="name" required maxlength="80" /></label>
      <label class="lm-field"><span class="lm-label" data-label="金额"></span><input class="lm-input" name="amount" required type="number" min="0" max="1000000" step="0.01" /></label>
      <label class="lm-field"><span class="lm-label" data-label="币种"></span><input class="lm-input" name="currency" required minlength="3" maxlength="3" /></label>
      <label class="lm-field"><span class="lm-label" data-label="周期"></span><select class="lm-select" name="interval"><option value="monthly" data-label="每月"></option><option value="yearly" data-label="每年"></option></select></label>
      <label class="lm-field"><span class="lm-label" data-label="下次扣费日"></span><input class="lm-input" name="next_charge" required type="date" /></label>
      <button class="lm-btn lm-btn-primary" type="submit" data-label="添加订阅"></button>
    </form>
    <p class="lm-banner is-error" role="alert" hidden></p>
    <div class="lm-card subscriptions-metrics"></div>
    </div>
    <div class="lm-table-wrap"><table class="lm-table"><thead><tr><th scope="col" data-label="订阅"></th><th scope="col" data-label="金额"></th><th scope="col" data-label="周期"></th><th scope="col" data-label="下次扣费"></th><th scope="col" data-label="操作"></th></tr></thead><tbody></tbody></table></div>`;
  container.append(root);
  const form = root.querySelector("form");
  const submit = form.querySelector("button");
  const list = root.querySelector("tbody");
  const metrics = root.querySelector(".subscriptions-metrics");
  const error = root.querySelector("[role=alert]");
  const unit = form.elements.namedItem("currency");
  let fallback = "CNY";
  let busy = false;
  let locale = ctx.locale ?? "zh-CN";
  const message = (text) => (locale === "en" ? (english[text] ?? text) : text);
  let snapshot;
  let lastError = "";
  const counts = (count, singular, plural) =>
    `${count} ${count === 1 ? singular : plural}`;
  const localize = (language) => {
    locale = language;
    for (const label of root.querySelectorAll("[data-label]"))
      label.textContent = message(label.dataset.label);
    metrics.setAttribute("aria-label", message("支出概览"));
    showError(lastError);
    if (snapshot) render(snapshot);
  };

  function showError(message) {
    if (ctx.signal.aborted) return;
    lastError = message;
    error.hidden = !message;
    error.textContent =
      locale === "en" ? (english[message] ?? message) : message;
  }

  async function refresh() {
    const data = await ctx.apiFetch("/items");
    if (ctx.signal.aborted) return;
    fallback = data.default_currency;
    if (!unit.value) unit.value = fallback;
    snapshot = data;
    render(data);
  }

  function render(data) {
    metrics.replaceChildren(
      element(
        "strong",
        locale === "en"
          ? counts(data.summary.count, "subscription", "subscriptions")
          : `${data.summary.count} 笔订阅`,
      ),
    );
    for (const period of ["monthly", "annual"]) {
      const block = element("div", message(period === "monthly" ? "每月" : "每年"), "bill-metric");
      for (const total of data.summary.totals)
        block.append(element("strong", total.currency + " " + format(total[period], locale)));
      if (!data.summary.totals.length) block.append(element("strong", "—"));
      metrics.append(block);
    }
    metrics.append(
      element(
        "span",
        locale === "en"
          ? counts(
              data.summary.upcoming.length,
              "upcoming renewal",
              "upcoming renewals",
            )
          : `${data.summary.upcoming.length} 笔即将扣费`,
      ),
    );
    list.replaceChildren();
    const today = Date.parse(new Date().toISOString().slice(0,10));
    const upcoming = new Set(data.summary.upcoming.map(item => item.id));
    let group;
    for (const item of [...data.items].sort((a,b) => a.interval.localeCompare(b.interval) || a.next_charge.localeCompare(b.next_charge))) {
      if (group !== item.interval) {
        group = item.interval;
        const heading = element("tr", "", "bill-group");
        const cell = element("th", message(group === "monthly" ? "每月" : "每年"));
        cell.colSpan = 5;
        heading.append(cell);
        list.append(heading);
      }
      const row = element("tr");
      const remove = element("button", message("删除"), "lm-btn lm-btn-sm lm-btn-danger");
      remove.type = "button";
      remove.setAttribute("aria-label", `${message("删除")} ${item.name}`);
      remove.addEventListener("click", () => confirmRemoval(item));
      const action = element("td");
      action.append(remove);
      row.append(
        element("td", item.name),
        element(
          "td",
          `${item.currency} ${format(item.amount, locale)}`,
          "mono",
        ),
        element("td", message(item.interval === "monthly" ? "每月" : "每年")),
        element("td", item.next_charge, "mono"),
        action,
      );
      const days = (Date.parse(item.next_charge) - today) / 86400000;
      if (Number.isInteger(days) && days >= 0)
        row.cells[3].append(element("span", locale === "en" ? "In " + days + "d" : days + " 天后", "lm-badge" + (upcoming.has(item.id) ? " is-warn" : "")));
      list.append(row);
    }
    if (!data.items.length) {
      const empty = element("td");
      empty.innerHTML = emptyState({ title: message("订阅账单"), description: message("添加第一笔订阅以开始记录。"),
        action: '<button type="button" class="lm-btn">' + message("添加订阅") + '</button>' });
      empty.querySelector("button").onclick = () => form.elements.namedItem("name").focus();
      empty.colSpan = 5;
      const row = element("tr");
      row.append(empty);
      list.append(row);
    }
  }

  function confirmRemoval(item) {
    const dialog = element("dialog", "", "lm-dialog");
    dialog.setAttribute("aria-label", message("确认删除"));
    const head = element("header", "", "lm-dialog-head");
    const close = element("button", "×", "lm-btn lm-btn-ghost lm-btn-sm lm-dialog-close");
    close.setAttribute("aria-label", message("关闭"));
    head.append(element("h2", message("确认删除")), close);
    const body = element("div", "", "lm-dialog-body");
    body.append(element("p", item.name));
    const foot = element("footer", "", "lm-dialog-foot");
    const cancel = element("button", message("取消"), "lm-btn");
    cancel.autofocus = true;
    const remove = element("button", message("删除"), "lm-btn lm-btn-destructive");
    close.onclick = cancel.onclick = () => dialog.close();
    remove.onclick = () => {
      dialog.close();
      void mutate(async () => {
        await ctx.apiFetch("/items/" + encodeURIComponent(item.id), { method: "DELETE" });
        ctx.toast(message("已删除订阅"),{tone:"success"});
      });
    };
    foot.append(cancel, remove);
    dialog.append(head, body, foot);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
  }

  async function mutate(callback) {
    if (busy || ctx.signal.aborted) return;
    showError("");
    busy = true;
    submit.disabled = true;
    try {
      await callback();
      await refresh();
    } catch (failure) {
      showError(failure.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    void mutate(async () => {
      await ctx.apiFetch("/items", {
        method: "POST",
        body: {
          ...data,
          amount: Number(data.amount),
          currency: String(data.currency).toUpperCase(),
        },
      });
      form.reset();
      unit.value = fallback;
      ctx.toast(message("已添加订阅"));
    });
  });
  localize(locale);
  const unsubscribe = ctx.onLocaleChange(localize);
  void refresh().catch((failure) => showError(failure.message));
  return () => {
    unsubscribe();

    root.remove();
  };
}
