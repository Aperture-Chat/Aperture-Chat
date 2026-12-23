import { expect, test } from "vitest";
import { numberedItems, withItemNumbers, withTidyLists } from "./documentLists";

const listFrom = (html: string) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.firstElementChild as HTMLElement;
};

test("a sub-list beside its item moves into the item above it", () => {
  expect(withTidyLists("<ul><li>First</li><ul><li>Second</li></ul><li>Third</li></ul>")).toBe(
    "<ul><li>First<ul><li>Second</li></ul></li><li>Third</li></ul>",
  );
});

test("every level is tidied, and a list that is already tidy is left alone", () => {
  expect(withTidyLists("<ol><li>A</li><ol><li>B</li><ul><li>C</li></ul></ol></ol>")).toBe(
    "<ol><li>A<ol><li>B<ul><li>C</li></ul></li></ol></li></ol>",
  );
  const tidy = "<ol><li>A<ul><li>B</li></ul></li></ol><p>x</p>";
  expect(withTidyLists(tidy)).toBe(tidy);
});

test("a first item that was indented keeps its words, its indent, and the count below it", () => {
  const html = withTidyLists("<ol><ol><li>Indented</li></ol><li>One</li></ol>");
  expect(html).toBe('<ol style="margin-left: 2.5em;"><li>Indented</li></ol><ol><li>One</li></ol>');
});

test("words loose in a list are kept with the item above them", () => {
  expect(withTidyLists("<ul>\n <li>One</li> stray <p>para</p></ul>")).toBe("<ul><li>One stray <p>para</p></li></ul>");
});

test("items carry the numbers the page shows", () => {
  const numbers = (html: string) => numberedItems(listFrom(html)).map(({ number, renumbered }) => [number, renumbered]);
  expect(numbers("<ol><li>a</li><li>b</li></ol>")).toEqual([[1, false], [2, false]]);
  expect(numbers('<ol start="4"><li>a</li><li value="9">b</li><li>c</li></ol>')).toEqual([[4, false], [9, true], [10, false]]);
});

test("numbered items say their number, bullets do not", () => {
  expect(withItemNumbers('<ol start="3"><li>a<ul><li>b</li></ul></li><li>c</li></ol>')).toBe(
    '<ol start="3"><li data-number="3">a<ul><li>b</li></ul></li><li data-number="4">c</li></ol>',
  );
});
