import { useCallback, useState } from "react";

/** Something that went wrong or was left out in Drafts. It stays on screen
 * until the person closes it or the same thing works on another try. */
export type DraftProblem = {
  /** What was being done ("export", "open", ...); one message each. */
  topic: string;
  text: string;
};

/** The problems with one more: a topic's newest message replaces its last. */
export function withProblem(problems: DraftProblem[], topic: string, text: string): DraftProblem[] {
  return [...withoutProblem(problems, topic), { topic, text }];
}

export function withoutProblem(problems: DraftProblem[], topic: string): DraftProblem[] {
  return problems.some((problem) => problem.topic === topic) ? problems.filter((problem) => problem.topic !== topic) : problems;
}

const NOTES_IN_ONE_MESSAGE = 4;

/** What a file or a conversion left out, as one message, and the notes of a
 * long list that do not fit in it; null when nothing was left out. */
export function leftOutText(lead: string, notes: readonly string[]): { text: string; rest: string[] } | null {
  if (!notes.length) return null;
  const sentences = notes.map((note) => (/[.!?]$/.test(note.trim()) ? note.trim() : `${note.trim()}.`));
  const rest = sentences.slice(NOTES_IN_ONE_MESSAGE);
  const more = rest.length ? [`${rest.length} more ${rest.length === 1 ? "note is" : "notes are"} in the draft chat.`] : [];
  return { text: [lead, ...sentences.slice(0, NOTES_IN_ONE_MESSAGE), ...more].join(" "), rest };
}

export function useDraftProblems() {
  const [problems, setProblems] = useState<DraftProblem[]>([]);
  const report = useCallback((topic: string, text: string) => setProblems((current) => withProblem(current, topic, text)), []);
  const clear = useCallback((...topics: string[]) => setProblems((current) => topics.reduce(withoutProblem, current)), []);
  return { problems, report, clear };
}
