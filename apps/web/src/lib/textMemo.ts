/**
 * Remembers the answers of a pure function of text for the few texts asked
 * about most recently, so every surface that reads the same reply in one
 * render (the message, its work trace, the code canvas) shares one answer.
 *
 * At most `maxEntries` answers are kept, and only while their keys add up to
 * `maxChars` characters; the least recently used goes first, and a key longer
 * than `maxChars` is never kept. Answers are shared, so callers must never
 * change them; in development they are frozen to make a change fail loudly.
 */
export function memoizeByText<Value>(
  compute: (key: string) => Value,
  { maxEntries, maxChars }: { maxEntries: number; maxChars: number },
): (key: string) => Value {
  const answers = new Map<string, Value>();
  let keptChars = 0;
  return (key) => {
    if (answers.has(key)) {
      const kept = answers.get(key) as Value;
      answers.delete(key);
      answers.set(key, kept);
      return kept;
    }
    const value = compute(key);
    if (key.length > maxChars) return value;
    if (import.meta.env.DEV) deepFreeze(value);
    answers.set(key, value);
    keptChars += key.length;
    for (const oldest of answers.keys()) {
      if (answers.size <= maxEntries && keptChars <= maxChars) break;
      answers.delete(oldest);
      keptChars -= oldest.length;
    }
    return value;
  };
}

/** memoizeByText for a function of two texts (a fence's language and its
 * body). The pair is one key that starts with the first text's length, so no
 * two pairs share a key however their texts split. */
export function memoizeByTextPair<Value>(
  compute: (first: string, second: string) => Value,
  limits: { maxEntries: number; maxChars: number },
): (first: string, second: string) => Value {
  const byKey = memoizeByText((key) => {
    const colon = key.indexOf(":");
    const firstEnd = colon + 1 + Number(key.slice(0, colon));
    return compute(key.slice(colon + 1, firstEnd), key.slice(firstEnd));
  }, limits);
  return (first, second) => byKey(`${first.length}:${first}${second}`);
}

function deepFreeze(value: unknown): void {
  // null counts as frozen.
  if (typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value as object)) deepFreeze(child);
}
