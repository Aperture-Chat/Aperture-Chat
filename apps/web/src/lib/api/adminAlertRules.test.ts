import { afterEach, expect, test, vi } from "vitest";

import { createAdminAlertRule } from "./admin";

const fetchMock = vi.fn<typeof fetch>();

afterEach(() => {
  fetchMock.mockReset();
});

function sentHeaders() {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ id: "rule-1" }), { status: 201, headers: { "Content-Type": "application/json" } }),
  );
  globalThis.fetch = fetchMock;
  return () => {
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    return { url: String(url), method: init?.method, headers: (init?.headers ?? {}) as Record<string, string> };
  };
}

test("an owner's new alert rule names the tenant it previews", async () => {
  const last = sentHeaders();
  await createAdminAlertRule("user-owner", { name: "Watch", action_patterns: ["security.*"] }, { tenantSlug: "second-tenant" });

  const call = last();
  expect(call.url).toMatch(/\/api\/admin\/alert-rules$/);
  expect(call.method).toBe("POST");
  expect(call.headers["X-Aperture-Tenant"]).toBe("second-tenant");
});

test("an alert rule with no tenant in scope names none", async () => {
  const last = sentHeaders();
  await createAdminAlertRule("user-admin", { name: "Watch", action_patterns: ["security.*"] });

  expect(last().headers["X-Aperture-Tenant"]).toBeUndefined();
});
