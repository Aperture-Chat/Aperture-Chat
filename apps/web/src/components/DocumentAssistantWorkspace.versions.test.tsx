import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { blankWorkbook, serializeWorkbook } from "../lib/sheet/sheetModel";
import { expectDialogKeyboard } from "../test/dialogKeyboard";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// A draft opened again (after a reload, on another computer) shows the
// versions the account kept: in the history, in Compare, and to bring back.

const DRAFT = "draft-lease";
const NOW = "2026-12-01T12:00:00Z";
type Kind = "document" | "spreadsheet";

const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });

const revision = (number: number, content: string) => ({
  draft_id: DRAFT, tenant_id: "tenant-example", owner_user_id: "user-admin", revision: number, title: "Harbor lease", content,
  content_sha256: String(number).repeat(64), sanitizer_version: "sanitized-html-v1", created_at: NOW,
});
const item = (number: number) => ({ revision: number, title: "Harbor lease", created_at: NOW, content_sha256: String(number).repeat(64), author_user_id: "user-admin", author_name: "Alex Morgan" });

/** The account: one draft with the given versions, oldest first. */
function install(contents: string[], { kind = "document" as Kind, listFails = false, readFails = false } = {}) {
  const account = { listFails, readFails, read: [] as number[] };
  const answers: [RegExp, (match: RegExpMatchArray) => Response][] = [
    [/\/api\/drafts\/draft-lease$/, () => json({
      document: { id: DRAFT, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title: "Harbor lease", kind, current_revision: contents.length, created_at: NOW, updated_at: NOW },
      revision: revision(contents.length, contents.at(-1)!),
    })],
    [/\/versions$/, () => (account.listFails ? json({ detail: "down" }, 503) : json(contents.map((_, index) => item(index + 1)).reverse()))],
    [/\/versions\/(\d+)$/, ([, number]) => {
      account.read.push(Number(number));
      return account.readFails ? json({ detail: "down" }, 503) : json({ revision: revision(Number(number), contents[Number(number) - 1]), author_user_id: "user-admin", author_name: "Alex Morgan" });
    }],
  ];
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    for (const [address, answer] of answers) {
      const match = url.match(address);
      if (match) return answer(match);
    }
    return json({ error: "offline" }, 503);
  });
  return account;
}

async function openAgain(text: string) {
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId={DRAFT} />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent(text));
}

const openHistory = () => fireEvent.click(screen.getByRole("button", { name: "Document history" }));
const versionCards = () => [...document.querySelectorAll(".draft-version-card strong")].map((label) => label.textContent);
const compare = () => screen.getByRole("button", { name: /Compare versions/ });

beforeEach(() => window.localStorage.clear());

const LEASE = ["<p>Rent is $1.</p>", "<p>Rent is $2.</p>", "<p>Rent is $3.</p>"];

test("the history lists every version the account kept, and one can be brought back", async () => {
  const account = install(LEASE);
  await openAgain("Rent is $3.");
  openHistory();
  await waitFor(() => expect(versionCards()).toEqual(["Version 1", "Version 2", "Version 3"]));
  // Their words are read only when they are asked for.
  expect(account.read).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: /Version 1.*Saved by Alex Morgan/ }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Rent is $1."));
  expect(account.read).toEqual([1]);
});

test("Compare works from the account's versions, and the keyboard stays in it", async () => {
  install(LEASE);
  await openAgain("Rent is $3.");
  await waitFor(() => expect(compare()).toBeEnabled());

  await expectDialogKeyboard(compare(), "Visual redline");
  fireEvent.click(compare());
  const redline = await screen.findByRole("dialog", { name: "Visual redline" });
  expect(within(redline).getByLabelText("Version differences")).toHaveTextContent("$2");
  expect(within(redline).getByLabelText("Version differences")).toHaveTextContent("$3");
});

test("a version that cannot be read is said on screen, and the draft stays as it is", async () => {
  install(LEASE, { readFails: true });
  await openAgain("Rent is $3.");
  openHistory();
  fireEvent.click(await screen.findByRole("button", { name: /Version 1/ }));
  expect(await screen.findByText(/^Version 1 could not be loaded/, { selector: ".draft-notice p" })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Rent is $3.");
});

test("when the list cannot be read, the history says so and can try again", async () => {
  const account = install(LEASE, { listFails: true });
  await openAgain("Rent is $3.");
  openHistory();
  expect(await screen.findByText(/Earlier versions could not be loaded/)).toBeVisible();
  account.listFails = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(versionCards()).toEqual(["Version 1", "Version 2", "Version 3"]));
  expect(screen.queryByText(/Earlier versions could not be loaded/)).toBeNull();
});

test("a workbook's earlier versions can be compared too", async () => {
  const workbook = (value: string) => {
    const book = blankWorkbook();
    book.sheets[0].cells.A1 = { v: value };
    return serializeWorkbook(book);
  };
  install([workbook("Partner"), workbook("Associate")], { kind: "spreadsheet" });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" initialServerDraftId={DRAFT} />);
  await waitFor(() => expect(compare()).toBeEnabled());
  fireEvent.click(compare());
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("Partner");
  expect(dialog).toHaveTextContent("Associate");
});
