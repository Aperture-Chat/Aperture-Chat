/** A draft opened again shows every version the account kept, not only the
 * one on screen. The account lists them without their words, which are read
 * when a version is chosen. */

import type { DraftVersionItem } from "./api/draftCollab";

type Format = "document" | "deck" | "spreadsheet";

export type AccountVersionFields = {
  id: string;
  label: string;
  time: string;
  executedAt?: string;
  content: string;
  summary: string;
  format?: Format;
  /** Set while the version's words are only on the account. */
  onAccount?: { revision: number; contentSha: string };
};

/** The number of the version an opened draft shows: the account's own, or the
 * next one when this device holds work the account has not got yet. */
export function openedVersionNumber(item: { serverId?: string | null; serverRevision?: number | null; serverSavePending?: boolean }): number {
  if (!item.serverId || !item.serverRevision) return 1;
  return item.serverRevision + (item.serverSavePending ? 1 : 0);
}

const numberOf = (version: { id: string }) => Number(/^version-(\d+)$/.exec(version.id)?.[1] ?? 1);

/** The version list with the account's versions from before its first. */
export function withAccountVersions<V extends AccountVersionFields>(
  versions: V[],
  saved: readonly DraftVersionItem[],
  format: Format,
  timeOf: (createdAt: string) => string,
): V[] {
  const first = versions.length ? numberOf(versions[0]) : 1;
  const earlier = saved
    .filter((item) => item.revision < first)
    .sort((left, right) => left.revision - right.revision)
    .map(
      (item): AccountVersionFields => ({
        id: `version-${item.revision}`,
        label: `Version ${item.revision}`,
        time: timeOf(item.created_at),
        executedAt: item.created_at,
        content: "",
        summary: `Saved by ${item.author_name}`,
        ...(format === "document" ? {} : { format }),
        onAccount: { revision: item.revision, contentSha: item.content_sha256 },
      }),
    );
  return earlier.length ? [...(earlier as V[]), ...versions] : versions;
}
