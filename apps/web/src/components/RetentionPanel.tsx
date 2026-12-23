import {
  Archive,
  Bot,
  Check,
  DatabaseZap,
  MessageSquareText,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type {
  RetentionTaggedThread,
  TenantRetentionPolicy,
  TenantRetentionPolicyUpdateRequest,
  UserPromptRecord,
} from "../lib/types";
import { countNoun, RetentionGovernance, RetentionTagActions } from "./RetentionGovernance";
import { useModalFocus } from "../lib/useModalFocus";
import { Markdown } from "./Markdown";
import { Panel, Toggle } from "./Primitives";
import { SelectControl } from "./SelectControl";

type BatchAction = "delete" | "archive";

/** Chronological position of a record inside its thread; records without a
 * parseable timestamp keep their server order at the front. */
function recordSortValue(record: UserPromptRecord) {
  const parsed = Date.parse(record.created_at_iso ?? "");
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Audit's shared home for retention schedules, classification, and holds. */
export function RetentionPanel({
  policy,
  error,
  busy,
  onPolicyChange,
  actorUserId,
  onPolicySaved,
  children,
}: {
  policy: TenantRetentionPolicy | null;
  error: string | null;
  busy: boolean;
  onPolicyChange: (patch: TenantRetentionPolicyUpdateRequest) => void;
  actorUserId?: string;
  onPolicySaved?: (policy: TenantRetentionPolicy) => void;
  children?: ReactNode;
}) {
  const disabled = busy || policy === null;
  const [view, setView] = useState<"policy" | "tags">("policy");
  const viewId = useId();
  return (
    <Panel
      title={<><DatabaseZap size={18} /> Data Retention</>}
      subtitle="Set how long chats are kept, apply client and matter labels, and place legal holds to protect chats from deletion. Chats are kept forever until you turn on a schedule."
      defaultCollapsed
    >
      {children && <div className="retention-view-switch" role="group" aria-label="Data retention view">
        <button type="button" className="secondary-button compact" aria-pressed={view === "policy"} aria-controls={`${viewId}-policy`} onClick={() => setView("policy")}>Schedule and rules</button>
        <button type="button" className="secondary-button compact" aria-pressed={view === "tags"} aria-controls={`${viewId}-tags`} onClick={() => setView("tags")}>Tags and holds</button>
      </div>}
      <div id={`${viewId}-policy`} hidden={view !== "policy"}>
      {actorUserId && policy && onPolicySaved && <RetentionGovernance actorUserId={actorUserId} policy={policy} onSaved={onPolicySaved} />}
      <div className="permission-row policy-toggle-row">
        <span>
            <strong>Tag chats that use connected apps (MCP)</strong>
            <small>
              {policy?.mcp_tagging_enabled
                ? "Every chat that uses a connected app (MCP) is tagged with that connection so you can place holds on, archive, or delete those chats later."
                : "Connected-app tags are off. Turn this on before connecting sources like Box so those chats are easy to find later."}
            </small>
          </span>
          <Toggle
            checked={Boolean(policy?.mcp_tagging_enabled)}
            disabled={disabled}
            label="Tag chats that use connected apps (MCP)"
            tooltip="Automatically tag every chat that uses a connected app (MCP)"
          onChange={(next) => onPolicyChange({ mcp_tagging_enabled: next })}
        />
      </div>
      <div className="permission-row policy-toggle-row">
        <span>
          <strong>Tag chats with file uploads</strong>
          <small>
            {policy?.attachment_tagging_enabled
                    ? "Every chat with uploaded files is tagged as containing documents or images so you can manage those chats separately."
                    : "Chats with uploaded files are not tagged. Turn this on so conversations with attachments are easy to find later."}
                </small>
              </span>
              <Toggle
                checked={Boolean(policy?.attachment_tagging_enabled)}
                disabled={disabled}
                label="Tag chats with file uploads"
                tooltip="Automatically tag every chat that includes uploaded files"
          onChange={(next) => onPolicyChange({ attachment_tagging_enabled: next })}
        />
      </div>
      <div className="permission-row policy-toggle-row">
        <span>
          <strong>Tag chats by subject</strong>
          <small>
            {policy?.subject_tagging_enabled
                    ? "Each new conversation is automatically labeled by topic (such as legal, financial, medical, or code) using the chat's own model."
                    : "Topic labeling is off. Turning this on uses a quick background AI check on each new conversation to label its subject (for example, legal / litigation or financial / IRA)."}
                </small>
              </span>
              <Toggle
                checked={Boolean(policy?.subject_tagging_enabled)}
                disabled={disabled}
                label="Tag chats by subject"
                tooltip="Automatically label each new conversation by subject using its own model"
          onChange={(next) => onPolicyChange({ subject_tagging_enabled: next })}
        />
      </div>
      {error ? (
        <div className="audit-empty-state">
          <ShieldCheck size={20} />
          <span>
            <strong>Retention policy could not be loaded</strong>
            <small>{error}</small>
          </span>
        </div>
      ) : null}
      </div>
      {children && <div id={`${viewId}-tags`} hidden={view !== "tags"}>{children}</div>}
    </Panel>
  );
}

/** The Tags and holds view of Audit's Data Retention panel: every chat in the organization
 * with its retention tags, searchable and bounded, with batch archive/delete.
 * Everything shown is thread metadata and already-audited prompt records. */
export function RetentionTagsView({
  tagged,
  error,
  busy,
  onRefresh,
  loadThreadRecords,
  onBatchAction,
  actorUserId,
  policy = null,
}: {
  actorUserId?: string;
  policy?: TenantRetentionPolicy | null;
  tagged: RetentionTaggedThread[] | null;
  error: string | null;
  busy: boolean;
  onRefresh: () => void;
  /** Loads every saved exchange of one thread so the preview shows the whole
   * conversation. Without it, rows are not clickable. */
  loadThreadRecords?: (threadId: string) => Promise<UserPromptRecord[] | void>;
  /** Runs a batch action; resolves true when it succeeded so the view can
   * clear its selection. Without it, no batch controls render. */
  onBatchAction?: (action: BatchAction, threadIds: string[]) => Promise<boolean>;
}) {
  const allRows = tagged ?? [];
  const [query, setQuery] = useState("");
  const [namespaceFilter, setNamespaceFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<BatchAction | null>(null);
  const [preview, setPreview] = useState<RetentionTaggedThread | null>(null);
  const [previewRecords, setPreviewRecords] = useState<UserPromptRecord[] | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const titleId = useId();
  const searchId = useId();
  const searchHintId = useId();
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const namespaces = useMemo(
    () =>
      [...new Set(allRows.flatMap((row) => row.tags.map((tag) => tag.namespace)))].sort(),
    [allRows],
  );

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allRows.filter((row) => {
      if (namespaceFilter === "untagged") {
        if (row.tags.length > 0) return false;
      } else if (namespaceFilter !== "all") {
        if (!row.tags.some((tag) => tag.namespace === namespaceFilter)) return false;
      }
      if (!needle) return true;
      const haystack = [
        row.title ?? "",
        row.thread_id,
        row.owner_user_id ?? "",
        row.matter_id ?? "",
        row.matter_label ?? "",
        ...row.tags.map((tag) => `${tag.namespace} ${tag.key} ${tag.value ?? ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [allRows, namespaceFilter, query]);

  // Rows can disappear underneath a selection after a refresh, filter change,
  // or batch run.
  const rowIds = useMemo(() => new Set(rows.map((row) => row.thread_id)), [rows]);
  const selected = selectedIds.filter((id) => rowIds.has(id));
  const allSelected = rows.length > 0 && selected.length === rows.length;

  const closePreview = () => {
    setPreview(null);
    setPreviewRecords(null);
    setPreviewFailed(false);
    window.setTimeout(() => lastTriggerRef.current?.focus(), 0);
  };

  const dialogRef = useRef<HTMLElement>(null);
  useModalFocus(dialogRef, preview !== null, closePreview);

  useEffect(() => {
    if (!preview || !loadThreadRecords) return;
    let cancelled = false;
    Promise.resolve()
      .then(() => loadThreadRecords(preview.thread_id))
      .then((records) => {
        if (!cancelled && Array.isArray(records)) setPreviewRecords(records);
      })
      .catch(() => {
        if (!cancelled) setPreviewFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // The loader identity changes every console render; keying on the
    // preview target keeps this to one fetch per opened thread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  const conversation = useMemo(() => {
    if (!previewRecords) return [];
    // The API returns newest-first; flip to read the chat top-down, then a
    // stable timestamp sort guards against out-of-order rows.
    return [...previewRecords].reverse().sort((a, b) => recordSortValue(a) - recordSortValue(b));
  }, [previewRecords]);

  const toggleRow = (threadId: string) => {
    setSelectedIds((current) =>
      current.includes(threadId)
        ? current.filter((id) => id !== threadId)
        : [...current, threadId],
    );
  };

  const runBatch = async (action: BatchAction) => {
    if (!onBatchAction || selected.length === 0) return;
    setConfirming(null);
    const succeeded = await onBatchAction(action, selected);
    if (succeeded) setSelectedIds([]);
  };

  if (error) {
    return (
      <div className="audit-empty-state">
        <ShieldCheck size={20} />
        <span>
          <strong>Retention data could not be loaded</strong>
          <small>{error}</small>
        </span>
      </div>
    );
  }
  if (allRows.length === 0) {
    return (
      <div className="audit-empty-state">
        <DatabaseZap size={20} />
        <span>
          <strong>No chats to manage yet</strong>
          <small>
            Every chat in this workspace appears here—tagged or not—so you can archive,
            delete, or place legal holds in bulk. Turn on automatic tagging under Schedule
            and rules to label chats by connected app, uploaded files, or subject.
          </small>
        </span>
      </div>
    );
  }

  return (
    <>
      <div className="retention-tags-toolbar">
        <label className="retention-search-control" htmlFor={searchId}>
          <span className="retention-search-title">
            <Search size={14} aria-hidden="true" />
            Conversation finder
          </span>
          <span className="retention-search-hint" id={searchHintId}>
            Search chat titles, owners, tags, or client/matter numbers.
          </span>
          <input
            id={searchId}
            type="search"
            className="retention-tag-search"
            placeholder="Start typing to filter chats"
            aria-label="Search chats and tags"
            aria-describedby={searchHintId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <SelectControl
          className="retention-namespace-select"
          aria-label="Filter by tag type"
          value={namespaceFilter}
          onChange={(event) => setNamespaceFilter(event.target.value)}
        >
          <option value="all">All chats</option>
          <option value="untagged">Untagged only</option>
          {namespaces.map((namespace) => (
            <option key={namespace} value={namespace}>
              {namespace} tags
            </option>
          ))}
        </SelectControl>
        <span className="retention-tags-count">
          {rows.length === allRows.length
            ? `${allRows.length} ${countNoun(allRows.length, "chat")}`
            : `${rows.length} of ${allRows.length} ${countNoun(allRows.length, "chat")}`}
        </span>
        <button type="button" className="secondary-button compact" onClick={onRefresh}>
          Refresh
        </button>
      </div>

      {actorUserId && <RetentionTagActions actorUserId={actorUserId} policy={policy} selected={selected} rows={allRows} onRefresh={onRefresh} />}
      {onBatchAction && (
        <div className="retention-batch-bar">
          <label className="retention-select-all">
            <input
              type="checkbox"
              checked={allSelected}
              aria-label="Select all listed chats"
              onChange={() =>
                setSelectedIds(allSelected ? [] : rows.map((row) => row.thread_id))
              }
            />
            <span>
              {selected.length === 0
                ? "Select chats to archive, delete, or hold"
                : `${selected.length} selected`}
            </span>
          </label>
          {confirming ? (
            <span className="memory-purge-confirm">
              <span>
                {confirming === "delete"
                  ? `Permanently delete ${selected.length} chat${selected.length === 1 ? "" : "s"} and their attachments? Chats under an active legal hold are skipped. This cannot be undone.`
                  : `Archive ${selected.length} chat${selected.length === 1 ? "" : "s"}? They stay stored and searchable but leave the active list.`}
              </span>
              <button
                type="button"
                className="secondary-button compact"
                onClick={() => void runBatch(confirming)}
              >
                <Check size={14} /> Yes, {confirming}
              </button>
              <button
                type="button"
                className="secondary-button compact"
                onClick={() => setConfirming(null)}
              >
                Cancel
              </button>
            </span>
          ) : (
            <span className="retention-batch-actions">
              <button
                type="button"
                className="secondary-button compact"
                disabled={selected.length === 0 || busy}
                onClick={() => setConfirming("archive")}
              >
                <Archive size={14} /> Archive selected
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={selected.length === 0 || busy}
                onClick={() => setConfirming("delete")}
              >
                <Trash2 size={14} /> Delete selected
              </button>
            </span>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="retention-filter-empty">No chats match the current search or filter.</p>
      ) : (
        <ul className="retention-tagged-list scrollable-log-list">
          {rows.map((row) => {
            const title = row.title ?? "Untitled or deleted chat";
            return (
              <li key={row.thread_id} className="retention-tagged-row">
                {onBatchAction && (
                  <input
                    type="checkbox"
                    checked={selected.includes(row.thread_id)}
                    aria-label={`Select ${title} for a batch action`}
                    onChange={() => toggleRow(row.thread_id)}
                  />
                )}
                {loadThreadRecords ? (
                  <button
                    type="button"
                    className="retention-tagged-title is-clickable"
                    aria-label={`Preview the full conversation: ${title}`}
                    onClick={(event) => {
                      lastTriggerRef.current = event.currentTarget;
                      setPreviewRecords(null);
                      setPreviewFailed(false);
                      setPreview(row);
                    }}
                  >
                    <strong>{title}</strong>
                    <small>{row.thread_id}</small>
                  </button>
                ) : (
                  <span className="retention-tagged-title">
                    <strong>{title}</strong>
                    <small>{row.thread_id}</small>
                  </span>
                )}
                <span className="retention-tag-chips">
                  {row.retention_status && <span className="retention-tag-chip" title={row.eligible_at ? `Eligible from ${new Date(row.eligible_at).toLocaleDateString()}` : "No deletion deadline"}>{row.retention_status}{row.eligible_at ? ` · ${new Date(row.eligible_at).toLocaleDateString()}` : ""}</span>}
                  {row.matter_label && (
                    <span
                      className="retention-tag-chip is-matter"
                      title={`Matter ${row.matter_id ?? ""}`}
                    >
                      matter: {row.matter_label}
                    </span>
                  )}
                  {row.archived && (
                    <span className="retention-tag-chip is-archived">archived</span>
                  )}
                  {row.tags.map((tag) => (
                    <span
                      key={tag.id}
                      className="retention-tag-chip"
                      title={`${tag.source} · ${new Date(tag.applied_at).toLocaleDateString()} · ${tag.namespace}:${tag.key}`}
                    >
                      {tag.namespace.startsWith("suggested_") ? `Suggested ${tag.namespace.slice(10)}` : tag.namespace}: {["client", "matter", "regulated", "sensitive"].some(kind => tag.namespace.endsWith(kind)) ? (tag.value ?? tag.key) : tag.value ? `${tag.key} / ${tag.value}` : tag.key}
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {preview &&
        createPortal(
          <div
            className="modal-backdrop prompt-output-backdrop"
            role="presentation"
            onClick={closePreview}
          >
            <section
              ref={dialogRef}
              tabIndex={-1}
              className="modal prompt-output-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-head">
                <span className="modal-icon">
                  <MessageSquareText size={20} />
                </span>
                <div>
                  <h2 id={titleId}>Tagged conversation</h2>
                  <p>{preview.title ?? preview.thread_id}</p>
                </div>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Close conversation preview"
                  data-tooltip="Close preview"
                  onClick={closePreview}
                >
                  <X size={17} />
                </button>
              </div>

              <p className="prompt-output-thread-note">
                {previewRecords === null && !previewFailed && "Loading the conversation…"}
                {previewFailed &&
                  "Could not load this conversation. It may not be saved yet, or you may not have permission to view it."}
                {previewRecords !== null &&
                  (conversation.length === 0
                    ? "No saved exchanges were found for this chat."
                    : conversation.length === 1
                      ? "1 exchange in this conversation."
                      : `${conversation.length} exchanges in this conversation, oldest first.`)}
              </p>

              <div className="prompt-output-dialog-body">
                {conversation.map((record, index) => (
                  <article
                    key={`${record.thread_id}:${record.id}`}
                    className="prompt-output-exchange"
                    aria-label={`Exchange ${index + 1} of ${conversation.length}`}
                  >
                    <section className="prompt-output-message is-prompt" aria-label="User prompt">
                      <header>
                        <span><UserRound size={15} /> User prompt</span>
                        <span className="prompt-output-exchange-meta">
                          <small>{record.created_at}</small>
                        </span>
                      </header>
                      <div className="prompt-output-rendered">
                        <Markdown content={record.content} />
                      </div>
                    </section>
                    <section
                      className="prompt-output-message is-response"
                        aria-label="Saved assistant reply"
                      >
                        <header>
                          <span><Bot size={15} /> Assistant reply</span>
                      </header>
                      {record.response_content ? (
                        <div className="prompt-output-rendered">
                          <Markdown content={record.response_content} />
                        </div>
                      ) : (
                        <div className="prompt-output-empty">
                          No reply was saved for this prompt.
                        </div>
                      )}
                    </section>
                  </article>
                ))}
              </div>

              <footer className="modal-foot">
                <MessageSquareText size={14} /> This preview shows the saved conversation; opening it
                does not run the AI again.
              </footer>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
