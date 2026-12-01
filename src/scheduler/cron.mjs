import { CronExpressionParser } from "cron-parser";

export class ScheduleError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.status = status;
  }
}

export function occurrences(expression, timezone, at, count = 1) {
  if (typeof expression !== "string" || expression.length > 120 ||
      expression.trim().split(/\s+/).length !== 5 || !/^[0-9*/ ,\s-]+$/.test(expression) ||
      typeof timezone !== "string" || !/^[A-Za-z][A-Za-z0-9_+/-]{0,79}$/.test(timezone)) {
    throw new ScheduleError("invalid_schedule");
  }
  try {
    const tz = new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
    const interval = CronExpressionParser.parse(expression.trim(), { currentDate: new Date(at), tz });
    return Array.from({ length: count }, () => interval.next().getTime());
  } catch {
    throw new ScheduleError("invalid_schedule");
  }
}
