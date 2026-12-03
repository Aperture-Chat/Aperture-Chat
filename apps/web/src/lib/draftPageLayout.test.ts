import { expect, test } from "vitest";
import { draftFlowHtml, draftHtmlForAccount, reflowSavedVersions, removeDraftPageLabels } from "./draftPageLayout";

test("removes layout labels and heading prefixes while preserving content, links, and quoted references", () => {
  const html = '<span class="document-page-label">Page 9</span><h2><strong>Page 4 — </strong><a href="https://example.com">Launch vehicle</a></h2><p>See <span>Page 6</span> in the report.</p><blockquote><p>Page 8</p></blockquote><p>Page 10</p>';
  const cleaned = removeDraftPageLabels(html);
  expect(cleaned).not.toContain('document-page-label');
  expect(cleaned).not.toContain('Page 4 —');
  expect(cleaned).toContain('<a href="https://example.com">Launch vehicle</a>');
  expect(cleaned).toContain('<p>See <span>Page 6</span> in the report.</p>');
  expect(cleaned).toContain('<blockquote><p>Page 8</p></blockquote>');
  expect(cleaned).not.toContain('Page 10');
});

test("account saves contain no automatic page chrome and retain explicit breaks", () => {
  const html = '<section class="document-page" data-page-number="1"><p>First.</p></section><section class="document-page" data-page-number="2"><p>Flow continuation.</p></section><section class="document-page" data-page-break-before="manual" data-page-number="3"><p>After a manual break.</p></section>';
  expect(draftHtmlForAccount(html)).toBe('<p>First.</p><p>Flow continuation.</p><hr class="document-page-break"><p>After a manual break.</p>');
});


test("account saves rejoin paragraphs split only by automatic layout", () => {
  const html = '<section class="document-page"><p>The original </p></section><section class="document-page"><p data-split-continuation="true"><strong>paragraph</strong> continues.</p></section>';
  expect(draftHtmlForAccount(html)).toBe('<p>The original <strong>paragraph</strong> continues.</p>');
});

test("text in a document opened from Word or PDF is authored, never a page label", () => {
  const html =
    '<div class="document-page-setup" style="width: 612pt"><div class="document-page-footer"><p>Page <span class="document-field-page">2</span> of 9</p></div></div>' +
    '<section class="document-page"><span class="document-page-label">Page 1</span><p>Page 10</p></section>';
  const cleaned = removeDraftPageLabels(html);
  expect(cleaned).not.toContain("document-page-label");
  expect(cleaned).toContain("<p>Page 10</p>");
  expect(cleaned).toContain('Page <span class="document-field-page">2</span> of 9');
  expect(draftHtmlForAccount(html).startsWith('<div class="document-page-setup"')).toBe(true);
});

test("re-joining a split paragraph drops empty formatting shells", () => {
  const html =
    '<section class="document-page"><p>The <span style="font-weight: 500">original</span><span style="font-weight: 500"></span></p></section>' +
    '<section class="document-page"><p data-split-continuation="true"><span style="font-weight: 500"></span> continues.</p></section>';
  expect(draftHtmlForAccount(html)).toBe('<p>The <span style="font-weight: 500">original</span> continues.</p>');
});

test("a version saved while its page reflow was measuring takes the reflowed layout too", () => {
  // Clicking Save version blurs the editor, which schedules a reflow of the
  // HTML that the new version is about to hold.
  const before = '<section class="document-page"><p>Plan.</p></section>';
  const reflowed = '<section class="document-page" data-page-number="1"><p>Plan.</p></section>';
  const versions = [
    { id: "version-1", content: "<p>Older draft.</p>" },
    { id: "version-2", content: before },
  ];
  expect(reflowSavedVersions(versions, before, reflowed)).toEqual([
    { id: "version-1", content: "<p>Older draft.</p>" },
    { id: "version-2", content: reflowed },
  ]);
});

// The account copy keeps a diagram as its source, waiting to be drawn: the
// page draws it on open on any device, so no stored picture can go stale or
// fill the draft. A diagram with no source keeps its picture (it is all
// there is). A failed one with its source goes back to waiting, so the next
// open tries it again (a newer build may draw it).
const SAMPLE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR42mP8z8DwnwEJMAIAKAYB/2bsWJMAAAAASUVORK5CYII=";

test("the account copy keeps a drawn diagram as its source, waiting to be drawn", () => {
  const drawn =
    '<section class="document-page"><p>Memo.</p><figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-kind="structure" data-diagram-notes="Note" data-diagram-source="%7B%7D" data-diagram-rendered="true">' +
    `<img class="document-diagram-image" src="${SAMPLE_PNG}" alt="Structure diagram" width="2" height="1"><figcaption>Note</figcaption></figure></section>`;
  expect(draftHtmlForAccount(drawn)).toBe(
    '<p>Memo.</p><figure class="document-media-block document-diagram-figure" contenteditable="false" data-diagram-kind="structure" data-diagram-notes="Note" data-diagram-source="%7B%7D">' +
      '<div class="document-diagram-pending">Structure diagram will render on this page.</div></figure>',
  );
  expect(draftFlowHtml(drawn)).toContain(SAMPLE_PNG);
});

test("the account copy keeps a failed diagram as its source, so the next open tries again", () => {
  const failed =
    '<figure class="document-diagram-figure" data-diagram-source="x" data-diagram-rendered="failed"><p class="document-diagram-error">This diagram could not be rendered.</p></figure>';
  expect(draftHtmlForAccount(failed)).toBe(
    '<figure class="document-diagram-figure" data-diagram-source="x"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>',
  );
});

test.each([
  ["a drawn diagram with no source", `<figure class="document-diagram-figure" data-diagram-rendered="true"><img src="${SAMPLE_PNG}" alt="Flow"></figure>`],
  ["an older drawn diagram with no marks", `<figure class="document-media-block document-diagram-figure"><img class="document-diagram-image" src="${SAMPLE_PNG}"></figure>`],
  ["a failed diagram with no source", '<figure class="document-diagram-figure" data-diagram-rendered="failed"><p class="document-diagram-error">This diagram could not be rendered.</p></figure>'],
  ["a diagram waiting to be drawn", '<figure class="document-diagram-figure" data-diagram-source="x"><div class="document-diagram-pending">Diagram will render on this page.</div></figure>'],
])("the account copy keeps %s as it is", (_kind, html) => {
  expect(draftHtmlForAccount(html)).toBe(html);
});
