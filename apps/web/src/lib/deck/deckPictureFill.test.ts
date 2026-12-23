import { describe, expect, test, vi } from "vitest";
import { ChatRequestError } from "../api/http";
import type { LicensedPicture } from "../api/assets";
import { startPictureSearch } from "../pictureSearch";
import { createDeckSlide, defaultDeckTheme, deckSlidePicture, withDeckBlockAdded, type DeckSlide, type SlideDeck } from "./deckModel";
import { deckArtworkPlan, deckPictureFillReply, describedEmptyPictures, fillDescribedPictures } from "./deckPictureFill";

function photo(name: string): LicensedPicture {
  return {
    data_url: `data:image/jpeg;base64,${name}`,
    alt: `${name} on Commons`,
    credit: `${name} Artist · CC BY 4.0 · Wikimedia Commons`,
    license: "CC BY 4.0",
    artist: `${name} Artist`,
    source_url: `https://commons.wikimedia.org/wiki/File:${name}.jpg`,
  };
}

function pictureSlide(id: string, alt: string, extra: Partial<DeckSlide> = {}): DeckSlide {
  return { ...createDeckSlide("image-caption", id), image: { src: "", alt }, ...extra } as DeckSlide;
}

function deckOf(...slides: DeckSlide[]): SlideDeck {
  return { schema: "aperture-deck-v1", title: "Acme v. Initech Settlement", theme: defaultDeckTheme(), slides } as SlideDeck;
}

const everyDeckFits = () => true;

function fill(deck: SlideDeck, find: (description: string) => Promise<LicensedPicture[]>, web: [boolean, boolean] = [true, true]) {
  return fillDescribedPictures(deck, { search: startPictureSearch(...web), find, fits: everyDeckFits });
}

describe("which slide pictures are filled", () => {
  test("only empty picture blocks that describe what they want, in slide order, six at most", () => {
    const slides = Array.from({ length: 8 }, (_, index) => pictureSlide(`s${index}`, `Harbor view ${index}`));
    const deck = deckOf(
      createDeckSlide("title", "cover"),
      pictureSlide("blank", "   "),
      pictureSlide("one-letter", " x "),
      pictureSlide("has-picture", "Already placed", { image: { src: "data:image/png;base64,AA", alt: "Already placed" } } as Partial<DeckSlide>),
      ...slides,
    );

    expect(describedEmptyPictures(deck)).toEqual(
      slides.slice(0, 6).map((slide, index) => ({ slideId: slide.id, region: "image", description: `Harbor view ${index}` })),
    );
  });

  test("a picture block the author added counts too, and a two-letter description is enough", () => {
    const { slide } = withDeckBlockAdded(pictureSlide("s1", "Oz"), "picture", { x: 1, y: 1, w: 9, h: 9 })!;
    const added = { ...slide, added: slide.added!.map((block) => ({ ...block, image: { src: "", alt: "  Harbor\n at dusk " } })) } as DeckSlide;

    expect(describedEmptyPictures(deckOf(added))).toEqual([
      { slideId: "s1", region: "image", description: "Oz" },
      { slideId: "s1", region: "picture-1", description: "Harbor at dusk" },
    ]);
  });
});

describe("filling described slide pictures from Wikimedia Commons", () => {
  test("each description is searched on its own, and each photo lands inline with its credit in the notes", async () => {
    const deck = deckOf(pictureSlide("a", "Boston skyline at dusk"), createDeckSlide("closing", "end"), pictureSlide("b", "Harbor seals"));
    const find = vi.fn(async (description: string) => [photo(description.split(" ")[0])]);

    const { deck: filled, report } = await fill(deck, find);

    expect(find.mock.calls.map(([description]) => description)).toEqual(["Boston skyline at dusk", "Harbor seals"]);
    const [a, , b] = filled.slides;
    expect(deckSlidePicture(a)).toEqual({ src: "data:image/jpeg;base64,Boston", alt: "Boston skyline at dusk" });
    expect(a.notes).toBe(
      "Photo credit (Slide picture): Boston Artist · CC BY 4.0 · Wikimedia Commons · https://commons.wikimedia.org/wiki/File:Boston.jpg",
    );
    expect(deckSlidePicture(b)?.src).toBe("data:image/jpeg;base64,Harbor");
    expect(report).toMatchObject({ wanted: 2, filled: 2, skipped: 0 });
    expect(deckPictureFillReply(report)).toBe(
      "Filled 2 of 2 described slide pictures with freely licensed photos from Wikimedia Commons. Each photo's credit is in its slide's notes.",
    );
    // The deck handed in is not changed.
    expect(deckSlidePicture(deck.slides[0])?.src).toBe("");
  });

  test("the deck's title and the slides' words are never search words", async () => {
    const titled = { ...pictureSlide("a", "Harbor seals"), title: [{ text: "Initech damages" }], caption: [{ text: "Privileged" }] } as DeckSlide;
    const find = vi.fn(async () => [photo("Seal")]);

    await fill(deckOf(titled), find);

    expect(JSON.stringify(find.mock.calls)).toBe('[["Harbor seals"]]');
  });

  test("a photo already used in this fill is not used twice", async () => {
    const deck = deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "Seals on rocks"), pictureSlide("c", "More seals"));
    const find = vi.fn(async (description: string) =>
      description === "More seals" ? [photo("Seal")] : [photo("Seal"), photo("Rocks")],
    );

    const { deck: filled, report } = await fill(deck, find);

    expect(filled.slides.map((slide) => deckSlidePicture(slide)?.src)).toEqual([
      "data:image/jpeg;base64,Seal",
      "data:image/jpeg;base64,Rocks",
      "",
    ]);
    expect(report).toMatchObject({ wanted: 3, filled: 2, skipped: 0 });
    expect(deckPictureFillReply(report)).toMatch(/^Filled 2 of 3 described slide pictures /);
  });

  test("with Web off nothing is searched and the reply says why the placeholders stay empty", async () => {
    const deck = deckOf(pictureSlide("a", "Harbor seals"));
    const find = vi.fn(async () => [photo("Seal")]);

    const { deck: untouched, report } = await fill(deck, find, [false, true]);

    expect(find).not.toHaveBeenCalled();
    expect(untouched).toBe(deck);
    expect(deckPictureFillReply(report)).toBe(
      "Web search is off, so no photos were searched. Turn on Web to search Wikimedia Commons. The 1 described slide picture keeps its empty placeholder.",
    );
  });

  test("with Web unavailable the reply does not tell the person to turn it on", async () => {
    const find = vi.fn(async () => [photo("Seal")]);
    const { report } = await fill(deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "Rocks")), find, [true, false]);

    expect(find).not.toHaveBeenCalled();
    expect(deckPictureFillReply(report)).toBe(
      "Web search isn't enabled for this model in your workspace, so no photos were searched. The 2 described slide pictures keep their empty placeholders.",
    );
  });

  test("a refusal is the server's answer for every picture: the fill stops asking and reports the reason", async () => {
    const deck = deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "Rocks"), pictureSlide("c", "Waves"));
    const find = vi.fn(async () => {
      throw new ChatRequestError("Web search is turned off for this workspace.", 400);
    });

    const { deck: untouched, report } = await fill(deck, find);

    expect(find).toHaveBeenCalledTimes(1);
    expect(untouched).toBe(deck);
    expect(deckPictureFillReply(report)).toBe(
      "No photos were placed for the 3 described slide pictures. Their placeholders stay empty. The picture search wasn't allowed, so nothing was searched. Web search is turned off for this workspace.",
    );
  });

  test("a search that fails for one picture is noted and the next is still filled", async () => {
    const deck = deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "Rocks"));
    const find = vi.fn(async (description: string) => {
      if (description === "Harbor seals") throw new ChatRequestError("Wikimedia Commons could not be reached.", 502);
      return [photo("Rocks")];
    });

    const { deck: filled, report } = await fill(deck, find);

    expect(filled.slides.map((slide) => deckSlidePicture(slide)?.src)).toEqual(["", "data:image/jpeg;base64,Rocks"]);
    const reply = deckPictureFillReply(report);
    expect(reply).toBe(
      "Filled 1 of 2 described slide pictures with freely licensed photos from Wikimedia Commons. Each photo's credit is in its slide's notes. Wikimedia Commons could not be reached for every picture.",
    );
    expect(reply).not.toMatch(/refused/i);
  });

  test("one picture filled is counted in the singular", async () => {
    const { report } = await fill(deckOf(pictureSlide("a", "Harbor seals")), async () => [photo("Seal")]);

    expect(deckPictureFillReply(report)).toBe(
      "Filled 1 of 1 described slide picture with freely licensed photos from Wikimedia Commons. Each photo's credit is in its slide's notes.",
    );
  });

  test("nothing matching is said plainly", async () => {
    const { report } = await fill(deckOf(pictureSlide("a", "Harbor seals")), async () => []);

    expect(deckPictureFillReply(report)).toBe(
      "No freely licensed photos on Wikimedia Commons matched the 1 described slide picture. Its placeholder stays empty.",
    );
  });

  test("a slide whose notes cannot hold the credit keeps its placeholder, and the others are filled", async () => {
    const deck = deckOf(pictureSlide("full", "Harbor seals", { notes: "n".repeat(19_990) }), pictureSlide("b", "Rocks"));

    const { deck: filled, report } = await fill(deck, async (description) => [photo(description.split(" ")[0])]);

    expect(filled.slides.map((slide) => deckSlidePicture(slide)?.src)).toEqual(["", "data:image/jpeg;base64,Rocks"]);
    expect(filled.slides[0].notes).toBe("n".repeat(19_990));
    expect(report).toMatchObject({ wanted: 2, filled: 1, skipped: 1 });
    expect(deckPictureFillReply(report)).toBe(
      "Filled 1 of 2 described slide pictures with freely licensed photos from Wikimedia Commons. Each photo's credit is in its slide's notes. 1 photo was left out because its credit would not fit the slide's notes or the deck is at its size limit.",
    );
  });

  test("a photo that would push the deck past its size limit is left out, and can still be used later", async () => {
    const deck = deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "More seals"));
    const fits = vi.fn((candidate: SlideDeck) => deckSlidePicture(candidate.slides[0])?.src === "");

    const { deck: filled, report } = await fillDescribedPictures(deck, {
      search: startPictureSearch(true, true),
      find: async () => [photo("Seal")],
      fits,
    });

    expect(filled.slides.map((slide) => deckSlidePicture(slide)?.src)).toEqual(["", "data:image/jpeg;base64,Seal"]);
    expect(report).toMatchObject({ filled: 1, skipped: 1 });
  });

  test("when every photo found was left out, the reply says none were placed", async () => {
    const { report } = await fillDescribedPictures(deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "Rocks")), {
      search: startPictureSearch(true, true),
      find: async (description) => [photo(description.split(" ")[0])],
      fits: () => false,
    });

    expect(deckPictureFillReply(report)).toBe(
      "No photos were placed for the 2 described slide pictures. Their placeholders stay empty. 2 photos were left out because their credits would not fit the slides' notes or the deck is at its size limit.",
    );
  });

  test("one photo found and left out is not reported as nothing matching", async () => {
    const { report } = await fillDescribedPictures(deckOf(pictureSlide("a", "Harbor seals")), {
      search: startPictureSearch(true, true),
      find: async () => [photo("Seal")],
      fits: () => false,
    });

    expect(deckPictureFillReply(report)).toBe(
      "No photos were placed for the 1 described slide picture. Its placeholder stays empty. 1 photo was left out because its credit would not fit the slide's notes or the deck is at its size limit.",
    );
  });

  test("progress is reported as each picture is searched and placed", async () => {
    const searching: string[] = [];
    const placed: number[] = [];
    await fillDescribedPictures(deckOf(pictureSlide("a", "Harbor seals"), pictureSlide("b", "Rocks")), {
      search: startPictureSearch(true, true),
      find: async (description) => (description === "Rocks" ? [] : [photo("Seal")]),
      fits: everyDeckFits,
      onSearching: (description) => searching.push(description),
      onPlaced: (deck) => placed.push(deck.slides.filter((slide) => deckSlidePicture(slide)?.src).length),
    });

    expect(searching).toEqual(["Harbor seals", "Rocks"]);
    expect(placed).toEqual([1]);
  });

  test("a deck with no described pictures has nothing to say", async () => {
    const find = vi.fn(async () => [photo("Seal")]);
    const deck = deckOf(createDeckSlide("title", "cover"));

    const { deck: same, report } = await fill(deck, find);

    expect(same).toBe(deck);
    expect(find).not.toHaveBeenCalled();
    expect(deckPictureFillReply(report)).toBe("");
  });
});

describe("whether a deck request will try to make pictures", () => {
  const asked = { wantsImagery: true, imageModel: false, imagesForNewDecks: false, revising: false, web: "on" as const };

  test("the Commons fill runs only when imagery was asked for and Web is on", () => {
    expect(deckArtworkPlan(asked)).toEqual({ aiPass: false, artworkStep: true });
    expect(deckArtworkPlan({ ...asked, web: "off" })).toEqual({ aiPass: false, artworkStep: false });
    expect(deckArtworkPlan({ ...asked, web: "unavailable" })).toEqual({ aiPass: false, artworkStep: false });
    expect(deckArtworkPlan({ ...asked, wantsImagery: false })).toEqual({ aiPass: false, artworkStep: false });
  });

  test("the AI pass needs an image model, and either a request for imagery or the new-deck switch", () => {
    expect(deckArtworkPlan({ ...asked, imageModel: true, web: "off" })).toEqual({ aiPass: true, artworkStep: true });
    const quiet = { ...asked, wantsImagery: false, imageModel: true, web: "off" as const };
    expect(deckArtworkPlan(quiet)).toEqual({ aiPass: false, artworkStep: false });
    expect(deckArtworkPlan({ ...quiet, imagesForNewDecks: true })).toEqual({ aiPass: true, artworkStep: true });
    expect(deckArtworkPlan({ ...quiet, imagesForNewDecks: true, revising: true })).toEqual({ aiPass: false, artworkStep: false });
    expect(deckArtworkPlan({ ...quiet, imageModel: false, imagesForNewDecks: true })).toEqual({ aiPass: false, artworkStep: false });
  });
});
