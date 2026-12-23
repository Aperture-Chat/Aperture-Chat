import { describe, expect, test } from "vitest";
import { messageWithQuotes, splitMessageQuotes } from "./messageQuotes";

const quote = (text: string) => ({ id: text, text });

describe("a message that asks about a passage", () => {
  test("sets the passage apart from the question, line by line", () => {
    expect(messageWithQuotes([quote("The lease ends in May.\n\nRent is due monthly.")], "Can it renew?")).toBe(
      "About this part of the reply:\n\n> The lease ends in May.\n>\n> Rent is due monthly.\n\nCan it renew?",
    );
  });

  test("is only the question when nothing is quoted", () => {
    expect(messageWithQuotes([], "Can it renew?")).toBe("Can it renew?");
  });

  test.each([
    [["One passage"], "Why?"],
    [["First\nof two", "Second"], "Compare them.\n\nThen pick one."],
    [["> already quoted\n\n  indented"], "Whose words are these?"],
    [["Only a passage, with a file"], ""],
  ])("comes apart again as it was put together: %j", (texts, question) => {
    expect(splitMessageQuotes(messageWithQuotes(texts.map(quote), question))).toEqual({ quotes: texts, text: question });
  });

  test.each(["> 5 employees need notice\n\nIs that right?", "About this part of the reply: I disagree.", "", "Plain question"])(
    "leaves a message someone typed that way alone: %j",
    (content) => {
      expect(splitMessageQuotes(content)).toEqual({ quotes: [], text: content });
    },
  );
});
