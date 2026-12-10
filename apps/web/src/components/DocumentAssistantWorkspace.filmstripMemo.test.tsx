import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import { resolvedTextRegions } from "../lib/deck/deckGeometry";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// Typing on one slide redraws that slide's thumbnail, not every thumbnail in
// the filmstrip. Each drawing of a slide works out its text regions, so the
// calls for a slide nobody is editing count how often it was redrawn.
vi.mock("../lib/deck/deckGeometry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/deck/deckGeometry")>();
  return { ...actual, resolvedTextRegions: vi.fn(actual.resolvedTextRegions) };
});

const regions = vi.mocked(resolvedTextRegions);

beforeEach(() => {
  regions.mockClear();
});

function drawingsOf(slideId: string) {
  return regions.mock.calls.filter(([slide]) => slide.id === slideId).length;
}

function thumbnailIds() {
  return Array.from(document.querySelectorAll<HTMLElement>(".deck-filmstrip [data-slide-thumb]")).map(
    (thumb) => thumb.dataset.slideThumb!,
  );
}

test("typing on one slide does not redraw the other slides' thumbnails", () => {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Title + bullets" }));
  const [first, second] = thumbnailIds();
  expect(second).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /^Slide 1:/ }));
  const title = document.querySelector<HTMLElement>(".deck-stage .deck-block--title")!;
  regions.mockClear();
  for (const text of ["Q", "Qu", "Qua", "Quarterly"]) {
    title.innerHTML = text;
    fireEvent.input(title);
  }

  // The edited slide's thumbnail follows the typing...
  expect(document.querySelector(`[data-slide-thumb='${first}'] .deck-block--title`)?.textContent).toBe("Quarterly");
  expect(drawingsOf(first)).toBeGreaterThan(0);
  // ...and the slide nobody touched is not drawn again.
  expect(drawingsOf(second)).toBe(0);
});
