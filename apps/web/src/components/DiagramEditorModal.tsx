import { useModalFocus } from "../lib/useModalFocus";
import { ArrowDown, ArrowUp, Code2, LayoutList, LoaderCircle, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  applyOutlineEdit,
  diagramOutline,
  type DiagramOutline,
  type OutlineEdit,
  type OutlineField,
  type OutlineRow,
} from "../lib/diagramOutline";
import { renderMermaidSvg } from "../lib/mermaidRender";

function isDarkTheme() {
  return document.documentElement.classList.contains("theme-dark");
}

/** A field that shows what the reader typed while they type it, and the
 * diagram's own text otherwise. The diagram may clean the words (a colon a
 * timeline would split on, an emptied name it keeps a mark for); the reader
 * still sees their own keystrokes until they leave the field. */
function OutlineInput({
  field,
  onChange,
}: {
  field: OutlineField;
  onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? field.value;
  const common = {
    "aria-label": field.label,
    placeholder: field.label,
    value,
    onFocus: () => setTyped(field.value),
    onBlur: () => setTyped(null),
    onChange: (event: { target: { value: string } }) => {
      setTyped(event.target.value);
      onChange(event.target.value);
    },
  };
  if (field.multiline) {
    return <textarea {...common} rows={Math.min(5, Math.max(2, value.split("\n").length))} />;
  }
  return <input type="text" inputMode={field.numeric ? "decimal" : undefined} className={field.numeric ? "is-number" : undefined} {...common} />;
}

function rowName(row: OutlineRow): string {
  return row.fields.find((field) => field.value.trim())?.value ?? row.kind;
}

function OutlineRowView({ row, onEdit }: { row: OutlineRow; onEdit: (edit: OutlineEdit) => void }) {
  const name = rowName(row);
  const movable = row.canMoveUp || row.canMoveDown;
  return (
    <div className="diagram-outline-row" style={{ ["--outline-depth" as string]: row.depth }} data-kind={row.kind}>
      <span className="diagram-outline-kind">{row.kind}</span>
      <div className="diagram-outline-fields">
        {row.fields.map((field) => (
          <OutlineInput
            key={field.name}
            field={field}
            onChange={(value) => onEdit({ type: "set", key: row.key, field: field.name, value })}
          />
        ))}
      </div>
      <div className="diagram-outline-actions">
        {movable && (
          <>
            <button
              className="icon-button"
              type="button"
              aria-label={`Move up: ${name}`}
              data-tooltip="Move up"
              disabled={!row.canMoveUp}
              onClick={() => onEdit({ type: "move", key: row.key, direction: -1 })}
            >
              <ArrowUp size={15} />
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label={`Move down: ${name}`}
              data-tooltip="Move down"
              disabled={!row.canMoveDown}
              onClick={() => onEdit({ type: "move", key: row.key, direction: 1 })}
            >
              <ArrowDown size={15} />
            </button>
          </>
        )}
        {row.add && (
          <button
            className="icon-button"
            type="button"
            aria-label={row.add.label}
            data-tooltip={row.add.label}
            onClick={() => onEdit({ type: "add", kind: row.add!.kind, key: row.key })}
          >
            <Plus size={15} />
          </button>
        )}
        {row.canRemove && (
          <button
            className="icon-button diagram-editor-delete"
            type="button"
            aria-label={`Remove: ${name}`}
            data-tooltip={row.removeHint ?? "Remove"}
            onClick={() => onEdit({ type: "remove", key: row.key })}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

/** Draws the working source after a pause; `validating` stays true until the
 * exact current source has been drawn, so Save never trusts a stale preview. */
function useDiagramPreview(working: string) {
  const [svg, setSvg] = useState<string | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);
  const [previewSource, setPreviewSource] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const rendered = await renderMermaidSvg(working, isDarkTheme()).catch(() => null);
        if (cancelled) return;
        setSvg(rendered);
        setRenderFailed(!rendered);
        setPreviewSource(working);
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [working]);
  return { svg, renderFailed, validating: previewSource !== working };
}

/** Save hands the source to the caller; the editor closes only when it took. */
function useSave(onSave: (nextSource: string) => Promise<boolean> | boolean, onClose: () => void) {
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  async function save(source: string) {
    if (saving) return;
    setSaving(true);
    setSaveFailed(false);
    const saved = await Promise.resolve(onSave(source)).catch(() => false);
    setSaving(false);
    if (saved) onClose();
    else setSaveFailed(true);
  }
  return { saving, saveFailed, save };
}

function OutlinePane({
  outline,
  listRef,
  onEdit,
}: {
  outline: DiagramOutline;
  listRef: RefObject<HTMLDivElement | null>;
  onEdit: (edit: OutlineEdit) => void;
}) {
  return (
    <>
      <div className="diagram-editor-list diagram-outline-list" ref={listRef}>
        {outline.rows.map((row) => (
          <OutlineRowView key={row.key} row={row} onEdit={onEdit} />
        ))}
      </div>
      {outline.adds.length > 0 && (
        <div className="diagram-editor-add-row">
          {outline.adds.map((add) => (
            <button
              key={add.kind}
              className="secondary-button compact"
              type="button"
              onClick={() => onEdit({ type: "add", kind: add.kind })}
            >
              <Plus size={14} /> {add.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function PreviewPane({ svg, renderFailed, validating }: ReturnType<typeof useDiagramPreview>) {
  return (
    <div className="diagram-editor-preview" aria-busy={validating}>
      {validating && <p className="muted-note" role="status">Checking diagram…</p>}
      {renderFailed && !validating && (
        <p className="diagram-editor-warning">
          <TriangleAlert size={14} />
          <span>Couldn't display the diagram — undo your last change or fix the diagram code before saving.</span>
        </p>
      )}
      {svg ? (
        <div className="md-diagram-canvas" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        !renderFailed && (
          <div className="md-diagram-loading">
            <LoaderCircle className="is-spinning" size={14} />
            <span>Building preview…</span>
          </div>
        )
      )}
    </div>
  );
}

function ModeSwitch({ showSource, noun, onToggle }: { showSource: boolean; noun: string; onToggle: () => void }) {
  return (
    <div className="diagram-editor-mode-row">
      <button
        className="md-code-action"
        type="button"
        data-tooltip={showSource ? "Edit the diagram as a simple list" : "Edit the diagram's text code (Mermaid) directly"}
        onClick={onToggle}
      >
        {showSource ? <LayoutList size={14} /> : <Code2 size={14} />}
        {showSource ? noun : "Source"}
      </button>
    </div>
  );
}

function editorHint(hasOutline: boolean, outline: DiagramOutline | null): string {
  const what = !hasOutline ? "This diagram type is edited as text code." : (outline?.hint ?? "Fix the diagram code to return to the list.");
  return `${what} The preview updates as you type.`;
}

function EditorHead({ hint, onClose }: { hint: string; onClose: () => void }) {
  return (
    <div className="modal-head">
      <span className="modal-icon">
        <Pencil size={20} />
      </span>
      <div>
        <h2>Edit diagram</h2>
        <p>{hint}</p>
      </div>
      <button className="icon-button" type="button" aria-label="Close diagram editor" data-tooltip="Close without saving" onClick={onClose}>
        <X size={17} />
      </button>
    </div>
  );
}

function EditorActions({
  saving,
  saveFailed,
  blocked,
  onClose,
  onSave,
}: {
  saving: boolean;
  saveFailed: boolean;
  blocked: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <div className="modal-actions">
      {saveFailed && <span className="diagram-editor-save-error">Couldn't save your changes. Please try again.</span>}
      <button className="secondary-button compact" type="button" onClick={onClose}>
        Cancel
      </button>
      <button className="primary-button compact" type="button" disabled={blocked} onClick={onSave}>
        {saving ? "Saving…" : "Save diagram"}
      </button>
    </div>
  );
}

/** Shows a row added at the end of the list once it is drawn. */
function scrollToEnd(list: HTMLDivElement | null) {
  window.setTimeout(() => {
    if (list) list.scrollTop = list.scrollHeight;
  }, 0);
}

function EditorPane({
  hasOutline,
  outline,
  showSource,
  working,
  listRef,
  onToggle,
  onEdit,
  onSource,
}: {
  hasOutline: boolean;
  outline: DiagramOutline | null;
  showSource: boolean;
  working: string;
  listRef: RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onEdit: (edit: OutlineEdit) => void;
  onSource: (source: string) => void;
}) {
  return (
    <div className="diagram-editor-pane">
      {hasOutline && <ModeSwitch showSource={showSource} noun={outline?.noun ?? "List"} onToggle={onToggle} />}
      {!showSource && outline ? (
        <OutlinePane outline={outline} listRef={listRef} onEdit={onEdit} />
      ) : (
        <textarea
          className="diagram-editor-source"
          aria-label="Diagram source"
          spellCheck={false}
          value={working}
          onChange={(event) => onSource(event.target.value)}
        />
      )}
    </div>
  );
}

/** Attorney-friendly diagram editing: every diagram the chat draws opens as
 * a plain list (boxes, dates and events, ideas, slices, tasks, messages)
 * whose rows can be renamed, moved, added, and removed, with the live
 * preview beside it; the raw source stays one toggle away. Saving hands the
 * new source back to the caller, which persists it into the message. */
export function DiagramEditorModal({
  onClose,
  onSave,
  source,
}: {
  onClose: () => void;
  onSave: (nextSource: string) => Promise<boolean> | boolean;
  source: string;
}) {
  const hasOutline = useMemo(() => diagramOutline(source) !== null, [source]);
  const [working, setWorking] = useState(source);
  const [showSource, setShowSource] = useState(!hasOutline);
  const dialogRef = useRef<HTMLElement | null>(null);
  useModalFocus(dialogRef, true, onClose);
  const listRef = useRef<HTMLDivElement | null>(null);
  const preview = useDiagramPreview(working);
  const { saving, saveFailed, save } = useSave(onSave, onClose);
  const outline = useMemo(() => diagramOutline(working), [working]);
  const blocked = working === source || preview.renderFailed || preview.validating || saving;

  function edit(change: OutlineEdit) {
    setWorking((current) => applyOutlineEdit(current, change));
    if (change.type === "add" && !change.key) scrollToEnd(listRef.current);
  }

  return (
    <div className="modal-backdrop diagram-editor-backdrop" role="presentation" onClick={onClose}>
      <section
        className="modal diagram-editor-modal"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Edit diagram"
        onClick={(event) => event.stopPropagation()}
      >
        <EditorHead hint={editorHint(hasOutline, outline)} onClose={onClose} />
        <div className="modal-body diagram-editor-body">
          <EditorPane
            hasOutline={hasOutline}
            outline={outline}
            showSource={showSource}
            working={working}
            listRef={listRef}
            onToggle={() => setShowSource((current) => !current)}
            onEdit={edit}
            onSource={setWorking}
          />
          <PreviewPane {...preview} />
        </div>
        <EditorActions saving={saving} saveFailed={saveFailed} blocked={blocked} onClose={onClose} onSave={() => void save(working)} />
      </section>
    </div>
  );
}
