/** A table laid out on its grid, so a cell merged across or down keeps its
 * place in every row it covers. */
export type GridSlot = {
  /** Null where a row is shorter than the table. */
  cell: HTMLTableCellElement | null;
  colSpan: number;
  /** Rows the cell covers, from the row it starts in. */
  rowSpan: number;
  /** The cell started in a row above and carries on here. */
  continued: boolean;
};

export function tableGrid(table: HTMLTableElement): { columns: number; rows: GridSlot[][] } {
  const source = Array.from(table.rows);
  const taken: (GridSlot | undefined)[][] = source.map(() => []);
  source.forEach((row, top) => {
    let column = 0;
    Array.from(row.cells).forEach((cell) => {
      while (taken[top][column]) column += 1;
      const colSpan = Math.max(1, cell.colSpan || 1);
      // rowspan="0" means the rest of the table; a span never passes its end.
      const rowSpan = Math.min(cell.rowSpan || source.length, source.length - top);
      for (let down = 0; down < rowSpan; down += 1) {
        const slot: GridSlot = { cell, colSpan, rowSpan, continued: down > 0 };
        for (let across = 0; across < colSpan; across += 1) taken[top + down][column + across] = slot;
      }
      column += colSpan;
    });
  });
  const columns = Math.max(0, ...taken.map((row) => row.length));
  const rows = taken.map((row) =>
    Array.from({ length: columns }, (_, column) => row[column] ?? { cell: null, colSpan: 1, rowSpan: 1, continued: false })
      // One slot object covers every column of its span: keep the first.
      .filter((slot, column, slots) => slot !== slots[column - 1]),
  );
  return { columns, rows };
}
