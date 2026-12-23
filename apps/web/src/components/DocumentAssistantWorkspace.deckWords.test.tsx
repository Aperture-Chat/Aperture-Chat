import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// Whatever a person types on a slide stays on the slide or is said to be
// kept somewhere else; nothing is cut, joined, or dropped without a word.

beforeEach(() => {
  window.localStorage.clear();
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
});

function openDeck() {
  const view = render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  return view;
}

const box = (name: string) => screen.getByRole("textbox", { name });

function applyLayout(name: string) {
  fireEvent.click(within(screen.getByLabelText("Browse slide layouts")).getByRole("button", { name: `Apply ${name} layout` }));
}

/** Types into a slide box the way the browser leaves it, and leaves the box. */
function type(name: string, html: string) {
  const target = box(name);
  fireEvent.focus(target);
  target.innerHTML = html;
  fireEvent.input(target);
  fireEvent.blur(target);
}

const bullets = (count: number, from = 1) => `<ul>${Array.from({ length: count }, (_, n) => `<li>Point ${n + from}</li>`).join("")}</ul>`;
const items = (name: string) => [...box(name).querySelectorAll("li")].map((item) => item.textContent);

test("every bullet typed on a slide stays, past the eighth", async () => {
  openDeck();
  applyLayout("Title + bullets");
  type("Title + bullets slide bullets", bullets(12));

  await waitFor(() => expect(items("Title + bullets slide bullets")).toHaveLength(12));
  expect(items("Title + bullets slide bullets").at(-1)).toBe("Point 12");
});

test("Enter in a slide title keeps two lines, here and wherever the slide is drawn", async () => {
  openDeck();
  type("Title slide title", "Hartwell acquisition<div>Closing checklist</div>");
  const [first] = document.querySelectorAll(".deck-thumb");
  await waitFor(() => expect(first.innerHTML).toContain("Hartwell acquisition<br>Closing checklist"));

  // Another slide, then back: the box is drawn from what was kept.
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Closing" }));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Title slide title" })).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Slide 1: Title" }));
  await waitFor(() => expect(box("Title slide title").innerHTML).toBe("Hartwell acquisition<br>Closing checklist"));
});

test("a slide with more than fits says so, and the rest goes on to a new slide", async () => {
  openDeck();
  applyLayout("Title + bullets");
  type("Title + bullets slide title", "Agenda");
  type("Title + bullets slide bullets", bullets(40));

  expect(await screen.findByText(/holds more words than people can read on it/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Continue on a new slide" }));

  const moved = items("Title + bullets slide bullets");
  expect(moved.at(-1)).toBe("Point 40");
  const first = Number(moved[0]!.replace("Point ", ""));
  expect(moved).toHaveLength(40 - first + 1);
  expect(first).toBeGreaterThan(1);
  expect(box("Title + bullets slide title").textContent).toContain("Agenda");
});

test("a layout with no place for some items keeps them, says so, and gives them back", async () => {
  openDeck();
  applyLayout("Two columns");
  type("Two columns slide left", bullets(3));
  type("Two columns slide right", bullets(2, 4));

  applyLayout("Statement");
  expect(screen.getByText(/from this slide are kept, but the Statement layout has no place for them/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Go back to Two columns" }));
  expect([...items("Two columns slide left"), ...items("Two columns slide right")]).toEqual(["Point 1", "Point 2", "Point 3", "Point 4", "Point 5"]);
  expect(screen.queryByText(/has no place for them/)).toBeNull();
});

test("the items a layout has no place for can be deleted, and undo brings them back", async () => {
  openDeck();
  applyLayout("Two columns");
  type("Two columns slide left", bullets(3));
  applyLayout("Statement");

  fireEvent.click(screen.getByRole("button", { name: /^Delete (them|it)$/ }));
  expect(screen.queryByText(/has no place for/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo deck edit" }));
  expect(screen.getByText(/has no place for/)).toBeVisible();
});
