/** TREND: the least-squares line, or plane, through known points. */

import { total } from "../numbers";
import { ERR, type Matrix, type SheetError, type Value, asMatrix, isError, toBoolean, toScalar } from "../values";
import { finite } from "./helpers";

type Table = number[][];

function numbersOnly(value: Value): Table | SheetError {
  const rows = asMatrix(value);
  const problem = rows.flat().find((item) => typeof item !== "number");
  if (problem === undefined) return rows as Table;
  return isError(problem) ? problem : ERR.value;
}

function transpose(rows: Table): Table {
  return rows[0].map((_, col) => rows.map((row) => row[col]));
}

const dot = (a: number[], b: number[]) => total(a.map((item, index) => item * b[index]));
const mean = (numbers: number[]) => total(numbers) / numbers.length;

/** A variable that adds less than this share of itself says nothing the earlier ones did not. */
const NEW_INFORMATION = 1e-14;

/** The weight of each variable in the best fit, by Gram-Schmidt. A variable that repeats earlier ones weighs 0, as in Excel. */
function weights(variables: Table, y: number[]): number[] {
  const basis: { of: number; values: number[]; made: number[] }[] = [];
  for (const [of, variable] of variables.entries()) {
    let values = variable;
    const made = variables.map((_, index) => (index === of ? 1 : 0));
    for (const earlier of basis) {
      const share = dot(values, earlier.values) / dot(earlier.values, earlier.values);
      values = values.map((item, index) => item - share * earlier.values[index]);
      for (const [index, part] of earlier.made.entries()) made[index] -= share * part;
    }
    if (dot(values, values) > NEW_INFORMATION * dot(variable, variable)) basis.push({ of, values, made });
  }
  const shares = basis.map(({ values }) => dot(values, y) / dot(values, values));
  return variables.map((_, index) => total(basis.map(({ made }, at) => shares[at] * made[index])));
}

/** A function that predicts y for one value of each variable. `through` is FALSE for a line through zero. */
function fitted(variables: Table, y: number[], withConstant: boolean): (point: number[]) => number {
  const centers = variables.map((variable) => (withConstant ? mean(variable) : 0));
  const center = withConstant ? mean(y) : 0;
  const slopes = weights(variables.map((variable, index) => variable.map((item) => item - centers[index])), y.map((item) => item - center));
  return (point) => center + total(slopes.map((slope, index) => slope * (point[index] - centers[index])));
}

/** 1, 2, 3, ... in the shape of the known y values, which TREND uses when no x values are given. */
function countingLike(rows: Table): Table {
  return rows.map((row, r) => row.map((_, c) => r * row.length + c + 1));
}

const isGiven = (value: Value | undefined): value is Value => value !== undefined && value !== null;

export function trend(args: Value[]): Value {
  const y = numbersOnly(args[0]);
  if (isError(y)) return y;
  const x = isGiven(args[1]) ? numbersOnly(args[1]) : countingLike(y);
  if (isError(x)) return x;
  const wanted = isGiven(args[2]) ? numbersOnly(args[2]) : x;
  if (isError(wanted)) return wanted;
  const withConstant = args[3] === undefined || toBoolean(toScalar(args[3]));
  if (isError(withConstant)) return withConstant;
  const shape = pointsOf(y, x, wanted);
  if (isError(shape)) return shape;
  const predict = fitted(shape.variables, y.flat(), withConstant);
  return shape.arrange((point) => finite(predict(point)));
}

type Points = {
  /** The known x values, one list for each variable. */
  variables: Table;
  /** Lays out a prediction for each wanted point. */
  arrange: (predict: (point: number[]) => number | SheetError) => Matrix;
};

/** x of the same shape as y is one variable. Otherwise y is one column (or one
 * row), and each column (or row) of x is a variable of its own. */
function pointsOf(y: Table, x: Table, wanted: Table): Points | SheetError {
  if (y.length === x.length && y[0].length === x[0].length) {
    return { variables: [x.flat()], arrange: (predict) => wanted.map((row) => row.map((item) => predict([item]))) };
  }
  if (y[0].length === 1 && x.length === y.length) {
    return wanted[0].length === x[0].length ? { variables: transpose(x), arrange: (predict) => wanted.map((row) => [predict(row)]) } : ERR.ref;
  }
  if (y.length === 1 && x[0].length === y[0].length) {
    return wanted.length === x.length ? { variables: x, arrange: (predict) => [transpose(wanted).map(predict)] } : ERR.ref;
  }
  return ERR.ref;
}
