import { expect, test } from "vitest";
import { parseStreamActivity } from "./streamActivity";
import { recordActivity, readTrace } from "./workTrace";

const WIRE = { kind: "folder", name: "Harborview", notes: true, knowledge: 2, turned_off: [], unavailable: 0 };

function shown(raw: Record<string, unknown>) {
  const activity = parseStreamActivity({ ...WIRE, ...raw });
  return activity ? readTrace(recordActivity([], activity)).map(({ kind, label, detail }) => [kind, label, detail]) : null;
}

test("the trace says what the folder of the chat gave the reply", () => {
  expect(shown({})).toEqual([["context", "Used the notes and 2 knowledge bases of Harborview", undefined]]);
  expect(shown({ knowledge: 0 })).toEqual([["context", "Used the notes of Harborview", undefined]]);
  expect(shown({ notes: false, knowledge: 1 })).toEqual([["context", "Used 1 knowledge base of Harborview", undefined]]);
});

test("a knowledge base the folder names but the person cannot use is said, with where to change it", () => {
  const change = "You can change this in the settings of the folder Harborview.";
  expect(shown({ turned_off: ["Policy Library"], unavailable: 1 })).toEqual([
    ["context", "Used the notes and 2 knowledge bases of Harborview", undefined],
    ["flag", "Policy Library is turned off, so the reply was written without it", change],
    ["flag", "1 knowledge base of this folder is no longer open to you, so the reply was written without it", change],
  ]);
  expect(shown({ notes: false, knowledge: 0, turned_off: ["A", "B"], unavailable: 3 })).toEqual([
    ["flag", "A and B are turned off, so the reply was written without them", change],
    ["flag", "3 knowledge bases of this folder are no longer open to you, so the reply was written without them", change],
  ]);
});

test("a report that cannot be read says nothing", () => {
  expect(shown({ name: "" })).toBeNull();
  expect(shown({ knowledge: -1 })).toBeNull();
  expect(shown({ unavailable: "two" })).toBeNull();
});
