/** Mind map editing: the outline Aperture's mind map renderer draws, changed
 * as a tree and written back as a clean indented outline. */

import { parseMindmap, type MindmapNode } from "./diagramMindmap";
import {
  isUp,
  modelFamily,
  oneLine,
  swap,
  type DiagramOutline,
  type OutlineEdit,
  type OutlineFamily,
  type OutlineRow,
} from "./diagramOutlineTypes";

const HEADER = /^\s*mindmap\b/i;
const BLANK = "…";

/** A node's place: the child index at each level below the central idea. */
type Path = number[];

function keyFor(path: Path): string {
  return ["r", ...path].join(".");
}

function pathOf(key: string): Path | null {
  if (!/^r(?:\.\d+)*$/.test(key)) return null;
  return key.split(".").slice(1).map(Number);
}

function nodeAt(root: MindmapNode, path: Path): MindmapNode | null {
  let node: MindmapNode | undefined = root;
  for (const index of path) node = node?.children[index];
  return node ?? null;
}

/** The branch a node moves into when it passes the end of its own: the
 * parent's neighbour on that side. */
function neighbourBranch(root: MindmapNode, path: Path, direction: -1 | 1): MindmapNode | null {
  if (path.length < 2) return null;
  const parentPath = path.slice(0, -1);
  const grandparent = nodeAt(root, parentPath.slice(0, -1));
  return grandparent?.children[parentPath[parentPath.length - 1] + direction] ?? null;
}

function canMove(root: MindmapNode, path: Path, direction: -1 | 1): boolean {
  if (!path.length) return false;
  const siblings = nodeAt(root, path.slice(0, -1))!.children;
  const target = path[path.length - 1] + direction;
  return (target >= 0 && target < siblings.length) || neighbourBranch(root, path, direction) !== null;
}

function rowsFor(root: MindmapNode): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const visit = (node: MindmapNode, path: Path) => {
    const central = path.length === 0;
    rows.push({
      key: keyFor(path),
      kind: central ? "Central idea" : "Idea",
      depth: path.length,
      fields: [{ name: "text", label: central ? "Central idea" : "Idea", value: node.text }],
      canMoveUp: canMove(root, path, -1),
      canMoveDown: canMove(root, path, 1),
      canRemove: !central,
      removeHint: node.children.length ? "Remove this idea and the ideas under it." : undefined,
      add: { kind: "idea", label: "Add an idea under this one" },
    });
    node.children.forEach((child, index) => visit(child, [...path, index]));
  };
  visit(root, []);
  return rows;
}

/** Text as an outline line. Text that would read as a shape (`a(b)`,
 * `[x]`) is quoted so its brackets stay words. */
function nodeLine(text: string, central: boolean): string {
  const clean = oneLine(text).replace(/"/g, "'").trim() || BLANK;
  if (central) return /[()[\]{}]/.test(clean) ? `root(("${clean}"))` : `root((${clean}))`;
  return /^[\w-]*[([{)]/.test(clean) || /:::/.test(clean) ? `"${clean}"` : clean;
}

function write(root: MindmapNode, header: string): string[] {
  const lines = [header.trim()];
  const visit = (node: MindmapNode, depth: number) => {
    lines.push(`${"  ".repeat(depth + 1)}${nodeLine(node.text, depth === 0)}`);
    node.children.forEach((child) => visit(child, depth + 1));
  };
  visit(root, 0);
  return lines;
}

function move(root: MindmapNode, path: Path, direction: -1 | 1): boolean {
  if (!canMove(root, path, direction)) return false;
  const siblings = nodeAt(root, path.slice(0, -1))!.children;
  const index = path[path.length - 1];
  if (swap(siblings, index, index + direction)) return true;
  const branch = neighbourBranch(root, path, direction)!;
  const [node] = siblings.splice(index, 1);
  if (isUp(direction)) branch.children.push(node);
  else branch.children.unshift(node);
  return true;
}

function editPath(edit: OutlineEdit): Path | null {
  if (edit.type === "add" && !edit.key) return [];
  return pathOf(edit.key ?? "");
}

function removeAt(root: MindmapNode, path: Path): boolean {
  if (!path.length) return false;
  nodeAt(root, path.slice(0, -1))!.children.splice(path[path.length - 1], 1);
  return true;
}

function change(root: MindmapNode, edit: OutlineEdit): boolean {
  const path = editPath(edit);
  const node = path ? nodeAt(root, path) : null;
  if (!path || !node) return false;
  if (edit.type === "set") node.text = oneLine(edit.value).trim() || BLANK;
  if (edit.type === "add") node.children.push({ text: "New idea", children: [] });
  if (edit.type === "move") return move(root, path, edit.direction);
  if (edit.type === "remove") return removeAt(root, path);
  return true;
}

export const mindmapOutline: OutlineFamily = modelFamily({
  header: HEADER,
  read: parseMindmap,
  change,
  write,
  outline(root: MindmapNode): DiagramOutline {
    return {
      noun: "Ideas",
      hint: "Rename any idea, move it up or down (into the next branch), add ideas under it, or remove it.",
      rows: rowsFor(root),
      adds: [{ kind: "idea", label: "Add branch" }],
    };
  },
});
