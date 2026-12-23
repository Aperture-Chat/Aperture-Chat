/** Gives Drafts a chance to preserve unsaved edits before external navigation. */
export type DraftNavigationOptions = {
  /** Set when signing back in after the server rejected the session: avoid
   * flushing a live shared draft against the expired token. */
  sessionEnded?: boolean;
};
export type DraftNavigationGuard = (label: string, proceed: () => void, options?: DraftNavigationOptions) => void;
