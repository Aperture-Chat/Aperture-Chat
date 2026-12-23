import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { visibleAgentProfiles } from "../lib/modelAccess";
import type { Automation, BootstrapData } from "../lib/types";
import { AgentWorkspaceConsole } from "./AgentWorkspaceConsole";
import { AutomationsConsole } from "./AutomationsConsole";

const template = visibleAgentProfiles(sampleData)[0]!;

function automation(id: string, name: string): Automation {
  return {
    id, name, tenant_id: "tenant-example", surface: "chat", trigger_type: "daily", time_of_day: "09:00",
    prompt: "Summarize.", steps: [{ model_id: template.id, instruction: "" }], enabled: true,
  };
}

const data: BootstrapData = {
  ...sampleData,
  models: [
    ...sampleData.models.filter((model) => model.id !== template.id),
    { ...template, id: "first", name: "First" },
    { ...template, id: "second", name: "Second" },
  ],
  automations: [automation("first", "First"), automation("second", "Second")],
};

const consoles = [
  {
    kind: "agent",
    search: "Search agents",
    draw: (openId: string | undefined, shown: BootstrapData) => (
      <AgentWorkspaceConsole data={shown} onDataChange={vi.fn()} onUseInChat={vi.fn()} openAgentId={openId} />
    ),
  },
  {
    kind: "automation",
    search: "Search automations",
    draw: (openId: string | undefined, shown: BootstrapData) => (
      <AutomationsConsole data={shown} actorUserId="user-admin" onDataChange={vi.fn()} openAutomationId={openId} />
    ),
  },
];

const scrolled: string[] = [];

beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolled.push(this.getAttribute("aria-label") ?? "");
  };
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

const card = (name: string) => screen.getByRole("article", { name });

describe.each(consoles)("a link to one $kind", ({ kind, search, draw }) => {
  const notAvailable = new RegExp(`That ${kind} is not available`);

  test("brings its card into view with focus and a highlight that goes away", () => {
    vi.useFakeTimers();
    render(draw("second", data));

    expect(scrolled).toEqual(["Second"]);
    expect(card("Second")).toHaveFocus();
    expect(card("Second")).toHaveClass("is-opened");
    expect(card("First")).not.toHaveClass("is-opened");
    act(() => vi.advanceTimersByTime(5000));
    expect(card("Second")).not.toHaveClass("is-opened");
    expect(card("Second")).toHaveFocus();
  });

  test("clears the search that hides its card when the link changes", () => {
    const view = render(draw(undefined, data));
    expect(scrolled).toEqual([]);
    fireEvent.change(screen.getByLabelText(search), { target: { value: "First" } });
    expect(screen.queryByRole("article", { name: "Second" })).not.toBeInTheDocument();

    view.rerender(draw("second", data));
    expect(screen.getByLabelText(search)).toHaveValue("");
    expect(card("Second")).toHaveFocus();

    view.rerender(draw("first", data));
    expect(card("First")).toHaveFocus();
    expect(card("Second")).not.toHaveClass("is-opened");
    expect(scrolled).toEqual(["Second", "First"]);
  });

  test("opens once: a later search or refresh is left alone", () => {
    const view = render(draw("second", data));
    fireEvent.change(screen.getByLabelText(search), { target: { value: "First" } });
    view.rerender(draw("second", { ...data }));

    expect(screen.getByLabelText(search)).toHaveValue("First");
    expect(scrolled).toEqual(["Second"]);
  });

  test("says plainly when it is gone or not theirs", () => {
    const view = render(draw("missing", data));
    expect(screen.getByText(notAvailable)).toBeInTheDocument();
    expect(scrolled).toEqual([]);

    view.rerender(draw("first", data));
    expect(screen.queryByText(notAvailable)).not.toBeInTheDocument();
    expect(card("First")).toHaveFocus();
  });

  test("does not call it unavailable when the person deletes it themselves", () => {
    const view = render(draw("second", data));
    const without = {
      ...data,
      models: data.models.filter((model) => model.id !== "second"),
      automations: data.automations?.filter((item) => item.id !== "second"),
    };
    view.rerender(draw("second", without));
    expect(screen.queryByRole("article", { name: "Second" })).not.toBeInTheDocument();
    expect(screen.queryByText(notAvailable)).not.toBeInTheDocument();
  });

  test("shows the card even when an editor was open", () => {
    const view = render(draw(undefined, data));
    fireEvent.click(screen.getAllByRole("button", { name: /^Edit/ })[0]);
    expect(screen.queryByRole("article", { name: "Second" })).not.toBeInTheDocument();
    view.rerender(draw("second", data));
    expect(card("Second")).toHaveFocus();
  });
});
