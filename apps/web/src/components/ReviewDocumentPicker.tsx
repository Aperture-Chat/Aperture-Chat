import { LoaderCircle, Search, Upload, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { listKnowledgeDocuments, uploadKnowledgeFile } from "../lib/api/knowledge";
import { KNOWLEDGE_FILE_ACCEPT, knowledgeFileSkipReason } from "../lib/knowledgeFiles";
import { canAddFilesTo, MAX_REVIEW_DOCUMENTS, type ReviewForm } from "../lib/review";
import type { BootstrapData, KnowledgeBase, KnowledgeDocument } from "../lib/types";
import { SelectControl } from "./SelectControl";

type Chosen = ReviewForm["documents"];
type Documents = { state: "loading" | "ready" | "failed"; items: KnowledgeDocument[]; error?: string };

/** Short lists need no search field. */
const SEARCH_FROM = 9;

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

/** A file the indexer could not read has no text to ask about. */
const isReadable = (document: KnowledgeDocument) => document.chunk_count > 0;

function useBaseDocuments(userId: string, baseId: string) {
  const [documents, setDocuments] = useState<Documents>({ state: "loading", items: [] });
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const items = await listKnowledgeDocuments(userId, baseId, { signal });
      if (!signal?.aborted) setDocuments({ state: "ready", items });
      return items;
    },
    [userId, baseId],
  );
  useEffect(() => {
    if (!baseId) return;
    const controller = new AbortController();
    setDocuments({ state: "loading", items: [] });
    load(controller.signal).catch((error) => {
      if (!controller.signal.aborted) setDocuments({ state: "failed", items: [], error: errorText(error) });
    });
    return () => controller.abort();
  }, [baseId, load]);
  return { documents, load };
}

type UploadState = { working: string | null; problems: string[] };

/** Adds files to the open base one at a time and hands back the new ones. */
function useAddFiles(
  userId: string,
  base: KnowledgeBase | undefined,
  known: readonly KnowledgeDocument[],
  onAdded: (added: KnowledgeDocument[]) => Promise<void>,
) {
  const [upload, setUpload] = useState<UploadState>({ working: null, problems: [] });
  const add = async (files: File[]) => {
    if (!base) return;
    const before = new Set(known.map((document) => document.id));
    const added = new Map<string, KnowledgeDocument>();
    const problems: string[] = [];
    for (const [index, file] of files.entries()) {
      const skip = knowledgeFileSkipReason(file, null);
      if (skip) {
        problems.push(`${file.name}: ${skip}`);
        continue;
      }
      setUpload({ working: `Adding ${index + 1} of ${files.length}: ${file.name}`, problems });
      try {
        const result = await uploadKnowledgeFile(userId, base.id, file);
        result.documents.filter((document) => !before.has(document.id)).forEach((document) => added.set(document.id, document));
      } catch (error) {
        problems.push(`${file.name}: ${errorText(error)}`);
      }
    }
    const unreadable = [...added.values()].filter((document) => !isReadable(document));
    problems.push(...unreadable.map((document) => `${document.name}: no readable text was found`));
    await onAdded([...added.values()]).catch((error) => problems.push(errorText(error)));
    setUpload({ working: null, problems });
  };
  return { upload, add };
}

function DocumentRow({
  document,
  checked,
  onToggle,
}: {
  document: KnowledgeDocument;
  checked: boolean;
  onToggle: () => void;
}) {
  const readable = isReadable(document);
  return (
    <li>
      <label className={`review-pick${checked ? " is-on" : ""}`}>
        <input type="checkbox" checked={checked} disabled={!readable} onChange={onToggle} />
        <span>
          <strong>{document.name}</strong>
          {!readable && <small>No readable text was found in this file.</small>}
        </span>
      </label>
    </li>
  );
}

function DocumentList({
  documents,
  chosenIds,
  onToggle,
  onSetAll,
}: {
  documents: Documents;
  chosenIds: ReadonlySet<string>;
  onToggle: (document: KnowledgeDocument) => void;
  onSetAll: (documents: KnowledgeDocument[], on: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = documents.items.filter((document) => document.name.toLowerCase().includes(wanted));
  const readable = shown.filter(isReadable);
  const allOn = readable.length > 0 && readable.every((document) => chosenIds.has(document.id));

  if (documents.state === "loading") {
    return <p className="review-pick-note" role="status"><LoaderCircle className="is-spinning" size={15} /> Loading documents…</p>;
  }
  if (documents.state === "failed") {
    return <p className="review-pick-note is-problem" role="alert">{documents.error}</p>;
  }
  if (documents.items.length === 0) {
    return <p className="review-pick-note">This knowledge base has no documents yet.</p>;
  }
  return (
    <>
      <div className="review-pick-bar">
        {documents.items.length >= SEARCH_FROM && (
          <label className="ws-search">
            <Search size={15} aria-hidden="true" />
            <input type="search" value={query} placeholder="Find a document" aria-label="Find a document" onChange={(event) => setQuery(event.target.value)} />
          </label>
        )}
        <button className="secondary-button compact-button" type="button" disabled={readable.length === 0} onClick={() => onSetAll(readable, !allOn)}>
          {allOn ? "Deselect all" : `Select all (${readable.length})`}
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="review-pick-note">No matching documents found.</p>
      ) : (
        <ul className="review-pick-list">
          {shown.map((document) => (
            <DocumentRow key={document.id} document={document} checked={chosenIds.has(document.id)} onToggle={() => onToggle(document)} />
          ))}
        </ul>
      )}
    </>
  );
}

function ChosenDocuments({ chosen, onChange }: { chosen: Chosen; onChange: (next: Chosen) => void }) {
  if (chosen.length === 0) return <p className="review-chosen-count">No documents selected yet.</p>;
  const over = chosen.length > MAX_REVIEW_DOCUMENTS;
  return (
    <details className="review-chosen">
      <summary>
        <span className={over ? "is-problem" : undefined}>
          {chosen.length} {chosen.length === 1 ? "document" : "documents"} selected
          {over ? ` (maximum ${MAX_REVIEW_DOCUMENTS})` : ""}
        </span>
      </summary>
      <ul>
        {chosen.map((document) => (
          <li key={document.id}>
            <span>{document.name}</span>
            <button
              className="icon-button"
              type="button"
              aria-label={`Remove ${document.name}`}
              onClick={() => onChange(chosen.filter((item) => item.id !== document.id))}
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function AddFiles({ upload, onFiles }: { upload: UploadState; onFiles: (files: File[]) => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <button className="secondary-button compact-button" type="button" disabled={upload.working !== null} onClick={() => inputRef.current?.click()}>
        <Upload size={14} /> Add files
      </button>
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        multiple
        tabIndex={-1}
        accept={KNOWLEDGE_FILE_ACCEPT}
        aria-label="Files to add to this knowledge base"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

function UploadReport({ upload }: { upload: UploadState }) {
  if (upload.working) {
    return <p className="review-pick-note" role="status"><LoaderCircle className="is-spinning" size={15} /> {upload.working}</p>;
  }
  if (upload.problems.length === 0) return null;
  return (
    <div className="review-pick-note is-problem" role="alert">
      <ul>{upload.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
    </div>
  );
}

const asChosen = (document: KnowledgeDocument): Chosen[number] => ({
  id: document.id,
  name: document.name,
  configId: document.knowledge_config_id,
});

function withAll(chosen: Chosen, documents: KnowledgeDocument[], on: boolean): Chosen {
  const ids = new Set(documents.map((document) => document.id));
  const others = chosen.filter((document) => !ids.has(document.id));
  if (!on) return others;
  const have = new Set(chosen.map((document) => document.id));
  return [...chosen, ...documents.filter((document) => !have.has(document.id)).map(asChosen)];
}

/** Which documents the questions are asked of: any mix of knowledge bases. */
/** Opens on the knowledge base a saved review already reads from. */
function firstBaseId(chosen: Chosen, bases: readonly KnowledgeBase[]): string {
  return chosen.find((document) => document.configId && bases.some((base) => base.id === document.configId))?.configId ?? bases[0]?.id ?? "";
}

function BaseChooser({
  bases,
  baseId,
  disabled,
  onChange,
}: {
  bases: readonly KnowledgeBase[];
  baseId: string;
  disabled: boolean;
  onChange: (baseId: string) => void;
}) {
  const selectId = useId();
  return (
    <label className="automation-field" htmlFor={selectId}>
      Knowledge base
      <SelectControl id={selectId} value={baseId} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        {!bases.some((base) => base.id === baseId) && <option value={baseId}>Choose a knowledge base</option>}
        {bases.map((base) => (
          <option key={base.id} value={base.id}>{`${base.name} (${base.document_count})`}</option>
        ))}
      </SelectControl>
    </label>
  );
}

export function ReviewDocumentPicker({
  data,
  chosen,
  onChange,
  onDataChange,
}: {
  data: BootstrapData;
  chosen: Chosen;
  onChange: (update: (current: Chosen) => Chosen) => void;
  onDataChange: (update: (current: BootstrapData) => BootstrapData) => void;
}) {
  const bases = useMemo(
    () => data.knowledgeBases.filter((base) => base.enabled && (base.document_count > 0 || canAddFilesTo(data, base))),
    [data],
  );
  const [baseId, setBaseId] = useState(() => firstBaseId(chosen, bases));
  const base = bases.find((item) => item.id === baseId);
  const { documents, load } = useBaseDocuments(data.me.id, baseId);
  const { upload, add } = useAddFiles(data.me.id, base, documents.items, async (added) => {
    onChange((current) => withAll(current, added.filter(isReadable), true));
    const items = await load();
    onDataChange((current) => ({
      ...current,
      knowledgeBases: current.knowledgeBases.map((item) => (item.id === baseId ? { ...item, document_count: items.length } : item)),
    }));
  });
  const chosenIds = useMemo(() => new Set(chosen.map((document) => document.id)), [chosen]);

  if (bases.length === 0) {
    return (
      <p className="review-pick-note">
        No documents are available to review yet. Upload files in the Library under Knowledge, or ask your administrator to share a
        knowledge base with your group.
      </p>
    );
  }
  return (
    <div className="review-picker">
      <div className="review-picker-source">
        <BaseChooser bases={bases} baseId={baseId} disabled={upload.working !== null} onChange={setBaseId} />
        {base && canAddFilesTo(data, base) && <AddFiles upload={upload} onFiles={(files) => void add(files)} />}
      </div>
      <UploadReport upload={upload} />
      <DocumentList
        key={baseId}
        documents={documents}
        chosenIds={chosenIds}
        onToggle={(document) => onChange((current) => withAll(current, [document], !chosenIds.has(document.id)))}
        onSetAll={(items, on) => onChange((current) => withAll(current, items, on))}
      />
      <ChosenDocuments chosen={chosen} onChange={(next) => onChange(() => next)} />
    </div>
  );
}
