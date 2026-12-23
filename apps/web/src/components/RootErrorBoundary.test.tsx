import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as diagnostics from "../lib/diagnostics";
import { RootErrorBoundary } from "./RootErrorBoundary";

function Broken(): never {
  throw new Error("synthetic render failure");
}

beforeEach(() => {
  // React reports what a boundary caught; the words are not part of these tests.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.classList.remove("theme-dark");
});

test("a page that cannot be drawn says so plainly, and offers a way on", () => {
  const recorded = vi.spyOn(diagnostics, "recordClientError");
  const reload = vi.fn();
  const startOver = vi.fn();
  render(<RootErrorBoundary onReload={reload} onStartOver={startOver}><Broken /></RootErrorBoundary>);
  const message = screen.getByRole("alert");
  expect(message).toHaveTextContent("Something went wrong on this page");
  expect(message).toHaveTextContent("Your chats and saved drafts are safe");
  expect(message).not.toHaveTextContent("synthetic render failure");
  expect(screen.getByRole("button", { name: "Reload the page" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
  expect(reload).toHaveBeenCalledOnce();
  // For a chat or page that fails every time it is opened.
  fireEvent.click(screen.getByRole("button", { name: "Go to a new chat" }));
  expect(startOver).toHaveBeenCalledOnce();
  expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ message: "synthetic render failure" }));
});

test("it stays dark for someone working in the dark", () => {
  document.documentElement.classList.add("theme-dark");
  const { container } = render(<RootErrorBoundary><Broken /></RootErrorBoundary>);
  document.documentElement.classList.remove("theme-dark");
  expect(container.firstElementChild).toHaveClass("theme-dark");
});

test("a page that works is left alone", () => {
  render(<RootErrorBoundary><p>The workspace</p></RootErrorBoundary>);
  expect(screen.getByText("The workspace")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
