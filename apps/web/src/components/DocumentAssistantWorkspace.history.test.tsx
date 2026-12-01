import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { sampleData } from "../data/sampleData";
import { DocumentAssistantWorkspace } from "./DocumentAssistantWorkspace";

// Results a sighted person must be able to see: a history change that worked
// or failed, the delete-draft dialog while it deletes, and a layout request
// that was declined. Before, these were written only to a line that screen
// readers hear.

const CACHE_KEY = "aperture-drafts-cache-v2:tenant-example:user-admin";
const CONFLICT = "This draft changed elsewhere. Reopen it before changing its history.";
const FAILED = "Could not update draft history. Your draft was kept; please retry.";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

type Change = (method: string) => Promise<Response> | Response;

/** A workspace whose history holds one draft. `account` true makes it a draft
 * saved to the account, so archiving and deleting it go to the API. */
function renderHistory({ account = true, change = () => json({}) as Response | Promise<Response> }: { account?: boolean; change?: Change } = {}) {
  window.localStorage.setItem(
    CACHE_KEY,
    JSON.stringify([
      {
        id: "history-lease",
        title: "Lease summary",
        content: "<h1>Lease summary</h1><p>Synthetic text.</p>",
        summary: "A saved test draft",
        sourceLabel: "Local draft",
        updatedAt: new Date().toISOString(),
        status: "complete",
        ...(account ? { serverId: "draft-lease", serverRevision: 2 } : {}),
      },
    ]),
  );
  const fetchMock = globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void };
  fetchMock.mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/api/drafts/draft-lease") && method !== "GET") return change(method);
    return json({ error: "offline" }, 503);
  });
  render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Document history" }));
  return screen.getByLabelText("Draft history");
}

function openDeleteDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Delete Lease summary" }));
  return screen.getByRole("dialog", { name: "Delete draft" });
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("aperture-ask-when-unclear-user-admin", "off");
});

describe("a history change that fails says so where the person acted", () => {
  test("an archive the account refuses shows the reason at the top of the history list", async () => {
    const history = renderHistory({ change: () => json({ detail: "Revision conflict" }, 409) });

    fireEvent.click(screen.getByRole("button", { name: "Archive Lease summary" }));

    const alert = await within(history).findByRole("alert");
    expect(alert).toHaveTextContent(CONFLICT);
    expect(screen.getByRole("button", { name: /Restore Lease summary from document history/ })).toBeInTheDocument();
  });

  test("a server failure is told apart from a conflict, and the next change clears the old reason", async () => {
    let fail = true;
    const history = renderHistory({ change: () => (fail ? json({ detail: "boom" }, 500) : json({})) });

    fireEvent.click(screen.getByRole("button", { name: "Archive Lease summary" }));
    expect(await within(history).findByRole("alert")).toHaveTextContent(FAILED);

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Archive Lease summary" }));
    await waitFor(() => expect(within(history).queryByRole("alert")).not.toBeInTheDocument());
  });

  test("a delete that fails shows the reason inside the dialog, and the dialog stays open", async () => {
    const history = renderHistory({ change: () => json({ detail: "Revision conflict" }, 409) });
    const dialog = openDeleteDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(CONFLICT);
    expect(screen.getByRole("dialog", { name: "Delete draft" })).toBe(dialog);
    // Said once, where the person is looking.
    expect(within(history).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete draft" })).toBeEnabled();

    // Closing the dialog clears the reason; reopening starts clean.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(history).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(openDeleteDialog()).queryByRole("alert")).not.toBeInTheDocument();
  });

  test("opening the delete dialog clears an earlier history error", async () => {
    const history = renderHistory({ change: () => json({ detail: "boom" }, 500) });
    fireEvent.click(screen.getByRole("button", { name: "Archive Lease summary" }));
    await within(history).findByRole("alert");

    const dialog = openDeleteDialog();

    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(history).queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("a history change that works is shown, not only announced", () => {
  test.each([
    ["archiving", "Archive Lease summary", "Draft archived. Open Archived to restore it."],
  ])("%s shows its sentence in the rail", async (_name, button, sentence) => {
    renderHistory({ account: false });

    fireEvent.click(screen.getByRole("button", { name: button }));

    await waitFor(() => expect(document.querySelector(".draft-rail-notice")).toHaveTextContent(sentence));
  });

  test("returning a draft to history and deleting it show their sentences too", async () => {
    renderHistory({ account: false });
    fireEvent.click(screen.getByRole("button", { name: "Archive Lease summary" }));
    await waitFor(() => expect(document.querySelector(".draft-rail-notice")).toHaveTextContent("Draft archived."));

    fireEvent.click(screen.getByRole("button", { name: "Archived", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Unarchive Lease summary" }));
    await waitFor(() => expect(document.querySelector(".draft-rail-notice")).toHaveTextContent("Draft returned to history."));

    fireEvent.click(screen.getByRole("button", { name: "Active", exact: true }));
    fireEvent.click(within(openDeleteDialog()).getByRole("button", { name: "Delete draft" }));
    await waitFor(() =>
      expect(document.querySelector(".draft-rail-notice")).toHaveTextContent(
        "Draft deleted from history. The open editor remains available as a working copy.",
      ),
    );
    expect(screen.queryByRole("dialog", { name: "Delete draft" })).not.toBeInTheDocument();
  });
});

describe("the delete-draft dialog", () => {
  test("is a standard confirm dialog at document level, with Cancel and a danger Delete in an action row", () => {
    renderHistory();
    const dialog = openDeleteDialog();

    const backdrop = dialog.parentElement!;
    expect(backdrop).toHaveClass("modal-backdrop");
    expect(backdrop.parentElement).toBe(document.body);
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const remove = within(dialog).getByRole("button", { name: "Delete draft" });
    expect(cancel).toHaveClass("secondary-button");
    expect(remove).toHaveClass("danger-button");
    expect(cancel.parentElement).toHaveClass("modal-actions");
    expect(remove.parentElement).toBe(cancel.parentElement);
    // Wording is unchanged.
    expect(within(dialog).getByRole("heading", { name: "Delete Lease summary?" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "This removes this draft and its saved revisions from your account and this browser. This cannot be undone. Archive it to keep it for later.",
    );
  });

  test("clicking outside it or pressing Escape closes it, and clicking inside does not", () => {
    renderHistory();

    let dialog = openDeleteDialog();
    fireEvent.click(dialog);
    expect(screen.getByRole("dialog", { name: "Delete draft" })).toBeInTheDocument();
    fireEvent.click(dialog.parentElement!);
    expect(screen.queryByRole("dialog", { name: "Delete draft" })).not.toBeInTheDocument();

    dialog = openDeleteDialog();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Delete draft" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Restore Lease summary from document history/ })).toBeInTheDocument();
  });

  test("while the deletion is in flight it cannot be closed, and both buttons wait", async () => {
    let finish: (response: Response) => void = () => undefined;
    renderHistory({ change: () => new Promise<Response>((resolve) => { finish = resolve; }) });
    const dialog = openDeleteDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled());
    expect(within(dialog).getByRole("button", { name: /Delet/ })).toBeDisabled();

    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(dialog.parentElement!);
    expect(screen.getByRole("dialog", { name: "Delete draft" })).toBe(dialog);

    await act(async () => finish(json({})));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete draft" })).not.toBeInTheDocument());
  });
});

describe("a layout request on a paper set in MLA layout", () => {
  test("shows the request and the answer in the rail", async () => {
    (globalThis.fetch as unknown as { mockImplementation: (implementation: typeof fetch) => void }).mockImplementation(
      async () => json({ error: "offline" }, 503),
    );
    render(<DocumentAssistantWorkspace data={sampleData} brandName="Aperture Chat" />);
    const editor = screen.getByRole("textbox", { name: "Document body" });
    editor.innerHTML = '<div class="document-mla-text"><p>An MLA paper about lighthouses.</p></div>';
    fireEvent.input(editor);

    fireEvent.change(screen.getByLabelText("Ask the document assistant"), { target: { value: "make it single spaced" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply instruction" }));

    const rail = screen.getByRole("region", { name: "Draft assistant activity" });
    expect(await within(rail).findByText("make it single spaced")).toBeInTheDocument();
    expect(
      within(rail).getByText(
        "This paper is set in MLA layout (12-point Times New Roman, double spaced); its layout is not changed here.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Ask the document assistant")).toHaveValue("");
  });
});
