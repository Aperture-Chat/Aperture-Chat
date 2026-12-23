import { describe, expect, it } from "vitest";
import { calc } from "./testWorkbook";

const convert = (value: number, from: string, to: string) => calc(`=CONVERT(${value},"${from}","${to}")`);

describe("CONVERT", () => {
  it("gives Microsoft's documented results", () => {
    expect(convert(1, "lbm", "kg")).toBe(0.45359237);
    expect(convert(68, "F", "C")).toBe(20);
    expect(convert(2.5, "ft", "sec")).toBe("#N/A");
    expect(calc('=CONVERT(CONVERT(100,"ft","m"),"ft","m")')).toBeCloseTo(9.290304, 12);
  });

  it.each([
    [1, "mi", "km", 1.609344], [6, "ft", "in", 72], [1, "uk_acre", "ha", 0.40468564224], [5000, "ft2", "m2", 464.5152],
    [1, "gal", "l", 3.785411784], [1, "day", "hr", 24], [90, "mn", "hr", 1.5], [1, "yr", "day", 365.25], [1, "stone", "lbm", 14],
    [100, "km/h", "mph", 62.1371192237334], [1, "kibyte", "byte", 1024], [1, "Mbyte", "bit", 8e6], [2, "km2", "m2", 2e6], [3, "cm3", "ml", 3],
    [1, "atm", "Pa", 101325], [1, "HP", "W", 745.69987158227], [1, "BTU", "J", 1055.05585262], [1, "dam", "m", 10],
  ] as const)("%d %s is %s in %s", (value, from, to, result) => {
    expect(convert(value, from, to)).toBeCloseTo(result, 9);
  });

  it("converts temperatures by their scales", () => {
    expect(["C", "F", "K", "Rank", "Reau"].map((unit) => convert(100, "cel", unit))).toEqual([100, 212, 373.15, 671.67, 80]);
    expect(convert(32, "F", "K")).toBe(273.15);
    expect(convert(1, "kK", "K")).toBe(1000);
    expect(convert(-40, "C", "F")).toBe(-40);
  });

  it("tells units apart by case and refuses what it does not know", () => {
    expect([convert(1, "M", "km"), convert(1, "FT", "m"), convert(1, "kft", "m"), convert(1, "kibit", "m"), convert(1, "kim", "m"), convert(1, "", "m")]).toEqual(Array(6).fill("#N/A"));
    expect(calc('=CONVERT("five","m","ft")')).toBe("#VALUE!");
    expect(calc('=CONVERT(A1:A2,"in","ft")', { A1: 12, A2: 24 })).toEqual([[1], [2]]);
  });
});
