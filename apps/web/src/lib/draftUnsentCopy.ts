/* Which words an account draft opens with when this browser still holds some
 * the account never received: the session ended while someone was writing, or
 * they left with "Save copy". */

import { timeOf, type DraftSyncFields } from "./draftServerSync";

/** Where a copy kept on the way out of an account draft was typed. */
export type TypedInto = { serverId: string; serverRevision: number; title: string };

type Copy = DraftSyncFields & {
  title: string;
  content: string;
  updatedAt: string;
  status?: string;
  typedInto?: TypedInto;
};

type AccountDraft = { id: string; current_revision: number };

/** The account draft and version a copy's unsent words were typed into. */
function originOf(copy: Copy): Omit<TypedInto, "title"> | null {
  if (copy.archived || copy.status === "running" || !copy.content) return null;
  if (copy.serverSavePending && copy.serverId && typeof copy.serverRevision === "number") {
    return { serverId: copy.serverId, serverRevision: copy.serverRevision };
  }
  return copy.typedInto ?? null;
}

/** The newest words typed into the very version of `draft` the account still
 * has: saving them replaces nobody else's work. */
export function unsentCopyOf<T extends Copy>(copies: T[], draft: AccountDraft): T | null {
  const typedIntoThis = copies.filter((copy) => {
    const origin = originOf(copy);
    return origin?.serverId === draft.id && origin.serverRevision === draft.current_revision;
  });
  return typedIntoThis.reduce<T | null>(
    (newest, copy) => (newest && timeOf(newest.updatedAt) >= timeOf(copy.updatedAt) ? newest : copy),
    null,
  );
}

/** A copy kept while leaving a draft, as that draft's own copy again: under
 * its own name, and not yet saved. */
export function asItsDraftsCopy<T extends Copy>(copy: T): T {
  return { ...copy, ...copy.typedInto, serverSavePending: true, typedInto: undefined };
}
