import { Suspense, type ReactNode } from "react";
import type { ViewKey } from "./appRoute";
import { LazyChunkBoundary, lazyWithReload } from "./lazyChunk";

/* Pages most sessions never open load on first visit (or when the rail link
 * is pointed at), so the chat a person signs in to arrives sooner. */
export const PlatformConsole = lazyWithReload("platform-console", () =>
  import("../components/PlatformConsole").then((module) => ({ default: module.PlatformConsole })),
);
export const AdminConsole = lazyWithReload("admin-console", () =>
  import("../components/AdminConsole").then((module) => ({ default: module.AdminConsole })),
);
export const AgentWorkspaceConsole = lazyWithReload("agent-workspace", () =>
  import("../components/AgentWorkspaceConsole").then((module) => ({ default: module.AgentWorkspaceConsole })),
);
export const AutomationsConsole = lazyWithReload("automations", () =>
  import("../components/AutomationsConsole").then((module) => ({ default: module.AutomationsConsole })),
);
export const LibraryConsole = lazyWithReload("library", () =>
  import("../components/LibraryConsole").then((module) => ({ default: module.LibraryConsole })),
);
export const ReviewConsole = lazyWithReload("review", () =>
  import("../components/ReviewConsole").then((module) => ({ default: module.ReviewConsole })),
);
export const KeptDraftWorkspace = lazyWithReload("drafts", () =>
  import("../components/KeptDraftWorkspace").then((module) => ({ default: module.KeptDraftWorkspace })),
);

const VIEW_CHUNKS: Partial<Record<ViewKey, { preload: () => Promise<unknown> }>> = {
  platform: PlatformConsole,
  admin: AdminConsole,
  review: ReviewConsole,
  agents: AgentWorkspaceConsole,
  library: LibraryConsole,
  drafts: KeptDraftWorkspace,
};

/** Starts loading the page a rail link leads to before it is clicked. A
 * failed early load is retried when the page is opened. */
export function preloadViewChunk(view: ViewKey) {
  VIEW_CHUNKS[view]?.preload().catch(() => undefined);
}

/** Loads every page that arrives on first visit. Tests use it so those pages
 * render synchronously, as they did before the split. */
export function preloadAllViewChunks() {
  return Promise.all([...Object.values(VIEW_CHUNKS), AutomationsConsole].map((chunk) => chunk!.preload()));
}

/** A page that loads on first visit: says so to a screen reader while it
 * arrives, and keeps the rest of the app usable if it cannot load. */
export function ViewChunk({ label, children }: { label: string; children: ReactNode }) {
  return (
    <LazyChunkBoundary label={label}>
      <Suspense fallback={<div className="sr-status" role="status">Loading {label.toLowerCase()}…</div>}>
        {children}
      </Suspense>
    </LazyChunkBoundary>
  );
}
