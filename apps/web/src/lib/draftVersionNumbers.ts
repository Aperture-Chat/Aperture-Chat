/** Version numbers for a draft's version list.
 *
 * Two changes that finish in either order (a slide conversion and an AI
 * revision, a template read and a saved version) must never share a number,
 * so the next number is one past the highest in use, read from the list as
 * it stands now, never the count captured when a change started. */

const NUMBERED_ID = /^(?:server-)?version-(\d+)$/;
const NUMBERED_LABEL = /^Version (\d+)$/;

function versionNumber({ id, label }: { id: string; label: string }): number {
  const found = NUMBERED_ID.exec(id)?.[1] ?? NUMBERED_LABEL.exec(label)?.[1];
  return found ? Number(found) : 0;
}

/** One past the highest version number in the list (1 for an empty one). */
export function nextVersionNumber(versions: ReadonlyArray<{ id: string; label: string }>): number {
  return versions.reduce((highest, version) => Math.max(highest, versionNumber(version)), 0) + 1;
}
