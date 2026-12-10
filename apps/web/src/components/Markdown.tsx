import katex from "katex";
import "katex/dist/katex.min.css";
import { Check, Code2, Copy, Download, Eye, LoaderCircle, Pencil, TriangleAlert, Workflow } from "lucide-react";
import { Fragment, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  codeArtifactFilename,
  codeArtifactLanguage,
  codePreviewKind,
  precedingHeadings,
  type CodePreviewKind,
} from "../lib/codeArtifacts";
import { copyCodeToClipboard, triggerBlobDownload } from "../lib/clipboard";
import {
  imageFallbackUrl,
  imageUrlWithFallback,
  isDedicatedStewardDiagramLanguage,
  parseMarkdownBlocks,
  resolveDiagramBlock,
  type MarkdownTable,
} from "../lib/markdown";
import { diagramTypeLabel, renderMermaidSvgResult, svgToPngBlob } from "../lib/mermaidRender";
import { renderMermaidFallbackSvg } from "../lib/mermaidFallback";
import { DiagramEditorModal } from "./DiagramEditorModal";
import { StewardDiagramFigure } from "./StewardDiagram";
import { StableLabel } from "./Primitives";
import { renderConcealed } from "./ConcealedText";
import { ArtifactCanvasBlade, downloadCode, useArtifactCanvas } from "./ArtifactCanvas";
import {
  CitationMarkerContext,
  renderCitationBracket,
  renderLinkedMarker,
  type InlineCitations,
  type RenderedBracket,
} from "./CitationMarker";
import { CodeLines } from "./CodeLines";
import { MarkdownTableBlock } from "./MarkdownTable";
import { CodeBlockEditor, CodeEditButtons, CodeSaveNotice } from "./CodeBlockEditor";
import { useCodeAiEdit, useCodeEditAssist } from "./CodeAiEdit";
import { useCodeBlockEditing, type CodeSave } from "./useCodeBlockEditing";
import { useCopyFeedback, type CopyStatus } from "../lib/useCopyFeedback";
import { useDarkTheme } from "../lib/useDarkTheme";
import { hasOpenCodeFence } from "../lib/codeArtifacts";
import { memo } from "react";

const GENERATED_IMAGE_PREFIX = "/api/chat/generated-images/";
const PREVIEW_PAGE_BUDGET = 2300;

type MarkdownBlock = ReturnType<typeof parseMarkdownBlocks>[number];

/** Keep hover previews honest and cheap: render complete Markdown blocks up
 * to roughly one reading page instead of mounting a long answer behind a CSS
 * clip. Visuals carry extra weight so a chart-heavy reply cannot initialize
 * every off-page image or Mermaid diagram. */
function previewPageBlocks(blocks: MarkdownBlock[]) {
  const visible: MarkdownBlock[] = [];
  let budgetUsed = 0;

  for (const block of blocks) {
    const weight = previewBlockWeight(block);
    if (visible.length > 0 && budgetUsed + weight > PREVIEW_PAGE_BUDGET) break;
    visible.push(block);
    budgetUsed += weight;
  }
  return visible;
}

function previewBlockWeight(block: MarkdownBlock) {
  switch (block.kind) {
    case "image":
      return 720;
    case "code":
      return resolveDiagramBlock(block.language, block.text) ? 760 : Math.min(block.text.length, 900);
    case "table":
      return 520 + block.headers.join(" ").length + block.rows.flat().join(" ").length;
    case "heading":
      return 60 + block.text.length;
    case "list":
      return 80 + block.items.join(" ").length;
    case "quote":
    case "paragraph":
      return block.lines.join(" ").length;
    case "math":
      return 160 + block.math.length;
    case "rule":
      return 40;
    default:
      return 120;
  }
}

const LINK_TARGET = String.raw`https?:\/\/[^)\s]+|\/api\/[^)\s]+`;
/** A bracket that might hold citation markers. parseMarkerBracket decides. */
const MARKER_BRACKET = String.raw`\\?[[［【](?=[^\]］】\n]{0,600}[KWUＫＷＵКΚ]\s*\d)([^[\]［］【】\n]{1,600})[\]］】]`;
// \(…\) is the only inline math delimiter — single-dollar text such as $5M
// is finance prose and must never be parsed as math.
const INLINE_TOKENS = [
  String.raw`!\[([^\]]*)\]\((${LINK_TARGET})(?:\s+"[^"]*")?\)`,
  String.raw`\[([^\]]+)\]\((${LINK_TARGET})\)`,
  String.raw`\\\((.+?)\\\)`,
  MARKER_BRACKET,
  String.raw`\*\*([^*]+)\*\*`,
  "`([^`]+)`",
  String.raw`\*([^*]+)\*`,
  "_([^_]+)_",
].join("|");
const MARKER_IN_EMPHASIS = new RegExp(String.raw`(${MARKER_BRACKET})(\((?:${LINK_TARGET})\))?`, "g");
/** Compiled once. renderInline never runs inside itself, and it resets
 * lastIndex before every use. */
const INLINE_PATTERN = new RegExp(`(${INLINE_TOKENS})`, "g");

/** The words before a marker. A dropped marker takes its leading space along. */
function textBefore(text: string, from: number, to: number, bracket: RenderedBracket | null) {
  const before = text.slice(from, to);
  return bracket?.dropped ? before.replace(/ $/, "") : before;
}

/** The citation a token stands for, whether written plain or with a link. */
function tokenCitation(match: RegExpExecArray, citations: InlineCitations): RenderedBracket | null {
  if (match[7] !== undefined) return renderCitationBracket(match[0], citations);
  return match[4] !== undefined ? renderLinkedMarker(match[4], citations) : null;
}

/** Bold and italic text keeps its words exactly as written, except that markers
 * inside it are markers: models often bold a conclusion, citation included. */
function emphasisContent(
  text: string,
  citations: InlineCitations,
  words: (part: string, key: number) => ReactNode,
): ReactNode {
  if (!citations.scope && !citations.streaming) return words(text, 0);
  const nodes: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(MARKER_IN_EMPHASIS)) {
    const marker = match[3] ? renderLinkedMarker(match[2], citations) : renderCitationBracket(match[1], citations);
    if (!marker) continue;
    nodes.push(
      <Fragment key={nodes.length}>{words(textBefore(text, at, match.index, marker), nodes.length)}</Fragment>,
      <Fragment key={nodes.length + 1}>{marker.node}</Fragment>,
    );
    at = match.index + match[0].length;
  }
  nodes.push(<Fragment key={nodes.length}>{words(text.slice(at), nodes.length)}</Fragment>);
  return nodes;
}

function renderInline(
  text: string,
  preview = false,
  citations: Omit<InlineCitations, "preview"> = { scope: null, streaming: false },
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const inlineCitations = { ...citations, preview };
  const regex = INLINE_PATTERN;
  regex.lastIndex = 0;
  let lastIndex = 0;
  let key = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const bracket = tokenCitation(match, inlineCitations);
    if (match.index > lastIndex) {
      nodes.push(<Fragment key={key++}>{renderConcealed(textBefore(text, lastIndex, match.index, bracket), `i${key}`)}</Fragment>);
    }
    if (match[3] !== undefined) {
      nodes.push(<InlineImage alt={match[2] ?? ""} key={`${key++}-${match[3]}`} url={match[3]} />);
    } else if (bracket) {
      nodes.push(<Fragment key={key++}>{bracket.node}</Fragment>);
    } else if (match[4] !== undefined) {
      nodes.push(
        preview ? (
          <span key={key++} className="md-link">{match[4]}</span>
        ) : (
          <a key={key++} className="md-link" href={match[5]} rel="noreferrer" target="_blank">
            {match[4]}
          </a>
        ),
      );
    } else if (match[6] !== undefined) {
      nodes.push(<InlineMath key={key++} math={match[6]} source={match[0]} />);
    } else if (match[7] !== undefined) {
      // Not a marker after all: keep the bracket and read on inside it.
      nodes.push(<Fragment key={key++}>{match[0][0]}</Fragment>);
      regex.lastIndex = match.index + 1;
    } else if (match[8] !== undefined) {
      const strongKey = key++;
      nodes.push(
        <strong key={strongKey}>
          {emphasisContent(match[8], inlineCitations, (part, partKey) => renderConcealed(part, `s${strongKey}-${partKey}`))}
        </strong>,
      );
    }
    else if (match[9] !== undefined) nodes.push(<code key={key++}>{match[9]}</code>);
    else if (match[10] !== undefined) nodes.push(<em key={key++}>{emphasisContent(match[10], inlineCitations, (part) => part)}</em>);
    else if (match[11] !== undefined) nodes.push(<em key={key++}>{emphasisContent(match[11], inlineCitations, (part) => part)}</em>);
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    nodes.push(<Fragment key={key++}>{renderConcealed(text.slice(lastIndex), `i${key}`)}</Fragment>);
  }
  return nodes;
}

/** KaTeX HTML for an expression, or null when it does not parse — callers
 * must fall back to the original source text, never an empty node. */
function renderKatexHtml(math: string, displayMode: boolean): string | null {
  try {
    return katex.renderToString(math, { displayMode, throwOnError: true });
  } catch {
    return null;
  }
}

function InlineMath({ math, source }: { math: string; source: string }) {
  const html = useMemo(() => renderKatexHtml(math, false), [math]);
  if (html === null) return <Fragment>{source}</Fragment>;
  return <span className="md-katex md-katex-inline" dangerouslySetInnerHTML={{ __html: html }} />;
}

function MathBlock({ math, source }: { math: string; source: string }) {
  const html = useMemo(() => renderKatexHtml(math, true), [math]);
  if (html === null) {
    return <p className="md-paragraph md-katex-source">{source}</p>;
  }
  return <div className="md-katex md-katex-block" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The numbers are drawn by the `md-counter` CSS counter, which every list
 * resets, so a list that starts past 1 moves the counter to match. A list
 * whose numbers reach three digits (a section 101, a line that opens with a
 * year) also widens the margin they sit in, or they print over the text. A
 * short list starting at 1 needs nothing. */
function orderedListNumbering(start: number, count: number) {
  const style: Record<string, string> = {};
  if (start !== 1) style.counterReset = `md-counter ${start - 1}`;
  const digits = String(start + count - 1).length;
  if (digits > 2) style["--md-list-gutter"] = `${digits + 2}ch`;
  return {
    ...(start !== 1 ? { start } : {}),
    ...(Object.keys(style).length ? { style: style as CSSProperties } : {}),
  };
}

function MarkdownView({
  content,
  deferDiagrams = false,
  onUpdateCode,
  onUpdateDiagram,
  onUpdateTable,
  preview = false,
  previewPageLimit = true,
  streaming = false,
}: {
  content: string;
  deferDiagrams?: boolean;
  /** Saves an edited code block; `occurrence` counts identical blocks above
   * it. Without it, code edits stay on screen only. */
  onUpdateCode?: (previousSource: string, nextSource: string, occurrence: number) => boolean;
  onUpdateDiagram?: (previousSource: string, nextSource: string) => Promise<boolean> | boolean;
  /** Saves an edited table; `occurrence` counts identical tables above it.
   * Without it, tables are read-only. */
  onUpdateTable?: (previous: MarkdownTable, next: MarkdownTable, occurrence: number) => boolean;
  preview?: boolean;
  previewPageLimit?: boolean;
  /** The reply is still being written, so its code blocks stay read-only. */
  streaming?: boolean;
}) {
  const blocks = parseMarkdownBlocks(content);
  const renderedBlocks = preview && previewPageLimit ? previewPageBlocks(blocks) : blocks;
  // The fence a streaming reply is still writing. It is drawn without
  // guessing its language or drawing its diagram until it closes.
  const openFence = streaming && hasOpenCodeFence(content) ? blocks[blocks.length - 1] : undefined;
  const headingHints = precedingHeadings(renderedBlocks);
  const occurrences = codeOccurrences(renderedBlocks);
  const saveTable = tableSaver(renderedBlocks, { onUpdateTable, streaming, preview });
  const scope = useContext(CitationMarkerContext);
  const inline = (text: string) => renderInline(text, preview, { scope, streaming });
  const renderCell = inline;
  return (
    <div className="markdown">
      {renderedBlocks.map((block, index) => {
        if (block.kind === "heading") {
          const level = Math.min(block.level + 2, 6);
          const Tag = `h${level}` as "h3" | "h4" | "h5" | "h6";
          return (
            <Tag key={index} className="md-heading">
              {inline(block.text)}
            </Tag>
          );
        }
        if (block.kind === "list") {
          if (block.ordered) {
            return (
              <ol key={index} className="md-list md-list-ordered" {...orderedListNumbering(block.start, block.items.length)}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>{inline(item)}</li>
                ))}
              </ol>
            );
          }
          return (
            <ul key={index} className="md-list">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{inline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "image") {
          return <MarkdownImage alt={block.alt} caption={block.title || block.alt} key={`${index}-${block.url}`} preview={preview} url={block.url} />;
        }
        if (block.kind === "table") {
          return <MarkdownTableBlock key={index} table={block} renderCell={renderCell} onSave={saveTable(index)} />;
        }
        if (block.kind === "rule") {
          return <hr key={index} className="md-rule" />;
        }
        if (block.kind === "code") {
          const language = block.language.trim().toLowerCase();
          if (language.startsWith("hermes-")) {
            return (
              <HermesArtifactCard key={index} kind={language.slice("hermes-".length)} text={block.text} />
            );
          }
          // One resolver decides for every surface: Mermaid (native, or
          // converted from Graphviz, PlantUML, or a text drawing) and
          // structure charts mount as visual figures, never code panels.
          const diagram = resolveDiagramBlock(block.language, block.text);
          // Structure charts: JSON card charts with a dedicated renderer and
          // card-level editor. The fallback is the honest code block so an
          // invalid source never pretends to be a diagram.
          if (diagram?.kind === "structure") {
            return (
              <StewardDiagramFigure
                fallback={<MarkdownCodeBlock headingHint={headingHints[index]} language="json" preview={preview} text={block.text} />}
                forceVisual={isDedicatedStewardDiagramLanguage(block.language)}
                key={index}
                onUpdate={onUpdateDiagram}
                preview={preview}
                source={diagram.source}
              />
            );
          }
          // The fallback SVG is synchronous so a failed or slow mermaid.js
          // draw never leaves a Copy/Preview/Edit code panel.
          if (diagram?.kind === "mermaid") {
            return (
              <MermaidDiagram
                defer={deferDiagrams}
                key={index}
                notes={diagram.notes}
                open={block === openFence}
                onUpdate={onUpdateDiagram}
                originalSource={diagram.converted ? block.text : undefined}
                preview={preview}
                source={diagram.source}
              />
            );
          }
          return (
            <MarkdownCodeBlock
              headingHint={headingHints[index]}
              info={block.info}
              key={index}
              language={block.language}
              occurrence={occurrences[index]}
              onUpdateCode={onUpdateCode}
              open={block === openFence}
              preview={preview}
              streaming={streaming}
              text={block.text}
            />
          );
        }
        if (block.kind === "math") {
          return <MathBlock key={index} math={block.math} source={block.source} />;
        }
        if (block.kind === "quote") {
          return (
            <blockquote key={index} className="md-quote">
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 && <br />}
                  {inline(line)}
                </Fragment>
              ))}
            </blockquote>
          );
        }
        return (
          <p key={index} className="md-paragraph">
            {block.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 && <br />}
                {inline(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/** Rendered markdown, drawn again only when its props change. */
export const Markdown = memo(MarkdownView);

const HERMES_ARTIFACT_LABELS: Record<string, string> = {
  memory: "Hermes memory saved for this agent profile",
  skill: "Hermes skill saved to the workspace skill library",
  automation: "Hermes automation proposed — review and enable it under Agents · Automations",
};

/** The API captures hermes-* fenced blocks into real stored records; the chat
 * surface renders the same block as an honest card instead of raw code. */
function HermesArtifactCard({ kind, text }: { kind: string; text: string }) {
  const label = HERMES_ARTIFACT_LABELS[kind] ?? "Hermes artifact";
  return (
    <aside className={`hermes-artifact is-${kind}`}>
      <strong>{label}</strong>
      <pre>{text}</pre>
    </aside>
  );
}

/** For each code block, how many identical code blocks come before it, so a
 * save finds the right one when a reply repeats a snippet. */
/** For each block, how many identical blocks came before it (keyed by `key`). */
function occurrencesBy(blocks: MarkdownBlock[], key: (block: MarkdownBlock) => string | null): number[] {
  const seen = new Map<string, number>();
  return blocks.map((block) => {
    const id = key(block);
    if (id === null) return 0;
    const count = seen.get(id) ?? 0;
    seen.set(id, count + 1);
    return count;
  });
}

function codeOccurrences(blocks: MarkdownBlock[]): number[] {
  return occurrencesBy(blocks, (block) => (block.kind === "code" ? block.text : null));
}

type TableSave = (previous: MarkdownTable, next: MarkdownTable) => boolean;

/** Per block, how the table at that index saves an edit, or undefined while
 * tables are read-only: no save handler, a streaming reply, or a preview. */
function tableSaver(
  blocks: MarkdownBlock[],
  { onUpdateTable, streaming, preview }: { onUpdateTable?: (previous: MarkdownTable, next: MarkdownTable, occurrence: number) => boolean; streaming: boolean; preview: boolean },
): (index: number) => TableSave | undefined {
  if (!onUpdateTable || streaming || preview) return () => undefined;
  const occurrences = occurrencesBy(blocks, (block) => (block.kind === "table" ? JSON.stringify([block.headers, block.rows]) : null));
  return (index) => (previous, next) => onUpdateTable(previous, next, occurrences[index] ?? 0);
}

function MarkdownCodeBlock({
  headingHint,
  info,
  language,
  occurrence = 0,
  onUpdateCode,
  open = false,
  preview = false,
  streaming = false,
  text,
}: {
  /** The nearest heading above the block: a naming hint for downloads. */
  headingHint?: string;
  /** The whole fence info string (```python title="main.py"```). */
  info?: string;
  language: string;
  /** Identical code blocks above this one, so a save finds this copy. */
  occurrence?: number;
  onUpdateCode?: CodeSave;
  /** The fence is still being written: its language is not guessed yet. */
  open?: boolean;
  preview?: boolean;
  streaming?: boolean;
  text: string;
}) {
  const editable = !preview && !streaming;
  const edit = useCodeBlockEditing(text, { onSave: onUpdateCode, occurrence }, editable);
  const { code, editing } = edit;
  const { status: copyStatus, copy, reset: resetCopy } = useCopyFeedback();
  const [previewOpen, setPreviewOpen] = useState(false);
  const canvas = useArtifactCanvas();
  const assist = useCodeEditAssist();
  const blockRef = useRef<HTMLElement>(null);
  const lines = useMemo(() => code.split("\n"), [code]);
  const lineCount = Math.max(lines.length, 1);
  const fenceLanguage = codeArtifactLanguage(language, info).trim();
  const displayLanguage = fenceLanguage || "code";
  const filename = useMemo(
    () => codeArtifactFilename({ code, language, info, headingHint }),
    [code, language, info, headingHint],
  );
  const artifact = { code, language: displayLanguage, filename };
  const previewKind = codePreviewKind(code, displayLanguage, streaming);
  const ai = useCodeAiEdit({ assist: editable ? assist : null, blockRef, code, language: fenceLanguage, onApply: edit.commit });

  // Response versions and streamed completions reuse the same block position.
  // A new source must replace the previous version's local copy/preview state.
  useEffect(() => {
    resetCopy();
    setPreviewOpen(false);
  }, [text, resetCopy]);

  return (
    <figure className={`md-code-panel${editing ? " is-editing" : ""}`} ref={blockRef}>
      <figcaption className="md-code-toolbar">
        <span className="md-code-toolbar-main">
          <Code2 size={15} />
          <strong>{displayLanguage}</strong>
          <span>{lineCountLabel(lineCount)}</span>
          <CodeSaveNotice status={edit.status} />
        </span>
        {!preview && (
          <CodeBlockActions
            copyStatus={copyStatus}
            editing={editing}
            filename={filename}
            onCopy={() => void copy(code)}
            onDownload={() => downloadCode(code, filename)}
            onPreview={() => (canvas ? canvas.open(artifact) : setPreviewOpen(true))}
            previewKind={previewKind}
            onToggleEditing={edit.toggle}
            onUndo={edit.undo}
          />
        )}
      </figcaption>

      {editing ? (
        <CodeBlockEditor language={fenceLanguage} marked={ai.marked} value={code} onChange={edit.setCode} onDone={edit.finish} />
      ) : (
        <CodeLines detectLanguage={!open} language={fenceLanguage} lines={lines} marked={ai.marked} preview={preview} />
      )}
      {ai.layer}

      {/* Surfaces without a canvas provider still get the blade, owned here. */}
      {previewOpen && <ArtifactCanvasBlade artifact={artifact} onClose={() => setPreviewOpen(false)} />}
    </figure>
  );
}

function CodeBlockActions({
  copyStatus,
  editing,
  filename,
  onCopy,
  onDownload,
  onPreview,
  onToggleEditing,
  onUndo,
  previewKind,
}: {
  copyStatus: CopyStatus;
  editing: boolean;
  filename: string;
  onCopy: () => void;
  onDownload: () => void;
  onPreview: () => void;
  /** How the block previews; null when there is nothing to show, and then
   * there is no Preview button. */
  previewKind: CodePreviewKind | null;
  /** Absent while the reply is still streaming. */
  onToggleEditing?: () => void;
  /** Present right after a saved edit, to put the previous code back. */
  onUndo?: () => void;
}) {
  return (
    <span className="md-code-actions">
      <button className="md-code-action" type="button" data-tooltip="Copy this code block" onClick={onCopy}>
        {copyStatus === "copied" ? <Check size={14} /> : <Copy size={14} />}
        <StableLabel
          label={copyStatus === "copied" ? "Copied" : copyStatus === "failed" ? "Failed" : "Copy"}
          reserve={["Copied", "Failed", "Copy"]}
        />
      </button>
      <button className="md-code-action" type="button" data-tooltip={`Download as ${filename}`} onClick={onDownload}>
        <Download size={14} />
        Download
      </button>
      {previewKind && (
        <button
          className="md-code-action"
          type="button"
          data-tooltip={previewKind === "python" ? "Run this Python code and show what it prints" : "Open this code in the artifact canvas"}
          onClick={onPreview}
        >
          <Eye size={14} />
          Preview
        </button>
      )}
      <CodeEditButtons editing={editing} onToggleEditing={onToggleEditing} onUndo={onUndo} />
    </span>
  );
}

function MermaidDiagram({
  defer = false,
  notes,
  onUpdate,
  open = false,
  originalSource,
  preview = false,
  source,
}: {
  defer?: boolean;
  /** Prose that came with a converted text drawing, shown under the figure. */
  notes?: string[];
  onUpdate?: (previousSource: string, nextSource: string) => Promise<boolean> | boolean;
  /** The fence is still being written: Mermaid does not draw a partial
   * source; the figure keeps its last drawing or the quick fallback. */
  open?: boolean;
  /** What the model actually wrote when Aperture converted it (Graphviz,
   * PlantUML, a text drawing); Code and Copy show this, Edit works on the
   * Mermaid translation. */
  originalSource?: string;
  preview?: boolean;
  source: string;
}) {
  const deferredRef = useRef<HTMLElement | null>(null);
  const [shouldRender, setShouldRender] = useState(!defer);
  const dark = useDarkTheme();
  const fallbackSvg = useMemo(() => renderMermaidFallbackSvg(source, dark), [source, dark]);
  const [mermaidSvg, setMermaidSvg] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [pngStatus, setPngStatus] = useState<"idle" | "failed">("idle");
  const [editing, setEditing] = useState(false);
  const mermaidSvgRef = useRef<string | null>(null);
  mermaidSvgRef.current = mermaidSvg;
  const svg = mermaidSvg ?? fallbackSvg;
  const typeLabel = diagramTypeLabel(source.replace(/^\s*---[\s\S]*?\n---\s*\n/, ""));
  const codeSource = originalSource ?? source;

  useEffect(() => {
    if (!defer || shouldRender) return;
    const node = deferredRef.current;
    if (!node || typeof IntersectionObserver !== "function") {
      setShouldRender(true);
      return;
    }
    const root = node.closest<HTMLElement>(".chat-hover-preview-scroll");
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setShouldRender(true);
        observer.disconnect();
      },
      { root, rootMargin: "180px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [defer, shouldRender]);

  // The fallback SVG is synchronous so the figure is a visual on the first
  // paint. A finished Mermaid drawing stays on screen while a newer source
  // renders (a streaming reply grows the diagram instead of flickering back
  // to the fallback), and a fallback only replaces a real drawing once the
  // source has settled. Code view is opt-in; this figure never becomes a
  // code panel.
  useEffect(() => {
    if (!shouldRender || open) return;
    let cancelled = false;
    let settleTimer: number | undefined;
    setWaiting(true);
    setRenderError(null);
    const timer = window.setTimeout(() => {
      void (async () => {
        const rendered = await renderMermaidSvgResult(source, dark);
        if (cancelled) return;
        setWaiting(false);
        if (rendered.svg && !rendered.fallback) {
          setMermaidSvg(rendered.svg);
          setRenderError(null);
          return;
        }
        const apply = () => {
          setMermaidSvg(rendered.svg);
          setRenderError(rendered.svg ? null : rendered.error);
        };
        settleTimer = window.setTimeout(apply, mermaidSvgRef.current ? 1200 : 0);
      })();
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, [source, dark, shouldRender, open]);

  async function copySource() {
    try {
      await copyCodeToClipboard(codeSource);
      setCopyStatus("copied");
      window.setTimeout(() => {
        setCopyStatus((current) => (current === "copied" ? "idle" : current));
      }, 1600);
    } catch {
      setCopyStatus("failed");
      window.setTimeout(() => {
        setCopyStatus((current) => (current === "failed" ? "idle" : current));
      }, 2200);
    }
  }

  async function downloadPng() {
    if (!svg) return;
    try {
      const blob = await svgToPngBlob(svg, dark);
      triggerBlobDownload(blob, `aperture-${typeLabel}-diagram.png`);
    } catch {
      setPngStatus("failed");
      window.setTimeout(() => setPngStatus("idle"), 2200);
    }
  }

  function downloadSvg() {
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    triggerBlobDownload(blob, `aperture-${typeLabel}-diagram.svg`);
  }

  if (!shouldRender) {
    return (
      <figure className="md-diagram-panel is-deferred" data-diagram-type={typeLabel} ref={deferredRef}>
        <div className="md-diagram-loading">Diagram loads as you scroll</div>
      </figure>
    );
  }
  if (!svg && waiting) {
    return (
      <figure className="md-diagram-panel is-loading" data-diagram-type={typeLabel}>
        <div className="md-diagram-loading">
          <LoaderCircle className="is-spinning" size={14} />
          <span>Rendering diagram…</span>
        </div>
      </figure>
    );
  }
  return (
    <figure className="md-diagram-panel" data-diagram-type={typeLabel}>
      <figcaption className="md-code-toolbar md-diagram-toolbar">
        <span className="md-code-toolbar-main">
          <Workflow size={15} />
          <strong>{typeLabel}</strong>
          <span>diagram</span>
        </span>
        {!preview && <span className="md-code-actions">
          <button
            className="md-code-action"
            type="button"
            data-tooltip="Copy the diagram source"
            onClick={() => void copySource()}
          >
            {copyStatus === "copied" ? <Check size={14} /> : <Copy size={14} />}
            <StableLabel
              label={copyStatus === "copied" ? "Copied" : copyStatus === "failed" ? "Failed" : "Copy"}
              reserve={["Copied", "Failed", "Copy"]}
            />
          </button>
          {svg && (
            <>
              <button
                className="md-code-action"
                type="button"
                data-tooltip="Download the diagram as a PNG image"
                onClick={() => void downloadPng()}
              >
                <Download size={14} />
                <StableLabel label={pngStatus === "failed" ? "Failed" : "PNG"} reserve={["Failed", "PNG"]} />
              </button>
              <button
                className="md-code-action"
                type="button"
                data-tooltip="Download the diagram as an SVG file"
                onClick={downloadSvg}
              >
                <Download size={14} />
                SVG
              </button>
            </>
          )}
          <button
            className="md-code-action"
            type="button"
            data-tooltip={showSource ? "Return to the rendered diagram" : "View the diagram source"}
            onClick={() => setShowSource((current) => !current)}
          >
            {showSource ? <Eye size={14} /> : <Code2 size={14} />}
            {showSource ? "Diagram" : "Code"}
          </button>
          {onUpdate && (
            <button
              className="md-code-action"
              type="button"
              data-tooltip="Rename, move, add, or remove parts of this diagram"
              onClick={() => setEditing(true)}
            >
              <Pencil size={14} />
              Edit
            </button>
          )}
        </span>}
      </figcaption>
      {editing && onUpdate && (
        <DiagramEditorModal
          source={source}
          onClose={() => setEditing(false)}
          onSave={(nextSource) => onUpdate(source, nextSource)}
        />
      )}
      {showSource ? (
        <CodeLines lines={codeSource.split("\n")} preview={preview} />
      ) : svg ? (
        <div className="md-diagram-canvas" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <p className="md-diagram-notice">
          <TriangleAlert size={13} />
          <span>
            {renderError || "This diagram could not be rendered."} Open Code to inspect the source
            {onUpdate ? ", or Edit to fix it" : ""}.
          </span>
        </p>
      )}
      {!showSource && notes && notes.length > 0 && (
        <div className="md-diagram-notes">
          {notes.map((note, noteIndex) => (
            <p key={noteIndex}>{renderInline(note, preview)}</p>
          ))}
        </div>
      )}
    </figure>
  );
}


function InlineImage({ alt, url }: { alt: string; url: string }) {
  const [src, setSrc] = useState(() => imageUrlWithFallback(url, alt));
  const [broken, setBroken] = useState(false);
  // React reuses this component instance when the message content is swapped
  // in place (e.g. flipping between regenerated response versions), so the
  // pinned src must follow the incoming URL or the old image stays on screen.
  useEffect(() => {
    setSrc(imageUrlWithFallback(url, alt));
    setBroken(false);
  }, [alt, url]);
  // A dead image URL renders nothing at all: an empty "unavailable" box is
  // still a missing image to the reader, so the reply simply flows without it.
  if (broken) return null;
  return (
    <img
      className="md-inline-image"
      src={src}
      alt={alt || "Assistant image"}
      loading="lazy"
      onError={() => {
        const fallback = imageFallbackUrl(src, alt);
        if (fallback && fallback !== src) setSrc(fallback);
        else setBroken(true);
      }}
    />
  );
}

function MarkdownImage({ alt, caption, preview = false, url }: { alt: string; caption?: string; preview?: boolean; url: string }) {
  const [src, setSrc] = useState(() => imageUrlWithFallback(url, alt));
  const [broken, setBroken] = useState(false);
  // Same in-place reuse as InlineImage: response-version flips change the URL
  // without remounting, so the pinned src must re-sync with the prop.
  useEffect(() => {
    setSrc(imageUrlWithFallback(url, alt));
    setBroken(false);
  }, [alt, url]);
  const downloadable = url.startsWith(GENERATED_IMAGE_PREFIX);
  // A dead image URL renders nothing at all: an empty "unavailable" figure is
  // still a missing image to the reader, so the reply simply flows without it.
  if (broken) return null;
  return (
    <figure className="md-figure">
      <img
        className="md-image"
        src={src}
        alt={alt || caption || "Assistant image"}
        loading="lazy"
        onError={() => {
          const fallback = imageFallbackUrl(src, alt);
          if (fallback && fallback !== src) setSrc(fallback);
          else setBroken(true);
        }}
      />
      {(caption || downloadable) && (
        <figcaption>
          {caption && <span className="md-figure-caption">{caption}</span>}
          {downloadable && !preview && (
            <a
              className="md-image-download"
              href={`${url}${url.includes("?") ? "&" : "?"}download=1`}
              download
              aria-label={`Download ${alt || caption || "generated image"}`}
              data-tooltip="Download this image as a file"
            >
              <Download size={14} />
              <span>Download</span>
            </a>
          )}
        </figcaption>
      )}
    </figure>
  );
}


function lineCountLabel(lineCount: number) {
  return `${lineCount.toLocaleString()} line${lineCount === 1 ? "" : "s"}`;
}
