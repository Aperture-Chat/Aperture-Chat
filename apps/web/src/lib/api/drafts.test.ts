import { afterEach, expect, test, vi } from "vitest";
import { draftRevisionMatches, draftTitleForAccount, MAX_DRAFT_TITLE_CHARS } from "./drafts";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("titles within the server limit pass through with whitespace collapsed", () => {
  expect(draftTitleForAccount("  Napoleon \n Draft  ")).toBe("Napoleon Draft");
  expect(draftTitleForAccount("   ")).toBe("");
  const exact = "a".repeat(MAX_DRAFT_TITLE_CHARS);
  expect(draftTitleForAccount(exact)).toBe(exact);
});

test("long titles are shortened at a word boundary to fit the server limit", () => {
  const title = draftTitleForAccount(`Napoleon and Make Sure ${"to Include Pictures, ".repeat(20)}`);
  expect(Array.from(title).length).toBeLessThanOrEqual(MAX_DRAFT_TITLE_CHARS);
  expect(title).toMatch(/^Napoleon and Make Sure to Include Pictures.*\b(?:to|Include|Pictures)…$/);
});

test("the limit counts characters as the server does and never splits an emoji", () => {
  const title = draftTitleForAccount("🦅".repeat(300));
  expect(Array.from(title)).toHaveLength(MAX_DRAFT_TITLE_CHARS);
  expect(title.endsWith("🦅…")).toBe(true);
});

test("asking whether a revision is the same work posts the offer and believes only a plain yes", async () => {
  const answers = [{ same: true }, { same: false }, { same: "yes" }, {}];
  const fetch = vi.fn(async () => new Response(JSON.stringify(answers.shift()), { headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
  const offer = { title: "Lease", content: "<p>Rent.</p>" };

  expect(await draftRevisionMatches("user-admin", "draft 1", 2, offer)).toBe(true);
  expect(await draftRevisionMatches("user-admin", "draft-1", 2, offer)).toBe(false);
  expect(await draftRevisionMatches("user-admin", "draft-1", 2, offer)).toBe(false);
  expect(await draftRevisionMatches("user-admin", "draft-1", 2, offer)).toBe(false);
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toMatch(/\/api\/drafts\/draft%201\/versions\/2\/match$/);
  expect(init.method).toBe("POST");
  expect(JSON.parse(String(init.body))).toEqual(offer);
});

test("an account that cannot answer (an older one, or no access) is an error, never a yes", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } })));

  await expect(draftRevisionMatches("user-admin", "draft-1", 1, { title: "Lease", content: "<p>Rent.</p>" })).rejects.toMatchObject({ status: 404 });
});
