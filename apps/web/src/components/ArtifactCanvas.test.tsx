import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import type { ChatMessage } from "../lib/types";
import { ArtifactCanvasProvider, artifactBeingWritten } from "./ArtifactCanvas";
import { Markdown } from "./Markdown";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    parse: vi.fn().mockResolvedValue(true),
    render: vi.fn().mockResolvedValue({ svg: '<svg viewBox="0 0 120 60"></svg>' }),
  },
}));

function message(id: string, role: ChatMessage["role"], content: string, status: ChatMessage["status"] = "ok"): ChatMessage {
  return { id, role, content, createdAt: "now", status };
}

const SNAKE = "Here it is:\n\n```html\n<title>Snake</title>\n<canvas></canvas>\n```";
const STYLES = "### Styles\n\n```css\ncanvas { border: 0 }\n```";

function Chat({ messages }: { messages: ChatMessage[] }) {
  return (
    <ArtifactCanvasProvider messages={messages} resetKey="thread-1">
      {messages.map((item) => (
        <Markdown content={item.content} key={item.id} streaming={item.status === "pending"} />
      ))}
    </ArtifactCanvasProvider>
  );
}

const TALLY = "```python\nprint('tally')\n```";
const LEDGER = "```python\nprint('ledger')\n```";

function openFromTab() {
  fireEvent.click(screen.getByRole("button", { name: /Open the artifact canvas/ }));
  return screen.getByRole("dialog", { name: "Artifact canvas" });
}

/** The code a Python preview frame was handed to run. */
function codeInFrame(frame: HTMLElement): string {
  const page = new DOMParser().parseFromString(frame.getAttribute("srcdoc")!, "text/html");
  return (JSON.parse(page.getElementById("run-data")!.textContent!) as { code: string }).code;
}

test("the pull tab appears only when the chat's replies hold code", () => {
  const view = render(
    <Chat
      messages={[
        message("u1", "user", "```html\n<p>user paste</p>\n```"),
        message("a1", "assistant", "```mermaid\nflowchart LR\n  A --> B\n```\n\nJust a diagram."),
      ]}
    />,
  );
  expect(screen.queryByRole("button", { name: /Open the artifact canvas/ })).not.toBeInTheDocument();

  view.rerender(<Chat messages={[message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)]} />);
  expect(screen.getByRole("button", { name: "Open the artifact canvas (1 artifact)" })).toBeInTheDocument();
});

test("the tab opens the newest artifact, steps through the others, and tucks away while open", async () => {
  render(
    <Chat
      messages={[
        message("u1", "user", "Make a game"),
        message("a1", "assistant", SNAKE),
        message("u2", "user", "Style it"),
        message("a2", "assistant", STYLES),
      ]}
    />,
  );
  const tab = screen.getByRole("button", { name: "Open the artifact canvas (2 artifacts)" });
  expect(within(tab).getByText("2")).toBeInTheDocument();
  tab.focus();
  fireEvent.click(tab);

  const canvas = screen.getByRole("dialog", { name: "Artifact canvas" });
  expect(within(canvas).getByText("styles.css")).toBeInTheDocument();
  expect(within(canvas).getByText("2 / 2")).toBeInTheDocument();
  expect(document.querySelector(".artifact-canvas-edge")).toHaveClass("is-covered");
  expect(document.querySelector(".artifact-canvas-edge")).toHaveAttribute("inert");

  fireEvent.click(within(canvas).getByRole("button", { name: "Previous artifact" }));
  expect(within(canvas).getByText("snake.html")).toBeInTheDocument();
  expect(within(canvas).getByText("1 / 2")).toBeInTheDocument();
  expect(within(canvas).getByRole("button", { name: "Previous artifact" })).toBeDisabled();
  await waitFor(() => expect(within(canvas).getByTitle("snake.html preview")).toHaveFocus());

  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Artifact canvas" })).not.toBeInTheDocument();
  expect(tab).toHaveFocus();
});

/** Escape as a running preview passes it on: a message, not a key press. */
function escapeFrom(source: MessageEventSource | null, page: string) {
  const data = /postMessage\("([^"]+)"/.exec(page)![1];
  act(() => void window.dispatchEvent(new MessageEvent("message", { data, source })));
}

test("Escape closes the canvas while the preview has the focus, and only the preview can say so", () => {
  render(<Chat messages={[message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)]} />);
  const canvas = openFromTab();
  const frame = within(canvas).getByTitle<HTMLIFrameElement>("snake.html preview");

  escapeFrom(window, frame.srcdoc);
  expect(canvas).toBeInTheDocument();

  escapeFrom(frame.contentWindow, frame.srcdoc);
  expect(canvas).not.toBeInTheDocument();
});

test("the preview takes the focus once its page has loaded, so Escape is never lost before that", () => {
  render(<Chat messages={[message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)]} />);
  const canvas = openFromTab();
  const frame = within(canvas).getByTitle("snake.html preview");
  expect(frame).not.toHaveFocus();
  expect(canvas).toContainElement(document.activeElement as HTMLElement);
  fireEvent.load(frame);
  expect(frame).toHaveFocus();

  // The page loads again as its reply streams; the reader's place is theirs.
  const copy = within(canvas).getByRole("button", { name: /Copy/ });
  copy.focus();
  fireEvent.load(frame);
  expect(copy).toHaveFocus();
});

test("Preview inside the chat opens the one shared canvas the tab controls", () => {
  render(<Chat messages={[message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)]} />);
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(screen.getAllByRole("dialog", { name: "Artifact canvas" })).toHaveLength(1);
  expect(document.querySelector(".artifact-canvas-edge")).toHaveClass("is-covered");
});

test("an open artifact follows the reply as it streams and when the response version changes", async () => {
  const first = message("a1", "assistant", SNAKE);
  const view = render(<Chat messages={[message("u1", "user", "Make a game"), first]} />);
  fireEvent.click(screen.getByRole("button", { name: /Open the artifact canvas/ }));
  fireEvent.click(screen.getByRole("radio", { name: "Code" }));
  const next = message("a1", "assistant", "```html\n<title>Snake</title>\n<canvas id=\"board\"></canvas>\n```");
  view.rerender(<Chat messages={[message("u1", "user", "Make a game"), next]} />);
  const canvas = screen.getByRole("dialog", { name: "Artifact canvas" });
  // Highlighting splits a line into colored spans, so compare whole lines.
  const lines = [...canvas.querySelectorAll(".md-code-line-text")].map((line) => line.textContent);
  expect(lines).toContain('<canvas id="board"></canvas>');
});

test("the tab breathes while a reply is still writing a code block", () => {
  const view = render(
    <Chat
      messages={[
        message("u1", "user", "Make a game"),
        message("a1", "assistant", "```html\n<title>Snake</title>\n<canvas>", "pending"),
      ]}
    />,
  );
  expect(document.querySelector(".artifact-canvas-edge")).toHaveClass("is-working");
  expect(screen.getByRole("button", { name: "Open the artifact canvas (1 artifact, writing)" })).toBeInTheDocument();

  view.rerender(<Chat messages={[message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)]} />);
  expect(document.querySelector(".artifact-canvas-edge")).not.toHaveClass("is-working");
});

test("switching to another chat closes the canvas", () => {
  const messages = [message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)];
  const view = render(
    <ArtifactCanvasProvider messages={messages} resetKey="thread-1">
      <span />
    </ArtifactCanvasProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Open the artifact canvas/ }));
  expect(screen.getByRole("dialog", { name: "Artifact canvas" })).toBeInTheDocument();
  view.rerender(
    <ArtifactCanvasProvider messages={[message("u9", "user", "Hi"), message("a9", "assistant", SNAKE.replace("a1", "a9"))]} resetKey="thread-2">
      <span />
    </ArtifactCanvasProvider>,
  );
  expect(screen.queryByRole("dialog", { name: "Artifact canvas" })).not.toBeInTheDocument();
});

test("the blade and tab align to the chat column and follow it on resize", () => {
  const messages = [message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)];
  const width = Object.getOwnPropertyDescriptor(document.documentElement, "clientWidth");
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1440 });
  let left = 240;
  try {
    render(
      <ArtifactCanvasProvider anchorSelector=".chat-main" messages={messages} resetKey="thread-1">
        <section
          className="chat-main"
          ref={(node) => {
            if (node) node.getBoundingClientRect = () => ({ left, right: 1100 }) as DOMRect;
          }}
        />
      </ArtifactCanvasProvider>,
    );
    const edge = document.querySelector<HTMLElement>(".artifact-canvas-edge")!;
    expect(edge.style.getPropertyValue("--artifact-canvas-edge-right")).toBe("340px");
    fireEvent.click(screen.getByRole("button", { name: /Open the artifact canvas/ }));
    const layer = () => document.querySelector<HTMLElement>(".artifact-canvas-layer")!;
    expect(layer().style.getPropertyValue("--artifact-canvas-left")).toBe("240px");
    left = 72;
    fireEvent(window, new Event("resize"));
    expect(layer().style.getPropertyValue("--artifact-canvas-left")).toBe("72px");
  } finally {
    if (width) Object.defineProperty(document.documentElement, "clientWidth", width);
    else delete (document.documentElement as { clientWidth?: number }).clientWidth;
  }
});

test("Copy in the canvas copies the artifact and reports a failure honestly", async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"));
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
  render(<Chat messages={[message("u1", "user", "Make a game"), message("a1", "assistant", SNAKE)]} />);
  fireEvent.click(screen.getByRole("button", { name: /Open the artifact canvas/ }));
  const canvas = screen.getByRole("dialog", { name: "Artifact canvas" });
  fireEvent.click(within(canvas).getByRole("button", { name: "Copy" }));
  await waitFor(() => expect(within(canvas).getByRole("button", { name: "Copied" })).toBeInTheDocument());
  expect(writeText).toHaveBeenCalledWith("<title>Snake</title>\n<canvas></canvas>");
  fireEvent.click(within(canvas).getByRole("button", { name: "Copied" }));
  await waitFor(() => expect(within(canvas).getByRole("button", { name: "Failed" })).toBeInTheDocument());
});

describe("what the canvas shows for each kind of code", () => {
  test("code with nothing to show opens from the tab straight to its numbered source", () => {
    render(<Chat messages={[message("u1", "user", "Write it"), message("a1", "assistant", "```java\nclass Ledger {}\n```")]} />);
    expect(screen.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
    const canvas = openFromTab();
    expect(within(canvas).getByText(/· Source$/)).toBeInTheDocument();
    expect(canvas.querySelector(".md-code-lines")).toHaveTextContent("class Ledger {}");
    expect(within(canvas).queryByRole("radiogroup", { name: "Artifact view" })).not.toBeInTheDocument();
    expect(within(canvas).queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
    expect(canvas.querySelector("iframe")).toBeNull();
  });

  test("a finished Python reply runs in a frame with the view switch and Reload, and Reload starts a fresh run", () => {
    render(<Chat messages={[message("u1", "user", "Tally"), message("a1", "assistant", TALLY)]} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const canvas = screen.getByRole("dialog", { name: "Artifact canvas" });
    const frame = within(canvas).getByTitle(/preview$/);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(codeInFrame(frame)).toBe("print('tally')");
    expect(within(canvas).getByText(/· Python output$/)).toBeInTheDocument();
    expect(within(canvas).getByRole("radiogroup", { name: "Artifact view" })).toBeInTheDocument();

    fireEvent.click(within(canvas).getByRole("button", { name: "Reload" }));
    const restarted = within(canvas).getByTitle(/preview$/);
    expect(restarted).not.toBe(frame);
    expect(codeInFrame(restarted)).toBe("print('tally')");
  });

  test("Python opened while its reply is being written is source only, then runs by itself once the reply finishes", async () => {
    const view = render(
      <Chat messages={[message("u1", "user", "Tally"), message("a1", "assistant", "```python\nprint('tal", "pending")]} />,
    );
    expect(screen.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
    const canvas = openFromTab();
    expect(canvas.querySelector("iframe")).toBeNull();
    expect(canvas.querySelector(".md-code-lines")).toHaveTextContent("print('tal");
    expect(within(canvas).queryByRole("radiogroup", { name: "Artifact view" })).not.toBeInTheDocument();
    expect(within(canvas).queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
    expect(within(canvas).getByText(/· Source$/)).toBeInTheDocument();

    view.rerender(<Chat messages={[message("u1", "user", "Tally"), message("a1", "assistant", TALLY)]} />);
    // The canvas waits out the settle delay, then turns into the running preview.
    expect(canvas.querySelector("iframe")).toBeNull();
    const frame = await waitFor(() => within(canvas).getByTitle(/preview$/), { timeout: 3000 });
    expect(codeInFrame(frame)).toBe("print('tally')");
    expect(within(canvas).getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  test("an earlier, finished reply's Python still runs while a newer reply is being written", () => {
    render(
      <Chat
        messages={[
          message("u1", "user", "Tally"),
          message("a1", "assistant", TALLY),
          message("u2", "user", "Now the ledger"),
          message("a2", "assistant", "```python\nprint('led", "pending"),
        ]}
      />,
    );
    const canvas = openFromTab();
    expect(within(canvas).getByText("2 / 2")).toBeInTheDocument();
    expect(canvas.querySelector("iframe")).toBeNull();

    fireEvent.click(within(canvas).getByRole("button", { name: "Previous artifact" }));
    expect(within(canvas).getByText("1 / 2")).toBeInTheDocument();
    expect(codeInFrame(within(canvas).getByTitle(/preview$/))).toBe("print('tally')");
  });

  test("a web page still previews while its reply is being written", async () => {
    render(<Chat messages={[message("u1", "user", "Page"), message("a1", "assistant", "```html\n<h1>Hi", "pending")]} />);
    const canvas = openFromTab();
    expect(within(canvas).getByTitle(/preview$/)).toBeInTheDocument();
  });
});

describe("artifactBeingWritten", () => {
  const messages = [
    message("u1", "user", "Tally"),
    message("a1", "assistant", TALLY),
    message("a2", "assistant", LEDGER, "pending"),
  ];

  test("is true only for an artifact whose own reply is still being written", () => {
    expect(artifactBeingWritten(messages, "a2:0")).toBe(true);
    expect(artifactBeingWritten(messages, "a1:0")).toBe(false);
  });

  test("is false for an edited copy with no key, and for an artifact whose reply is gone", () => {
    expect(artifactBeingWritten(messages, undefined)).toBe(false);
    expect(artifactBeingWritten(messages, "a9:0")).toBe(false);
    expect(artifactBeingWritten([], "a2:0")).toBe(false);
  });

  test("reads the reply id from a key even when the id itself holds a colon", () => {
    expect(artifactBeingWritten([message("run:7", "assistant", LEDGER, "pending")], "run:7:0")).toBe(true);
  });

  test("goes by the response version on screen", () => {
    const version = (id: string, content: string, status: ChatMessage["status"]) => ({ id, label: id, content, createdAt: "now", status });
    const regenerating: ChatMessage = {
      ...message("a3", "assistant", TALLY),
      metadata: {
        responseVersions: [version("v1", TALLY, "ok"), version("v2", "```python\nprint('led", "pending")],
        activeResponseVersionIndex: 1,
      },
    };
    expect(artifactBeingWritten([regenerating], "a3:0")).toBe(true);
    const settled = { ...regenerating, metadata: { ...regenerating.metadata, activeResponseVersionIndex: 0 } };
    expect(artifactBeingWritten([settled], "a3:0")).toBe(false);
  });
});
