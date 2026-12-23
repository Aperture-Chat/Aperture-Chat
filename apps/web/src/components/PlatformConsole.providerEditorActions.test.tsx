import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData } from "../lib/types";
import { PlatformConsole } from "./PlatformConsole";

vi.mock("@remotion/player", async () => {
  const React = await import("react");
  return { Player: () => React.createElement("div", { "data-testid": "remotion-player" }) };
});

function openFirstProviderEditor() {
  function Harness() {
    const [current, setCurrent] = useState<BootstrapData>(() => structuredClone(sampleData) as BootstrapData);
    return <PlatformConsole data={current} onDataChange={setCurrent} />;
  }
  render(<Harness />);
  const tab = screen.getByRole("tab", { name: "Providers" });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);

  const card = screen.getAllByRole("button", { name: "Edit Connection" })[0].closest(".provider-card") as HTMLElement;
  fireEvent.click(within(card).getByRole("button", { name: "Edit Connection" }));
  return card;
}

/** Read CSS declarations for an exact selector in src/styles.css. */
function declarationsForSelector(selector: string): Map<string, string> {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const entries = new Map<string, string>();
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const normalized = match[1].replace(/\s+/g, " ").trim();
    if (normalized !== selector) continue;
    for (const part of match[2].split(";")) {
      const colon = part.indexOf(":");
      if (colon === -1) continue;
      const prop = part.slice(0, colon).trim();
      const val = part.slice(colon + 1).trim();
      if (prop && val) entries.set(prop, val);
    }
  }
  return entries;
}

test("provider connection editor actions span the form width and wrap inside its border", () => {
  const card = openFirstProviderEditor();
  const save = within(card).getByRole("button", { name: "Save Connection" });
  const cancel = within(card).getByRole("button", { name: "Cancel" });
  const actions = save.parentElement as HTMLElement;

  expect(cancel.parentElement).toBe(actions);
  expect(actions).toHaveClass("provider-editor-actions");
  expect(actions.closest(".provider-connection-editor")).not.toBeNull();
  expect(Array.from(actions.children)).toEqual([save, cancel]);

  const editor = declarationsForSelector(".provider-card > .provider-connection-editor");
  expect(editor.get("container-type")).toBe("inline-size");
  expect(editor.get("min-width")).toBe("0");

  const actionRow = declarationsForSelector(".provider-editor-actions");
  expect(actionRow.get("grid-column")).toBe("1 / -1");
  expect(actionRow.get("display")).toBe("flex");
  expect(actionRow.get("flex-wrap")).toBe("wrap");
  expect(Number.parseFloat(actionRow.get("gap") ?? "0")).toBeGreaterThan(0);

  const buttons = declarationsForSelector(".provider-editor-actions .primary-button, .provider-editor-actions .secondary-button");
  expect(buttons.get("max-width")).toBe("100%");
});
