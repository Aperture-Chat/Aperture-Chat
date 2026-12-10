import { renderHook } from "@testing-library/react";
import { expect, test } from "vitest";
import { useOpenedSections } from "./useOpenedSections";

test("starts with the section on screen and remembers each one opened after it", () => {
  const { result, rerender } = renderHook(({ active }) => useOpenedSections(active), {
    initialProps: { active: "users" },
  });
  expect([...result.current]).toEqual(["users"]);
  rerender({ active: "analytics" });
  expect([...result.current]).toEqual(["users", "analytics"]);
  rerender({ active: "users" });
  expect([...result.current]).toEqual(["users", "analytics"]);
});

test("keeps the same set while the section on screen does not change", () => {
  const { result, rerender } = renderHook(({ active }) => useOpenedSections(active), {
    initialProps: { active: "audit" },
  });
  const first = result.current;
  rerender({ active: "audit" });
  expect(result.current).toBe(first);
});
