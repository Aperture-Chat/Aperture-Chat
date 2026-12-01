import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { findLicensedPictures } from "./assets";

let bodies: Array<Record<string, unknown>>;

beforeEach(() => {
  bodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ pictures: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

test("every search says whether the person's Web switch was on", async () => {
  await findLicensedPictures("user-admin", { query: "Lighthouse at dawn", webEnabled: true });
  await findLicensedPictures("user-admin", { query: "Lighthouse at dawn", webEnabled: false });

  expect(bodies).toEqual([
    { query: "Lighthouse at dawn", subject: null, limit: 1, web_enabled: true },
    { query: "Lighthouse at dawn", subject: null, limit: 1, web_enabled: false },
  ]);
});

test("a long description is folded and cut at a whole word so it is searched, not rejected", async () => {
  const long = Array.from({ length: 67 }, (_, index) => `word${index}\n`).join("  ");
  expect(long.length).toBeGreaterThan(400);

  await findLicensedPictures("user-admin", {
    query: long,
    subject: `  ${"Ruth Bader Ginsburg ".repeat(8)}`,
    limit: 3,
    webEnabled: true,
  });

  const [{ query, subject, limit }] = bodies as Array<{ query: string; subject: string; limit: number }>;
  expect(query.length).toBeLessThanOrEqual(300);
  expect(query).toMatch(/^word0 word1 word2 /);
  expect(query).toMatch(/ word\d+$/);
  expect(long.replace(/\s+/g, " ").startsWith(`${query} `)).toBe(true);
  expect(subject.length).toBeLessThanOrEqual(120);
  expect(subject).toMatch(/^Ruth Bader Ginsburg .* Ginsburg$/);
  expect(limit).toBe(3);
});

test("a blank subject is sent as none", async () => {
  await findLicensedPictures("user-admin", { query: "Harbor", subject: "   ", webEnabled: true });
  expect(bodies[0].subject).toBeNull();
});
