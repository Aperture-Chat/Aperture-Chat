import { beforeEach, describe, expect, test, vi } from "vitest";
import { chatTranscriptMarkdown, downloadChatTranscript, transcriptFileName } from "./chatTranscript";
import { fetchExportImageDataUrl } from "./api/assets";
import { triggerBlobDownload } from "./clipboard";
import { readZip } from "./ooxmlZipRead";
import type { ChatMessage, ChatThread } from "./types";

vi.mock("./clipboard", async (original) => ({ ...(await original<object>()), triggerBlobDownload: vi.fn() }));
vi.mock("./api/assets", async (original) => ({ ...(await original<object>()), fetchExportImageDataUrl: vi.fn() }));
beforeEach(() => vi.mocked(triggerBlobDownload).mockClear());

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const at = (minute: number) => `2026-12-21T17:${String(minute).padStart(2, "0")}:00.000Z`;

function message(role: ChatMessage["role"], content: string, values: Partial<ChatMessage> = {}): ChatMessage {
  return { id: `${role}-${content.slice(0, 8)}`, role, content, createdAt: "5:00 PM", createdAtIso: at(0), status: "ok", ...values };
}

function thread(messages: ChatMessage[], title = "Harborview lease"): ChatThread {
  return {
    id: "thread-1", tenant_id: "tenant-example", owner_user_id: "user-jane", title, model_id: "model-1", group_id: "group-1",
    pinned: false, used_agent: false, updated_at: at(0), messages,
  } as ChatThread;
}

const transcript = (...messages: ChatMessage[]) =>
  chatTranscriptMarkdown(thread(messages), { person: "Jane Park", assistant: "Aperture", now: new Date(at(30)) });

describe("a downloaded chat", () => {
  test("names the chat, says when it was saved, and gives each turn a speaker and a time", () => {
    const text = transcript(message("user", "When does it end?"), message("assistant", "On **May 1**.", { completedAt: at(2) }));
    expect(text).toMatch(/^# Harborview lease\n\nDownloaded .*Dec.* 21, 2026.* · 2 messages\n/);
    expect(text).toMatch(/\*\*Jane Park\*\* · .*2026.*\n\nWhen does it end\?/);
    expect(text).toMatch(/\*\*Aperture\*\* · .*2026.*\n\nOn \*\*May 1\*\*\./);
    expect(text.indexOf("Jane Park")).toBeLessThan(text.indexOf("**Aperture**"));
  });

  test("writes sources out, since a marker means nothing outside the app", () => {
    const text = transcript(
      message("assistant", "It ends on May 1 [K1].", {
        citations: [
          {
            k_index: 1, id: "c1", source_name: "Main Street Lease.pdf", source_uri: "upload://abc", page_start: 3, page_end: 3, snippet: "ends on May 1",
          } as never,
        ],
      }),
    );
    expect(text).toContain("It ends on May 1 (Main Street Lease, p. 3).");
    expect(text).toContain("**Sources**\n\n1. Main Street Lease.pdf, page 3");
    expect(text).not.toContain("upload://");
    expect(text).not.toContain("[K1]");
  });

  test("links a web source to its address", () => {
    const text = transcript(
      message("assistant", "See the rule.", {
        citations: [
          { id: "w1", source_name: "Court rules", source_uri: "https://courts.example/rules" } as never,
          { id: "w2", source_name: "Only looked at", source_uri: "https://other.example", cited: false } as never,
        ],
      }),
    );
    expect(text).toContain("1. [Court rules](https://courts.example/rules)");
    expect(text).not.toContain("Only looked at");
  });

  test("a source without a name is listed by its address, and one with neither still counts", () => {
    const text = transcript(
      message("assistant", "Two sources.", {
        citations: [
          { id: "w1", source_name: "", source_uri: "https://courts.example/rules" } as never,
          { id: "w2", source_name: "", source_uri: "" } as never,
        ],
      }),
    );
    expect(text).toContain("1. [https://courts.example/rules](https://courts.example/rules)\n2. Source");
  });

  test("points web and upload markers at their source too", () => {
    const text = transcript(
      message("assistant", "Ten days [W1], and the gate moved [U1].", {
        citations: [
          { id: "w1", source_name: "Court rules", source_uri: "https://courts.example/rules", w_index: 1 } as never,
          { id: "u1", source_name: "Site plan.pdf", source_uri: "", u_index: 1, page_start: 4, page_end: 4 } as never,
        ],
      }),
    );
    expect(text).toContain("Ten days (Court rules), and the gate moved (Site plan, p. 4).");
  });

  test("leaves out working notes, unfinished replies, and failed replies that said nothing", () => {
    const text = transcript(
      message("user", "Hello"),
      message("assistant", "<think>private reasoning</think>Good morning."),
      message("assistant", "", { status: "pending" }),
      message("assistant", "", { status: "error" }),
      message("system", "You are an assistant."),
    );
    expect(text).toContain("Good morning.");
    expect(text).not.toContain("private reasoning");
    expect(text).not.toContain("You are an assistant");
    expect(text).toContain("· 2 messages");
  });

  test("a reply that stopped early is kept and says so", () => {
    const text = transcript(message("assistant", "The first half", { status: "error" }));
    expect(text).toContain("The first half\n\n*This reply stopped before it was finished.*");
    expect(text).toContain("· 1 message\n");
    expect(transcript(message("user", "Hello"), message("assistant", "Hi."))).not.toContain("stopped before");
  });

  test("names attached files, and keeps a message that is only files", () => {
    const text = transcript(message("user", "", { attachments: [{ name: "Lease.pdf" }, { name: "Plan [v2].docx" }] as never }));
    expect(text).toContain("*Attached: Lease.pdf, Plan \\[v2\\].docx*");
  });

  test("a picture stored in the app is named, not linked to an address nobody else can open", () => {
    const text = transcript(message("assistant", "Here:\n\n![A red barn](/api/chat/images/1)\n\n![Logo](https://site.example/logo.png)"));
    expect(text).toContain("*[Picture: A red barn]*");
    expect(text).not.toContain("/api/chat/images");
    expect(text).toContain("![Logo](https://site.example/logo.png)");
  });
});

describe("the file's name", () => {
  test.each([
    ["Harborview lease", "Harborview lease.docx"],
    ["Fees: 2025/2026 \"draft\"?", "Fees 2025 2026 draft.docx"],
    ["   ", "Chat.docx"],
    ["../../etc", "etc.docx"],
    ["Résumé 履歴書", "Résumé 履歴書.docx"],
  ])("%s", (title, name) => {
    expect(transcriptFileName(title, "docx")).toBe(name);
  });

  test("is short enough for any computer, and keeps as much of the title as fits", () => {
    expect(transcriptFileName("é".repeat(300), "md")).toBe(`${"é".repeat(75)}.md`);
    expect(transcriptFileName(`A${"b".repeat(149)}`, "md")).toBe(`A${"b".repeat(149)}.md`);
    expect(transcriptFileName(`A${"b".repeat(150)}`, "md")).toBe(`A${"b".repeat(149)}.md`);
  });
});

describe("saving the file", () => {
  const chat = thread([message("user", "When does it end?"), message("assistant", "Two dates.\n\n---\n\nMay 1 and June 1.")]);
  const options = { userId: "user-jane", person: "Jane Park", assistant: "Aperture" };
  const saved = () => vi.mocked(triggerBlobDownload).mock.calls[0];

  test("Word keeps the messages together, with a line between them instead of a new page", async () => {
    expect(await downloadChatTranscript(chat, "docx", options)).toEqual([]);
    const [blob, name] = saved();
    expect(name).toBe("Harborview lease.docx");
    const parts = await readZip(new Uint8Array(await blob.arrayBuffer()));
    const body = new TextDecoder().decode(parts.get("word/document.xml"));
    expect(body).toContain("When does it end?");
    expect(body).toContain("May 1 and June 1.");
    expect(body).not.toContain("w:pageBreakBefore");
    expect(body.match(/<w:pBdr><w:/g)).toHaveLength(3);
  });

  test("Word holds a picture stored in the app, which a text file can only name", async () => {
    vi.mocked(fetchExportImageDataUrl).mockResolvedValueOnce(`data:image/png;base64,${PIXEL}`);
    const pictured = thread([message("assistant", "Here:\n\n![A red barn](/api/chat/images/1)")]);
    expect(await downloadChatTranscript(pictured, "docx", options)).toEqual([]);
    expect(fetchExportImageDataUrl).toHaveBeenCalledWith("user-jane", expect.stringContaining("/api/chat/images/1"));
    const parts = await readZip(new Uint8Array(await saved()[0].arrayBuffer()));
    expect([...parts.keys()].filter((path) => path.startsWith("word/media/"))).toHaveLength(1);
  });

  test("a diagram goes in as a picture, and one that cannot be drawn is said to be left out", async () => {
    // Nothing can be drawn without a browser, so this one is always left out here.
    const drawn = thread([message("assistant", "The path:\n\n```mermaid\nflowchart TD\n  A[Intake] --> B[Filing]\n```\n\nThat is all.")]);
    expect(await downloadChatTranscript(drawn, "docx", options)).toEqual([
      "1 diagram could not be drawn, so it was left out of the Word file.",
    ]);
    const parts = await readZip(new Uint8Array(await saved()[0].arrayBuffer()));
    const body = new TextDecoder().decode(parts.get("word/document.xml"));
    expect(body).toContain("That is all.");
    expect(body).not.toContain("flowchart TD");
  });

  test("a text file holds the same words", async () => {
    expect(await downloadChatTranscript(chat, "md", options)).toEqual([]);
    const [blob, name] = saved();
    expect(name).toBe("Harborview lease.md");
    expect(new TextDecoder().decode(await blob.arrayBuffer())).toContain("When does it end?");
  });
});
