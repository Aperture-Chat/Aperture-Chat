import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ToolApprovalRequest } from "./ToolApprovalRequest";

const ask = (names: string[], agentName: string | null = null) => {
  const [onApprove, onDeny] = [vi.fn(), vi.fn()];
  render(<ToolApprovalRequest names={names} agentName={agentName} onApprove={onApprove} onDeny={onDeny} />);
  return { onApprove, onDeny, text: screen.getByRole("status").textContent };
};

test("one connection is asked about by name, without promising that it will run", () => {
  const { text } = ask(["Case Files"]);
  expect(text).toContain("Allow Case Files for this message?");
  expect(text).toContain(
    "Aperture may use it while it answers, to look things up or to make a change you asked for. It is allowed for this message only.",
  );
});

test("several connections read as several", () => {
  const { text } = ask(["Case Files", "Calendar"]);
  expect(text).toContain("Allow Case Files, Calendar for this message?");
  expect(text).toContain("Aperture may use them while it answers");
  expect(text).toContain("They are allowed for this message only.");
});

test("the agent that brings the connection is named", () => {
  expect(ask(["Case Files"], "Lease Reader").text).toContain("Aperture may use it through Lease Reader while it answers");
});

test("Approve and Deny do what they say", () => {
  const { onApprove, onDeny } = ask(["Case Files"]);
  fireEvent.click(screen.getByRole("button", { name: "Deny" }));
  expect([onApprove.mock.calls.length, onDeny.mock.calls.length]).toEqual([0, 1]);
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(onApprove).toHaveBeenCalledTimes(1);
});
