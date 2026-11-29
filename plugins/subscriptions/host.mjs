import { randomUUID } from "node:crypto";

const currency = /^[A-Z]{3}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const prefix = "item:";
const day = 86400000;

function dateIsValid(value) {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}
const error = (status, message) => ({ status, body: { error: message } });

export function apply(ctx) {
  const defaultCurrency = String(
    ctx.config.default_currency ?? "CNY",
  ).toUpperCase();
  const remindDays = Number(ctx.config.remind_days_before ?? 7);
  if (!currency.test(defaultCurrency))
    throw new Error("default_currency must use three letters");

  const items = () =>
    ctx.kv
      .list(prefix)
      .map(({ value }) => value)
      .sort(
        (a, b) =>
          a.next_charge.localeCompare(b.next_charge) ||
          a.name.localeCompare(b.name),
      );

  function summary(onlyCurrency, windowDays = remindDays) {
    const rows = items().filter(
      (item) => !onlyCurrency || item.currency === onlyCurrency,
    );
    const totals = new Map();
    for (const item of rows) {
      const annualCents =
        item.amount_cents * (item.interval === "monthly" ? 12 : 1);
      totals.set(item.currency, (totals.get(item.currency) ?? 0) + annualCents);
    }
    const today = Date.parse(new Date().toISOString().slice(0, 10));
    return {
      count: rows.length,
      totals: [...totals]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([currency, cents]) => ({
          currency,
          monthly: Math.round(cents / 12) / 100,
          annual: cents / 100,
        })),
      upcoming: rows
        .filter(({ next_charge }) => {
          const due = Date.parse(next_charge);
          return due >= today && due <= today + windowDays * day;
        })
        .map(({ amount_cents, ...item }) => ({
          ...item,
          amount: amount_cents / 100,
        })),
    };
  }

  ctx.provideService("subscriptions.store", { items, summary });
  ctx.registerSummary?.({ id: "renewals", order: 30, collect({ locale }) {
    const en = locale === "en", { count, totals, upcoming } = summary(undefined, 14);
    const money = new Intl.NumberFormat(en ? "en" : "zh-CN", { maximumFractionDigits: 2 });
    return {
      title: en ? "Subscriptions" : "账单与订阅", route: "/p/subscriptions",
      status: upcoming.length ? "warn" : "ok", updatedAt: new Date().toISOString(),
      metrics: [{ label: en ? "Active" : "活跃订阅", value: String(count) },
        { label: en ? "Monthly by currency" : "月均支出（原币种）",
          value: totals.map(({ currency, monthly }) => currency + " " + money.format(monthly)).join(" · ") || "—" },
        { label: en ? "Renewing in 14 days" : "14 天内续费", value: String(upcoming.length) }],
      items: upcoming.slice(0, 5).map(item => ({ label: item.name, detail: item.next_charge })),
    };
  } });
  ctx.registerRoute({
    method: "GET",
    path: "/items",
    handler: () => ({
      body: {
        default_currency: defaultCurrency,
        items: items().map(({ amount_cents, ...item }) => ({
          ...item,
          amount: amount_cents / 100,
        })),
        summary: summary(),
      },
    }),
  });
  ctx.registerRoute({
    method: "POST",
    path: "/items",
    handler: async ({ body }) => {
      if (!body || typeof body !== "object" || Array.isArray(body))
        return error(422, "请输入订阅详情");
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const amount = body.amount;
      const unit = body.currency ?? defaultCurrency;
      const { interval, next_charge } = body;
      const amountCents =
        typeof amount === "number" ? Math.round(amount * 100) : NaN;
      if (
        !name ||
        name.length > 80 ||
        !Number.isSafeInteger(amountCents) ||
        amountCents < 0 ||
        amountCents > 100000000 ||
        Math.abs(amount * 100 - amountCents) > 0.00001 ||
        typeof unit !== "string" ||
        !currency.test(unit) ||
        !["monthly", "yearly"].includes(interval) ||
        !dateIsValid(next_charge)
      )
        return error(422, "请检查名称、金额、币种、周期与扣费日");
      const item = {
        id: randomUUID(),
        name,
        amount_cents: amountCents,
        currency: unit,
        interval,
        next_charge,
      };
      ctx.kv.set(prefix + item.id, item);
      await ctx.events.emit("subscriptions.item_changed", {
        id: item.id,
        operation: "create",
      });
      return { status: 201, body: { id: item.id } };
    },
  });
  ctx.registerRoute({
    method: "DELETE",
    path: "/items/:id",
    handler: async ({ params }) => {
      if (!ctx.kv.delete(prefix + params.id)) return error(404, "订阅未找到");
      await ctx.events.emit("subscriptions.item_changed", {
        id: params.id,
        operation: "delete",
      });
      return { body: { removed: true } };
    },
  });
  ctx.registerAction({
    id: "summary",
    name: "订阅支出汇总",
    description: "按币种汇总月均和年度支出，并列出即将扣费的订阅。",
    risk: "read",
    supports_dry_run: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        currency: { type: "string", pattern: "^[A-Z]{3}$", title: "币种" },
      },
    },
    handler: ({ input }, { signal, log }) => {
      signal.throwIfAborted();
      const data = summary(input.currency);
      log(`汇总了 ${data.count} 笔订阅。`);
      return { ok: true, summary: "订阅支出已汇总", data };
    },
  });
}
