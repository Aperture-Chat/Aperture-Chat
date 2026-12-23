import { describe, expect, test, vi } from "vitest";
import { isPreviewEscape, withPreviewEscape } from "./previewEscape";

/** Runs the preview document the way its frame does, and reports what it told
 * the page around it. */
function openPreview(html: string) {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const inside = frame.contentWindow! as Window & typeof globalThis;
  const doc = new DOMParser().parseFromString(withPreviewEscape(html), "text/html");
  const told = vi.fn();
  for (const script of doc.querySelectorAll("script")) {
    // jsdom does not run a frame's scripts, so the frame's own globals are handed to them.
    new Function("addEventListener", "parent", "document", script.textContent!)(
      inside.addEventListener.bind(inside),
      { postMessage: told },
      { currentScript: script },
    );
  }
  const press = (init: KeyboardEventInit, prepare?: (event: KeyboardEvent) => void) => {
    const event = new inside.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    prepare?.(event);
    inside.document.body.dispatchEvent(event);
  };
  return { doc, press, told, source: frame.contentWindow! };
}

describe("Escape inside a preview", () => {
  test("is passed on to the page around it", () => {
    const { press, told, source } = openPreview("<!doctype html><html><body><h1>Hello</h1></body></html>");
    press({ key: "Escape" });
    expect(told).toHaveBeenCalledTimes(1);
    const [data] = told.mock.calls[0];
    expect(isPreviewEscape(new MessageEvent("message", { data, source }), source)).toBe(true);
  });

  test("stays inside when the previewed page used the key itself, or for any other key", () => {
    const { press, told } = openPreview("<p>Game</p>");
    press({ key: "Escape" }, (event) => event.preventDefault());
    press({ key: "Enter" });
    expect(told).not.toHaveBeenCalled();
  });

  test("only counts from the frame being shown, and only for that message", () => {
    const { press, told, source } = openPreview("<p>One</p>");
    press({ key: "Escape" });
    const [data] = told.mock.calls[0];
    expect(isPreviewEscape(new MessageEvent("message", { data, source: window }), source)).toBe(false);
    expect(isPreviewEscape(new MessageEvent("message", { data: "Escape", source }), source)).toBe(false);
    expect(isPreviewEscape(new MessageEvent("message", { data, source: null }), null)).toBe(false);
  });
});

describe("the previewed page", () => {
  test.each([
    ["a full page", '<!DOCTYPE html>\n<html lang="fr"><head><title>Bail</title></head><body class="dark"><h1>Oui</h1></body></html>'],
    ["a page with no doctype", '<html lang="fr"><head><title>Bail</title></head><body class="dark"><h1>Oui</h1></body></html>'],
  ])("keeps its own head, language, and body: %s", (_case, html) => {
    const doc = new DOMParser().parseFromString(withPreviewEscape(html), "text/html");
    expect(doc.documentElement.lang).toBe("fr");
    expect(doc.title).toBe("Bail");
    expect(doc.body.className).toBe("dark");
    expect(doc.body.textContent).toBe("Oui");
  });

  test("stays in standards mode", () => {
    expect(withPreviewEscape("<!doctype html><p>x</p>").startsWith("<!doctype html>")).toBe(true);
  });
});
