import { afterEach, describe, expect, test } from "vitest";
import { selectedPassage } from "./replySelection";

function page(html: string) {
  document.body.innerHTML = html;
  return document.body;
}
function select(from: Node, start: number, to: Node, end: number) {
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  const range = document.createRange();
  range.setStart(from, start);
  range.setEnd(to, end);
  selection.addRange(range);
  return selection;
}
const words = (selector: string) => document.querySelector(selector)!.firstChild!;
const read = (selection: Selection | null) => selectedPassage(document.body, selection)?.text ?? null;

afterEach(() => { document.body.innerHTML = ""; });

describe("the passage someone selected in a reply", () => {
  test("is the words selected, from the first to the last", () => {
    page('<div class="message-rendered-response"><p id="p">The lease ends in May.</p></div>');
    expect(read(select(words("#p"), 4, words("#p"), 14))).toBe("lease ends");
  });

  test("keeps paragraphs, list items, and table cells apart", () => {
    page('<div class="message-rendered-response"><p id="a">One <strong>bold</strong> line</p><ul><li>Two</li><li>Three</li></ul><table><tbody><tr><td>Rent</td><td id="z">4,200</td></tr></tbody></table></div>');
    expect(read(select(words("#a"), 0, words("#z"), 5))).toBe("One bold line\nTwo\nThree\nRent\t4,200");
  });

  test("leaves out source markers and the buttons on code", () => {
    page('<div class="message-rendered-response"><p id="a">With consent<sup class="md-cite-marker"><button>K1</button></sup>.</p><div><button>Copy</button><pre id="z">x = 1</pre></div></div>');
    expect(read(select(words("#a"), 0, words("#z"), 5))).toBe("With consent.\nx = 1");
  });

  test("still counts when a triple click runs into the start of the next message", () => {
    page('<div class="message-rendered-response"><p id="a">The last paragraph.</p></div><p id="z">Next message</p>');
    expect(read(select(words("#a"), 0, words("#z"), 0))).toBe("The last paragraph.");
  });

  test.each([
    ["nothing selected", '<div class="message-rendered-response"><p id="a">Words</p></div>', () => select(words("#a"), 2, words("#a"), 2)],
    ["only spaces", '<div class="message-rendered-response"><p id="a">A   B</p></div>', () => select(words("#a"), 1, words("#a"), 4)],
    ["words outside a reply", '<p id="a">My own question</p>', () => select(words("#a"), 0, words("#a"), 5)],
    ["words across two messages", '<div class="message-rendered-response"><p id="a">Reply</p></div><p id="z">Question</p>', () => select(words("#a"), 0, words("#z"), 4)],
    ["words being edited", '<div class="message-rendered-response"><div contenteditable="true" id="a">Cell</div></div>', () => select(words("#a"), 0, words("#a"), 4)],
  ])("is nothing for %s", (_name, html, selection) => {
    page(html);
    expect(read(selection())).toBeNull();
    expect(read(null)).toBeNull();
  });
});
