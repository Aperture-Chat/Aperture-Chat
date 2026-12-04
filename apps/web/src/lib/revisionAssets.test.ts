import { expect, test } from "vitest";
import { sampleChartHtml } from "./documentChart";
import { markdownToDocumentHtml } from "./markdown";
import { protectedBlockMarkdown, protectRevisionAsset, restoreRevisionAssets, type RevisionAsset } from "./revisionAssets";

function chartElement() {
  const holder = document.createElement("div");
  holder.innerHTML = sampleChartHtml();
  return holder.firstElementChild!;
}

test("a stand-in used as the wrong kind is not put back as something else", () => {
  const assets: RevisionAsset[] = [];
  const picture = protectRevisionAsset("image", "data:image/png;base64,AAAA", assets);
  const link = protectRevisionAsset("link", "https://example.test/source", assets);
  const restored = restoreRevisionAssets(
    `<p><a href="${picture}">the picture</a> and <img src="${link}" alt="x"></p>`,
    assets,
    "Tighten the wording.",
  );
  expect(restored.html).toBe("<p>the picture and </p>");
  expect(restored.missing).toEqual(assets);
});

test("a chart goes to the model as a captioned picture and comes back whole, as often as it appears", () => {
  const assets: RevisionAsset[] = [];
  const markdown = protectedBlockMarkdown(chartElement(), assets);
  expect(markdown).toBe('![Inserted chart](/api/drafts/preserved-assets/block-1 "Inserted chart")');
  const figure = `<figure class="document-image-figure"><img src="${assets[0].token}" alt="Inserted chart"><figcaption>Inserted chart</figcaption></figure>`;
  const restored = restoreRevisionAssets(`${figure}<p>Between.</p>${figure}`, assets, "Tighten the wording.");
  expect(restored.html).toBe(`${sampleChartHtml()}<p>Between.</p>${sampleChartHtml()}`);
  expect(restored.missing).toEqual([]);
});

test("a chart the person asked to remove may stay out; otherwise its loss is reported", () => {
  const assets: RevisionAsset[] = [];
  protectedBlockMarkdown(chartElement(), assets);
  expect(restoreRevisionAssets("<p>Text only.</p>", assets, "Remove the chart.").missing).toEqual([]);
  expect(restoreRevisionAssets("<p>Text only.</p>", assets, "Make it shorter.").missing).toEqual(assets);
});

function namedChart(name: string) {
  return sampleChartHtml().replace("Inserted chart", name);
}

test("two charts the model put in one paragraph come back after it in their order, and the emptied paragraph goes", () => {
  const assets: RevisionAsset[] = [
    { kind: "block", token: "/api/drafts/preserved-assets/block-1", value: namedChart("Alpha") },
    { kind: "block", token: "/api/drafts/preserved-assets/block-2", value: namedChart("Beta") },
  ];
  const restored = restoreRevisionAssets(
    '<p><img src="/api/drafts/preserved-assets/block-1" alt="Alpha"><img src="/api/drafts/preserved-assets/block-2" alt="Beta"></p>',
    assets,
    "Tighten the wording.",
  );
  expect(restored.html).toBe(namedChart("Alpha") + namedChart("Beta"));
  expect(restored.missing).toEqual([]);
});

test("a paragraph keeps its words and its fill-in line when a chart leaves it", () => {
  const assets: RevisionAsset[] = [{ kind: "block", token: "/api/drafts/preserved-assets/block-1", value: namedChart("Alpha") }];
  const restored = restoreRevisionAssets(
    '<p><span class="document-signature-line"></span><img src="/api/drafts/preserved-assets/block-1" alt="Alpha"></p>',
    assets,
    "Tighten the wording.",
  );
  expect(restored.html).toBe(`<p><span class="document-signature-line"></span></p>${namedChart("Alpha")}`);
});

test("a chart the model wrapped in a real link comes back, and the link is not reported lost", () => {
  const assets: RevisionAsset[] = [
    { kind: "block", token: "/api/drafts/preserved-assets/block-1", value: namedChart("Alpha") },
    { kind: "link", token: "/api/drafts/preserved-assets/link-2", value: "https://example.test/report" },
  ];
  const restored = restoreRevisionAssets(
    markdownToDocumentHtml('See [![Alpha](/api/drafts/preserved-assets/block-1 "Alpha")](/api/drafts/preserved-assets/link-2) here.'),
    assets,
    "Tighten the wording.",
  );
  expect(restored.missing).toEqual([]);
  expect(restored.html).toContain(namedChart("Alpha"));
  expect(restored.html).not.toContain("preserved-assets");
});

test("a stand-in written as words leaves no address, query, or picture syntax behind", () => {
  const restored = restoreRevisionAssets(
    "<p>See /api/drafts/preserved-assets/image-99?w=800#top and ![Alt](/api/drafts/preserved-assets/image-98 'single') " +
      "and [the plan](/api/drafts/preserved-assets/link-97 (title)).</p>",
    [],
    "Tighten.",
  );
  expect(restored.html).toBe("<p>See  and  and the plan.</p>");
});
