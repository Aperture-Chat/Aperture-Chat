import { expect, test } from "vitest";
import { describeLastActive } from "./lastActive";

const now = new Date(2026, 11, 21, 15, 0, 0);
const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

test("someone here within the last few minutes is active now, and nobody else is", () => {
  expect(describeLastActive(at(2026, 11, 21, 14, 58), now)).toBe("Active now");
  expect(describeLastActive(at(2026, 11, 21, 14, 50), now)).toBe("Today, 2:50 PM");
  // The word the server used to store at sign-in and never change.
  expect(describeLastActive("Now", now)).toBe("Not recorded");
});

test("earlier times read as a day and a time", () => {
  expect(describeLastActive(at(2026, 11, 20, 23, 5), now)).toBe("Yesterday, 11:05 PM");
  expect(describeLastActive(at(2026, 11, 3, 9, 30), now)).toBe("Dec 3, 9:30 AM");
  expect(describeLastActive(at(2025, 11, 3, 9, 30), now)).toBe("Dec 3, 2025");
});

test("a computer clock that runs a little slow does not hide that someone is here", () => {
  expect(describeLastActive(at(2026, 11, 21, 15, 2), now)).toBe("Active now");
});

test.each(["Never", "Pending", "Provisioned", "Provisioned via SCIM", "Invited now", "", undefined])(
  "an account that has not been used yet says so (%s)",
  (value) => expect(describeLastActive(value, now)).toBe("Not signed in yet"),
);

test("old wording without a time is not passed off as one", () => {
  expect(describeLastActive("2h ago", now)).toBe("Not recorded");
});
