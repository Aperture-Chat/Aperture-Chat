import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { AuthScreen } from "./components/AuthScreen";
import { sampleData } from "./data/sampleData";
import { mapConnectorConfigRecordToConnector, setSessionToken } from "./lib/api";
import type { ConnectorConfigRecord } from "./lib/types";

// Pages that load on first visit are loaded up front, so each test draws
// them as it did when they were part of the main bundle.
beforeAll(() => preloadAllViewChunks(), 120_000);

const SESSION_STORAGE_KEY = "aperture-session-user-id";
const DARK_MODE_STORAGE_KEY = "aperture-dark-mode";

test("console switches retain their track and keyboard focus between sections", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return url.includes("/api/bootstrap")
      ? new Response(JSON.stringify(sampleData), { status: 200, headers: { "Content-Type": "application/json" } })
      : new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  render(<App />);
  const primary = await screen.findByRole("navigation", { name: "Primary" });
  fireEvent.click(within(primary).getByRole("link", { name: "Agents" }));
  const track = await screen.findByRole("group", { name: "Agent workspace sections" });
  const agents = within(track).getByRole("button", { name: "Agents", exact: true });
  fireEvent.keyDown(agents, { key: "ArrowRight" });
  const automations = within(track).getByRole("button", { name: "Automations", exact: true });
  expect(await screen.findByRole("button", { name: "New automation" })).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Agent workspace sections" })).toBe(track);
  expect(automations).toHaveFocus();
  expect(track).toHaveAttribute("data-active-index", "1");
  fireEvent.keyDown(automations, { key: "Home" });
  expect(await screen.findByRole("button", { name: "New Agent" })).toBeInTheDocument();
  expect(agents).toHaveFocus();
  expect(track).toHaveAttribute("data-active-index", "0");

  fireEvent.click(within(primary).getByRole("link", { name: "Library" }));
  const library = await screen.findByRole("group", { name: "Library sections" });
  fireEvent.keyDown(within(library).getByRole("button", { name: "Knowledge", exact: true }), { key: "End" });
  expect(library).toHaveAttribute("data-active-index", "1");
  expect(within(library).getByRole("button", { name: "Tools", exact: true })).toHaveFocus();
});

function fileListForInput(files: File[]): FileList {
  const fileList = {
    length: files.length,
    item: (index: number) => files[index] ?? null,
    ...files,
  };
  return fileList as unknown as FileList;
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-admin");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  window.history.pushState({}, "", "/");
});

test("renders Aperture Chat shell with intentional empty chat history", async () => {
  render(<App />);
  // Scope to the sidebar logo: the transient session-restore screen also
  // shows the brand while bootstrap data loads. The default wordmark spells
  // the name, so it is not repeated as text.
  await waitFor(() =>
    expect(document.querySelector(".sidebar .logo img")).toHaveAttribute("src", "/brand/aperture-chat-logo.png"),
  );
  expect(document.querySelector(".sidebar .logo")).toHaveAttribute("aria-label", "Aperture Chat");
  expect(document.querySelector(".sidebar .logo-word")).toBeNull();
  expect(screen.queryByText("Group access enforced")).not.toBeInTheDocument();
  expect(
    screen.queryByText("Review a contract for risk"),
  ).not.toBeInTheDocument();
  expect(
    await screen.findByRole("button", { name: "Select model" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByLabelText("Open session controls"),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Session info" }));
  expect(await screen.findByText("Session details")).toBeInTheDocument();
  expect(screen.getByText("Session summary")).toBeInTheDocument();
  expect(
    screen.queryByText("Secrets hidden by org policy"),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("View full audit log")).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Open session controls"),
  ).not.toBeInTheDocument();
  // No demo chats are seeded — the always-visible history shows one empty
  // state instead of empty Pinned/Recent placeholders.
  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  expect(
    await within(sidebar).findByText("Your conversations will appear here."),
  ).toBeInTheDocument();
  expect(within(sidebar).queryByRole("group", { name: "Pinned" })).not.toBeInTheDocument();
});

test("persists dark mode preference across app reloads", async () => {
  const firstRender = render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Dark mode" }));

  expect(window.localStorage.getItem(DARK_MODE_STORAGE_KEY)).toBe("true");
  expect(document.documentElement).toHaveClass("theme-dark");
  expect(
    await screen.findByRole("button", { name: "Light mode" }),
  ).toBeInTheDocument();

  firstRender.unmount();
  render(<App />);

  expect(await screen.findByRole("button", { name: "Light mode" })).toBeInTheDocument();
  expect(document.documentElement).toHaveClass("theme-dark");
});

test("Help lets a user submit a platform issue with an optional screenshot", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/issue-reports/mine")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/issue-reports")) {
      return new Response(
        JSON.stringify({
          id: "issue-test",
          number: 7,
          kind: "bug",
          priority: "high",
          status: "new",
          tenant_id: sampleData.currentTenant.id,
          user_id: sampleData.me.id,
          user_name: sampleData.me.display_name,
          subject: "Knowledge row is mislabeled",
          body: "The group share still shows one user.",
          screenshot_filename: "knowledge.png",
          screenshot_mime_type: "image/png",
          screenshot_size_bytes: 3,
          created_at: "2026-08-20T18:00:00Z",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ error: "offline" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Help" }));
  expect(await screen.findByRole("dialog", { name: "Help" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Report a problem\s*Report an issue/i }));

  const reportDialog = await screen.findByRole("dialog", { name: "Report a problem" });
  expect(reportDialog).toBeInTheDocument();
  fireEvent.click(within(reportDialog).getByRole("radio", { name: "Blocking me" }));
  fireEvent.change(within(reportDialog).getByLabelText("Subject"), {
    target: { value: "Knowledge row is mislabeled" },
  });
  fireEvent.change(within(reportDialog).getByLabelText("Message"), {
    target: { value: "The group share still shows one user." },
  });
  fireEvent.change(within(reportDialog).getByLabelText(/Screenshot \(optional\)/i), {
    target: { files: fileListForInput([new File(["png"], "knowledge.png", { type: "image/png" })]) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send report" }));

  expect(await screen.findByText("Report #7 sent")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /View status/i })).toBeInTheDocument();
  const request = fetchMock.mock.calls.find(
    ([input, init]) => String(input).endsWith("/api/issue-reports") && init?.method === "POST",
  );
  expect(request).toBeDefined();
  const form = request?.[1]?.body as FormData;
  expect(form.get("subject")).toBe("Knowledge row is mislabeled");
  expect(form.get("body")).toBe("The group share still shows one user.");
  expect(form.get("kind")).toBe("bug");
  expect(form.get("priority")).toBe("high");
  expect(JSON.parse(String(form.get("diagnostics")))).toMatchObject({ route: expect.any(String) });
  expect((form.get("screenshot") as File).name).toBe("knowledge.png");
});

test("connector config mapping does not mark metadata-only connectors as configured", () => {
  const record: ConnectorConfigRecord = {
    id: "conncfg-test",
    tenant_id: "tenant-example",
    connector_id: "box",
    enabled: true,
    auth_type: "developer-token",
    scopes: ["root_readwrite"],
    settings: {
      folder_id: "12345",
      sync_status: "idle",
      last_sync: "Never",
    },
    secret_set: false,
    masked_secret: null,
  };

  expect(mapConnectorConfigRecordToConnector(record)).toMatchObject({
    auth_status: "needs-credentials",
    sync_status: "idle",
    last_sync: "Never",
  });
});

test("opens the document assistant from the Drafts navigation item", async () => {
  render(<App />);

  fireEvent.click(await screen.findByRole("link", { name: "Drafts" }));

  expect(
    await screen.findByRole("heading", { name: "Document Assistant" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Document title")).toHaveValue("Untitled Draft");
  expect(screen.getByRole("textbox", { name: "Document body" }).textContent).toBe("");

  fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
  expect(
    await screen.findByRole("heading", { name: /Good (morning|afternoon|evening), |Burning the midnight oil, / }),
  ).toBeInTheDocument();
});

test("Drafts navigation keeps edits until the user explicitly discards them", async () => {
  render(<App />);

  const draftsButton = await screen.findByRole("link", { name: "Drafts" });
  fireEvent.click(draftsButton);

  const editedText = "Manual draft text that must survive accidental navigation.";
  const editor = await screen.findByRole("textbox", { name: "Document body" });
  editor.innerHTML = `<p>${editedText}</p>`;
  fireEvent.input(editor);
  expect(screen.getByText("Draft edited manually.")).toBeInTheDocument();

  fireEvent.click(draftsButton);

  const confirmation = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  expect(editor.textContent).toBe(editedText);
  fireEvent.click(within(confirmation).getByRole("button", { name: "Keep editing" }));
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent(editedText);
  fireEvent.click(draftsButton);
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", { name: "Discard and continue" }));

  const freshEditor = await screen.findByRole("textbox", { name: "Document body" });
  expect(screen.getByLabelText("Document title")).toHaveValue("Untitled Draft");
  expect(freshEditor.textContent).toBe("");
  expect(freshEditor).not.toHaveTextContent(editedText);
  expect(screen.queryByText("Draft edited manually.")).not.toBeInTheDocument();
});

test("global New chat navigation preserves an unsaved draft recovery copy", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("link", { name: "Drafts" }));
  const editor = await screen.findByRole("textbox", { name: "Document body" });
  editor.innerHTML = "<p>Keep this draft when starting a chat.</p>";
  fireEvent.input(editor);
  fireEvent.change(screen.getByLabelText("Document title"), { target: { value: "Research notes" } });

  fireEvent.click(screen.getByRole("button", { name: "New chat", exact: true }));
  const confirmation = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  expect(editor.textContent).toBe("Keep this draft when starting a chat.");
  fireEvent.click(within(confirmation).getByRole("button", { name: "Save copy and continue" }));
  expect(await screen.findByRole("button", { name: "Select model" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("link", { name: "Drafts" }));
  fireEvent.click((await screen.findAllByRole("button", { name: "Document history" }))[0]);
  fireEvent.click(await screen.findByRole("button", { name: /Restore Research notes \(unsaved copy\) from document history/ }));
  expect(await screen.findByRole("textbox", { name: "Document body" })).toHaveTextContent("Keep this draft when starting a chat.");
});

test("voluntary sign-out keeps a dirty draft open until confirmed", async () => {
  const originalFetch = globalThis.fetch;
  const logout = vi.fn(async () => new Response(JSON.stringify({ status: "logged_out" }), { status: 200 }));
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).includes("/api/auth/logout") ? logout() : originalFetch(input, init)));
  render(<App />);
  fireEvent.click(await screen.findByRole("link", { name: "Drafts" }));
  fireEvent.change(await screen.findByLabelText("Document title"), { target: { value: "Unsaved title" } });
  setSessionToken("draft-browser-session");
  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Sign out/ }));
  const confirmation = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe("user-admin");
  expect(logout).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "Account" })).not.toBeInTheDocument();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Keep editing" }));
  expect(screen.getByLabelText("Document title")).toHaveValue("Unsaved title");
  expect(logout).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Sign out/ }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Unsaved draft edits" })).getByRole("button", { name: "Discard and continue" }));
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  await waitFor(() => expect(logout).toHaveBeenCalledOnce());
});

test("opening a draft search result waits for recovery before replacing the editor", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/search?")) return json({ query: "policy", sections: [{
      kind: "draft", title: "Drafts", results: [{ id: "draft-policy", kind: "draft", title: "Policy memo",
        snippet: "Saved policy document", score: 1, metadata: {}, navigation: { view: "drafts", draft_id: "draft-policy" } }],
    }] });
    if (url.endsWith("/api/drafts/draft-policy")) return json({
      document: { id: "draft-policy", tenant_id: sampleData.currentTenant.id, owner_user_id: "user-admin", matter_id: null,
        title: "Policy memo", current_revision: 1, created_at: "2026-09-04T12:00:00Z", updated_at: "2026-09-04T12:00:00Z" },
      revision: { draft_id: "draft-policy", tenant_id: sampleData.currentTenant.id, owner_user_id: "user-admin", revision: 1,
        title: "Policy memo", content: "<p>Saved policy content.</p>", content_sha256: "synthetic", sanitizer_version: "sanitized-html-v1", created_at: "2026-09-04T12:00:00Z" },
    });
    return new Response("Unavailable", { status: 503 });
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("link", { name: "Drafts" }));
  fireEvent.change(await screen.findByLabelText("Document title"), { target: { value: "Unfinished research" } });
  fireEvent.click(screen.getByRole("button", { name: "Search", exact: true }));
  fireEvent.change(within(screen.getByRole("dialog", { name: "Search past work" })).getByRole("combobox"), { target: { value: "policy" } });
  fireEvent.click(await screen.findByRole("option", { name: /Policy memo/ }));
  const confirmation = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  expect(screen.getByLabelText("Document title")).toHaveValue("Unfinished research");
  expect(screen.queryByRole("dialog", { name: "Search past work" })).not.toBeInTheDocument();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Discard and continue" }));
  await waitFor(() => expect(screen.getByLabelText("Document title")).toHaveValue("Policy memo"));
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveTextContent("Saved policy content.");
});

test("transferring a chat response after opening a saved draft does not reopen that draft", async () => {
  window.localStorage.setItem("aperture-chats-v2-user-admin", JSON.stringify([{
    id: "thread-research", owner_user_id: "user-admin", title: "Research response",
    model_id: "gpt-4o-mini", group_id: "group-litigation", pinned: false, used_agent: false,
    updated_at: "12:00 PM", messages: [
      { id: "response-research", role: "assistant", content: "New research to transfer into a separate draft.", createdAt: "12:00 PM", status: "ok" },
    ],
  }]));
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/search?")) return json({ query: "policy", sections: [{
      kind: "draft", title: "Drafts", results: [{ id: "draft-policy", kind: "draft", title: "Policy memo",
        snippet: "Saved policy document", score: 1, metadata: {}, navigation: { view: "drafts", draft_id: "draft-policy" } }],
    }] });
    if (url.endsWith("/api/drafts/draft-policy")) return json({
      document: { id: "draft-policy", tenant_id: sampleData.currentTenant.id, owner_user_id: "user-admin", matter_id: null,
        title: "Policy memo", current_revision: 1, created_at: "2026-09-04T12:00:00Z", updated_at: "2026-09-04T12:00:00Z" },
      revision: { draft_id: "draft-policy", tenant_id: sampleData.currentTenant.id, owner_user_id: "user-admin", revision: 1,
        title: "Policy memo", content: "<p>Saved policy content.</p>", content_sha256: "synthetic", sanitizer_version: "sanitized-html-v1", created_at: "2026-09-04T12:00:00Z" },
    });
    return new Response("Unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Research response", exact: true }));
  expect(await screen.findByRole("button", { name: "Transfer response to Drafts" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Search", exact: true }));
  fireEvent.change(within(screen.getByRole("dialog", { name: "Search past work" })).getByRole("combobox"), { target: { value: "policy" } });
  fireEvent.click(await screen.findByRole("option", { name: /Policy memo/ }));
  await waitFor(() => expect(screen.getByLabelText("Document title")).toHaveValue("Policy memo"));
  fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
  fireEvent.click(await screen.findByRole("button", { name: "Transfer response to Drafts" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /^Word document/ }));

  const editor = await screen.findByRole("textbox", { name: "Document body" });
  expect(screen.getByLabelText("Document title")).toHaveValue("Research response");
  expect(editor).toHaveTextContent("New research to transfer into a separate draft.");
  expect(editor).not.toHaveTextContent("Saved policy content.");
  expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/api/drafts/draft-policy"))).toHaveLength(1);
});

test("the unsaved-draft confirmation keeps focus when the search shortcut is pressed", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("link", { name: "Drafts" }));
  fireEvent.change(await screen.findByLabelText("Document title"), { target: { value: "Unfinished research" } });
  fireEvent.click(screen.getByRole("button", { name: "New chat", exact: true }));
  const confirmation = await screen.findByRole("dialog", { name: "Unsaved draft edits" });
  const keepEditing = within(confirmation).getByRole("button", { name: "Keep editing" });
  keepEditing.focus();

  for (const modifiers of [{ ctrlKey: true }, { metaKey: true }]) {
    fireEvent.keyDown(keepEditing, { key: "k", ...modifiers });
    expect(screen.queryByRole("dialog", { name: "Search past work" })).not.toBeInTheDocument();
    expect(confirmation).toBeInTheDocument();
    expect(keepEditing).toHaveFocus();
  }
  fireEvent.click(keepEditing);
  expect(screen.getByLabelText("Document title")).toHaveValue("Unfinished research");
});

test.each(["ChatFortAI Chat", "", "   "])("uses tenant branding for the empty chat workspace with name %j", async (name) => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(
        JSON.stringify({
          ...sampleData,
          currentTenant: {
            ...sampleData.currentTenant,
            chat_brand_name: name,
            logo_url: "/brand-logo.png",
            icon_url: "/brand-icon.png",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(
    await screen.findByRole("heading", {
      name: /Good (morning|afternoon|evening), |Burning the midnight oil, /,
    }),
  ).toBeInTheDocument();
  // The tenant brand now lives in the tagline (the heading is the greeting).
  // An empty name leaves the logo to stand alone.
  const identity = document.querySelector(".empty-brand-identity") as HTMLElement;
  expect(identity).toHaveClass("has-logo-image");
  const emptyLogo =
    document.querySelector<HTMLImageElement>(".empty-brand-logo");
  expect(emptyLogo).toHaveAttribute("src", "/brand-logo.png");
  if (name.trim()) {
    expect(within(identity).getByText(name)).toBeInTheDocument();
    expect(screen.getByText(/ask ChatFortAI Chat anything/)).toBeInTheDocument();
  } else {
    expect(identity.textContent).toBe("");
    expect(emptyLogo).toHaveAttribute("alt", "Aperture Chat");
    expect(screen.getByText(/ask anything/)).toBeInTheDocument();
  }
  await waitFor(() => expect(document.title).toBe(name.trim() || "Aperture Chat"));
});

test("image-only sign-in branding names the product, not the organization", async () => {
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/auth/options")) {
      return new Response(
        JSON.stringify({
          local_auth_enabled: true,
          password_auth_enabled: true,
          bootstrap_required: false,
          providers: [],
          tenant_branding: {
            ...sampleData.currentTenant,
            name: "New Organization",
            chat_brand_name: "",
            logo_url: "/wordmark.png",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  }));

  render(<App />);

  await waitFor(() => expect(document.querySelector(".auth-brand-mark img")).toHaveAttribute("src", "/wordmark.png"));
  expect(screen.getByText("New to Aperture Chat?")).toBeInTheDocument();
  expect(screen.queryByText(/New Organization/)).not.toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("Aperture Chat"));
});

test("uses auth-options tenant branding on the sign-in screen", async () => {
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  // Probes for the favicon square check: the icon passes, so the full
  // wordmark is never even tried as a favicon.
  const probed: string[] = [];
  vi.stubGlobal("Image", class {
    naturalWidth = 256;
    naturalHeight = 256;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(value: string) {
      probed.push(value);
      queueMicrotask(() => this.onload?.());
    }
  });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/auth/options")) {
      return new Response(
        JSON.stringify({
          local_auth_enabled: true,
          password_auth_enabled: true,
          bootstrap_required: false,
          providers: [],
          tenant_branding: {
            ...sampleData.currentTenant,
            chat_brand_name: "Example AI",
            logo_url: "/example-logo.png",
            icon_url: "/example-icon.png",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByText("Example AI")).toBeInTheDocument();
  expect(
    screen.getByText("Use your email and password to pick up where you left off."),
  ).toBeInTheDocument();
  const authLogo = document.querySelector<HTMLImageElement>(".auth-brand-mark img");
  expect(authLogo).toHaveAttribute("src", "/example-logo.png");
  expect(document.querySelector(".auth-brand")).toHaveClass("has-logo-image");
  await waitFor(() => expect(document.querySelector('link[rel="icon"]')).toHaveAttribute("href", "/example-icon.png"));
  expect(probed).toContain("/example-icon.png");
  expect(probed).not.toContain("/example-logo.png");
  await waitFor(() => expect(document.title).toBe("Example AI"));
});

test("Continue with SSO sends the browser to the identity provider's authorize URL", async () => {
  const redirectSpy = vi.fn();
  render(
    <AuthScreen
      authOptions={{
        local_auth_enabled: true,
        providers: [
          {
            id: "sso-entra-example",
            name: "Microsoft Entra ID",
            provider: "entra",
            protocol: "OIDC",
            tenant_id: "tenant-example",
            domains: ["example.com"],
            enforced: true,
            start_url: "/api/auth/sso/sso-entra-example/authorize",
          },
        ],
      }}
      onSsoRedirect={redirectSpy}
    />,
  );

  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "jane.smith@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Continue with SSO/i }));

  expect(redirectSpy).toHaveBeenCalledTimes(1);
  const target = String(redirectSpy.mock.calls[0][0]);
  expect(target).toContain("/api/auth/sso/sso-entra-example/authorize");
  expect(target).toContain("return_to=");
});

test("SSO stays a redirect even when the email domain mismatches (with an honest warning)", async () => {
  const redirectSpy = vi.fn();
  render(
    <AuthScreen
      authOptions={{
        local_auth_enabled: true,
        providers: [
          {
            id: "sso-entra-example",
            name: "Microsoft Entra ID",
            provider: "entra",
            protocol: "OIDC",
            tenant_id: "tenant-example",
            domains: ["example.com"],
            enforced: true,
          },
        ],
      }}
      onSsoRedirect={redirectSpy}
    />,
  );

  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "someone@other-company.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Continue with SSO/i }));

  expect(redirectSpy).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toHaveTextContent(/configured for example.com/i);
});

test("returning from the SSO callback with a session token signs the user in", async () => {
  window.localStorage.clear();
  setSessionToken(null);
  const jane =
    sampleData.users.find((user) => user.id === "user-jane") ?? sampleData.me;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/session")) {
        const headers = new Headers(init?.headers);
        if (headers.get("x-aperture-session") !== "signed-test-session-token") {
          return new Response(JSON.stringify({ detail: "Session is invalid or expired." }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            user: jane,
            session: {
              user_id: jane.id,
              auth_method: "sso",
              sso_config_id: "sso-entra-example",
            },
            bootstrap: {
              ...sampleData,
              me: jane,
              providerKeys: [],
              visibleUsers: sampleData.users.filter(
                (user) => user.role !== "PLATFORM_OWNER",
              ),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/first-run-guide/seen")) {
        return new Response(
          JSON.stringify({ ...jane, first_run_guide_seen_at: "2026-07-05T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/options")) {
        return new Response(
          JSON.stringify({ local_auth_enabled: true, providers: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 503 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  window.history.pushState({}, "", "/#sso_session=signed-test-session-token");

  render(<App />);

  await waitFor(() =>
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe(jane.id),
  );
  expect(await screen.findByLabelText("Message")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: /A good place to begin|Build your team's workspace/ })).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss welcome" }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(true),
  );
  expect(screen.queryByRole("dialog", { name: "Help" })).not.toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-session-token")).toBe("signed-test-session-token");
  expect(window.location.hash).toBe("");
  setSessionToken(null);
});

test("returning with a stored session token resumes and rotates it", async () => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-jane");
  setSessionToken("stale-but-valid-session-token");
  const jane =
    sampleData.users.find((user) => user.id === "user-jane") ?? sampleData.me;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/session")) {
        const headers = new Headers(init?.headers);
        const presented = headers.get("x-aperture-session");
        if (
          presented !== "stale-but-valid-session-token" &&
          presented !== "rotated-session-token"
        ) {
          return new Response(
            JSON.stringify({ detail: "Session is invalid or expired." }),
            { status: 401 },
          );
        }
        return new Response(
          JSON.stringify({
            user: jane,
            session: {
              user_id: jane.id,
              auth_method: "local",
              sso_config_id: null,
              token: "rotated-session-token",
              expires_at: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
            },
            bootstrap: {
              ...sampleData,
              me: jane,
              providerKeys: [],
              visibleUsers: sampleData.users.filter(
                (user) => user.role !== "PLATFORM_OWNER",
              ),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/options")) {
        return new Response(
          JSON.stringify({ local_auth_enabled: true, providers: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 503 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByLabelText("Message")).toBeInTheDocument();
  await waitFor(() =>
    expect(window.localStorage.getItem("aperture-session-token")).toBe(
      "rotated-session-token",
    ),
  );
  expect(
    fetchMock.mock.calls.some(([input]) =>
      String(input).includes("/api/bootstrap"),
    ),
  ).toBe(false);
  setSessionToken(null);
});

test("first admin sign-in lands on chat without auto-opened documentation", async () => {
  window.localStorage.clear();
  setSessionToken(null);
  const admin = sampleData.me;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/session")) {
        const headers = new Headers(init?.headers);
        if (headers.get("x-aperture-session") !== "admin-doc-session") {
          return new Response(JSON.stringify({ detail: "Session is invalid or expired." }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            user: admin,
            session: {
              user_id: admin.id,
              auth_method: "sso",
              sso_config_id: "sso-entra-example",
            },
            bootstrap: {
              ...sampleData,
              me: admin,
              providerKeys: [],
              visibleUsers: sampleData.users.filter((user) => user.role !== "PLATFORM_OWNER"),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/first-run-guide/seen")) {
        return new Response(
          JSON.stringify({ ...admin, first_run_guide_seen_at: "2026-07-05T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/options")) {
        return new Response(
          JSON.stringify({ local_auth_enabled: true, providers: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 503 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  window.history.pushState({}, "", "/#sso_session=admin-doc-session");

  render(<App />);

  expect(await screen.findByLabelText("Message")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: /A good place to begin|Build your team's workspace/ })).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss welcome" }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(true),
  );
  expect(screen.queryByRole("dialog", { name: "Admin console documentation" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Admin Console" })).not.toBeInTheDocument();
  setSessionToken(null);
});

test("durable first-run guide marker prevents repeat user help on later sign-ins", async () => {
  window.localStorage.clear();
  setSessionToken(null);
  const jane =
    sampleData.users.find((user) => user.id === "user-jane") ?? sampleData.me;
  const janeWithSeenGuide = {
    ...jane,
    first_run_guide_seen_at: "2026-07-05T00:00:00.000Z",
  };
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/session")) {
        const headers = new Headers(init?.headers);
        if (headers.get("x-aperture-session") !== "repeat-user-session") {
          return new Response(JSON.stringify({ detail: "Session is invalid or expired." }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            user: janeWithSeenGuide,
            session: {
              user_id: jane.id,
              auth_method: "sso",
              sso_config_id: "sso-entra-example",
            },
            bootstrap: {
              ...sampleData,
              me: janeWithSeenGuide,
              providerKeys: [],
              visibleUsers: sampleData.users.filter((user) => user.role !== "PLATFORM_OWNER"),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/options")) {
        return new Response(
          JSON.stringify({ local_auth_enabled: true, providers: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 503 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  window.history.pushState({}, "", "/#sso_session=repeat-user-session");

  render(<App />);

  expect(await screen.findByLabelText("Message")).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Help" })).not.toBeInTheDocument();
  expect(screen.queryByText("Learn Aperture Chat")).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(false);
  setSessionToken(null);
});

test("an SSO error returned by the callback is shown honestly on the sign-in screen", async () => {
  window.localStorage.clear();
  setSessionToken(null);
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/auth/options")) {
      return new Response(
        JSON.stringify({ local_auth_enabled: true, providers: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);
  window.history.pushState(
    {},
    "",
    "/#sso_error=ID%20token%20validation%20failed%3A%20Invalid%20audience",
  );

  render(<App />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /ID token validation failed/i,
  );
});

test("signed-out owners can sign in locally before SSO is configured", async () => {
  window.localStorage.clear();
  const owner =
    sampleData.users.find((user) => user.id === "user-owner") ?? sampleData.me;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/options")) {
        return new Response(
          JSON.stringify({
            local_auth_enabled: true,
            bootstrap_required: false,
            password_auth_enabled: true,
            providers: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/login")) {
        return new Response(
          JSON.stringify({
            user: owner,
            session: {
              user_id: owner.id,
              auth_method: "local",
              sso_config_id: null,
            },
            bootstrap: {
              ...sampleData,
              me: owner,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/first-run-guide/seen")) {
        return new Response(
          JSON.stringify({ ...owner, first_run_guide_seen_at: "2026-07-05T00:00:00.000Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 503 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(
    await screen.findByRole("heading", { name: "Sign in to continue" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Received a temporary password? Sign in, then choose a password of your own."),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Display name")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /^Sign in$/i }),
  ).toBeEnabled();

  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "owner@aperture.local" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "owner-password-123" },
  });
  fireEvent.submit(screen.getByRole("button", { name: /^Sign in$/i }).closest("form") as HTMLFormElement);

  await waitFor(() =>
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe(owner.id),
  );
  expect(await screen.findByLabelText("Message")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: /A good place to begin|Build your team's workspace/ })).toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss welcome" }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/auth/first-run-guide/seen"))).toBe(true),
  );
  expect(screen.queryByRole("dialog", { name: "Platform owner documentation" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Platform Owner Console" })).not.toBeInTheDocument();
  const loginCall = fetchMock.mock.calls.find(([input]) =>
    String(input).includes("/api/auth/login"),
  );
  expect(loginCall?.[1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({
      email: "owner@aperture.local",
      display_name: null,
      auth_method: "local",
      provider_id: null,
      password: "owner-password-123",
    }),
  });
});

test("first-run setup creates the initial platform owner", async () => {
  window.localStorage.clear();
  const owner =
    sampleData.users.find((user) => user.id === "user-owner") ?? sampleData.me;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/options")) {
        return new Response(
          JSON.stringify({
            local_auth_enabled: false,
            bootstrap_required: true,
            password_auth_enabled: false,
            providers: [],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      if (url.includes("/api/auth/bootstrap-owner")) {
        return new Response(
          JSON.stringify({
            user: {
              ...owner,
              email: "owner@example.test",
              display_name: "Owner User",
            },
            session: {
              user_id: owner.id,
              auth_method: "local",
              sso_config_id: null,
            },
            bootstrap: {
              ...sampleData,
              me: {
                ...owner,
                email: "owner@example.test",
                display_name: "Owner User",
              },
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 503 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByRole("heading", { name: "Create the first platform owner" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "owner@example.test" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Owner User" },
  });
  fireEvent.change(screen.getByLabelText("Create password"), {
    target: { value: "long-owner-password" },
  });
  fireEvent.change(screen.getByLabelText("Confirm password"), {
    target: { value: "long-owner-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Create platform owner/i }));

  await waitFor(() =>
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe(owner.id),
  );
  expect(await screen.findByRole("heading", { name: "Platform Owner Console" })).toBeInTheDocument();
  const loginCall = fetchMock.mock.calls.find(([input]) =>
    String(input).includes("/api/auth/bootstrap-owner"),
  );
  expect(loginCall?.[1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({
      email: "owner@example.test",
      display_name: "Owner User",
      password: "long-owner-password",
    }),
  });
});

test("stale persona session clears back to first-run setup", async () => {
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-profile-qa-owner");
  window.history.pushState({}, "", "/?persona=user-profile-qa-owner&qa=profile");
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(JSON.stringify({ detail: "Unknown or inactive user" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/auth/options")) {
      return new Response(
        JSON.stringify({
          local_auth_enabled: true,
          bootstrap_required: true,
          password_auth_enabled: false,
          providers: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response([], { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByRole("heading", { name: "Create the first platform owner" })).toBeInTheDocument();
  expect(
    screen.queryByText("That saved session is no longer active. Sign in again or create the first platform owner."),
  ).not.toBeInTheDocument();
  expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  expect(window.location.search).toBe("?qa=profile");
});

test("owner persona shortcut opens the platform owner workspace", async () => {
  window.history.pushState({}, "", "/?persona=owner");
  const owner =
    sampleData.users.find((user) => user.id === "user-owner") ?? sampleData.me;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(
        JSON.stringify({
          ...sampleData,
          me: owner,
          visibleUsers: sampleData.users.filter(
            (user) => user.role !== "PLATFORM_OWNER",
          ),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response([], { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByText("Aperture Platform Owner")).toBeInTheDocument();
  await waitFor(() =>
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe("user-owner"),
  );
  const bootstrapCall = fetchMock.mock.calls.find(([input]) =>
    String(input).includes("/api/bootstrap"),
  );
  expect(bootstrapCall?.[1]).toMatchObject({
    headers: { "x-aperture-user": "user-owner" },
  });
});

async function openAdminConnections() {
  fireEvent.click(await screen.findByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Admin console/ }));
  fireEvent.keyDown(await screen.findByRole("tab", { name: "Connections" }), { key: "Enter" });
  return (await screen.findByRole("heading", { name: "Connectors", exact: true })).closest(".panel") as HTMLElement;
}

test("an owner turning a connector on reopens a closed ceiling and keeps it when the workspace switch fails", async () => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_ENABLE_DEMO_FALLBACK", "false");
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-owner");
  const box = { ...sampleData.connectors.find((connector) => connector.id === "box")!,
    platform_enabled: false, tenant_enabled: false, tenant_config_id: "conncfg-box-existing" };
  const credential = { id: "conncfg-box-existing", tenant_id: "tenant-target", connector_id: "box",
    enabled: false, auth_type: "developer-token", scopes: [], settings: {}, secret_set: true, masked_secret: "saved" };
  const bootstrap = { ...sampleData, me: { ...sampleData.users.find((user) => user.id === "user-owner")!, first_run_guide_seen_at: "2026-09-04T12:00:00Z" },
    currentTenant: { ...sampleData.currentTenant, id: "tenant-target" }, providers: [], models: [], providerKeys: [],
    connectors: [box], connectorConfigs: [credential] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/bootstrap")) return json(bootstrap);
    if (url.endsWith("/api/platform/updates")) return json({ detail: "Updater unavailable in this synthetic test." }, 503);
    if (url.endsWith("/api/platform/connectors/box") && init?.method === "PATCH") {
      return json({ ...box, platform_enabled: true, tenant_enabled: true });
    }
    if (url.endsWith("/api/admin/connector-configs/conncfg-box-existing") && init?.method === "PATCH") {
      return json({ detail: "Credential store unavailable." }, 503);
    }
    return json({ detail: "Unavailable in this synthetic test." }, 503);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  const panel = await openAdminConnections();
  const boxBlock = within(panel).getByText("Box").closest(".connector-config-block") as HTMLElement;
  expect(within(boxBlock).getByText("Off for all workspaces")).toBeInTheDocument();
  fireEvent.click(within(boxBlock).getByRole("switch", { name: "Enable Box" }));

  expect(await screen.findByText("Box is allowed across the deployment again, but this workspace's switch could not be saved. Credential store unavailable.")).toBeInTheDocument();
  expect(within(boxBlock).getByRole("switch", { name: "Enable Box" })).toHaveAttribute("aria-checked", "false");
  expect(within(boxBlock).queryByText("Off for all workspaces")).not.toBeInTheDocument();
  const mutations = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(mutations.map(([input]) => String(input))).toEqual([
    expect.stringContaining("/api/platform/connectors/box"),
    expect.stringContaining("/api/admin/connector-configs/conncfg-box-existing"),
  ]);
  expect(JSON.parse(String(mutations[0][1]?.body))).toEqual({ platform_enabled: true, tenant_enabled: true });
  expect(JSON.parse(String(mutations[1][1]?.body))).toMatchObject({ enabled: true });
  expect(mutations[0][1]?.headers).toMatchObject({ "x-aperture-user": "user-owner" });
});

test("an owner closing the ceiling writes only the catalog flag and leaves the workspace record alone", async () => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_ENABLE_DEMO_FALLBACK", "false");
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-owner");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const box = { ...sampleData.connectors.find((connector) => connector.id === "box")!,
    platform_enabled: true, tenant_enabled: true, tenant_config_id: undefined };
  const bootstrap = { ...sampleData, me: { ...sampleData.users.find((user) => user.id === "user-owner")!, first_run_guide_seen_at: "2026-09-04T12:00:00Z" },
    currentTenant: { ...sampleData.currentTenant, id: "tenant-target" }, providers: [], models: [], providerKeys: [],
    connectors: [box], connectorConfigs: [] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/bootstrap")) return json(bootstrap);
    if (url.endsWith("/api/platform/updates")) return json({ detail: "Updater unavailable in this synthetic test." }, 503);
    if (url.endsWith("/api/platform/connectors/box") && init?.method === "PATCH") {
      return json({ ...box, platform_enabled: false, tenant_enabled: false });
    }
    return json({ detail: "Unavailable in this synthetic test." }, 503);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  const panel = await openAdminConnections();
  const boxBlock = within(panel).getByText("Box").closest(".connector-config-block") as HTMLElement;
  fireEvent.click(within(boxBlock).getByRole("button", { name: "Turn Box off for every workspace" }));

  expect(await within(boxBlock).findByText("Off for all workspaces")).toBeInTheDocument();
  // The GitHub star check is a POST from the shell, not a connector write.
  const mutations = fetchMock.mock.calls.filter(
    ([input, init]) => init?.method && init.method !== "GET" && !String(input).includes("/api/auth/star-prompt/"),
  );
  expect(mutations.map(([input]) => String(input))).toEqual([expect.stringContaining("/api/platform/connectors/box")]);
  expect(JSON.parse(String(mutations[0][1]?.body))).toEqual({ platform_enabled: false });
});

test("a workspace admin's switch, hide, and credentials all write the current tenant's records", async () => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_ENABLE_DEMO_FALLBACK", "false");
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-admin");
  const connectors = sampleData.connectors.filter((connector) => ["box", "google-drive"].includes(connector.id))
    .map((connector) => ({ ...connector, platform_enabled: true, tenant_enabled: true, tenant_config_id: undefined }));
  const bootstrap = { ...sampleData, me: { ...sampleData.users.find((user) => user.id === "user-admin")!, first_run_guide_seen_at: "2026-09-04T12:00:00Z" },
    currentTenant: { ...sampleData.currentTenant, id: "tenant-target" }, providers: [], models: [], providerKeys: [], connectors, connectorConfigs: [] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/bootstrap")) return json(bootstrap);
    if (url.endsWith("/api/admin/connector-configs") && init?.method === "POST") {
      const payload = JSON.parse(String(init.body));
      return json({ ...payload, id: `conncfg-${payload.connector_id}-created`, hidden: payload.hidden ?? false, scopes: payload.scopes ?? [],
        settings: payload.settings ?? {}, secret_set: Boolean(payload.secret_value), masked_secret: payload.secret_value ? "saved" : null }, 201);
    }
    if (url.includes("/api/admin/connector-configs/conncfg-google-drive-created") && init?.method === "PATCH") {
      const payload = JSON.parse(String(init.body));
      return json({ id: "conncfg-google-drive-created", tenant_id: "tenant-target", connector_id: "google-drive", enabled: false,
        hidden: true, auth_type: payload.auth_type, scopes: [], settings: payload.settings ?? {}, secret_set: true, masked_secret: "saved" });
    }
    return json({ detail: "Unavailable in this synthetic test." }, 503);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  const panel = await openAdminConnections();
  fireEvent.click(within(panel).getByRole("switch", { name: "Enable Box" }));
  await waitFor(() => expect(within(panel).getByRole("switch", { name: "Enable Box" })).toHaveAttribute("aria-checked", "true"));

  const drive = within(panel).getByText("Google Drive").closest(".connector-config-block") as HTMLElement;
  fireEvent.click(within(drive).getByRole("button", { name: "Hide Google Drive from the attach menu" }));
  expect(await within(drive).findByRole("button", { name: "Show Google Drive in the attach menu" })).toBeInTheDocument();

  fireEvent.click(within(drive).getByRole("button", { name: "Configure" }));
  fireEvent.change(within(drive).getByLabelText(/OAuth client ID/), { target: { value: "synthetic-client" } });
  fireEvent.change(within(drive).getByLabelText(/OAuth client secret/), { target: { value: "synthetic-secret" } });
  fireEvent.click(within(drive).getByRole("button", { name: "Save configuration" }));
  expect(await screen.findByText("Google Drive configuration saved.")).toBeInTheDocument();

  expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/platform/"))).toBe(false);
  const creates = fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith("/api/admin/connector-configs") && init?.method === "POST");
  expect(creates.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    expect.objectContaining({ connector_id: "box", tenant_id: "tenant-target", enabled: true, hidden: false }),
    expect.objectContaining({ connector_id: "google-drive", tenant_id: "tenant-target", enabled: false, hidden: true }),
  ]);
  const updates = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(updates).toHaveLength(1);
  expect(JSON.parse(String(updates[0][1]?.body))).toMatchObject({ secret_value: "synthetic-secret" });
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method).every(([, init]) =>
    (init?.headers as Record<string, string>)["x-aperture-user"] === "user-admin")).toBe(true);
});

test("restoring a saved session never paints the sample placeholder account", async () => {
  let releaseBootstrap: () => void = () => {};
  const bootstrapGate = new Promise<void>((resolve) => {
    releaseBootstrap = resolve;
  });
  const realUser = {
    ...sampleData.me,
    display_name: "Taylor Example",
    email: "matthew@example.com",
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      await bootstrapGate;
      return new Response(JSON.stringify({ ...sampleData, me: realUser }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response([], { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  // While the resume request is in flight the workspace shell must not render
  // with the bundled sample identity.
  expect(await screen.findByText("Restoring your session")).toBeInTheDocument();
  expect(screen.queryByText("Alex Morgan")).not.toBeInTheDocument();

  releaseBootstrap();

  expect(await screen.findByText("Taylor Example")).toBeInTheDocument();
  expect(screen.queryByText("Alex Morgan")).not.toBeInTheDocument();
});

test("a failed session restore shows honest recovery instead of the sample workspace", async () => {
  // Match production: the dev/demo sample fallback is disabled.
  vi.stubEnv("DEV", false);
  let bootstrapAvailable = false;
  const realUser = { ...sampleData.me, display_name: "Taylor Example" };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      if (!bootstrapAvailable) {
        return new Response(JSON.stringify({ detail: "The API is unavailable." }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ...sampleData, me: realUser }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response([], { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(
    await screen.findByText("Your workspace could not be loaded"),
  ).toBeInTheDocument();
  expect(screen.getByText("The API is unavailable.")).toBeInTheDocument();
  expect(screen.queryByText("Alex Morgan")).not.toBeInTheDocument();
  expect(screen.queryByText("Example Corporation")).not.toBeInTheDocument();

  bootstrapAvailable = true;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("Taylor Example")).toBeInTheDocument();
  expect(screen.queryByText("Alex Morgan")).not.toBeInTheDocument();
});

test("account profile save updates the active shell identity", async () => {
  const updatedUser = {
    ...sampleData.me,
    display_name: "Taylor Example",
    bio: "AI automation and legal workflow builder.",
    firm_name: "Meridian Advisory LLP",
    website_url: "https://meridian.example.com",
    phone: "+1 555 0100",
    avatar_url: "https://example.com/matthew.png",
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(JSON.stringify(sampleData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/auth/profile")) {
      return new Response(JSON.stringify(updatedUser), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response([], { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  fireEvent.click(await screen.findByText("Alex Morgan"));
  fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: updatedUser.display_name },
  });
  fireEvent.change(screen.getByLabelText("Phone number"), {
    target: { value: updatedUser.phone },
  });
  fireEvent.change(screen.getByLabelText("Firm or organization"), {
    target: { value: updatedUser.firm_name },
  });
  fireEvent.change(screen.getByLabelText("Website"), {
    target: { value: updatedUser.website_url },
  });
  fireEvent.change(screen.getByLabelText("Profile photo URL"), {
    target: { value: updatedUser.avatar_url },
  });
  fireEvent.change(screen.getByLabelText("Bio"), {
    target: { value: updatedUser.bio },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save profile/ }));

  await waitFor(() => expect(screen.getAllByText("Taylor Example").length).toBeGreaterThan(0));
  expect(
    screen.getByRole("button", { name: "Account: Taylor Example, Admin" }).querySelector("img"),
  ).toHaveAttribute("src", updatedUser.avatar_url);
  const profileCall = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/auth/profile"));
  expect(profileCall?.[1]).toMatchObject({
    method: "PATCH",
    headers: { "x-aperture-user": "user-admin", "Content-Type": "application/json" },
    body: JSON.stringify({
      display_name: "Taylor Example",
      firm_name: "Meridian Advisory LLP",
      website_url: "https://meridian.example.com",
      phone: "+1 555 0100",
      bio: "AI automation and legal workflow builder.",
      avatar_url: "https://example.com/matthew.png",
    }),
  });
});

test("platform owner previewing as user keeps grant-based model access in chat", async () => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-owner");
  const owner = sampleData.users.find((user) => user.id === "user-owner")!;
  const catalogOnlyModel = {
    ...sampleData.models.find((model) => model.id === "openrouter-openai-gpt-4o-mini")!,
    id: "openrouter-catalog-only-owner-test",
    name: "OpenRouter: Catalog Only Owner Test",
    upstream_model_id: "meta-llama/llama-3.3-70b-instruct",
    platform_enabled: false,
    group_ids: ["group-default-users"],
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(
        JSON.stringify({
          ...sampleData,
          me: owner,
          models: [...sampleData.models, catalogOnlyModel],
          visibleUsers: sampleData.users.filter(
            (user) => user.role !== "PLATFORM_OWNER",
          ),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  // Owner chat uses the approved runtime catalog; the full provider catalog
  // stays in owner governance surfaces.
  const ownerModelButton = await screen.findByRole("button", {
    name: "Select model",
  });
  expect(ownerModelButton).toBeInTheDocument();
  fireEvent.click(ownerModelButton);
  expect(screen.queryByText("OpenRouter: Catalog Only Owner Test")).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });

  fireEvent.click(screen.getByText("Aperture Platform Owner"));
  const previewGroup = await screen.findByRole("radiogroup", {
    name: "Preview role",
  });
  fireEvent.click(within(previewGroup).getByRole("radio", { name: "User" }));

  // Previewing as a user must reflect grant-based access, not an ungranted
  // pseudo-user: the granted Client Update Agent stays selectable.
  const modelButton = await screen.findByRole("button", {
    name: "Select model",
  });
  expect(modelButton).toHaveTextContent("Client Update Agent");
  expect(screen.queryByText("No models connected")).not.toBeInTheDocument();
});

test("chat keeps provider setup errors out of the empty chat surface", async () => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-owner");
  const owner = sampleData.users.find((user) => user.id === "user-owner")!;
  const providerStatus =
    "OpenRouter rejected its provider key with HTTP 401. The model service connection needs attention. Contact your support administrator before using this model.";
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(
        JSON.stringify({
          ...sampleData,
          me: owner,
          providers: sampleData.providers.map((provider) => ({
            ...provider,
            connected: false,
            status_message: provider.id === "provider-openrouter" ? providerStatus : provider.status_message,
          })),
          visibleUsers: sampleData.users.filter((user) => user.role !== "PLATFORM_OWNER"),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  // The empty picker is now a real action that opens the model access explainer.
  const emptyPicker = await screen.findByRole("button", { name: /No connected models/ });
  expect(emptyPicker).toBeEnabled();
  expect(screen.getByPlaceholderText("Connect a model provider to start chatting...")).toBeInTheDocument();
  fireEvent.click(emptyPicker);
  expect(await screen.findByRole("dialog", { name: "Models in your organization" })).toBeInTheDocument();
  expect(screen.queryByText("No usable model provider is connected")).not.toBeInTheDocument();
  expect(screen.queryByText(providerStatus)).not.toBeInTheDocument();
});

test("a tenant administrator whose provider is offline is told their service team reconnects it", async () => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-admin");
  const admin = sampleData.users.find((user) => user.id === "user-admin")!;
  const offline = {
    model: { id: "m-offline", name: "Offline", provider_id: "p1", provider_name: "Example Provider", upstream_model_id: null, platform_enabled: true, is_custom: false, visibility: "organization", context_window: null },
    decision: { allowed: true, usable: false, reason_code: "provider_connected", reason: "The provider for this model is not connected.", gates: [], requestable: false },
    open_request: null,
  };
  const reply = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return reply({
        ...sampleData,
        me: admin,
        providers: sampleData.providers.map((provider) => ({ ...provider, connected: false })),
        visibleUsers: sampleData.users.filter((user) => user.role !== "PLATFORM_OWNER"),
      });
    }
    if (url.endsWith("/api/me/model-catalog")) return reply({ browsing_enabled: true, entries: [offline] });
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: /No connected models/ }));
  const dialog = await screen.findByRole("dialog", { name: "Models in your organization" });
  expect(await within(dialog).findByRole("button", { name: "Request access" })).toHaveAttribute(
    "data-tooltip",
    "You already have access; the provider needs to be reconnected by your service team.",
  );
});

test("the chat attach menu leaves out sources the workspace switched off or the service closed", async () => {
  window.localStorage.clear();
  window.localStorage.setItem(SESSION_STORAGE_KEY, "user-jane");
  const jane = sampleData.users.find((user) => user.id === "user-jane")!;
  const record = (connectorId: string, enabled: boolean) => ({
    id: `conncfg-${connectorId}`, tenant_id: "tenant-example", connector_id: connectorId, enabled,
    auth_type: "oauth", scopes: [], settings: {}, secret_set: true, masked_secret: "saved",
  });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/bootstrap")) {
      return new Response(
        JSON.stringify({
          ...sampleData,
          me: jane,
          // iManage is closed for every workspace; Microsoft 365 is switched
          // off here; Box was never set up here; Google Drive is on.
          connectors: sampleData.connectors.map((connector) =>
            connector.id === "imanage" ? { ...connector, platform_enabled: false } : connector,
          ),
          connectorConfigs: [record("google-drive", true), record("microsoft-graph", false)],
          visibleUsers: sampleData.users.filter((user) => user.role !== "PLATFORM_OWNER"),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("unavailable", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Add attachment" }));
  const menu = await screen.findByRole("menu", { name: "Add attachment" });
  const offered = (label: string) => within(menu).queryByRole("menuitem", { name: new RegExp(`^${label}`) });
  expect(offered("Google Drive")).toBeInTheDocument();
  expect(offered("Box")).toBeInTheDocument();
  expect(offered("OneDrive")).not.toBeInTheDocument();
  expect(offered("SharePoint")).not.toBeInTheDocument();
  expect(offered("iManage")).not.toBeInTheDocument();
});

test("knowledge bases load documents and sync through the knowledge API", async () => {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/bootstrap")) {
        return new Response(
          JSON.stringify({
            ...sampleData,
            connectorConfigs: [
              {
                id: "conncfg-box-example",
                tenant_id: "tenant-example",
                connector_id: "box",
                enabled: true,
                auth_type: "developer-token",
                scopes: ["root_readwrite"],
                settings: {
                  root_folder: "/Clients/Example",
                  folder_id: "12345",
                },
                secret_set: true,
                masked_secret: "bo********en",
              },
            ],
            knowledgeConfigs: [
              {
                id: "knowledge-box-matters",
                tenant_id: "tenant-example",
                name: "Box Matter Knowledge",
                source_type: "box",
                connector_config_id: "conncfg-box-example",
                enabled: true,
                acl_group_ids: ["group-litigation"],
                secret_set: true,
                masked_secret: "bo********en",
                settings: {
                  description:
                    "Box matter pleadings, discovery, and client update work product.",
                  source: "Box Matter Folders",
                  status: "synced",
                  document_count: 1,
                  last_sync: "Loaded from API",
                  acl: "Groups: Litigation",
                  provider_status: "cached",
                  provider_message: "Cached indexed inventory loaded.",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/knowledge/knowledge-box-matters/documents")) {
        return new Response(
          JSON.stringify([
            {
              id: "doc-box-motion",
              knowledge_config_id: "knowledge-box-matters",
              tenant_id: "tenant-example",
              name: "Box motion to compel outline.docx",
              source_uri: "box://files/987",
              source_type: "box",
              status: "indexed",
              chunk_count: 18,
              acl_group_ids: ["group-litigation"],
              updated_at: "2 minutes ago",
              citation_required: true,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/knowledge/knowledge-box-matters/sync")) {
        return new Response(
          JSON.stringify({
            status: "synced",
            synced_at: "Jan 2, 2026, 4:05 PM UTC",
            provider_status: "live",
            provider_message: "Box returned 1 file records from folder 12345.",
            config: {
              id: "knowledge-box-matters",
              tenant_id: "tenant-example",
              name: "Box Matter Knowledge",
              source_type: "box",
              connector_config_id: "conncfg-box-example",
              enabled: true,
              acl_group_ids: ["group-litigation"],
              secret_set: true,
              settings: {
                description:
                  "Box matter pleadings, discovery, and client update work product.",
                source: "Box Matter Folders",
                status: "synced",
                document_count: 1,
                last_sync: "Jan 2, 2026, 4:05 PM UTC",
                acl: "Groups: Litigation",
                provider_status: "live",
                provider_message:
                  "Box returned 1 file records from folder 12345.",
              },
            },
            documents: [
              {
                id: "doc-box-987",
                knowledge_config_id: "knowledge-box-matters",
                tenant_id: "tenant-example",
                name: "Live Box motion.docx",
                source_uri: "box://files/987",
                source_type: "box",
                status: "indexed",
                chunk_count: 21,
                acl_group_ids: ["group-litigation"],
                updated_at: "Jan 2, 2026, 4:05 PM UTC",
                citation_required: true,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("unavailable", { status: 500 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  const primaryNav = await screen.findByRole("navigation", { name: "Primary" });
  fireEvent.click(
    within(primaryNav).getByRole("link", { name: "Library" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Library" }),
  ).toBeInTheDocument();

  const boxCard = screen.getByRole("article", { name: "Box Matter Knowledge" });
  fireEvent.click(within(boxCard).getByRole("button", { name: "Open" }));
  expect(
    await screen.findByText("Box motion to compel outline.docx"),
  ).toBeInTheDocument();
  expect(screen.getByTitle("box://files/987")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
  expect(
    await screen.findAllByText("Box returned 1 file records from folder 12345."),
  ).not.toHaveLength(0);
  expect(await screen.findByText("Live Box motion.docx")).toBeInTheDocument();
  expect(screen.getAllByText(/Updated Jan 2, 2026, 4:05 PM UTC/)).not.toHaveLength(0);

  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/api/knowledge/knowledge-box-matters/sync"),
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ force: true }),
    }),
  );
});

test("deletes a tool configuration through the admin API", async () => {
  const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      requests.push({ url, init });

      if (url.includes("/api/bootstrap")) {
        return new Response(JSON.stringify(sampleData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (
        url.includes("/api/admin/tool-configs/tool-agent-workflow") &&
        init?.method === "DELETE"
      ) {
        return new Response(
          JSON.stringify({ status: "deleted", id: "tool-agent-workflow" }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      return new Response("unavailable", { status: 500 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  const primaryNav = await screen.findByRole("navigation", { name: "Primary" });
  fireEvent.click(within(primaryNav).getByRole("link", { name: "Library" }));
  fireEvent.click(
    within(await screen.findByRole("group", { name: "Library sections" })).getByRole("button", {
      name: "Tools",
    }),
  );
  const toolCard = await screen.findByRole("article", { name: "Agent Workflow Runner" });
  fireEvent.click(within(toolCard).getByRole("button", { name: "More actions for Agent Workflow Runner" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

  expect(
    await screen.findByText("Agent Workflow Runner was deleted."),
  ).toBeInTheDocument();
  expect(confirmSpy).toHaveBeenCalledWith(
    "Delete Agent Workflow Runner? Agents that use it lose access to it. This can't be undone.",
  );
  expect(
    requests.some(
      (request) =>
        request.url.includes("/api/admin/tool-configs/tool-agent-workflow") &&
        request.init?.method === "DELETE",
    ),
  ).toBe(true);
  expect(screen.queryByText("/api/agents/runs")).not.toBeInTheDocument();
  confirmSpy.mockRestore();
});

test("saves MCP tool settings without agent prompt or skill attachments", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      requests.push({ url, init });

      if (url.includes("/api/bootstrap")) {
        return new Response(JSON.stringify(sampleData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (
        url.includes("/api/admin/tool-configs/tool-hermes-agent-mcp") &&
        init?.method === "PATCH"
      ) {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          tool_type: string;
          endpoint_url: string | null;
          approval_required: boolean;
          allowed_group_ids: string[];
          settings: Record<string, unknown>;
        };
        return new Response(
          JSON.stringify({
            id: "tool-hermes-agent-mcp",
            tenant_id: sampleData.currentTenant.id,
            enabled: true,
            secret_set: true,
            masked_secret: "Existing secret retained",
            name: body.name ?? "Hermes Agent MCP",
            tool_type: body.tool_type ?? "mcp",
            endpoint_url: body.endpoint_url ?? "stdio://hermes mcp serve",
            approval_required: body.approval_required ?? true,
            allowed_group_ids: body.allowed_group_ids,
            settings: { transport: "stdio", command: "hermes", args: ["mcp", "serve"], ...body.settings },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("unavailable", { status: 500 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  const primaryNav = await screen.findByRole("navigation", { name: "Primary" });
  fireEvent.click(within(primaryNav).getByRole("link", { name: "Library" }));
  fireEvent.click(
    within(await screen.findByRole("group", { name: "Library sections" })).getByRole("button", {
      name: "Tools",
    }),
  );
  expect(screen.getByRole("tab", { name: "Connections" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("tab", { name: "Prompts" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Skills" })).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Prompt Template Library" }),
  ).not.toBeInTheDocument();
  const toolCard = await screen.findByRole("article", { name: "Hermes Agent MCP" });
  fireEvent.click(within(toolCard).getByRole("button", { name: "Edit Hermes Agent MCP" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Access & approval" }));
  expect(screen.queryByText("Agent attachments")).not.toBeInTheDocument();
  expect(screen.getByText("Who can use it")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: /Litigation/i })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /Finance Team/i })).toBeChecked();
  expect(screen.getByText("Ask before each use")).toBeInTheDocument();
  expect(
    screen.getByText(
      "Before Aperture calls this connection, the person sending the message is asked to approve it in chat.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("Available to Hermes companion")).toBeInTheDocument();
  expect(
    screen.getByText(
      "Agents that use the Hermes companion get this connection automatically, for people allowed to use it.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("switch", { name: "Ask before each use" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("switch", { name: "Available to Hermes companion" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "Skill files" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "Template prompts" }),
  ).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("checkbox", { name: /Finance Team/i }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(
      requests.some(
        (request) =>
          request.url.includes(
            "/api/admin/tool-configs/tool-hermes-agent-mcp",
          ) && request.init?.method === "PATCH",
      ),
    ).toBe(true),
  );
  const saveRequest = requests.find(
    (request) =>
      request.url.includes("/api/admin/tool-configs/tool-hermes-agent-mcp") &&
      request.init?.method === "PATCH",
  );
  const payload = JSON.parse(String(saveRequest?.init?.body)) as {
    settings?: Record<string, unknown>;
    allowed_group_ids?: string[];
  };
  // Only the changed field is sent: no agent attachments, no stdio command
  // settings a tenant admin may not touch, and no tool type.
  expect(payload).toEqual({ allowed_group_ids: ["group-litigation"] });
});

test("failed sign-in configuration can be retried without reloading the page", async () => {
  window.localStorage.clear();
  setSessionToken(null);
  let attempts = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes("/api/auth/options")) {
      attempts += 1;
      return new Response(JSON.stringify(attempts === 1 ? { detail: "Sign-in service is temporarily unavailable." } : {
        local_auth_enabled: true, password_auth_enabled: true, bootstrap_required: false, providers: [],
      }), { status: attempts === 1 ? 503 : 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("unavailable", { status: 503 });
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Retry connection" }));
  expect(await screen.findByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(attempts).toBe(2);
});

test("temporary-password onboarding enters the workspace using the newly issued session", async () => {
  window.localStorage.clear();
  setSessionToken(null);
  const user = { ...sampleData.users.find((candidate) => candidate.id === "user-jane")!, first_run_guide_seen_at: "2026-09-04T12:00:00Z" };
  const wire = { ...sampleData, me: user };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/auth/options")) return new Response(JSON.stringify({ local_auth_enabled: true, password_auth_enabled: true, bootstrap_required: false, providers: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/auth/login")) return new Response(JSON.stringify({ user, bootstrap: wire, must_change_password: true, session: { user_id: user.id, auth_method: "local", token: "temporary-session" } }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/auth/password")) return new Response(JSON.stringify({ status: "updated", session: { user_id: user.id, auth_method: "local", token: "fresh-password-session" } }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/auth/session")) {
      const token = new Headers(init?.headers).get("x-aperture-session");
      return new Response(JSON.stringify(token === "fresh-password-session" ? { user, bootstrap: wire, session: { user_id: user.id, auth_method: "local", token: "fresh-password-session" } } : { detail: "Session is invalid or expired." }), { status: token === "fresh-password-session" ? 200 : 401, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "jane@local.invalid" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "temporary-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("heading", { name: "Set a new password" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "personal-password-123" } });
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "personal-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Set password and continue" }));
  expect(await screen.findByLabelText("Message")).toBeInTheDocument();
  await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) => String(input).includes("/api/auth/session") && new Headers(init?.headers).get("x-aperture-session") === "fresh-password-session")).toBe(true));
  expect(window.localStorage.getItem("aperture-session-token")).toBe("fresh-password-session");
});

test.each(["server", "network"])("sign-out clears this device immediately and honestly reports %s revocation failure", async (failure) => {
  setSessionToken("signed-browser-session");
  const user = sampleData.users.find((candidate) => candidate.id === "user-admin")!;
  let finish!: (value: Response) => void;
  let reject!: (reason: Error) => void;
  const pending = new Promise<Response>((resolve, fail) => { finish = resolve; reject = fail; });
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/api/auth/session")) return json({ user, bootstrap: { ...sampleData, me: user }, session: { token: "signed-browser-session" } });
    if (url.endsWith("/api/auth/options")) return json({ local_auth_enabled: true, password_auth_enabled: true, bootstrap_required: false, providers: [] });
    if (url.endsWith("/api/auth/logout")) return pending;
    return json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Sign out/ }));
  expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  expect(window.localStorage.getItem("aperture-session-token")).toBeNull();
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/api/auth/logout"));
  expect(call).toBeDefined();
  if (failure === "server") finish(new Response("Unavailable", { status: 503 }));
  else reject(new TypeError("Network unavailable"));
  expect(await screen.findByText("Signed out on this device. The server could not confirm that the session was revoked.")).toBeInTheDocument();
  expect(window.localStorage.getItem("aperture-session-token")).toBeNull();
});

test("a late failed logout cannot affect a newly signed-in session", async () => {
  setSessionToken("ended-browser-session");
  const user = { ...sampleData.users.find((candidate) => candidate.id === "user-admin")!, first_run_guide_seen_at: "2026-09-04T12:00:00Z" };
  let reject!: (reason: Error) => void;
  const pending = new Promise<Response>((_resolve, fail) => { reject = fail; });
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/auth/options")) return json({ local_auth_enabled: true, password_auth_enabled: true, bootstrap_required: false, providers: [] });
    if (url.endsWith("/api/auth/logout")) return pending;
    if (url.endsWith("/api/auth/session") || url.endsWith("/api/auth/login")) return json({ user, bootstrap: { ...sampleData, me: user }, session: { token: url.endsWith("/login") ? "new-browser-session" : new Headers(init?.headers).get("x-aperture-session") } });
    return json([]);
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Sign out/ }));
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: user.email } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "synthetic-login-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in", exact: true }));
  expect(await screen.findByRole("button", { name: /Account:/ })).toBeInTheDocument();
  reject(new TypeError("Old logout unavailable"));
  await waitFor(() => expect(window.localStorage.getItem("aperture-session-token")).toBe("new-browser-session"));
  expect(screen.queryByText(/server could not confirm/)).not.toBeInTheDocument();
});

function bootstrapFetchFor(me: (typeof sampleData)["me"]) {
  // Earlier tests may leave an in-memory session token; the persona path
  // under test uses the plain bootstrap route.
  setSessionToken(null);
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/api/bootstrap")) {
      return json({
        ...sampleData,
        me,
        visibleUsers:
          me.role === "USER" ? [] : sampleData.users.filter((user) => user.role !== "PLATFORM_OWNER"),
      });
    }
    if (url.includes("/api/admin/usage/summary") || url.includes("/api/admin/usage-summary")) {
      return json({
        totals: { messages: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cost_usd: 0 },
        by_model: [], by_user: [], by_day: [], by_surface: [], backfilled_record_count: 0,
      });
    }
    if (url.endsWith("/api/chat/threads/thread-missing")) {
      return new Response(JSON.stringify({ detail: "This chat is not available." }), { status: 404 });
    }
    if (url.includes("/api/chat/threads")) {
      return json([
        {
          id: "thread-linked",
          owner_user_id: me.id,
          title: "Linked thread",
          model_id: "gpt-4o-mini",
          group_id: null,
          pinned: false,
          used_agent: false,
          updated_at: "2026-09-04T12:00:00Z",
          messages: [
            { id: "m-1", role: "user", content: "Hello from the linked thread.", createdAt: "12:00 PM", status: "ok" },
          ],
        },
      ]);
    }
    return json([]);
  });
}

test("deep link to an admin section opens that tab and the URL follows tab changes", async () => {
  window.history.pushState({}, "", "/admin/groups");
  vi.stubGlobal("fetch", bootstrapFetchFor(sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me));
  render(<App />);
  const tabs = await screen.findByRole("tablist", { name: "Admin sections" });
  const groupsTab = within(tabs).getByRole("tab", { name: "Groups" });
  await waitFor(() => expect(groupsTab).toHaveAttribute("aria-selected", "true"));
  expect(window.location.pathname).toBe("/admin/groups");
  const usersTab = within(tabs).getByRole("tab", { name: "Users" });
  fireEvent.mouseDown(usersTab);
  fireEvent.click(usersTab);
  await waitFor(() => expect(window.location.pathname).toBe("/admin/users"));
});

test("a user pasting a platform-owner URL lands on chat with an honest notice", async () => {
  window.history.pushState({}, "", "/platform/models");
  const user = sampleData.users.find((candidate) => candidate.role === "USER") ?? { ...sampleData.me, role: "USER" as const };
  window.localStorage.setItem(SESSION_STORAGE_KEY, user.id);
  vi.stubGlobal("fetch", bootstrapFetchFor(user));
  render(<App />);
  expect(await screen.findByText(/not available to your account/)).toBeInTheDocument();
  await waitFor(() => expect(window.location.pathname).toBe("/chat"));
  expect(screen.queryByRole("tab", { name: "Providers" })).not.toBeInTheDocument();
});

test("deep link to a chat thread selects it after the thread list loads", async () => {
  window.history.pushState({}, "", "/chat/thread-linked");
  vi.stubGlobal("fetch", bootstrapFetchFor(sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me));
  render(<App />);
  expect(await screen.findByText("Hello from the linked thread.")).toBeInTheDocument();
  expect(window.location.pathname).toBe("/chat/thread-linked");
});

test("deep link to an unknown chat thread falls back to chat with a notice", async () => {
  window.history.pushState({}, "", "/chat/thread-missing");
  vi.stubGlobal("fetch", bootstrapFetchFor(sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me));
  render(<App />);
  expect(await screen.findByText(/That chat is not available/)).toBeInTheDocument();
  await waitFor(() => expect(window.location.pathname).toBe("/chat"));
});

test("unknown paths fall back to chat and browser back returns to the previous screen", async () => {
  window.history.pushState({}, "", "/not-a-screen");
  vi.stubGlobal("fetch", bootstrapFetchFor(sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me));
  render(<App />);
  expect(await screen.findByText("That page does not exist in this workspace.")).toBeInTheDocument();
  await waitFor(() => expect(window.location.pathname).toBe("/chat"));

  const primary = await screen.findByRole("navigation", { name: "Primary" });
  const agentsLink = within(primary).getByRole("link", { name: "Agents" });
  expect(agentsLink).toHaveAttribute("href", "/agents");
  fireEvent.click(agentsLink);
  expect(await screen.findByRole("group", { name: "Agent workspace sections" })).toBeInTheDocument();
  expect(window.location.pathname).toBe("/agents");

  // jsdom does not fire popstate on history.back(); simulate the browser.
  window.history.pushState({}, "", "/chat");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await waitFor(() => expect(screen.queryByRole("group", { name: "Agent workspace sections" })).not.toBeInTheDocument());
  expect(await screen.findByRole("button", { name: "Select model" })).toBeInTheDocument();
});

test("a knowledge base has its own address, which opens it and follows the person out", async () => {
  const base = sampleData.knowledgeBases[0];
  window.history.pushState({}, "", `/library/knowledge/${base.id}`);
  vi.stubGlobal("fetch", bootstrapFetchFor(sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me));
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "All knowledge bases" }));
  await waitFor(() => expect(window.location.pathname).toBe("/library/knowledge"));
  expect(screen.queryByRole("button", { name: "All knowledge bases" })).not.toBeInTheDocument();
});

test("the notice about an automation that failed leads to that automation", async () => {
  const me = sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me;
  const failed = {
    id: "automation-late", name: "Rent digest", created_by: me.id, enabled: true, trigger_type: "weekly", surface: "chat",
    prompt: "", steps: [], run_history: [], last_run_status: "failed: The model did not answer.", next_run_at: "2027-01-04T09:00:00Z",
  };
  const answer = bootstrapFetchFor(me);
  window.history.pushState({}, "", "/agents");
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const response = await answer(input);
    if (!String(input).includes("/api/bootstrap")) return response;
    return new Response(JSON.stringify({ ...(await response.json()), automations: [failed] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  render(<App />);
  const notice = await screen.findByText(/Rent digest/);
  fireEvent.click(within(notice.closest(".ws-notice") as HTMLElement).getByRole("button"));
  await waitFor(() => expect(window.location.pathname).toBe("/automations/automation-late"));
});

test("sign-out replaces the URL with the chat root", async () => {
  window.history.pushState({}, "", "/library/tools");
  vi.stubGlobal("fetch", bootstrapFetchFor(sampleData.users.find((user) => user.id === "user-admin") ?? sampleData.me));
  render(<App />);
  expect(await screen.findByRole("group", { name: "Library sections" })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: /Account:/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Account" })).getByRole("button", { name: /Sign out/ }));
  expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeInTheDocument();
  expect(window.location.pathname).toBe("/chat");
});
