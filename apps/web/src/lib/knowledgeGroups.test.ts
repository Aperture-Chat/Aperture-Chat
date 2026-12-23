import { expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { knowledgeAudience, knowledgeGroupIds, withoutKnowledgeGroups } from "./knowledgeGroups";
import type { KnowledgeBase } from "./types";

const base = (fields: Partial<KnowledgeBase>): KnowledgeBase => ({
  ...sampleData.knowledgeBases[0],
  acl_group_ids: undefined,
  owner_user_id: "user-jane",
  ...fields,
});
const groups = [
  { id: "g-ny", name: "Litigation, NY" },
  { id: "g-tax", name: "Tax" },
];

test("a base is shared with every one of its groups, not only the first", () => {
  expect(knowledgeGroupIds(base({ acl_group_ids: ["g-ny", "g-tax"], owner_group_id: "g-ny" }))).toEqual(["g-ny", "g-tax"]);
  expect(knowledgeGroupIds(base({ acl_group_ids: [], owner_group_id: "" }))).toEqual([]);
});

test("a base described before its groups were listed still has its first", () => {
  expect(knowledgeGroupIds(base({ owner_group_id: "g-tax" }))).toEqual(["g-tax"]);
  expect(knowledgeGroupIds(base({ owner_group_id: "" }))).toEqual([]);
});

test("who can open a base is said in words", () => {
  expect(knowledgeAudience(["Litigation, NY", "Tax"], "Jane Smith")).toBe("Groups: Litigation, NY, Tax");
  expect(knowledgeAudience([], "Jane Smith")).toBe("Only Jane Smith");
  expect(knowledgeAudience([], undefined)).toBe("Only creator");
});

test("removing a group leaves a base with its other groups", () => {
  const shared = base({ acl_group_ids: ["g-ny", "g-tax"], owner_group_id: "g-ny" });
  expect(withoutKnowledgeGroups(shared, new Set(["g-ny"]), groups)).toMatchObject({
    acl_group_ids: ["g-tax"],
    owner_group_id: "g-tax",
    acl: "Groups: Tax",
  });
  expect(withoutKnowledgeGroups(shared, new Set(["g-ny", "g-tax"]), groups)).toMatchObject({
    acl_group_ids: [],
    owner_group_id: "",
    acl: "Only creator",
  });
  expect(withoutKnowledgeGroups(shared, new Set(["g-east"]), groups)).toBe(shared);
  // A group this browser has not been told about is shown by its id.
  expect(withoutKnowledgeGroups(shared, new Set(["g-ny"]), []).acl).toBe("Groups: g-tax");
});
