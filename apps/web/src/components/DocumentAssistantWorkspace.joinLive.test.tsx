import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { blankSlideDeck, serializeSlideDeck } from "../lib/deck/deckModel";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A draft other people work on joins their live copy a moment after it opens.
// Words on the page that the account does not have by then are this person's
// own, to be kept beside what the others wrote: never taken for something a
// colleague removed.

const DRAFT = "draft-lease";
const NOW = "2026-12-01T12:00:00Z";
const CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });

type Kind = "document" | "deck";
const deckOf = (first: string, second: string) => {
  const deck = blankSlideDeck("Harbor lease");
  const [slide] = deck.slides;
  return serializeSlideDeck({ ...deck, slides: [{ ...slide, id: "slide-one", subtitle: first }, { ...slide, id: "slide-two", subtitle: second }] });
};
const DOCUMENT = {
  kind: "document" as const,
  box: "Document body",
  account: "<p>Rent is $1.</p><p>Term is one year.</p>",
  live: "<p>Rent is $1.</p><p>Term is two years, says Bea.</p>",
  mine: "<p>Rent is $5, says Alex.</p><p>Term is one year.</p>",
};
const DECK = {
  kind: "deck" as const,
  box: "Title slide subtitle",
  account: deckOf("Rent is $1.", "Term is one year."),
  live: deckOf("Rent is $1.", "Term is two years, says Bea."),
  mine: "Rent is $5, says Alex.",
};

/** A draft Bea works on too: its last saved version, and its live copy. */
function installSharedDraft({ kind, account, live }: { kind: Kind; account: string; live: string }) {
  const server = { live, seq: 3, liveSaves: [] as string[], versionsRead: 0, sharingAsked: false, sharingReady: Promise.resolve() };
  const revision = { draft_id: DRAFT, tenant_id: "tenant-example", owner_user_id: "user-admin", revision: 1, title: "Harbor lease", content: account, content_sha256: "a".repeat(64), sanitizer_version: "sanitized-html-v1", created_at: NOW };
  const document = { id: DRAFT, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title: "Harbor lease", kind, current_revision: 1, created_at: NOW, updated_at: NOW };
  const liveCopy = (client = "client-bea") => ({
    live: { draft_id: DRAFT, kind, seq: server.seq, current_revision: 1, title: "Harbor lease", content: server.live, content_sha256: "b".repeat(64), updated_at: NOW, updated_by_user_id: "user-bea", updated_by_client: client },
    role: "owner",
    updated_by_name: "Bea",
  });
  const saveLive = (body: { client_id: string; content: string }) => {
    server.liveSaves.push(body.content);
    Object.assign(server, { live: body.content, seq: server.seq + 1 });
    return json(liveCopy(body.client_id));
  };
  const answers: Record<string, (init?: RequestInit) => Response | Promise<Response>> = {
    "": () => json({ document, revision }),
    "/sharing": async () => {
      server.sharingAsked = true;
      await server.sharingReady;
      return json({ draft_id: DRAFT, owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [{ id: "user-bea", display_name: "Bea", email: "bea@example.test" }] });
    },
    "/live": (init) => (init?.method === "PUT" ? saveLive(JSON.parse(String(init.body))) : json(liveCopy())),
    "/versions/1": () => {
      server.versionsRead += 1;
      return json({ revision, author_user_id: "user-admin", author_name: "Alex Morgan" });
    },
  };
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/events")) return new Response("", { status: 200, headers: { "Content-Type": "text/event-stream" } });
    const [, rest] = url.split(`/api/drafts/${DRAFT}`);
    if (rest !== undefined && answers[rest]) return answers[rest](init);
    return url.endsWith("/api/drafts") ? json([]) : json({ error: "unexpected" }, 404);
  });
  return server;
}

function type(name: string, html: string) {
  const target = screen.getByRole("textbox", { name });
  fireEvent.focus(target);
  target.innerHTML = html;
  fireEvent.input(target);
  fireEvent.blur(target);
}

beforeEach(() => window.localStorage.clear());

test.each([DOCUMENT, DECK])("words typed into a $kind before the others' live copy arrives are kept beside theirs", async (draft) => {
  const server = installSharedDraft(draft);
  let sharingArrives = () => {};
  server.sharingReady = new Promise((resolve) => { sharingArrives = resolve; });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId={DRAFT} />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: draft.box })).toHaveTextContent("Rent is $1."));
  await waitFor(() => expect(server.sharingAsked).toBe(true));
  type(draft.box, draft.mine);

  await act(async () => { sharingArrives(); });

  await waitFor(() => expect(server.liveSaves.at(-1)).toContain("says Alex"));
  expect(server.liveSaves.at(-1)).toContain("says Bea");
  expect(screen.getByRole("textbox", { name: draft.box })).toHaveTextContent("Rent is $5, says Alex.");
  // What the page was opened with is still at hand: nothing more is read.
  expect(server.versionsRead).toBe(0);
});

test("unsent words opened from Document history join the live copy beside the others' work", async () => {
  const server = installSharedDraft(DOCUMENT);
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([
    { id: "server-draft-lease", title: "Harbor lease", summary: "Saved", sourceLabel: "Account draft", content: DOCUMENT.mine, kind: "document", updatedAt: NOW, status: "complete", serverId: DRAFT, serverRevision: 1, serverSavePending: true },
  ]));
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: /History/i }));
  fireEvent.click(await screen.findByRole("button", { name: /Restore Harbor lease/i }));

  await waitFor(() => expect(server.liveSaves.at(-1)).toContain("says Alex"));
  expect(server.liveSaves.at(-1)).toContain("says Bea");
  const page = screen.getByRole("textbox", { name: "Document body" });
  expect(page).toHaveTextContent("Rent is $5, says Alex.");
  expect(page).toHaveTextContent("Term is two years, says Bea.");
});
