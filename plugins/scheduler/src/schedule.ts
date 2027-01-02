// Only describe common expressions exactly. Preserve all other schedules verbatim.
export function describeSchedule(cron: string, locale: string) {
  const parts = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7])$/.exec(cron.trim());
  if (!parts) return cron;
  const en = locale === "en";
  const day = parts[3];
  const week = en
    ? ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const days =
    day === "*"
      ? en
        ? "Daily"
        : "每天"
      : day === "1-5"
        ? en
          ? "Weekdays"
          : "工作日"
        : week[Number(day) % 7];
  return days + " " + parts[2].padStart(2, "0") + ":" + parts[1].padStart(2, "0");
}

export function canAutoRefresh({
  dialogOpen,
  hidden,
  pending,
  editingField,
}: Partial<Record<"dialogOpen" | "hidden" | "pending" | "editingField", boolean>>) {
  return !dialogOpen && !hidden && !pending && !editingField;
}
