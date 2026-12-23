/** Escape inside a running preview. The preview is a sandboxed frame, so keys
 * pressed while it has the focus never reach the page around it. A script put
 * first in the frame's page passes Escape on, unless that page used it. */

const ESCAPE_PRESSED = "aperture-preview-escape";

const PASS_ESCAPE_ON =
  "<script>document.currentScript.remove();" +
  'addEventListener("keydown",function(event){' +
  'if(event.key==="Escape"&&!event.defaultPrevented&&!event.isComposing)' +
  `parent.postMessage("${ESCAPE_PRESSED}","*")});</script>`;

/** The page to run, with Escape passed on. The script goes ahead of the page's
 * own head: it is in place before anything there runs or restricts scripts. */
export function withPreviewEscape(page: string): string {
  return page.replace(/^(\s*<!doctype[^>]*>)?/i, (doctype) => `${doctype}${PASS_ESCAPE_ON}`);
}

/** Whether a message is Escape from the frame on screen. Any page can post
 * messages, so the sender is what counts. */
export function isPreviewEscape(event: MessageEvent, frame: Window | null): boolean {
  return frame !== null && event.source === frame && event.data === ESCAPE_PRESSED;
}
