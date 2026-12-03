import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A chart or diagram on a slide is shown whole (object-fit: contain) wherever
// the slide is drawn, the way the .pptx writer places it; a photo fills its box.

const CHART_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEklEQVR4nGP4z8DAwMDAwMDAAAANAAH/Kd3wAAAAAElFTkSuQmCC";
const PHOTO_JPEG = "data:image/jpeg;base64,SEFSQk9S";

/** Places one web picture in a new picture slide and returns the open blade. */
async function placePicture(dataUrl: string, alt: string) {
  let answer: (response: Response) => void = () => {};
  (globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void }).mockImplementation(
    () => new Promise<Response>((resolve) => { answer = resolve; }),
  );
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Image + caption" }));
  fireEvent.click(screen.getByRole("button", { name: "Add to this slide" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Picture" }));
  const blade = screen.getByRole("dialog", { name: "Slide picture" });
  fireEvent.change(within(blade).getByRole("textbox", { name: "Picture description" }), { target: { value: alt } });
  fireEvent.click(within(blade).getByRole("button", { name: "Find web images" }));
  await act(async () => {
    answer(
      new Response(
        JSON.stringify({
          pictures: [
            {
              data_url: dataUrl,
              alt,
              credit: "Sam Roe · Public domain · Wikimedia Commons",
              license: "Public domain",
              artist: "Sam Roe",
              source_url: "https://commons.wikimedia.org/wiki/File:Example.png",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });
  fireEvent.click(await within(blade).findByRole("button", { name: `Use ${alt}` }));
  return blade;
}

/** How each place that draws the slide shows its picture. */
function shownFits(blade: HTMLElement) {
  const stage = document.querySelector<HTMLElement>(".deck-stage")!;
  const thumbs = Array.from(document.querySelectorAll<HTMLImageElement>(".deck-slide-canvas.is-static .deck-media-image"));
  return {
    stage: stage.querySelector<HTMLImageElement>(".deck-media-image")!.style.objectFit,
    thumbnails: [...new Set(thumbs.map((image) => image.style.objectFit))],
    blade: blade.querySelector<HTMLImageElement>(".deck-picture-drop img")!.style.objectFit,
  };
}

test("a chart is shown whole on the slide, in its thumbnail, and in the picture blade", async () => {
  const blade = await placePicture(CHART_PNG, "Revenue chart");
  expect(shownFits(blade)).toEqual({ stage: "contain", thumbnails: ["contain"], blade: "contain" });
});

test("a photo still fills its box everywhere the slide is drawn", async () => {
  const blade = await placePicture(PHOTO_JPEG, "Harbor photo");
  expect(shownFits(blade)).toEqual({ stage: "cover", thumbnails: ["cover"], blade: "cover" });
});
