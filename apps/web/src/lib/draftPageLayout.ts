import { undrawSourcedDiagrams } from "./diagramFigureForm";
import { mergeSplitContinuationBlocks } from "./docxExport";

/** Page numbers belong to editor chrome, never editable or exported body text. */
export function removeDraftPageLabels(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll(".document-page-label").forEach(node => node.remove());
  // Text in a document opened from Word or PDF is authored, never a
  // generated page label: its "Page 2 of 3" footers and lines stay.
  if (template.content.querySelector(".document-page-setup")) return template.innerHTML;
  template.content.querySelectorAll("p, span, h1, h2, h3, h4, h5, h6").forEach(node => {
    // Keep quotations, source references, and table cells exactly as authored.
    if (node.closest("blockquote, pre, code, table, a")) return;
    const paragraph = node.closest("p, li");
    const isPageLabel = (text: string) => /^\s*Page\s+\d+(?:\s+of\s+\d+)?\s*$/i.test(text);
    if (isPageLabel(node.textContent ?? "") && (!paragraph || isPageLabel(paragraph.textContent ?? ""))) {
      node.remove();
      return;
    }
    if (!/^H[1-6]$/.test(node.tagName)) return;
    const prefix = (node.textContent ?? "").match(/^\s*Page\s+\d+\s*[—–:\-]\s*/i)?.[0];
    if (!prefix) return;
    // Remove only the prefix, retaining links and formatting in the title.
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let remaining = prefix.length;
    let text: Node | null;
    while ((text = walker.nextNode())) {
      if (remaining > (text.textContent?.length ?? 0)) {
        remaining -= text.textContent?.length ?? 0;
        continue;
      }
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(text, remaining);
      range.deleteContents();
      break;
    }
  });
  return template.innerHTML;
}

/** The document as one flow: page sections unwrapped, paragraphs split only
 * by automatic layout rejoined, and each page break the author made kept as
 * a page-break rule. Pictures stay as the page shows them. */
export function draftFlowHtml(html: string): string {
  return flowTemplate(html).innerHTML;
}

/** Persist authored content and manual breaks; reconstruct automatic pages
 * on open. Diagrams are kept as their source (undrawSourcedDiagrams). */
export function draftHtmlForAccount(html: string): string {
  const template = flowTemplate(html);
  undrawSourcedDiagrams(template.content);
  return template.innerHTML;
}

function flowTemplate(html: string): HTMLTemplateElement {
  const template = document.createElement("template");
  template.innerHTML = removeDraftPageLabels(html);
  mergeSplitContinuationBlocks(template.content);
  template.content.querySelectorAll("section.document-page").forEach(page => {
    if (page.getAttribute("data-page-break-before") === "manual") {
      const marker = document.createElement("hr");
      marker.className = "document-page-break";
      page.before(marker);
    }
    page.replaceWith(...Array.from(page.childNodes));
  });
  return template;
}

/** A page reflow is a layout normalization, not a user edit. Every saved
 * version holding exactly the reflowed HTML is the same document, so it takes
 * the new layout too. Matching on content rather than on the version selected
 * when the reflow was scheduled keeps a version saved mid-reflow current. */
export function reflowSavedVersions<T extends { content: string }>(
  versions: T[],
  sourceHtml: string,
  reflowedHtml: string,
): T[] {
  return versions.map((version) =>
    version.content === sourceHtml ? { ...version, content: reflowedHtml } : version,
  );
}
