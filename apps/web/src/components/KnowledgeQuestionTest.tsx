import { AlertTriangle, FileText } from "lucide-react";
import { useState, type FormEvent } from "react";
import { searchKnowledge } from "../lib/api";
import { citationDestination, citationLocationLabel, type DocumentRequest } from "../lib/citationTargets";
import type { ChatCitation, KnowledgeBase } from "../lib/types";
import { StableLabel } from "./Primitives";
import "./knowledge-question-test.css";

type Outcome = { kind: "found"; passages: ChatCitation[] } | { kind: "failed"; reason: string };

/** Asks one knowledge base a question and shows the passages an assistant would be given. */
export function KnowledgeQuestionTest({
  userId,
  base,
  onOpen,
}: {
  userId: string;
  base: KnowledgeBase;
  onOpen: (request: DocumentRequest) => void;
}) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function ask(event: FormEvent) {
    event.preventDefault();
    const asked = question.trim();
    if (!asked) return;
    setAsking(true);
    try {
      setOutcome({ kind: "found", passages: await searchKnowledge(userId, base.id, asked) });
    } catch (error) {
      setOutcome({ kind: "failed", reason: error instanceof Error ? error.message : "Try again in a moment." });
    } finally {
      setAsking(false);
    }
  }

  if (!base.enabled) {
    return <p className="knowledge-empty-list">Turn this knowledge base on to test a question.</p>;
  }
  return (
    <>
      <form className="knowledge-source-form" aria-label="Test a question" onSubmit={(event) => void ask(event)}>
        <p className="agent-tab-intro">
          Type a question to see which passages an assistant would find here. You see only what you are allowed to see.
        </p>
        <div className="knowledge-form-grid">
          <label className="knowledge-form-wide">
            Your question
            <input
              value={question}
              placeholder="When does the lease renew?"
              onChange={(event) => setQuestion(event.target.value)}
            />
          </label>
        </div>
        <div className="knowledge-form-actions">
          <button className="primary-button compact-button" type="submit" disabled={asking}>
            <StableLabel label={asking ? "Searching..." : "Show passages"} reserve={["Searching...", "Show passages"]} />
          </button>
        </div>
      </form>
      {outcome && <QuestionOutcome outcome={outcome} onOpen={onOpen} />}
    </>
  );
}

function QuestionOutcome({ outcome, onOpen }: { outcome: Outcome; onOpen: (request: DocumentRequest) => void }) {
  if (outcome.kind === "failed") {
    return (
      <div className="ws-notice is-danger" role="alert">
        <AlertTriangle size={15} />
        <span>The question was not tested: {outcome.reason}</span>
      </div>
    );
  }
  const count = outcome.passages.length;
  if (!count) {
    return (
      <p className="knowledge-empty-list" role="status">
        Nothing in this knowledge base answers that. Try asking it in other words.
      </p>
    );
  }
  return (
    <section className="knowledge-documents" aria-label="Passages found">
      <div className="knowledge-list-head">
        <span className="ws-section-label" role="status">
          {count === 1 ? "1 passage found" : `${count} passages found, best first`}
        </span>
      </div>
      <ol className="knowledge-document-rows knowledge-found-passages">
        {outcome.passages.map((passage) => (
          <FoundPassage key={passage.id} passage={passage} onOpen={onOpen} />
        ))}
      </ol>
    </section>
  );
}

function FoundPassage({ passage, onOpen }: { passage: ChatCitation; onOpen: (request: DocumentRequest) => void }) {
  const location = citationLocationLabel(passage);
  const destination = citationDestination(passage);
  const name = passage.source_name;
  return (
    <li className="knowledge-document-row-item">
      <span className="knowledge-row-icon" aria-hidden="true">
        <FileText size={16} />
      </span>
      <span className="knowledge-row-main">
        <strong>
          {destination.kind === "viewer" ? (
            <button
              className="knowledge-document-open"
              type="button"
              title={name}
              aria-label={location ? `Open ${name}, ${location}` : `Open ${name}`}
              onClick={(event) => {
                // Safari leaves focus behind on click, and closing returns it here.
                event.currentTarget.focus();
                onOpen(destination.request);
              }}
            >
              {name}
            </button>
          ) : (
            name
          )}
        </strong>
        {location && <small>{location}</small>}
        <span className="knowledge-found-text">{passage.snippet.replace(/\n{2,}/g, "\n")}</span>
      </span>
    </li>
  );
}
