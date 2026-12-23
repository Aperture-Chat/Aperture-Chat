import { expect, test } from "vitest";
import { tableGrid } from "./tableGrid";

const grid = (rows: string) => {
  const table = document.createElement("table");
  table.innerHTML = `<tbody>${rows}</tbody>`;
  const { columns, rows: slots } = tableGrid(table);
  return { columns, rows: slots.map((row) => row.map((slot) => `${slot.cell?.textContent ?? "-"}${slot.continued ? "^" : ""}${slot.colSpan > 1 ? `x${slot.colSpan}` : ""}`)) };
};

test("a cell merged down holds its column in the rows below", () => {
  expect(grid('<tr><td>a</td><td rowspan="2" colspan="2">b</td></tr><tr><td>c</td></tr><tr><td>d</td><td>e</td><td>f</td></tr>')).toEqual({
    columns: 3,
    rows: [["a", "bx2"], ["c", "b^x2"], ["d", "e", "f"]],
  });
});

test("a short row is filled to the table's width, and a span never runs past the table", () => {
  expect(grid('<tr><td>a</td><td>b</td></tr><tr><td rowspan="9">c</td></tr>')).toEqual({ columns: 2, rows: [["a", "b"], ["c", "-"]] });
});

test("two merged cells side by side stay two", () => {
  expect(grid('<tr><td colspan="2">a</td><td colspan="2">b</td></tr>').rows).toEqual([["ax2", "bx2"]]);
});
