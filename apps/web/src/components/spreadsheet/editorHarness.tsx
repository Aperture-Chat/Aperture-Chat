/** Test support: the spreadsheet editor on a small workbook, driven the way a
 * person drives it, with a clipboard that remembers what was written to it. */

import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { vi } from "vitest";
import { type Sheet, type Workbook, parseWorkbook } from "../../lib/sheet/sheetModel";
import { type SheetAiAsk, SpreadsheetEditor } from "./SpreadsheetEditor";

export type OpenEditor = {
  latest: Workbook;
  /** The first sheet as it stands now. */
  sheet: () => Sheet;
  /** The cells as typed: { A1: "Fee", B2: "=A2*2" }. */
  typed: (...addresses: string[]) => (string | number | boolean | null)[];
  /** Lands someone else's change, as the live session does. */
  colleague: (change: (workbook: Workbook) => Workbook) => void;
  notices: string[];
};

export function openEditor(sheet: Record<string, unknown>, ask?: SheetAiAsk): OpenEditor {
  const parsed = parseWorkbook({ sheets: [{ id: "s", name: "Fees", ...sheet }] });
  if (!parsed.ok) throw new Error(parsed.error);
  const open: OpenEditor = {
    latest: parsed.workbook,
    sheet: () => open.latest.sheets[0],
    typed: (...addresses) => addresses.map((address) => {
      const cell = open.sheet().cells[address];
      return cell?.f !== undefined ? `=${cell.f}` : cell?.v ?? null;
    }),
    colleague: () => undefined,
    notices: [],
  };
  function Shared() {
    const [state, setState] = useState({ workbook: open.latest, remote: 0 });
    open.colleague = (change) => act(() => setState((current) => {
      open.latest = change(current.workbook);
      return { workbook: open.latest, remote: current.remote + 1 };
    }));
    return (
      <SpreadsheetEditor
        workbook={state.workbook}
        historyKey="test"
        undoResetKey={`live-${state.remote}`}
        title="Fees"
        onChange={(workbook) => {
          open.latest = workbook;
          setState((current) => ({ ...current, workbook }));
        }}
        onStatus={(message) => open.notices.push(message)}
        mobileExpanded={false}
        onToggleMobile={() => undefined}
        ai={{ available: Boolean(ask), reason: "No model", ask: ask ?? (async () => "") }}
      />
    );
  }
  render(<Shared />);
  return open;
}

export const grid = () => screen.getByRole("grid");
export const nameBox = () => screen.getByLabelText(/Name box/) as HTMLInputElement;

export function goTo(reference: string): void {
  fireEvent.focus(nameBox());
  fireEvent.change(nameBox(), { target: { value: reference } });
  fireEvent.keyDown(nameBox(), { key: "Enter" });
  fireEvent.blur(nameBox());
}

export const press = (key: string, modifiers: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(grid(), { key, ...modifiers });

/** Presses keys that write to the clipboard and waits for them to be done; returns the text. */
export async function copyKeys(key: "c" | "x"): Promise<string> {
  let text = "";
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: async (value: string) => { text = value; } } }));
  await act(async () => { press(key, { metaKey: true }); });
  vi.unstubAllGlobals();
  return text;
}

/** Pastes text (and HTML) the way the browser's own paste does. */
export function pasteText(text: string, html = ""): void {
  const event = createEvent.paste(grid());
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => (type === "text/html" ? html : text) } });
  fireEvent(grid(), event);
}
