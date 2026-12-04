/** How much work drawing one diagram may take, one bound per drawing path.
 *
 * A diagram's source is kept at any length (it is the truth, and the draft's
 * own size limit bounds it). Drawing it is what is bounded: past any of these
 * a diagram is not drawn, the page shows "This diagram could not be
 * rendered.", and every file names it in its warning. Nothing freezes the tab.
 */
export const DIAGRAM_LIMITS = {
  /** Mermaid's own limit (its default `maxTextSize`, kept on its secure
   * list). Past it Mermaid draws a "Maximum text size" box instead of the
   * diagram, so a longer source is never handed to Mermaid. */
  mermaidSourceChars: 50_000,
  /** Aperture's own drawings (the simplified flowchart, sequence, pie, and
   * card drawings, timelines, mind maps): source read, boxes, and arrows. */
  fallbackSourceChars: 250_000,
  fallbackNodes: 500,
  fallbackEdges: 1_000,
  /** Graphviz, PlantUML, and text drawings converted to Mermaid: source
   * read, and the Mermaid written for them (one `a, b -> c, d` statement
   * fans out into every pair). */
  convertedSourceChars: 250_000,
  convertedEdges: 2_000,
  convertedChars: 250_000,
  /** Structure charts: source read, cards, and arrows. A chart cut off
   * mid-reply is recovered from its last few cut points only. */
  structureSourceChars: 1_000_000,
  structureCards: 2_000,
  structureEdges: 4_000,
  structureRecoveryTries: 8,
  /** The picture: what every browser can draw (Safari's canvas holds at
   * most 16,777,216 pixels, 4096 x 4096; every browser holds 16,384 on an
   * edge). A larger drawing is made smaller to fit, down to half its design
   * size, where its smallest words (13 px) are still 6.5 px on a phone and
   * sharp in print; past that it is not drawn. */
  canvasEdgePx: 16_384,
  canvasAreaPx: 16_777_216,
  minimumScale: 0.5,
} as const;

/** Thrown inside a drawing path when its bound is passed; the path answers
 * "not drawn" and the person is told, never a wrong or partial picture. */
export class DiagramTooLarge extends Error {
  constructor(what: string) {
    super(`This diagram is too large to draw (${what}).`);
    this.name = "DiagramTooLarge";
  }
}
