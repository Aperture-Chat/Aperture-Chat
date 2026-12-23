import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData, Group } from "../lib/types";
import { removeGroupsQuestion } from "./accountQuestions";

const group = (id: string): Group => ({ ...sampleData.groups[0], id, name: `Group ${id}` });
const named = <T extends object>(like: T, name: string, change: Partial<T>): T => ({ ...like, id: name, name, ...change });

/** A workspace that holds only what a test puts in it. */
function asked(groupIds: string[], holds: Partial<BootstrapData>) {
  const empty: Partial<BootstrapData> = { visibleUsers: [], models: [], knowledgeBases: [], promptTemplates: [], skillFiles: [], tools: [] };
  const data = { ...(structuredClone(sampleData) as BootstrapData), ...empty, ...holds };
  const question = removeGroupsQuestion(data, groupIds.map(group), vi.fn());
  return render(<div data-testid="question">{question.children}</div>);
}

const words = () => screen.getByTestId("question").textContent ?? "";
const prompt = (name: string, group_ids: string[]) => named(sampleData.promptTemplates[0], name, { group_ids });
const model = (name: string, group_ids: string[], platform_enabled = true) =>
  named(sampleData.models[0], name, { group_ids, platform_enabled });

test("only what these groups alone could use is said to be turned off", () => {
  asked(["a"], { promptTemplates: [prompt("Sealed", ["a"]), prompt("Shared on", ["a", "b"]), prompt("For everyone", [])] });
  expect(words()).toMatch(/Prompts: Sealed, Shared on/);
  expect(words()).toMatch(/Nobody else has Sealed\. It will be turned off until someone chooses who can use it\./);
  expect(words()).not.toMatch(/For everyone/);
});

test("a model that is off, and a kind with nothing in it, are left out", () => {
  asked(["a"], { models: [model("In use", ["a"]), model("Switched off", ["a"], false)] });
  expect(words()).toMatch(/Models: In use/);
  expect(words()).toMatch(/won't be able to use In use until/);
  expect(words()).not.toMatch(/Switched off|Prompts|Skills|Connections|Knowledge/);
});

test("a group with nothing shared has no list, and nobody in it is said plainly", () => {
  asked(["a"], {});
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
  expect(words()).toMatch(/^Nobody is in this group\./);
});

test("four names are given in full; from the fifth on they are counted", () => {
  const prompts = ["One", "Two", "Three", "Four", "Five"].map((name) => prompt(name, ["a"]));
  const { unmount } = asked(["a"], { promptTemplates: prompts.slice(0, 4) });
  expect(words()).toMatch(/Prompts: One, Two, Three, FourNobody else has One, Two, Three, Four\. These will/);
  unmount();
  asked(["a"], { promptTemplates: prompts });
  expect(words()).toMatch(/Prompts: One, Two, Three, Four, and 1 more/);
});

test.each([[1, /1 person is in this group/], [2, /2 people are in this group/]])("%i in the group reads right", (count, said) => {
  const people = Array.from({ length: count }, (_, index) => ({
    ...sampleData.visibleUsers.find((user) => user.role === "USER")!, id: `user-${index}`, group_ids: ["a"],
  }));
  asked(["a"], { visibleUsers: people });
  expect(words()).toMatch(said);
});

test("group-removal pronoun matches singular and plural group counts", () => {
  const member = { ...sampleData.visibleUsers.find((user) => user.role === "USER")!, id: "user-1", group_ids: ["a", "b"] };
  const one = asked(["a"], { visibleUsers: [member] });
  expect(words()).toMatch(/\bwith it\b/);
  one.unmount();
  asked(["a", "b"], { visibleUsers: [member] });
  expect(words()).toMatch(/\bwith them\b/);
});
