import { useEffect, useId, useSyncExternalStore, type RefObject } from "react";
import { Square, Volume2 } from "lucide-react";
import { canReadAloud, readAloud, readingKey, stopReading, subscribeReading, wordsToRead } from "../lib/readAloud";

/** Reads a finished reply aloud, and stops. It stops by itself when the reply
 * shows another version or leaves the screen. */
export function ReadAloudButton({ replyRef, content }: { replyRef: RefObject<HTMLElement | null>; content: string }) {
  const key = useId();
  const available = useSyncExternalStore(subscribeReading, canReadAloud);
  const reading = useSyncExternalStore(subscribeReading, () => readingKey() === key);
  useEffect(() => () => stopReading(key), [content, key]);

  if (!available) return null;
  const Icon = reading ? Square : Volume2;
  return (
    <button
      className="message-icon-action"
      type="button"
      aria-label={reading ? "Stop reading" : "Read aloud"}
      data-tooltip={reading ? "Stop reading this response" : "Hear this response read by your computer"}
      onClick={() => {
        if (reading) stopReading(key);
        else if (replyRef.current) readAloud(key, wordsToRead(replyRef.current));
      }}
    >
      <Icon size={16} />
    </button>
  );
}
