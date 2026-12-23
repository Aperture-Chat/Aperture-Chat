import { expect, test } from "vitest";
import { MONTH_DAYS, monthlyCron, parseMonthlyCron } from "./monthlySchedule";

test("a monthly choice becomes the scheduler's own expression and back", () => {
  for (const { value } of MONTH_DAYS) {
    const cron = monthlyCron({ day: value, time: "08:05" });
    expect(parseMonthlyCron(cron)).toEqual({ day: value, time: "08:05" });
  }
  expect(monthlyCron({ day: "3", time: "08:00" })).toBe("0 8 3 * *");
  expect(monthlyCron({ day: "L", time: "17:30" })).toBe("30 17 L * *");
});

test("only days every month has are offered, and the last day covers the rest", () => {
  expect(MONTH_DAYS.map((day) => day.value)).toEqual([...Array.from({ length: 28 }, (_, index) => String(index + 1)), "L"]);
  expect(MONTH_DAYS.map((day) => day.label).slice(0, 4)).toEqual(["1st", "2nd", "3rd", "4th"]);
  expect(MONTH_DAYS.find((day) => day.value === "11")?.label).toBe("11th");
  expect(MONTH_DAYS.find((day) => day.value === "22")?.label).toBe("22nd");
  expect(MONTH_DAYS.at(-1)?.label).toBe("Last day of the month");
});

test("schedules a month picker cannot show stay custom", () => {
  for (const cron of ["0 8 31 * *", "0 8 0 * *", "0 8 1 1 *", "0 8 1 * 1", "0 8 * * *", "0 25 1 * *", "61 8 1 * *", "*/5 8 1 * *", "nope"]) {
    expect(parseMonthlyCron(cron)).toBeNull();
  }
});
