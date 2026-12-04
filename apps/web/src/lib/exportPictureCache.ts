/** Reads a picture's bytes as a data URL, or null when it cannot be read. */
export type PictureDataReader = (src: string) => Promise<string | null>;

export type ExportPictureCache = {
  /** The picture as data: one read per address, shared by every caller. */
  read: PictureDataReader;
  /** How many reads are held (for checks). */
  size: () => number;
};

/**
 * The editor's memory of pictures it read by address, so a download made
 * while the editor already read a picture reuses that read. A picture held
 * in the draft as data needs no read and is never kept here (it would only
 * double the memory a large picture takes); a read that failed is dropped
 * so the next export tries again. Make one per signed-in person.
 */
export function createExportPictureCache(readPicture: PictureDataReader): ExportPictureCache {
  const reads = new Map<string, Promise<string | null>>();
  const read = (src: string) => {
    const address = src.trim();
    if (/^data:/i.test(address)) return readPicture(address).catch(() => null);
    const existing = reads.get(address);
    if (existing) return existing;
    const pending = readPicture(address)
      .catch(() => null)
      .then((result) => {
        if (!result) reads.delete(address);
        return result;
      });
    reads.set(address, pending);
    return pending;
  };
  return { read, size: () => reads.size };
}
