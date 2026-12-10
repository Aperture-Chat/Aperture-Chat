import { useCallback, useEffect, useRef, useState } from "react";

import { ChatRequestError } from "./api/http";
import { createMatter, listMatters } from "./api/matters";
import { NO_TENANT_FOR_MATTERS } from "./tenantScope";
import { resolveMatterLabel, type Matter } from "./matters";

export type SavedMattersStatus = "loading" | "ready" | "failed";

export type SavedMatters = {
  /** This person's matters, most recent first. */
  matters: Matter[];
  status: SavedMattersStatus;
  /** The matter a typed label names, saving it the first time it is used. */
  resolve: (label: string) => Promise<Matter>;
  retry: () => void;
};

// One list per person and tenant for the whole session, so a number typed in
// the Library is already offered in Send options.
const savedLists = new Map<string, Matter[]>();

/** Forgets every cached list (tests, sign-out). */
export function clearSavedMatters() {
  savedLists.clear();
}

/** A list already saved this session, or none to load, is ready at once. */
function initialStatus(key: string, noTenant: boolean): SavedMattersStatus {
  return savedLists.has(key) || noTenant ? "ready" : "loading";
}

type SavedListScope = { userId: string; tenantSlug?: string; key: string; noTenant: boolean };

/** The matter a typed label names, saved the first time it is used and
 * remembered in this person's list. Refused, with nothing sent, when no
 * organization is in scope. */
async function resolveSavedMatter(scope: SavedListScope, label: string) {
  if (scope.noTenant) throw new ChatRequestError(NO_TENANT_FOR_MATTERS, 400);
  const result = await resolveMatterLabel(savedLists.get(scope.key) ?? [], label, (name) =>
    createMatter(scope.userId, name, { tenantSlug: scope.tenantSlug }),
  );
  savedLists.set(scope.key, result.matters);
  return result;
}

/**
 * `noTenant`: no organization is in scope (a platform owner on a service with
 * several). Matters belong to one, so none are listed or saved, and nothing is sent.
 */
export function useSavedMatters(userId: string, tenantSlug?: string, enabled = true, noTenant = false): SavedMatters {
  const key = `${userId}\u0000${tenantSlug ?? ""}`;
  const [matters, setMatters] = useState<Matter[]>(() => savedLists.get(key) ?? []);
  const [status, setStatus] = useState<SavedMattersStatus>(() => initialStatus(key, noTenant));
  const [attempt, setAttempt] = useState(0);
  const keyRef = useRef(key);
  keyRef.current = key;

  useEffect(() => {
    if (!enabled || noTenant) return;
    const controller = new AbortController();
    if (!savedLists.has(key)) setStatus("loading");
    listMatters(userId, { tenantSlug, signal: controller.signal })
      .then((loaded) => {
        savedLists.set(key, loaded);
        setMatters(loaded);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("failed");
      });
    return () => controller.abort();
  }, [attempt, enabled, key, noTenant, tenantSlug, userId]);

  const resolve = useCallback(
    async (label: string) => {
      const result = await resolveSavedMatter({ userId, tenantSlug, key, noTenant }, label);
      if (keyRef.current === key) {
        setMatters(result.matters);
        setStatus("ready");
      }
      return result.matter;
    },
    [key, noTenant, tenantSlug, userId],
  );

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { matters, status, resolve, retry };
}
