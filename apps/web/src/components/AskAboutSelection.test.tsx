import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskAboutSelection } from "./AskAboutSelection";

function selectReplyText(textNode: Text, start: number, end: number) {
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  range.getBoundingClientRect = () => new DOMRect(40, 120, 180, 20);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent(document, new Event("selectionchange"));
}

function Harness({ withModal = false }: { withModal?: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div>
      <button type="button">Before reply</button>
      <div ref={rootRef}>
        <div className="message-rendered-response">
          <p data-testid="reply">Important contract clause about notice periods.</p>
        </div>
      </div>
      <button type="button">After reply</button>
      {withModal && (
        <div role="dialog" aria-modal="true" aria-label="Search">
          <input type="text" aria-label="Search input" />
        </div>
      )}
      <AskAboutSelection rootRef={rootRef} onAsk={vi.fn()} />
    </div>
  );
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
});

describe("AskAboutSelection keyboard handling", () => {
  it("does not steal Tab focus when a modal dialog is open", async () => {
    render(<Harness withModal />);
    const reply = screen.getByTestId("reply").firstChild as Text;
    selectReplyText(reply, 0, 18);
    expect(await screen.findByRole("button", { name: "Ask about this" })).toBeInTheDocument();

    const input = screen.getByRole("textbox", { name: "Search input" });
    input.focus();
    const tabEvent = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    input.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(input).toHaveFocus();
  });

  it("lets Tab move onward after visiting the Ask about this button instead of trapping focus", async () => {
    render(<Harness />);
    const reply = screen.getByTestId("reply").firstChild as Text;
    selectReplyText(reply, 0, 18);
    const askButton = await screen.findByRole("button", { name: "Ask about this" });

    const beforeButton = screen.getByRole("button", { name: "Before reply" });
    document.body.focus();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(askButton).toHaveFocus();

    // After the user has moved past the button (e.g., focus wrapped to the top),
    // pressing Tab again must not yank focus back to Ask about this.
    beforeButton.focus();
    const nextTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    beforeButton.dispatchEvent(nextTab);
    expect(nextTab.defaultPrevented).toBe(false);
    expect(beforeButton).toHaveFocus();
  });
});
