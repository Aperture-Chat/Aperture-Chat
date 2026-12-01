/** How an attempt to start a provider's sign-in ended. */
export type ProviderSignInStart =
  | { outcome: "started" }
  /** The browser did not open the window, or it was closed before the address arrived. */
  | { outcome: "blocked" }
  | { outcome: "refused"; reason: string };

/**
 * Starts a provider's sign-in in a new window. Call it from the click itself:
 * the blank window has to open during the click or pop-up blockers stop it.
 * The address comes from the server, which signs the state the return handler
 * accepts, so the browser never builds a provider address of its own.
 */
export async function startProviderSignIn(requestSignedUrl: () => Promise<string>): Promise<ProviderSignInStart> {
  const signInWindow = openDetachedBlankWindow();
  try {
    const signedUrl = await requestSignedUrl();
    if (!signInWindow || signInWindow.closed) return { outcome: "blocked" };
    // The server refuses such an address too. Checking here as well means a
    // script or data address can never run from this site, whatever arrives.
    if (!isWebAddress(signedUrl)) throw new Error("The sign-in address is not a web address.");
    signInWindow.location.href = signedUrl;
    return { outcome: "started" };
  } catch (error) {
    signInWindow?.close();
    return { outcome: "refused", reason: error instanceof Error && error.message ? error.message : "Unknown error." };
  }
}

/** An absolute https or http address with a host. */
function isWebAddress(address: string): boolean {
  try {
    const parsed = new URL(address);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname !== "";
  } catch {
    return false;
  }
}

/** A blank window that cannot reach back into the page that opened it. */
function openDetachedBlankWindow(): Window | null {
  const opened = window.open("about:blank", "_blank");
  if (!opened) return null;
  try {
    opened.opener = null;
  } catch {
    /* Some browsers keep opener read-only; the provider page is still isolated by origin. */
  }
  return opened;
}
