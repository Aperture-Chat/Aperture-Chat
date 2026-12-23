import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";

/** Files dropped on the chat or pasted into its message, for the same path
 * the "Upload from computer" button uses. */

type Clip = Pick<DataTransfer, "files" | "getData">;

/** The files a paste brings, or none when it brings words. Word and Excel add
 * a picture of the words; a file copied in Finder adds only its own name. */
export function pastedFiles(clipboard: Clip): File[] {
  const files = Array.from(clipboard.files);
  const lines = clipboard.getData("text/plain").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const onlyNames = lines.every((line) => files.some((file) => line === file.name || line.endsWith(`/${file.name}`)));
  return onlyNames ? files : [];
}

function hasFiles(data: DataTransfer): boolean {
  return Array.from(data.types).includes("Files");
}

/** A folder arrives as something that looks like a file but cannot be read. */
function droppedFiles(data: DataTransfer): { files: File[]; hasFolder: boolean } {
  const items = Array.from(data.items ?? []).filter((item) => item.kind === "file");
  if (items.length === 0) return { files: Array.from(data.files), hasFolder: false };
  const isFolder = (item: DataTransferItem) => Boolean(item.webkitGetAsEntry?.()?.isDirectory);
  return {
    files: items.filter((item) => !isFolder(item)).flatMap((item) => item.getAsFile() ?? []),
    hasFolder: items.some(isFolder),
  };
}

/** Browsers repeat "over" several times a second while a file is held. Longer
 * silence means it has gone: a cancelled drag, or one whose element was
 * replaced under it, may never say that it left. */
const DRAG_SILENCE_MS = 1000;

/** Takes files dropped anywhere on an area, and says while one is held over it. */
export function useFileDrop(onDropped: (dropped: { files: File[]; hasFolder: boolean }) => void) {
  const [dragging, setDragging] = useState(false);
  // Moving over the page enters the next element before it leaves the last,
  // so the drag has left only when it leaves the element it entered last.
  const over = useRef<EventTarget | null>(null);
  const silence = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(silence.current), []);

  function heard() {
    window.clearTimeout(silence.current);
    silence.current = window.setTimeout(stop, DRAG_SILENCE_MS);
  }

  function stop() {
    window.clearTimeout(silence.current);
    over.current = null;
    setDragging(false);
  }

  return {
    dragging,
    dropHandlers: {
      onDragEnter(event: DragEvent) {
        if (!hasFiles(event.dataTransfer)) return;
        event.preventDefault();
        over.current = event.target;
        setDragging(true);
        heard();
      },
      onDragOver(event: DragEvent) {
        if (!hasFiles(event.dataTransfer)) return;
        event.preventDefault();
        over.current ??= event.target;
        setDragging(true);
        heard();
      },
      onDragLeave(event: DragEvent) {
        if (event.target === over.current) stop();
      },
      onDrop(event: DragEvent) {
        if (!hasFiles(event.dataTransfer)) return;
        // Without this the browser opens the file in place of the chat.
        event.preventDefault();
        stop();
        onDropped(droppedFiles(event.dataTransfer));
      },
    },
  };
}

/** Attaches what a paste brings when it brings files; words go in as words. */
export function attachPastedFiles(event: ClipboardEvent, attach: (files: File[]) => void) {
  const files = pastedFiles(event.clipboardData);
  if (files.length === 0) return;
  event.preventDefault();
  attach(files);
}
