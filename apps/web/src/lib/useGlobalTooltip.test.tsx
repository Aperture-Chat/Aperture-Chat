import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useGlobalTooltip } from "./useGlobalTooltip";

function TooltipHarness() {
  useGlobalTooltip();
  return (
    <form aria-label="Knowledge setup">
      <label>
        Name
        <input placeholder="Matter knowledge base" />
      </label>
      <label>
        Source type
        <select defaultValue="box">
          <option value="box">Box</option>
          <option value="sharepoint">SharePoint</option>
          <option value="website">Website</option>
        </select>
      </label>
      <label>
        Auth token
        <input type="password" />
      </label>
      <textarea
        aria-label="Draft instruction"
        data-tooltip="Write the exact instruction the drafting assistant should apply."
      />
    </form>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

test("builds contextual tooltips for unannotated form controls", () => {
  vi.useFakeTimers();
  render(<TooltipHarness />);

  fireEvent.mouseOver(screen.getByPlaceholderText("Matter knowledge base"));
  act(() => vi.advanceTimersByTime(350));
  expect(document.querySelector(".apx-tooltip-label")).toHaveTextContent(
    "Enter Name in Knowledge setup. Example: Matter knowledge base.",
  );

  fireEvent.mouseOut(screen.getByPlaceholderText("Matter knowledge base"));
  fireEvent.mouseOver(screen.getByRole("combobox"));
  act(() => vi.advanceTimersByTime(350));
  expect(document.querySelector(".apx-tooltip-label")).toHaveTextContent(
    "Choose Source type in Knowledge setup. Choices include Box, SharePoint, or Website.",
  );
});

test("keeps authored field tooltip text ahead of generated fallback copy", () => {
  vi.useFakeTimers();
  render(<TooltipHarness />);

  fireEvent.mouseOver(screen.getByLabelText("Draft instruction"));
  act(() => vi.advanceTimersByTime(350));

  expect(document.querySelector(".apx-tooltip-label")).toHaveTextContent(
    "Write the exact instruction the drafting assistant should apply.",
  );
});

test("focusing and typing in a field dismisses tooltip overlays, including delayed hover", () => {
  vi.useFakeTimers();
  render(<TooltipHarness />);
  const input = screen.getByPlaceholderText("Matter knowledge base");
  fireEvent.mouseOver(input);
  act(() => vi.advanceTimersByTime(350));
  expect(document.querySelector(".apx-tooltip")).toHaveClass("is-visible");
  act(() => input.focus());
  expect(document.querySelector(".apx-tooltip")).not.toHaveClass("is-visible");
  fireEvent.mouseOver(input);
  act(() => vi.advanceTimersByTime(350));
  expect(document.querySelector(".apx-tooltip")).not.toHaveClass("is-visible");
  fireEvent.keyDown(input, { key: "a" });
  expect(document.querySelector(".apx-tooltip")).toHaveAttribute("aria-hidden", "true");
});

test("watches the page for an unmounted anchor only while a tooltip is shown or on its way", async () => {
  vi.useFakeTimers();
  const watching = new Set<MutationObserver>();
  const RealObserver = window.MutationObserver;
  class CountingObserver extends RealObserver {
    observe(target: Node, options?: MutationObserverInit) {
      watching.add(this);
      super.observe(target, options);
    }
    disconnect() {
      watching.delete(this);
      super.disconnect();
    }
  }
  vi.stubGlobal("MutationObserver", CountingObserver);
  try {
    function Anchored({ show }: { show: boolean }) {
      useGlobalTooltip();
      return show ? <button type="button" data-tooltip="Archive this chat">Archive</button> : null;
    }
    const view = render(<Anchored show />);
    expect(watching.size).toBe(0);
    fireEvent.mouseOver(screen.getByRole("button", { name: "Archive" }));
    expect(watching.size).toBe(1);
    act(() => vi.advanceTimersByTime(350));
    expect(document.querySelector(".apx-tooltip")).toHaveClass("is-visible");
    // The anchor unmounts without any mouseout: the tooltip still goes away.
    view.rerender(<Anchored show={false} />);
    await vi.waitFor(() => {
      expect(document.querySelector(".apx-tooltip")).not.toHaveClass("is-visible");
      expect(watching.size).toBe(0);
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
