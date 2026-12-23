import { expect, test } from "vitest";
import { leftOutText, withProblem, withoutProblem } from "./draftProblems";

test("messages about different things stay side by side; a new try replaces its own", () => {
  let problems = withProblem([], "export", "Could not export Lease.docx.");
  problems = withProblem(problems, "open", "Could not open Fees.xlsx.");
  problems = withProblem(problems, "export", "Could not export Lease.pdf.");
  expect(problems.map((problem) => problem.text)).toEqual(["Could not open Fees.xlsx.", "Could not export Lease.pdf."]);
  expect(withoutProblem(problems, "open")).toEqual([{ topic: "export", text: "Could not export Lease.pdf." }]);
  expect(withoutProblem(problems, "never")).toBe(problems);
});

test("what a file left out reads as sentences, and nothing of a long list is lost", () => {
  expect(leftOutText("Some of Plan.pptx could not be brought in.", [])).toBeNull();
  expect(leftOutText("Look at these.", ["The chart on slide 3 is missing", "Pictures were left out."])).toEqual({
    text: "Look at these. The chart on slide 3 is missing. Pictures were left out.",
    rest: [],
  });
  expect(leftOutText("A:", ["b", "c", "d", "e", "f"])).toEqual({ text: "A: b. c. d. e. 1 more note is in the draft chat.", rest: ["f."] });
  expect(leftOutText("A:", ["b", "c", "d", "e", "f", "g"])!.text).toContain("2 more notes are");
});
