import { describe, expect, test } from "vitest";
import type { DraftVersionItem } from "./api/draftCollab";
import { openedVersionNumber, withAccountVersions } from "./draftAccountVersions";

const saved = (revision: number, author_name = "Alex Morgan"): DraftVersionItem => ({
  revision,
  title: "Lease",
  created_at: `2026-12-0${revision}T12:00:00Z`,
  content_sha256: String(revision).repeat(64),
  author_user_id: "user-alex",
  author_name,
});
const open = (number: number) => ({ id: `version-${number}`, label: `Version ${number}`, time: "now", content: "<p>Open</p>", summary: "Restored" });
const timeOf = (value: string) => value.slice(0, 10);

describe("the versions of a draft opened again", () => {
  test("its earlier versions come first, oldest to newest, named as the account numbers them", () => {
    const versions = withAccountVersions([open(3)], [saved(3), saved(2, "Bea Lane"), saved(1)], "document", timeOf);
    expect(versions.map((version) => [version.id, version.label, version.time, version.summary])).toEqual([
      ["version-1", "Version 1", "2026-12-01", "Saved by Alex Morgan"],
      ["version-2", "Version 2", "2026-12-02", "Saved by Bea Lane"],
      ["version-3", "Version 3", "now", "Restored"],
    ]);
    expect(versions[0].onAccount).toEqual({ revision: 1, contentSha: "1".repeat(64) });
    expect(versions[2]).toEqual(open(3));
  });

  test("a second answer changes nothing, and a version already read keeps its words", () => {
    const first = withAccountVersions([open(3)], [saved(3), saved(2), saved(1)], "document", timeOf);
    const read = first.map((version) => (version.id === "version-1" ? { ...version, content: "<p>One</p>", onAccount: undefined } : version));
    expect(withAccountVersions(read, [saved(3), saved(2), saved(1)], "document", timeOf)).toBe(read);
  });

  test("a new draft has nothing earlier", () => {
    const versions = [open(1), open(2)];
    expect(withAccountVersions(versions, [saved(1)], "document", timeOf)).toBe(versions);
  });

  test("slides and workbooks say what they are", () => {
    expect(withAccountVersions([open(2)], [saved(1)], "deck", timeOf)[0].format).toBe("deck");
    expect(withAccountVersions([open(2)], [saved(1)], "document", timeOf)[0]).not.toHaveProperty("format");
  });
});

test("an opened draft takes the account's number, or the next one for work the account has not got", () => {
  expect(openedVersionNumber({ serverId: "d1", serverRevision: 4 })).toBe(4);
  expect(openedVersionNumber({ serverId: "d1", serverRevision: 4, serverSavePending: true })).toBe(5);
  expect(openedVersionNumber({ serverId: null, serverRevision: null, serverSavePending: true })).toBe(1);
  expect(openedVersionNumber({})).toBe(1);
});
