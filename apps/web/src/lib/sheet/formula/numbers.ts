/** Arithmetic that hides binary rounding the way Excel does. Dollars and
 * cents have no exact binary form, so a balance that is zero on paper can
 * come out as -9.09E-13. Excel compares numbers at 15 digits and turns a sum
 * that is only rounding into 0. */

const DIGITS = 15;

/** Two numbers further apart than this, for their size, differ within 15 digits. */
const SURELY_DIFFERENT = 1.1e-14;

/** How far off a number may be from rounding alone: two roundings of a double. */
function roundingIn(value: number): number {
  return Math.abs(value) * 2 ** -52;
}

/** Negative, zero, or positive as `a` is below, the same as, or above `b` at 15 digits. */
export function compareNumbers(a: number, b: number): number {
  if (a === b || sameDigits(a, b)) return 0;
  return a < b ? -1 : 1;
}

function sameDigits(a: number, b: number): boolean {
  if (Math.abs(a - b) > SURELY_DIFFERENT * Math.max(Math.abs(a), Math.abs(b))) return false;
  return a.toPrecision(DIGITS) === b.toPrecision(DIGITS);
}

/** The number at 15 digits, without the binary noise Excel never shows (2.675
 * is stored as 2.67499...), so numbers that compare as equal are also one. */
export function atFifteenDigits(value: number): number {
  return Number(value.toPrecision(DIGITS));
}

/** The sum of two numbers: 0 when they cancel out at 15 digits, so A-B is 0 exactly when A=B. */
export function addNumbers(a: number, b: number): number {
  const sum = a + b;
  return Number.isFinite(sum) && sameDigits(a, -b) ? 0 : sum;
}

/** The sum of a list, carrying what each step rounds off (Neumaier), and 0 when only rounding is left. */
export function total(numbers: number[]): number {
  let sum = 0;
  let carried = 0;
  let rounding = 0;
  for (const item of numbers) {
    const next = sum + item;
    carried += Math.abs(sum) >= Math.abs(item) ? sum - next + item : item - next + sum;
    sum = next;
    rounding += roundingIn(item);
  }
  if (!Number.isFinite(sum)) return sum;
  const exact = sum + carried;
  return Math.abs(exact) <= rounding ? 0 : exact;
}
