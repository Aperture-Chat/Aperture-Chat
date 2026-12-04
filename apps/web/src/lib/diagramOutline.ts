/** One editor model for every diagram the chat draws: the source read as a
 * list of rows that can be renamed, moved, added, and removed. Structure
 * charts have their own card editor; diagrams no family reads (class, ER,
 * state, git graphs) are edited as source. */

import {
  addDiagramNode,
  canMoveDiagramNode,
  moveDiagramNode,
  parseDiagramModel,
  removeDiagramNode,
  updateDiagramNodeText,
} from "./diagramEdit";
import { lineOutlines } from "./diagramOutlineLines";
import { mindmapOutline } from "./diagramOutlineMindmap";
import { timelineOutline } from "./diagramOutlineTimeline";
import { headerIndex, oneLine, sourceLines, type DiagramOutline, type OutlineEdit, type OutlineFamily, type OutlineRow } from "./diagramOutlineTypes";
import { xyOutline } from "./diagramOutlineXy";

export type { DiagramOutline, OutlineAdd, OutlineEdit, OutlineField, OutlineRow } from "./diagramOutlineTypes";

const flowchartOutline: OutlineFamily = {
  header: /^\s*(?:flowchart|graph)\b/i,
  outline(source: string): DiagramOutline | null {
    const model = parseDiagramModel(source);
    if (!model.editable) return null;
    return {
      noun: "Boxes",
      hint: "Change the text in any box, move boxes up or down, add new ones, or remove them.",
      rows: model.nodes.map((node) => ({
        key: node.id,
        kind: "Box",
        depth: 0,
        fields: [
          { name: "title", label: "Box title", value: node.title },
          { name: "detail", label: "Details, one line per row", value: node.detail, multiline: true },
        ],
        canMoveUp: canMoveDiagramNode(source, node.id, -1),
        canMoveDown: canMoveDiagramNode(source, node.id, 1),
        canRemove: true,
        removeHint: "Remove this box and its arrows.",
        add: { kind: "box", label: "Add a box joined from this one" },
      })),
      adds: [{ kind: "box", label: "Add box" }],
    };
  },
  apply(source: string, edit: OutlineEdit): string {
    switch (edit.type) {
      case "set": {
        const node = parseDiagramModel(source).nodes.find((candidate) => candidate.id === edit.key);
        if (!node) return source;
        const title = edit.field === "title" ? edit.value : node.title;
        const detail = edit.field === "detail" ? edit.value : node.detail;
        return updateDiagramNodeText(source, edit.key, title, detail) ?? source;
      }
      case "move":
        return moveDiagramNode(source, edit.key, edit.direction);
      case "remove":
        return removeDiagramNode(source, edit.key);
      case "add":
        return addDiagramNode(source, "New box", "", edit.key).source;
    }
  },
};

const FAMILIES: OutlineFamily[] = [flowchartOutline, timelineOutline, mindmapOutline, xyOutline, ...lineOutlines];

function familyOf(source: string): OutlineFamily | undefined {
  const lines = sourceLines(source);
  const header = lines[headerIndex(lines)];
  return header === undefined ? undefined : FAMILIES.find((family) => family.header.test(header));
}

/** The `title:` line of front matter (`---` … `---` above the header). */
const FRONT_TITLE = /^(---\r?\n(?:(?!---)[^\n]*\n)*?title:[ \t]*)([^\n]*)/;
const FRONT_TITLE_KEY = "front-title";

function frontTitleRow(source: string): OutlineRow | null {
  const match = FRONT_TITLE.exec(source);
  if (!match) return null;
  return {
    key: FRONT_TITLE_KEY,
    kind: "Title",
    depth: 0,
    fields: [{ name: "text", label: "Diagram title", value: match[2].trim().replace(/^["'](.*)["']$/, "$1") }],
    canMoveUp: false,
    canMoveDown: false,
    canRemove: false,
  };
}

/** The rows a reader can edit, or null when this diagram is edited as source. */
export function diagramOutline(source: string): DiagramOutline | null {
  const outline = familyOf(source)?.outline(source) ?? null;
  if (!outline || !outline.rows.length) return null;
  const title = frontTitleRow(source);
  return title ? { ...outline, rows: [title, ...outline.rows] } : outline;
}

/** The source after one edit; unchanged when the edit does not apply. */
export function applyOutlineEdit(source: string, edit: OutlineEdit): string {
  if (edit.type === "set" && edit.key === FRONT_TITLE_KEY) {
    const text = oneLine(edit.value).trim();
    // Front matter is YAML: a colon or a hash in the words needs quotes.
    const value = /[:#]|^["'[{&*!|>%@`-]/.test(text) ? `"${text.replace(/["\\]/g, "'")}"` : text;
    return source.replace(FRONT_TITLE, (_, head: string) => `${head}${value}`);
  }
  return familyOf(source)?.apply(source, edit) ?? source;
}
