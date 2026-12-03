import { expect, test } from "vitest";
import { nextVersionNumber } from "./draftVersionNumbers";

const version = (id: string, label: string) => ({ id, label });

test("the next version is numbered one past the highest number in use", () => {
  expect(nextVersionNumber([])).toBe(1);
  expect(nextVersionNumber([version("version-1", "Version 1"), version("version-2", "Version 2")])).toBe(3);
  // Not the count: a list with a gap or a version brought back from the
  // account never gives a number twice.
  expect(nextVersionNumber([version("version-1", "Version 1"), version("version-4", "Version 4")])).toBe(5);
  expect(nextVersionNumber([version("version-2", "Version 2"), version("server-version-7", "Version 7")])).toBe(8);
});

test("ids and labels that carry no number count for nothing", () => {
  expect(nextVersionNumber([version("draft", "Imported"), version("version-x", "Version two")])).toBe(1);
});
