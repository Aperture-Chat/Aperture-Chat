import { describe, expect, test } from "vitest";
import {
  createDeckSlide,
  deckSlidePicture,
  withDeckBlockAdded,
  withoutDeckBlock,
  type DeckSlide,
} from "./deckModel";
import {
  deckPictureBlockName,
  withCommonsPhoto,
  withUncreditedPicture,
  withoutStalePictureCredits,
} from "./deckPictureCredits";

const LIGHTHOUSE = {
  credit: "Jane Doe · CC BY-SA 4.0 · Wikimedia Commons",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Lighthouse.jpg",
};
const HARBOR = {
  credit: "Sam Roe · Public domain · Wikimedia Commons",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Harbor.jpg",
};
const JPEG = { src: "data:image/jpeg;base64,AAAA", alt: "A lighthouse" };
const OTHER_JPEG = { src: "data:image/jpeg;base64,BBBB", alt: "A harbor" };
const BOX = { x: 40, y: 40, w: 200, h: 120 };

function pictureSlide(notes = ""): DeckSlide {
  return { ...createDeckSlide("image-caption", "s1"), notes } as DeckSlide;
}

function creditLines(slide: DeckSlide): string[] {
  return slide.notes.split("\n").filter((line) => line.startsWith("Photo credit ("));
}

describe("a photo's credit in the slide's notes", () => {
  test("placing a Commons photo adds one line naming the block, the credit and the Commons page", () => {
    const placed = withCommonsPhoto(pictureSlide(), "image", JPEG, LIGHTHOUSE)!;

    expect(deckSlidePicture(placed)).toEqual(JPEG);
    expect(placed.notes).toBe(
      "Photo credit (Slide picture): Jane Doe · CC BY-SA 4.0 · Wikimedia Commons · https://commons.wikimedia.org/wiki/File:Lighthouse.jpg",
    );
  });

  test("the author's own notes stay as they were, with the credit set apart below them", () => {
    const placed = withCommonsPhoto(pictureSlide("Speak slowly.\n  Pause here.  \n\n"), "image", JPEG, LIGHTHOUSE)!;

    expect(placed.notes).toBe(
      `Speak slowly.\n  Pause here.\n\nPhoto credit (Slide picture): ${LIGHTHOUSE.credit} · ${LIGHTHOUSE.sourceUrl}`,
    );
  });

  test("another photo in the same block replaces its line; it never adds a second", () => {
    const first = withCommonsPhoto(pictureSlide("Speak slowly."), "image", JPEG, LIGHTHOUSE)!;
    const second = withCommonsPhoto(first, "image", OTHER_JPEG, HARBOR)!;
    const again = withCommonsPhoto(second, "image", OTHER_JPEG, HARBOR)!;

    expect(creditLines(second)).toEqual([`Photo credit (Slide picture): ${HARBOR.credit} · ${HARBOR.sourceUrl}`]);
    expect(again.notes).toBe(second.notes);
    expect(second.notes.startsWith("Speak slowly.\n\n")).toBe(true);
    expect(deckSlidePicture(second)).toEqual(OTHER_JPEG);
  });

  test("removing the picture, or replacing it with one that is not from Commons, takes the line away and nothing else", () => {
    const credited = withCommonsPhoto(pictureSlide("Speak slowly.\n\nThen stop."), "image", JPEG, LIGHTHOUSE)!;

    const removed = withUncreditedPicture(credited, "image", { src: "", alt: "" });
    const uploaded = withUncreditedPicture(credited, "image", { src: "data:image/png;base64,UP", alt: "Mine" });

    expect(removed.notes).toBe("Speak slowly.\n\nThen stop.");
    expect(deckSlidePicture(removed)?.src).toBe("");
    expect(uploaded.notes).toBe("Speak slowly.\n\nThen stop.");
    expect(deckSlidePicture(uploaded)?.src).toBe("data:image/png;base64,UP");
  });

  test("a credit the author moved up against their own line goes alone; the line above it stays", () => {
    const line = `Photo credit (Slide picture): ${LIGHTHOUSE.credit} · ${LIGHTHOUSE.sourceUrl}`;
    const moved = pictureSlide(`Speak slowly.\n${line}\nThen stop.`);
    const pictured = { ...moved, image: JPEG } as DeckSlide;

    expect(withUncreditedPicture(pictured, "image", { src: "", alt: "" }).notes).toBe("Speak slowly.\nThen stop.");
  });

  test("removing a picture never adds a line or touches notes that hold no credit", () => {
    const notes = "Speak slowly.  \n\n";
    expect(withUncreditedPicture(pictureSlide(notes), "image", { src: "", alt: "" }).notes).toBe(notes);
  });

  test("a credit that would not fit the notes means the photo is not placed", () => {
    const full = pictureSlide("n".repeat(19_990));
    expect(withCommonsPhoto(full, "image", JPEG, LIGHTHOUSE)).toBeNull();

    const line = `Photo credit (Slide picture): ${LIGHTHOUSE.credit} · ${LIGHTHOUSE.sourceUrl}`;
    const exact = pictureSlide("n".repeat(20_000 - line.length - 2));
    expect(withCommonsPhoto(exact, "image", JPEG, LIGHTHOUSE)!.notes).toHaveLength(20_000);
    expect(withCommonsPhoto(pictureSlide(`${exact.notes}n`), "image", JPEG, LIGHTHOUSE)).toBeNull();
  });

  test("replacing a photo counts the room its old credit gives back", () => {
    const line = `Photo credit (Slide picture): ${LIGHTHOUSE.credit} · ${LIGHTHOUSE.sourceUrl}`;
    const credited = withCommonsPhoto(pictureSlide("n".repeat(20_000 - line.length - 2)), "image", JPEG, LIGHTHOUSE)!;

    expect(withCommonsPhoto(credited, "image", OTHER_JPEG, LIGHTHOUSE)!.notes).toHaveLength(20_000);
  });

  test("two picture blocks on one slide each keep their own line", () => {
    const { slide: withSecond, region } = withDeckBlockAdded(pictureSlide(), "picture", BOX)!;
    const one = withCommonsPhoto(withSecond, "image", JPEG, LIGHTHOUSE)!;
    const two = withCommonsPhoto(one, region, OTHER_JPEG, HARBOR)!;

    expect(creditLines(two)).toEqual([
      `Photo credit (Slide picture): ${LIGHTHOUSE.credit} · ${LIGHTHOUSE.sourceUrl}`,
      `Photo credit (Picture 1): ${HARBOR.credit} · ${HARBOR.sourceUrl}`,
    ]);
    expect(deckSlidePicture(two, region)).toEqual(OTHER_JPEG);

    const withoutFirst = withUncreditedPicture(two, "image", { src: "", alt: "" });
    expect(creditLines(withoutFirst)).toEqual([`Photo credit (Picture 1): ${HARBOR.credit} · ${HARBOR.sourceUrl}`]);
  });

  test("a credit is one line even when Commons hands back odd spacing", () => {
    const placed = withCommonsPhoto(pictureSlide(), "image", JPEG, {
      credit: " Jane\nDoe ·  CC BY 4.0 ",
      sourceUrl: " https://commons.wikimedia.org/wiki/File:X.jpg\n",
    })!;
    expect(placed.notes).toBe(
      "Photo credit (Slide picture): Jane Doe · CC BY 4.0 · https://commons.wikimedia.org/wiki/File:X.jpg",
    );
  });

  test("a slide with no such picture block is not given a photo or a credit", () => {
    const plain = { ...createDeckSlide("title-bullets", "s2"), notes: "Notes." } as DeckSlide;
    expect(withCommonsPhoto(plain, "image", JPEG, LIGHTHOUSE)).toBeNull();
    expect(withUncreditedPicture(plain, "image", JPEG)).toEqual(plain);
  });

  test("blocks are named so each line says which picture it is for", () => {
    expect(deckPictureBlockName("image")).toBe("Slide picture");
    expect(deckPictureBlockName("picture-2")).toBe("Picture 2");
  });
});

describe("credits never outlive their photo", () => {
  test("deleting a picture block drops its credit and keeps the other block's", () => {
    const { slide: withSecond, region } = withDeckBlockAdded(pictureSlide("Speak slowly."), "picture", BOX)!;
    const both = withCommonsPhoto(withCommonsPhoto(withSecond, "image", JPEG, LIGHTHOUSE)!, region, OTHER_JPEG, HARBOR)!;

    const withoutLayoutPicture = withoutStalePictureCredits(withoutDeckBlock(both, "image"));
    expect(creditLines(withoutLayoutPicture)).toEqual([`Photo credit (Picture 1): ${HARBOR.credit} · ${HARBOR.sourceUrl}`]);

    const withoutAdded = withoutStalePictureCredits(withoutDeckBlock(both, region));
    expect(creditLines(withoutAdded)).toEqual([`Photo credit (Slide picture): ${LIGHTHOUSE.credit} · ${LIGHTHOUSE.sourceUrl}`]);
    expect(withoutAdded.notes.startsWith("Speak slowly.\n\n")).toBe(true);
  });

  test("a slide that no longer holds any picture loses every credit line and keeps its notes", () => {
    const credited = withCommonsPhoto(pictureSlide("Speak slowly."), "image", JPEG, LIGHTHOUSE)!;
    const switched = { ...createDeckSlide("title-bullets", "s1"), notes: credited.notes } as DeckSlide;

    expect(withoutStalePictureCredits(switched).notes).toBe("Speak slowly.");
  });

  test("a slide whose photos are all still there comes back as it was", () => {
    const credited = withCommonsPhoto(pictureSlide("Speak slowly."), "image", JPEG, LIGHTHOUSE)!;
    expect(withoutStalePictureCredits(credited)).toBe(credited);
  });

  test("a line the author wrote that only looks like a credit is left alone", () => {
    const own = pictureSlide("Photo credit (Reuters): cite on the last slide.");
    expect(withoutStalePictureCredits(own)).toBe(own);
  });
});
