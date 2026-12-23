import { describe, expect, test } from "vitest";
import type { ChatFolder } from "./api";
import {
  changedSettings, deleteFolderQuestion, folderPath, folderUseText, settingsProblem, MAX_FOLDER_KNOWLEDGE, MAX_FOLDER_NOTES,
} from "./folderSettings";

const folder = (id: string, name: string, over: Partial<ChatFolder> = {}): ChatFolder => ({
  id, name, created_at: "2026-06-29T00:00:00.000Z", ...over,
});
const base = (id: string, enabled = true) => ({ id, enabled });
const clients = folder("clients", "Clients", { instructions: "Write in plain English.", knowledge_config_ids: ["k1"] });
const harborview = folder("harborview", "Harborview", { parent_id: "clients", instructions: " ", knowledge_config_ids: ["k1", "k2"] });
const plain = folder("plain", "Misc");

describe("the folders a chat is inside", () => {
  test("are listed from the outermost, and nothing is listed for a chat in none", () => {
    const names = (id?: string | null) => folderPath([harborview, plain, clients], id).map((item) => item.name);
    expect(names("harborview")).toEqual(["Clients", "Harborview"]);
    expect(names("plain")).toEqual(["Misc"]);
    expect(names("deleted")).toEqual([]);
    expect(names(null)).toEqual([]);
    expect(names(undefined)).toEqual([]);
  });

  test("end when stored folders point at each other", () => {
    const one = folder("one", "One", { parent_id: "two" });
    const two = folder("two", "Two", { parent_id: "one" });
    expect(folderPath([one, two], "one").map((item) => item.name)).toEqual(["Two", "One"]);
  });
});

describe("what a chat says its folder gives it", () => {
  const says = (path: ChatFolder[], bases = [base("k1"), base("k2"), base("k3")], isNew = false) => folderUseText(path, bases, isNew);

  test("the notes and the knowledge bases, with those of the folders around it counted once", () => {
    expect(says([clients, harborview])).toBe("Uses the notes and 2 knowledge bases of Harborview");
    expect(says([clients])).toBe("Uses the notes and 1 knowledge base of Clients");
  });

  test("only what there is", () => {
    expect(says([harborview])).toBe("Uses 2 knowledge bases of Harborview");
    expect(says([folder("n", "Notes only", { instructions: "Be brief." })])).toBe("Uses the notes of Notes only");
  });

  test("a knowledge base that is off, or no longer shared, is not claimed", () => {
    expect(says([harborview], [base("k1", false), base("k2")])).toBe("Uses 1 knowledge base of Harborview");
    expect(says([harborview], [])).toBe("The 2 knowledge bases of Harborview cannot be used now");
    expect(says([folder("one", "One", { knowledge_config_ids: ["gone"] })], [])).toBe("The knowledge base of One cannot be used now");
  });

  test("a folder with neither is named only while the chat is new", () => {
    expect(says([plain])).toBe("");
    expect(says([plain], [], true)).toBe("This chat will be kept in Misc");
    expect(says([], [], true)).toBe("");
  });
});

describe("the question before a folder is deleted", () => {
  test("a folder with nothing of its own says what it always did", () => {
    expect(deleteFolderQuestion(plain, [])).toBe('Delete "Misc"? Chats in this folder will stay in Recent.');
    expect(deleteFolderQuestion(plain, [plain])).toBe('Delete "Misc" and its 1 subfolder? Chats in them will stay in Recent.');
    expect(deleteFolderQuestion(plain, [plain, plain])).toBe('Delete "Misc" and its 2 subfolders? Chats in them will stay in Recent.');
  });

  test("its notes go with it, its knowledge bases do not", () => {
    expect(deleteFolderQuestion(clients, [])).toBe(
      'Delete "Clients"? Its notes are deleted too and cannot be brought back. Its knowledge bases stay in the Library. Chats in this folder will stay in Recent.',
    );
  });

  test("notes kept only in a subfolder are lost as well", () => {
    expect(deleteFolderQuestion(plain, [folder("in", "In", { instructions: "Be brief." })])).toBe(
      'Delete "Misc" and its 1 subfolder? Their notes are deleted too and cannot be brought back. Chats in them will stay in Recent.',
    );
    expect(deleteFolderQuestion(plain, [harborview])).toBe(
      'Delete "Misc" and its 1 subfolder? Their knowledge bases stay in the Library. Chats in them will stay in Recent.',
    );
  });
});

describe("what was changed in the settings", () => {
  const as = { name: "Clients", instructions: "Write in plain English.", knowledge_config_ids: ["k1"] };

  test("nothing, when the words and picks are the same", () => {
    expect(changedSettings(clients, as)).toEqual({});
    expect(changedSettings(clients, { ...as, name: " Clients ", instructions: "Write in plain English.\n" })).toEqual({});
    expect(changedSettings(plain, { name: "Misc", instructions: "", knowledge_config_ids: [] })).toEqual({});
    expect(changedSettings({ ...clients, knowledge_config_ids: ["k1", "k2"] }, { ...as, knowledge_config_ids: ["k2", "k1"] })).toEqual({});
  });

  test("only the parts that differ, without the space around them", () => {
    expect(changedSettings(clients, { ...as, name: " Our clients " })).toEqual({ name: "Our clients" });
    expect(changedSettings(clients, { ...as, instructions: "" })).toEqual({ instructions: "" });
    expect(changedSettings(clients, { ...as, instructions: "Be brief. " })).toEqual({ instructions: "Be brief." });
    expect(changedSettings(clients, { ...as, knowledge_config_ids: ["k2"] })).toEqual({ knowledge_config_ids: ["k2"] });
    expect(changedSettings(clients, { ...as, knowledge_config_ids: [] })).toEqual({ knowledge_config_ids: [] });
  });
});

describe("what stops a save", () => {
  test("nothing, up to the most a folder holds", () => {
    expect(settingsProblem({ name: "A", instructions: "n".repeat(MAX_FOLDER_NOTES), knowledge_config_ids: [] })).toBeNull();
    expect(settingsProblem({ name: "A", instructions: `${"n".repeat(MAX_FOLDER_NOTES)}  `, knowledge_config_ids: Array.from({ length: MAX_FOLDER_KNOWLEDGE }, String) })).toBeNull();
  });

  test("each reason is said in words", () => {
    expect(settingsProblem({ name: "  ", instructions: "", knowledge_config_ids: [] })).toBe("Write a name for the folder, then save again.");
    expect(settingsProblem({ name: "A", instructions: "n".repeat(MAX_FOLDER_NOTES + 1), knowledge_config_ids: [] })).toBe(
      "The notes are 1 character too long. Shorten them, then save again.",
    );
    expect(settingsProblem({ name: "A", instructions: "n".repeat(MAX_FOLDER_NOTES + 1200), knowledge_config_ids: [] })).toBe(
      "The notes are 1,200 characters too long. Shorten them, then save again.",
    );
    expect(settingsProblem({ name: "A", instructions: "", knowledge_config_ids: Array.from({ length: MAX_FOLDER_KNOWLEDGE + 1 }, String) })).toBe(
      "A folder can use up to 50 knowledge bases. Take some out, then save again.",
    );
  });
});
