import { describe, expect, test } from "vitest";
import { ChatRequestError } from "./api/http";
import {
  PICTURE_SUBJECT_QUESTION,
  notePictureSearchFailure,
  photoSearchAllowed,
  pictureFormCanSubmit,
  pictureFormHelp,
  pictureNotPlacedMessage,
  pictureRequestSubject,
  pictureSearchFailure,
  pictureSearchFailureMessage,
  pictureSearchNote,
  pictureWebReason,
  pictureWords,
  startPictureSearch,
} from "./pictureSearch";

describe("the words a picture search may send", () => {
  test("whitespace is folded and the ends are trimmed", () => {
    expect(pictureWords("  Lighthouse \n at\tdawn  ", 300)).toBe("Lighthouse at dawn");
  });

  test("a long description is cut at a whole word, never mid-word", () => {
    const long = Array.from({ length: 80 }, (_, index) => `word${index}`).join(" ");
    const cut = pictureWords(long, 300);
    expect(cut.length).toBeLessThanOrEqual(300);
    expect(long.startsWith(`${cut} `)).toBe(true);
    expect(cut.endsWith(" ")).toBe(false);
  });

  test("words that end exactly at the limit are kept whole", () => {
    expect(pictureWords("abcd efgh ijkl", 9)).toBe("abcd efgh");
    expect(pictureWords("abcd efgh ijkl", 8)).toBe("abcd");
    expect(pictureWords("abcd efgh", 9)).toBe("abcd efgh");
  });

  test("one word longer than the limit is cut to the limit", () => {
    expect(pictureWords("abcdefghij", 4)).toBe("abcd");
  });

  test("a one-letter first word is still a whole word to cut at", () => {
    expect(pictureWords("a bcdefgh", 4)).toBe("a");
  });
});

describe("the subject of a typed picture request", () => {
  test.each([
    ["Add a picture of the Golden Gate Bridge.", "Golden Gate Bridge"],
    ["add a photo of the Golden Gate Bridge", "Golden Gate Bridge"],
    ["Add a picture of Oz", "Oz"],
    ["Add a picture of Star Wars merchandising.", "Star Wars merchandising"],
    ["Insert an image showing a lighthouse at dawn", "lighthouse at dawn"],
    ["Find a photo about harbor seals please", "harbor seals"],
    ["Add a picture lighthouse", "lighthouse"],
  ])("%s names %s", (request, subject) => {
    expect(pictureRequestSubject(request)).toBe(subject);
  });

  test.each([
    "Add a picture.",
    "Add a picture here",
    "Add a picture here.",
    "insert an image into this document",
    "Add a photo to the section above",
    "Please add a picture of this",
    "Add an image for my draft",
    "Insert a picture on this page now",
    "Add a picture of something",
    "Add a picture of X",
    "Add a picture there please",
    "Add a picture of it",
  ])("%s names nothing", (request) => {
    expect(pictureRequestSubject(request)).toBeNull();
  });

  test("the question tells the person how to name a subject and where the form is", () => {
    expect(PICTURE_SUBJECT_QUESTION).toContain("What should the picture show?");
    expect(PICTURE_SUBJECT_QUESTION).toContain("Add a picture of");
    expect(PICTURE_SUBJECT_QUESTION).toContain("Web image");
  });
});

describe("whether a photo may be searched for", () => {
  test("only with Web on and available, and not after a refusal", () => {
    expect(photoSearchAllowed(startPictureSearch(true, true))).toBe(true);
    expect(photoSearchAllowed(startPictureSearch(false, true))).toBe(false);
    expect(photoSearchAllowed(startPictureSearch(true, false))).toBe(false);
    expect(photoSearchAllowed(startPictureSearch(false, false))).toBe(false);
    const refused = startPictureSearch(true, true);
    notePictureSearchFailure(refused, new ChatRequestError("Web is off.", 400));
    expect(photoSearchAllowed(refused)).toBe(false);
  });

  test("Web states are told apart", () => {
    expect(startPictureSearch(true, true).web).toBe("on");
    expect(startPictureSearch(false, true).web).toBe("off");
    expect(startPictureSearch(true, false).web).toBe("unavailable");
    expect(startPictureSearch(false, false).web).toBe("unavailable");
  });
});

describe("why a search failed", () => {
  test.each([400, 403, 422, 499])("status %i is a refusal with the server's reason", (status) => {
    expect(pictureSearchFailure(new ChatRequestError("Web is off. Nothing was searched.", status))).toEqual({
      refused: true,
      reason: "Web is off. Nothing was searched.",
    });
  });

  test.each([399, 500, 502, undefined])("status %s is a search that could not be completed", (status) => {
    expect(pictureSearchFailure(new ChatRequestError("Wikimedia Commons could not be reached.", status)).refused).toBe(false);
  });

  test("an error with no words still gets a reason", () => {
    expect(pictureSearchFailure(new Error("")).reason).toBe("The picture service didn't respond.");
    expect(pictureSearchFailure("boom").reason).toBe("The picture service didn't respond.");
    expect(pictureSearchFailure(null)).toEqual({ refused: false, reason: "The picture service didn't respond." });
    expect(pictureSearchFailure(new Error("Dropped")).reason).toBe("Dropped");
  });

  test("a refusal and a failed search are never worded alike", () => {
    const refusal = pictureSearchFailureMessage({ refused: true, reason: "Web is off." });
    const failure = pictureSearchFailureMessage({ refused: false, reason: "Wikimedia Commons could not be reached." });
    expect(refusal).toBe("The picture search wasn't allowed, so nothing was searched. Web is off.");
    expect(failure).toBe("Couldn't complete the picture search. Wikimedia Commons could not be reached.");
    expect(failure).not.toMatch(/refused/i);
    expect(refusal).not.toMatch(/could not be (completed|reached)/i);
  });

  test("noting a failure records a refusal or an unreachable search, and gives the reason a full stop", () => {
    const search = startPictureSearch(true, true);
    notePictureSearchFailure(search, new ChatRequestError("Dropped", 502));
    expect(search).toEqual({ web: "on", unreachable: true, refusal: null });
    notePictureSearchFailure(search, new ChatRequestError("Web is off", 400));
    expect(search.refusal).toBe("Web is off.");
  });
});

describe("the note after a draft's pictures", () => {
  test("Web off tells the person they can turn it on", () => {
    const note = pictureSearchNote(startPictureSearch(false, true));
    expect(note).toContain("no photos were searched");
    expect(note).toContain("Turn on Web to search Wikimedia Commons");
  });

  test("Web unavailable never tells the person to turn Web on", () => {
    const note = pictureSearchNote(startPictureSearch(true, false));
    expect(note).toContain("isn't enabled for this model in your workspace");
    expect(note).toContain("no photos were searched");
    expect(note).not.toMatch(/turn on web/i);
    expect(pictureWebReason("on")).toBe("");
  });

  test("a refusal is named a refusal, with the reason, and not an unreachable search", () => {
    const search = startPictureSearch(true, true);
    notePictureSearchFailure(search, new ChatRequestError("Web search is turned off for this workspace.", 400));
    const note = pictureSearchNote(search);
    expect(note).toBe("The picture search wasn't allowed, so nothing was searched. Web search is turned off for this workspace.");
  });

  test("an unreachable search says so and is not called a refusal", () => {
    const search = startPictureSearch(true, true);
    notePictureSearchFailure(search, new ChatRequestError("Bad gateway", 502));
    expect(pictureSearchNote(search)).toBe("Wikimedia Commons could not be reached for every picture.");
  });

  test("a clean search adds nothing", () => {
    expect(pictureSearchNote(startPictureSearch(true, true))).toBe("");
  });
});

describe("why no picture was placed", () => {
  test("nothing found, and no model to draw one", () => {
    expect(pictureNotPlacedMessage("a lighthouse", startPictureSearch(true, true), false)).toBe(
      "No picture of a lighthouse was added. No freely licensed photo was found. No image model is turned on to draw an illustration instead.",
    );
  });

  test("nothing found, and the illustration failed too", () => {
    expect(pictureNotPlacedMessage("a lighthouse", startPictureSearch(true, true), true)).toBe(
      "No picture of a lighthouse was added. No freely licensed photo was found. An illustration could not be made either.",
    );
  });

  test("Web off gives the Web reason", () => {
    const message = pictureNotPlacedMessage("a lighthouse", startPictureSearch(false, true), false);
    expect(message).toContain("Web search is off, so no photos were searched.");
    expect(message).toContain("Turn on Web");
  });

  test("a refusal gives the server's reason and says when an illustration also failed", () => {
    const search = startPictureSearch(true, true);
    notePictureSearchFailure(search, new ChatRequestError("Web is off.", 400));
    const message = pictureNotPlacedMessage("a lighthouse", search, true);
    expect(message).toContain("The picture search wasn't allowed, so nothing was searched. Web is off.");
    expect(message).toContain("An illustration could not be made either.");
    expect(message).not.toMatch(/could not be reached/i);
  });

  test("an unreachable search is not called a refusal", () => {
    const search = startPictureSearch(true, true);
    notePictureSearchFailure(search, new ChatRequestError("Bad gateway", 502));
    const message = pictureNotPlacedMessage("a lighthouse", search, false);
    expect(message).toContain("Wikimedia Commons could not be reached");
    expect(message).not.toMatch(/refused/i);
  });
});

describe("the Web image form", () => {
  test("says what happens to the words before anything is sent", () => {
    expect(pictureFormHelp("on", false)).toBe("Only these words are searched on Wikimedia Commons.");
    expect(pictureFormHelp("on", true)).toBe("Only these words are searched on Wikimedia Commons.");
    expect(pictureFormHelp("off", true)).toBe(
      "Web search is off, so no web photos will be searched. An AI illustration will be created from your description instead.",
    );
    expect(pictureFormHelp("unavailable", true)).toBe(
      "Web search isn't enabled for this model in your workspace, so no web photos will be searched. An AI illustration will be created from your description instead.",
    );
    expect(pictureFormHelp("off", false)).toBe(
      "Web search is off, so web photos can't be searched. Turn on Web to search Wikimedia Commons.",
    );
    expect(pictureFormHelp("unavailable", false)).toBe(
      "Web search isn't enabled for this model in your workspace, so web photos can't be searched.",
    );
  });

  test("submits only with two or more letters, nothing running, and something that can use the words", () => {
    const ready = { words: "Oz", web: "on" as const, canIllustrate: false, busy: false };
    expect(pictureFormCanSubmit(ready)).toBe(true);
    expect(pictureFormCanSubmit({ ...ready, words: " O " })).toBe(false);
    expect(pictureFormCanSubmit({ ...ready, busy: true })).toBe(false);
    expect(pictureFormCanSubmit({ ...ready, web: "off" })).toBe(false);
    expect(pictureFormCanSubmit({ ...ready, web: "unavailable" })).toBe(false);
    expect(pictureFormCanSubmit({ ...ready, web: "off", canIllustrate: true })).toBe(true);
    expect(pictureFormCanSubmit({ ...ready, web: "unavailable", canIllustrate: true })).toBe(true);
  });
});
