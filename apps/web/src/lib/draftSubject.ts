/** Trims a subject lifted out of a request down to the thing it names: the
 * follow-on instructions, the politeness, and a leading article go. */
export function cleanDraftSubject(value: string) {
  return value
    .replace(/\.\s+(?=(list|include|add|show|explain|cite|use|find|make\s+sure|be\s+sure|ensure)\b).+$/i, "")
    .replace(/\s+and\s+i\s+want\s+you\s+to\b.+$/i, "")
    .replace(/\s+and\s+(?:add|include|list|show|explain|cite|use|find|make\s+sure|be\s+sure|ensure)\b.+$/i, "")
    .replace(/\s+(please|thanks)$/i, "")
    .replace(/^(a|an|the)\s+/i, "")
    .trim();
}
