import { vi } from "vitest";

/** One site's localStorage limit in Chromium: a write is refused once all
 * keys and values together pass 5,242,880 characters (measured in a real
 * browser by tmp/export-fixes/opus-store/quota.py: 5,242,308 characters of
 * value fit under a one-letter key). */
export const BROWSER_QUOTA_CHARS = 5_242_880;

/** Makes the test's localStorage refuse a write the way a full browser does,
 * with a QuotaExceededError. Restored by `vi.restoreAllMocks()`. `writes()`
 * counts every write tried, stored or refused. */
export function limitBrowserStorage(quota = BROWSER_QUOTA_CHARS) {
  const storage = window.localStorage;
  const write = storage.setItem.bind(storage);
  const refused: string[] = [];
  let tried = 0;
  vi.spyOn(storage, "setItem").mockImplementation((key: string, value: string) => {
    tried += 1;
    let used = key.length + String(value).length;
    for (let index = 0; index < storage.length; index += 1) {
      const other = storage.key(index)!;
      if (other !== key) used += other.length + (storage.getItem(other) ?? "").length;
    }
    if (used > quota) {
      refused.push(key);
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    }
    write(key, value);
  });
  return { refused, writes: () => tried };
}
