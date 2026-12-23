import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { blankSlideDeck, serializeSlideDeck } from "../lib/deck/deckModel";
import { blankWorkbook, serializeWorkbook } from "../lib/sheet/sheetModel";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// The session ends while someone is writing in Drafts. They sign in again,
// and the draft opens by its address: with the words they had typed, which
// their account has not received, unless the draft changed meanwhile.

const DRAFT = "draft-lease";
const NOW = "2026-12-01T12:00:00Z";
const CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";
type Kind = "document" | "deck" | "spreadsheet";
type Entry = { id: string; title: string; content: string; serverId?: string | null; serverSavePending?: boolean };

const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
const stored = (): Entry[] => JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "[]");
const holding = (words: string) => stored().filter((entry) => entry.content.includes(words));
const saveStatus = () => screen.getByRole("status", { name: "Save status" });
const box = (name: string) => screen.getByRole("textbox", { name });

/** One draft in the account of the person signed in. */
function installAccount(kind: Kind, content: string) {
  const account = { revision: 1, title: "Harbor lease", content, signedIn: true, people: [] as object[], sent: [] as { expected_revision: number; content: string; title: string }[] };
  const draft = () => ({
    document: { id: DRAFT, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title: account.title, kind, current_revision: account.revision, created_at: NOW, updated_at: NOW },
    revision: { draft_id: DRAFT, tenant_id: "tenant-example", owner_user_id: "user-admin", revision: account.revision, title: account.title, content: account.content, content_sha256: "a".repeat(64), sanitizer_version: "sanitized-html-v1", created_at: NOW },
  });
  const save = (body: { expected_revision: number; content: string; title: string }) => {
    account.sent.push(body);
    if (body.expected_revision !== account.revision) return json({ detail: "Changed elsewhere." }, 409);
    Object.assign(account, { revision: account.revision + 1, title: body.title, content: body.content });
    return json(draft());
  };
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!account.signedIn) return json({ detail: "Sign in again." }, 401);
    if (url.endsWith(`/api/drafts/${DRAFT}/sharing`)) {
      return json({ draft_id: DRAFT, owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: account.people });
    }
    if (url.endsWith(`/api/drafts/${DRAFT}/versions/${account.revision}/match`)) {
      const offered = JSON.parse(String(init?.body));
      return json({ same: offered.title === account.title && offered.content === account.content });
    }
    if (!url.endsWith(`/api/drafts/${DRAFT}`)) return json({ error: "offline" }, 503);
    return init?.method === "PUT" ? save(JSON.parse(String(init.body))) : json(draft());
  });
  return account;
}

type Leave = (label: string, proceed: () => void) => void;

/** Opens the draft by its address, as the app does after signing in. */
async function open(ready: () => void) {
  let guard: Leave | null = null;
  const view = render(
    <DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId={DRAFT} onNavigationGuardChange={(next) => { guard = next; }} />,
  );
  await waitFor(ready);
  await waitFor(() => expect(saveStatus()).toHaveTextContent(/Saved|Local only/));
  return { ...view, leave: (proceed: () => void) => act(() => guard!("sign in again", proceed)) };
}

function type(name: string, html: string) {
  const target = box(name);
  fireEvent.focus(target);
  target.innerHTML = html;
  fireEvent.input(target);
  fireEvent.blur(target);
}

const deckOf = (body: string) => serializeSlideDeck({ ...blankSlideDeck("Harbor lease"), slides: [{ ...blankSlideDeck("Harbor lease").slides[0], subtitle: body }] });
const EDITORS = [
  { kind: "document" as const, content: "<p>Rent is $1.</p>", name: "Document body", typed: "<p>Rent is $2, as agreed today.</p>", words: "Rent is $2, as agreed today." },
  { kind: "deck" as const, content: deckOf("Rent is $1."), name: "Title slide subtitle", typed: "Rent is $2, as agreed today.", words: "Rent is $2, as agreed today." },
];

/** Types while signed out and presses Save version: nothing is sent. */
async function saveWhileSignedOut(account: ReturnType<typeof installAccount>, { name, typed, words, content }: (typeof EDITORS)[number]) {
  const view = await open(() => expect(box(name)).toHaveTextContent("Rent is $1."));
  expect(content).toContain("Rent is $1.");
  account.signedIn = false;
  type(name, typed);
  fireEvent.click(screen.getByRole("button", { name: "Save version" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Local only"));
  await waitFor(() => expect(holding(words)).toHaveLength(1));
  view.unmount();
  account.signedIn = true;
}

beforeEach(() => window.localStorage.clear());

test.each(EDITORS)("a $kind saved while signed out opens again with those words, not yet saved, and saves", async (editor) => {
  const account = installAccount(editor.kind, editor.content);
  await saveWhileSignedOut(account, editor);

  await open(() => expect(box(editor.name)).toHaveTextContent(editor.words));
  expect(saveStatus()).toHaveTextContent("Local only");
  expect(account.sent).toEqual([]);

  fireEvent.click(within(saveStatus()).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  expect(account.sent).toEqual([expect.objectContaining({ expected_revision: 1, content: expect.stringContaining(editor.words) })]);
});

test.each(EDITORS)("a $kind kept on the way to signing in opens again with those words, under its own name", async (editor) => {
  const account = installAccount(editor.kind, editor.content);
  const view = await open(() => expect(box(editor.name)).toHaveTextContent("Rent is $1."));
  type(editor.name, editor.typed);
  let left = false;
  view.leave(() => { left = true; });
  fireEvent.click(await screen.findByRole("button", { name: "Save copy and continue" }));
  expect(left).toBe(true);
  view.unmount();

  await open(() => expect(box(editor.name)).toHaveTextContent(editor.words));
  expect(saveStatus()).toHaveTextContent("Local only");
  expect(screen.getByLabelText(/^(Document|Deck) title$/)).toHaveValue("Harbor lease");
  // The words are kept once, now as the draft's own.
  expect(holding(editor.words)).toEqual([expect.objectContaining({ title: "Harbor lease", serverId: DRAFT, serverSavePending: true })]);

  fireEvent.click(within(saveStatus()).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(saveStatus()).toHaveTextContent("Saved"));
  expect(account).toMatchObject({ revision: 2, title: "Harbor lease", content: expect.stringContaining(editor.words) });
});

test("a workbook's unsent changes open again too", async () => {
  const book = (value: string) => {
    const workbook = blankWorkbook();
    workbook.sheets[0].cells.A1 = { v: value };
    return serializeWorkbook(workbook);
  };
  installAccount("spreadsheet", book("Rent 1"));
  window.localStorage.setItem(CACHE_KEY, JSON.stringify([
    { id: "server-draft-lease", title: "Harbor lease", summary: "Saved", sourceLabel: "Account draft", content: book("Rent 2"), kind: "spreadsheet", updatedAt: NOW, status: "complete", serverId: DRAFT, serverRevision: 1, serverSavePending: true },
  ]));
  await open(() => expect(document.body).toHaveTextContent("Rent 2"));
  expect(saveStatus()).toHaveTextContent("Local only");
});

test("a draft that changed meanwhile opens as the account has it, keeps the unsent words, and says where", async () => {
  const [editor] = EDITORS;
  const account = installAccount(editor.kind, editor.content);
  await saveWhileSignedOut(account, editor);
  Object.assign(account, { revision: 2, content: "<p>Rent is $9, from the other computer.</p>" });

  await open(() => expect(box(editor.name)).toHaveTextContent("Rent is $9, from the other computer."));
  expect(holding(editor.words)).toHaveLength(1);
  expect(account.sent).toEqual([]);
  expect(await screen.findByText(/Your earlier edits on this device weren't lost — you can find them in Document history/, { selector: ".draft-notice p" })).toBeVisible();
});

test("a draft other people work on opens as they left it, with the unsent words kept and said", async () => {
  const [editor] = EDITORS;
  const account = installAccount(editor.kind, editor.content);
  await saveWhileSignedOut(account, editor);
  account.people = [{ id: "user-bea", display_name: "Bea", email: "bea@example.test" }];

  await open(() => expect(box(editor.name)).toHaveTextContent("Rent is $1."));
  expect(holding(editor.words)).toHaveLength(1);
  expect(await screen.findByText(/Your earlier edits on this device weren't lost — you can find them in Document history/, { selector: ".draft-notice p" })).toBeVisible();
});

test("a save the account received, though this browser never heard so, opens as saved with nothing to warn of", async () => {
  const [editor] = EDITORS;
  const account = installAccount(editor.kind, editor.content);
  await saveWhileSignedOut(account, editor);
  Object.assign(account, { revision: 2, content: editor.typed });

  await open(() => expect(saveStatus()).toHaveTextContent("Saved"));
  expect(box(editor.name)).toHaveTextContent(editor.words);
  expect(document.querySelectorAll(".draft-notice")).toHaveLength(0);
  expect(holding(editor.words)).toEqual([expect.objectContaining({ title: "Harbor lease", serverId: DRAFT })]);
  expect(holding(editor.words)[0].serverSavePending).toBeFalsy();
});
