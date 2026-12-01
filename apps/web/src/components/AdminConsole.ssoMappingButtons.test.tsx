import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData } from "../lib/types";
import { AdminConsole } from "./AdminConsole";

vi.mock("@remotion/player", async () => {
  const React = await import("react");
  return { Player: () => React.createElement("div", { "data-testid": "remotion-player" }) };
});

function openSsoTab(data = structuredClone(sampleData) as BootstrapData) {
  function Harness() {
    const [current, setCurrent] = useState<BootstrapData>(() => data);
    return <AdminConsole data={current} onDataChange={setCurrent} adminApi={{}} />;
  }
  render(<Harness />);
  const tab = screen.getAllByRole("tab", { name: "SSO" })[0];
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

/** The declarations of the stylesheet rule whose whole selector is one class.
 * The component test environment does not apply the stylesheet, and a raw
 * stylesheet import comes back empty under Vitest, so it is read from disk. */
function ruleForClass(className: string): Record<string, string> {
  const sheet = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const rule = new RegExp(`(?:^|})\\s*\\.${className}\\s*{([^}]*)}`, "m").exec(sheet);
  return Object.fromEntries(
    (rule?.[1] ?? "")
      .split(";")
      .map((declaration) => declaration.split(":").map((part) => part.trim()))
      .filter(([property, value]) => property && value),
  );
}

test("the IdP group mapping buttons sit in one spaced, level row that wraps", () => {
  openSsoTab();
  const card = screen.getByText("Microsoft Entra ID", { selector: "strong" }).closest(".settings-card") as HTMLElement;
  const add = within(card).getByRole("button", { name: /Add mapping/ });
  const save = within(card).getByRole("button", { name: "Save mappings" });

  const row = add.parentElement as HTMLElement;
  expect(save.parentElement).toBe(row);
  expect(row.closest(".sso-mapping-editor")).not.toBeNull();
  // The two buttons, in their order, and nothing else.
  expect(Array.from(row.children)).toEqual([add, save]);

  const layouts = Array.from(row.classList).map(ruleForClass);
  const layout = layouts.find((rule) => rule.display === "flex");
  expect(layout).toMatchObject({ display: "flex", "align-items": "center", "flex-wrap": "wrap" });
  expect(Number.parseFloat(layout?.gap ?? "0")).toBeGreaterThan(0);

  // The buttons themselves are as they were.
  for (const button of [add, save]) expect(button).toHaveClass("secondary-button", "compact");
  expect(add).toHaveAttribute("data-tooltip", "Add a row that maps an IdP group value to a tenant group");
  expect(save).toHaveAttribute("data-tooltip", "Save these group mappings to the SSO configuration");
});

test("someone who cannot manage SSO gets neither mapping button", () => {
  const data = structuredClone(sampleData) as BootstrapData;
  data.platformSettings = { ...data.platformSettings!, tenant_admins_can_manage_sso: false };
  openSsoTab(data);

  expect(screen.queryByRole("button", { name: /Add mapping/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Save mappings/ })).not.toBeInTheDocument();
});
