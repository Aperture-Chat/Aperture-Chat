import { createEvent, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { preloadAllViewChunks } from "./lib/viewChunks";
import { chatServer, composer, message, openApp, openChat, pressEnter, startChatServer, stopChatServer, type } from "./test/chatScreen";

/* A file dropped anywhere on the chat, or pasted into the message, is
 * attached. Pasted words stay words. */

beforeAll(() => preloadAllViewChunks(), 120_000);
beforeEach(() => startChatServer());
afterEach(stopChatServer);

const file = (name: string, type = "text/plain") => new File(["words"], name, { type });
const folder = (name: string) => ({ kind: "file", getAsFile: () => file(name), webkitGetAsEntry: () => ({ isDirectory: true, name }) });
const dragged = (files: File[], extra: object[] = []) => ({
  types: ["Files"],
  files,
  items: [...files.map((item) => ({ kind: "file", getAsFile: () => item, webkitGetAsEntry: () => ({ isDirectory: false }) })), ...extra],
});
const pasted = (files: File[], text = "") => ({
  types: text ? ["text/plain", "Files"] : ["Files"],
  files,
  getData: (kind: string) => (kind === "text/plain" ? text : ""),
});
const lastAnswer = () => screen.getByText("First answer about Adams lease");
const prompt = () => screen.queryByText("Drop files to attach them to your message");

describe("dropping a file on the chat", () => {
  test("shows where it will go, then attaches every file to this chat's message", async () => {
    await openApp();
    const dataTransfer = dragged([file("lease.txt"), file("exhibit.png", "image/png")]);
    fireEvent.dragEnter(lastAnswer(), { dataTransfer });
    expect(prompt()).toBeInTheDocument();
    // Moving across the page enters the next part before leaving the last.
    fireEvent.dragEnter(message(), { dataTransfer });
    fireEvent.dragLeave(lastAnswer(), { dataTransfer });
    expect(prompt()).toBeInTheDocument();
    fireEvent.drop(message(), { dataTransfer });
    expect(prompt()).not.toBeInTheDocument();
    expect(composer().getByText("lease.txt")).toBeInTheDocument();
    expect(composer().getByText("exhibit.png")).toBeInTheDocument();
    await openChat("Baker merger");
    expect(composer().queryByText("lease.txt")).not.toBeInTheDocument();
  });

  test("puts the page back when the file is dragged away", async () => {
    await openApp();
    const dataTransfer = dragged([file("lease.txt")]);
    fireEvent.dragEnter(lastAnswer(), { dataTransfer });
    fireEvent.dragLeave(lastAnswer(), { dataTransfer });
    expect(prompt()).not.toBeInTheDocument();
  });

  test("leaves dragged words to the browser", async () => {
    await openApp();
    const dataTransfer = { types: ["text/plain"], files: [], items: [] };
    fireEvent.dragEnter(message(), { dataTransfer });
    expect(prompt()).not.toBeInTheDocument();
    expect(fireEvent.drop(message(), { dataTransfer })).toBe(true);
  });

  test("says why a folder cannot be attached, and still takes the files beside it", async () => {
    await openApp();
    fireEvent.drop(message(), { dataTransfer: dragged([file("lease.txt")], [folder("Closing set")]) });
    expect(composer().getByText("lease.txt")).toBeInTheDocument();
    expect(composer().queryByText("Closing set")).not.toBeInTheDocument();
    expect(composer().getByText("A folder cannot be attached. Open it and choose the files you need.")).toBeInTheDocument();
  });

  test("refuses what attaching refuses, in the same words", async () => {
    await openApp();
    chatServer.refusals["/api/chat/attachments"] = "Attachment exceeds the 25 MB chat upload limit.";
    fireEvent.drop(message(), { dataTransfer: dragged([file("huge.pdf")]) });
    type("Read this");
    pressEnter();
    expect(await screen.findByText("Attachment exceeds the 25 MB chat upload limit.")).toBeInTheDocument();
  });
});

describe("pasting into the message", () => {
  function paste(clipboardData: ReturnType<typeof pasted>) {
    const event = createEvent.paste(message(), { clipboardData });
    fireEvent(message(), event);
    return event.defaultPrevented;
  }

  test("attaches a picture or a copied file", async () => {
    await openApp();
    expect(paste(pasted([file("image.png", "image/png")]))).toBe(true);
    // Copied in Finder, a file brings its own name along as text.
    expect(paste(pasted([file("lease.txt")], "lease.txt"))).toBe(true);
    expect(composer().getByText("image.png")).toBeInTheDocument();
    expect(composer().getByText("lease.txt")).toBeInTheDocument();
  });

  test("keeps words from Word or Excel as words, without the picture that comes along", async () => {
    await openApp();
    expect(paste(pasted([file("image.png", "image/png")], "Rent\t4,200"))).toBe(false);
    expect(paste({ types: ["text/plain"], files: [], getData: () => "Just words" })).toBe(false);
    expect(composer().queryByText("image.png")).not.toBeInTheDocument();
  });
});
