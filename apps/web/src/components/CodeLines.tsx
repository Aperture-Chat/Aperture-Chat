import { useRef } from "react";
import { useCodeHighlight, type HighlightedLine } from "../lib/codeHighlight";
import { useFollowCodeTail } from "../lib/codeFollow";

/** Zero-based line range drawn as the AI edit's target. */
export type MarkedLines = { first: number; last: number };

export function isMarkedLine(marked: MarkedLines | null | undefined, line: number) {
  return Boolean(marked && line >= marked.first && line <= marked.last);
}

/** One line's text, colored when highlight tokens are available. */
export function CodeLineText({ text, tokens }: { text: string; tokens?: HighlightedLine }) {
  if (!tokens) return <>{text}</>;
  return (
    <>
      {tokens.map((token, index) =>
        token.scope ? (
          <span className={token.scope} key={index}>
            {token.text}
          </span>
        ) : (
          token.text
        ),
      )}
    </>
  );
}

/** Numbered, read-only code view shared by chat code blocks, diagram source
 * views, and the artifact canvas. With a `language` the lines are colored.
 * While lines stream in, the block keeps its newest line in view unless the
 * reader has scrolled up inside it. */
export function CodeLines({
  detectLanguage = true,
  lines,
  language,
  marked,
  preview = false,
}: {
  /** False while the code is still streaming in: an untagged block stays
   * plain instead of having its language guessed on every update. */
  detectLanguage?: boolean;
  lines: string[];
  language?: string;
  marked?: MarkedLines | null;
  preview?: boolean;
}) {
  const text = lines.join("\n");
  const highlighted = useCodeHighlight(text, language, detectLanguage);
  const blockRef = useRef<HTMLPreElement>(null);
  useFollowCodeTail(blockRef, text);
  return (
    <pre className="md-code-block" ref={blockRef} tabIndex={preview ? undefined : 0}>
      <code className="md-code-lines">
        {lines.map((line, lineIndex) => (
          <span
            className={`md-code-line${isMarkedLine(marked, lineIndex) ? " is-marked" : ""}`}
            data-code-row=""
            key={lineIndex}
          >
            <span className="md-code-line-number" aria-hidden="true">
              {lineIndex + 1}
            </span>
            <span className="md-code-line-text">
              <CodeLineText text={line} tokens={highlighted?.[lineIndex]} />
            </span>
          </span>
        ))}
      </code>
    </pre>
  );
}
