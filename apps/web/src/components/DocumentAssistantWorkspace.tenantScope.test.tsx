import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import type { BootstrapData } from "../lib/types";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A platform owner's account drafts live in the tenant the owner is viewing.
// On a service with several organizations the server names none, and the
// bundled sample organization must never be sent in its place.

type DraftRequest = { method: string; path: string; tenant: string | undefined };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function ownerData(extra: Partial<BootstrapData> = {}): BootstrapData {
  const owner = sampleData.users.find((user) => user.role === "PLATFORM_OWNER");
  if (!owner) throw new Error("sample data has no platform owner");
  return { ...sampleData, me: owner, ...extra };
}

function recordDraftRequests(): DraftRequest[] {
  const requests: DraftRequest[] = [];
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url, "http://app.test").pathname;
    if (path.startsWith("/api/drafts")) {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ method: (init?.method ?? "GET").toUpperCase(), path, tenant: headers["X-Aperture-Tenant"] });
      if (!headers["X-Aperture-Tenant"]) {
        return json({ detail: "X-Aperture-Tenant is required for platform-owner matters and drafts." }, 400);
      }
      return json([]);
    }
    return json({ error: "offline" }, 503);
  });
  return requests;
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-owner", "off");
});

test("an owner's account drafts load from the tenant the server named", async () => {
  const requests = recordDraftRequests();
  render(<DocumentAssistantWorkspace data={ownerData()} brandName="Aperture Chat" />);

  await waitFor(() => expect(requests.some((request) => request.path === "/api/drafts")).toBe(true));
  expect(requests.find((request) => request.path === "/api/drafts")).toMatchObject({ tenant: "example" });
});

test("with no organization in scope an owner's drafts are not asked for and the reason is plain", async () => {
  const requests = recordDraftRequests();
  render(<DocumentAssistantWorkspace data={ownerData({ noTenantInScope: true })} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));

  const history = screen.getByLabelText("Draft history");
  expect(
    await within(history).findByText(
      "This deployment has more than one organization, and saved drafts belong to a specific organization. Only drafts saved on this device are shown here.",
    ),
  ).toBeInTheDocument();
  expect(within(history).queryByText(/X-Aperture-Tenant|Unknown tenant slug|could not be loaded/)).not.toBeInTheDocument();
  expect(requests.filter((request) => request.method === "GET")).toEqual([]);
  expect(requests.some((request) => request.tenant === "example")).toBe(false);
});

test("with no organization in scope an owner's save stays on this device and says why", async () => {
  const requests = recordDraftRequests();
  render(<DocumentAssistantWorkspace data={ownerData({ noTenantInScope: true })} brandName="Aperture Chat" />);

  const editor = screen.getByRole("textbox", { name: "Document body" });
  editor.innerHTML = "<p>Owner note.</p>";
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));

  const status = screen.getByRole("status", { name: "Save status" });
  await waitFor(() => expect(status).toHaveTextContent("Local only"));
  expect(within(status).getByRole("button", { name: "Local only" })).toHaveAttribute(
    "data-tooltip",
    expect.stringContaining("This deployment has more than one organization"),
  );
  expect(requests).toEqual([]);
});
