import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { PromptBlanksDialog } from "./PromptBlanksDialog";

const CONTENT = "Write to {{client_name}} about {{topic}}.";

function open() {
  const onUse = vi.fn();
  const onClose = vi.fn();
  render(<PromptBlanksDialog name="Status update" content={CONTENT} onUse={onUse} onClose={onClose} />);
  return { onUse, onClose };
}

test("each blank is a labelled field, and the finished words go into the message", () => {
  const { onUse } = open();
  expect(screen.getByRole("dialog", { name: "Status update" })).toBeInTheDocument();
  const client = screen.getByLabelText("Client name");
  expect(client).toHaveFocus();
  fireEvent.change(client, { target: { value: "Jane Park" } });
  fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "the lease" } });
  fireEvent.click(screen.getByRole("button", { name: "Add to message" }));
  expect(onUse).toHaveBeenCalledWith("Write to Jane Park about the lease.");
});

test("a field left empty is allowed, and the dialog says what happens to it", () => {
  const { onUse } = open();
  expect(screen.getByText(/stays in the message in brackets/)).toBeInTheDocument();
  fireEvent.submit(screen.getByLabelText("Topic").closest("form")!);
  expect(onUse).toHaveBeenCalledWith("Write to [client name] about [topic].");
});

test("Enter goes to the next field, and from the last one adds the prompt", () => {
  const { onUse } = open();
  const [client, topic] = [screen.getByLabelText("Client name"), screen.getByLabelText("Topic")];
  fireEvent.keyDown(client, { key: "Enter", shiftKey: true });
  expect(client).toHaveFocus();
  fireEvent.keyDown(client, { key: "Enter" });
  expect(topic).toHaveFocus();
  expect(onUse).not.toHaveBeenCalled();
  fireEvent.keyDown(topic, { key: "Enter" });
  expect(onUse).toHaveBeenCalledOnce();
});

test("closing it adds nothing", () => {
  const { onUse, onClose } = open();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onUse).not.toHaveBeenCalled();
});
