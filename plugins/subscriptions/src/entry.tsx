import { useState } from "react";
import { CalendarClock, Trash2, Plus, Receipt } from "lucide-react";
import { Badge, Button, Card, EmptyState, Skeleton, mountPlugin, type SDK, useSDK } from "@loom/plugin-ui";
import {
  Workbench,
  useText,
  useActions,
  Failure,
  Choice,
  Field,
  values,
  useRead,
} from "../../../packages/plugin-ui/workbench";
type Bill = {
  name: string;
  id: string;
  amount: number;
  currency: string;
  interval: string;
  next_charge: string;
};
type Bills = {
  items: Bill[];
  default_currency: string;
  summary: {
    count: number;
    totals: { currency: string; monthly: number; annual: number }[];
    upcoming: { id: string }[];
  };
};
function Page() {
  const sdk = useSDK(),
    t = useText(),
    a = useActions(t),
    q = useRead<Bills>("items"),
    [interval, set] = useState("monthly");
  const fmt = (n: number) =>
    Number(n).toLocaleString(sdk.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const data = q.data;
  if (!data) return q.error ? <Failure error={q.error} retry={q.refetch} /> : <Skeleton />;
  const s = data.summary;
  const periods: [string, string][] = [
    ["monthly", t("每月", "Monthly")],
    ["yearly", t("每年", "Yearly")],
  ];
  return (
    <section className="lm-page stack">
      {!sdk.embedded && <h1 className="lm-title">{t("订阅账单", "Subscriptions")}</h1>}
      <Card className="form-grid">
        <div>
          <h2>
            <CalendarClock />
            {t("支出概览", "Spending")}
          </h2>
          {s.count} {t("笔订阅", "subscriptions")} · {s.upcoming.length}{" "}
          {t("笔即将扣费", "upcoming renewals")}
        </div>
        {(["monthly", "annual"] as const).map((key, i) => (
          <div key={key} className="metric">
            <span className="lm-help">{periods[i][1]}</span>
            {s.totals.map((row) => (
              <strong key={row.currency}>
                {row.currency} {fmt(row[key])}
              </strong>
            ))}
          </div>
        ))}
      </Card>
      <Card>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget,
              v = values(form);
            void a.write(
              "items",
              "POST",
              { ...v, amount: Number(v.amount), currency: v.currency.toUpperCase() },
              t("已添加订阅", "Subscription added"),
              () => {
                form.reset();
                set("monthly");
              },
            );
          }}
        >
          <Field name="name" label={t("名称", "Name")} required maxLength={80} />
          <Field
            name="amount"
            label={t("金额", "Amount")}
            type="number"
            required
            min={0}
            max={1000000}
            step="0.01"
          />
          <Field
            name="currency"
            label={t("币种", "Currency")}
            required
            minLength={3}
            maxLength={3}
            defaultValue={data.default_currency}
          />
          <div className="lm-field">
            {t("周期", "Cycle")}
            <Choice
              label={t("周期", "Cycle")}
              name="interval"
              options={periods}
              value={interval}
              change={set}
            />
          </div>
          <Field label={t("下次扣费日", "Next charge")} name="next_charge" type="date" required />
          <Button busy={a.busy} variant="primary" type="submit">
            <Plus />
            {t("添加订阅", "Add subscription")}
          </Button>
        </form>
      </Card>
      <Failure error={q.error} />
      {!data.items.length && <EmptyState icon={Receipt} title={t("暂无订阅", "No subscriptions")} />}
      {periods.map(([key, title]) => {
        const rows = data.items
          .filter((r) => r.interval === key)
          .sort((a, b) => a.next_charge.localeCompare(b.next_charge));
        return (
          rows.length > 0 && (
            <Card key={key}>
              <h2>{title}</h2>
              {rows.map((r) => {
                const days =
                  (Date.parse(r.next_charge) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000;
                return (
                  <div key={r.id} className="lm-row bill">
                    <div className="lm-row-main">
                      <strong>{r.name}</strong>
                      {r.currency} {fmt(r.amount)}
                    </div>
                    <time>{r.next_charge}</time>
                    {days >= 0 && (
                      <Badge tone={s.upcoming.some((x) => x.id === r.id) ? "warn" : "neutral"}>
                        {days === 0 ? t("今天", "Today") : t(days + " 天后", "In " + days + " days")}
                      </Badge>
                    )}
                    <Button
                      aria-label={t("删除", "Delete") + " " + r.name}
                      disabled={a.busy}
                      onClick={() =>
                        a.ask(t("确认删除", "Confirm removal"), r.name, () =>
                          a.write(
                            "items/" + encodeURIComponent(r.id),
                            "DELETE",
                            undefined,
                            t("已删除订阅", "Subscription removed"),
                          ),
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                );
              })}
            </Card>
          )
        );
      })}
      {a.confirmation}
    </section>
  );
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "subscriptions",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
