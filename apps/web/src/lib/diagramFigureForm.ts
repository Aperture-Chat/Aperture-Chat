/** The forms a diagram figure takes in a document.
 *
 * Waiting: its source in `data-diagram-source` (or a raw fence with
 * `data-diagram-language`) and a placeholder. Drawn: the same marks plus
 * `data-diagram-rendered="true"` and its picture. Failed:
 * `data-diagram-rendered="failed"` and a short notice. Older builds stored
 * drawn diagrams with no marks at all, only the class and the picture.
 */

/** Every diagram figure: one written with its source, one already drawn or
 * failed, and one that lost its source (the account copy once dropped large
 * ones). */
export const DIAGRAM_FIGURES = "figure.document-diagram-figure, figure[data-diagram-source], figure[data-diagram-rendered]";

/** Puts a figure back in its waiting form: its marks, and the placeholder
 * the page shows until it is drawn. */
export function showPendingDiagram(figure: Element) {
  const pending = figure.ownerDocument.createElement("div");
  pending.className = "document-diagram-pending";
  const label = figure.getAttribute("data-diagram-kind") === "structure" ? "Structure diagram" : "Diagram";
  pending.textContent = `${label} will render on this page.`;
  figure.removeAttribute("data-diagram-rendered");
  figure.replaceChildren(pending);
}

/** The account copy keeps a diagram as its source: every figure with one
 * goes back to waiting, and the page draws it on open on any device. A
 * figure with no source keeps what it shows (it is all there is). A failed
 * one with its source goes back to waiting too: the failure belongs to the
 * open page, and the next open tries again. */
export function undrawSourcedDiagrams(root: ParentNode) {
  root.querySelectorAll(DIAGRAM_FIGURES).forEach((figure) => {
    const rendered = figure.getAttribute("data-diagram-rendered");
    if (rendered === null) return;
    if (!figure.getAttribute("data-diagram-source")?.trim()) return;
    showPendingDiagram(figure);
  });
}
