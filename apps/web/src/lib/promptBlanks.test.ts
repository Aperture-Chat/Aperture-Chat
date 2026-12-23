import { describe, expect, test } from "vitest";
import { blankLabel, fillPrompt, promptBlanks } from "./promptBlanks";

const PROMPT = "Write to {{client_name}} about {{topic}}. Sign it for {{ client_name }}.";

describe("blanks in a saved prompt", () => {
  test("are listed once each, in the order they are read", () => {
    expect(promptBlanks(PROMPT)).toEqual(["client_name", "topic"]);
    expect(promptBlanks("Nothing to fill in {here} or {{ }}.")).toEqual([]);
  });

  test("are named in plain words", () => {
    expect(blankLabel("client_name")).toBe("Client name");
    expect(blankLabel("dueDate")).toBe("Due date");
    expect(blankLabel("HOA-fees")).toBe("HOA fees");
    expect(blankLabel("topic")).toBe("Topic");
  });

  test("are filled in everywhere they appear", () => {
    expect(fillPrompt(PROMPT, { client_name: " Jane Park ", topic: "the lease" })).toBe(
      "Write to Jane Park about the lease. Sign it for Jane Park.",
    );
  });

  test("left empty stay in the message as something to fill in, never as code", () => {
    expect(fillPrompt(PROMPT, { client_name: "", topic: "the lease" })).toBe(
      "Write to [client name] about the lease. Sign it for [client name].",
    );
    expect(fillPrompt("Dear {{client_name}},", {})).toBe("Dear [client name],");
  });

  test("an answer is put in as typed, even when it looks like a pattern or another blank", () => {
    expect(fillPrompt("Pay {{sum}} to {{name}}.", { sum: "$& $1", name: "{{sum}}" })).toBe("Pay $& $1 to {{sum}}.");
  });
});
