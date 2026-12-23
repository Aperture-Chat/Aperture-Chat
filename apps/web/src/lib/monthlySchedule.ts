/**
 * "Every month on this day" as the scheduler's own cron expression, so a monthly
 * choice needs no schedule rule of its own. Only days every month has are
 * offered; the last day (cron `L`) stands in for the 29th, 30th, and 31st, which
 * cron would silently skip in shorter months.
 */
export type MonthlyChoice = {
  /** "1" to "28", or "L" for the last day of the month. */
  day: string;
  /** HH:MM, 24-hour. */
  time: string;
};

export const MONTH_DAYS: Array<{ value: string; label: string }> = [
  ...Array.from({ length: 28 }, (_, index) => ({ value: String(index + 1), label: ordinal(index + 1) })),
  { value: "L", label: "Last day of the month" },
];

function ordinal(day: number): string {
  const suffix = Math.floor(day / 10) === 1 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  return `${day}${suffix}`;
}

export function monthlyCron({ day, time }: MonthlyChoice): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${minute} ${hour} ${day} * *`;
}

/** The choice an expression stands for, or null when the picker cannot show it. */
export function parseMonthlyCron(expression: string): MonthlyChoice | null {
  const match = /^(\d{1,2}) (\d{1,2}) (\d{1,2}|l) \* \*$/i.exec(expression.trim().replace(/\s+/g, " "));
  if (!match) return null;
  const [minute, hour] = [Number(match[1]), Number(match[2])];
  const day = /^l$/i.test(match[3]) ? "L" : String(Number(match[3]));
  if (minute > 59 || hour > 23 || !MONTH_DAYS.some((choice) => choice.value === day)) return null;
  return { day, time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
}
