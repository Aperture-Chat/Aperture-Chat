import { Ellipsis, FolderPlus, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import "./chat-folders.css";
import { focusRowMenuItem, rowMenuAnchor, rowMenuPosition, type RowMenuAnchor } from "./rowMenu";

const WIDTH = 220;

/** Closes the open menu when the person presses or moves outside it, or on
 * Escape, which goes back to the button. Keeps it beside the button while
 * anything scrolls. */
function useOpenMenu(open: boolean, triggerRef: RefObject<HTMLElement | null>, menuRef: RefObject<HTMLElement | null>, place: (anchor: RowMenuAnchor | null) => void) {
  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => {
    if (!open) return;
    const onLeave = (event: Event) => {
      const inside = [menuRef, triggerRef].some((ref) => ref.current?.contains(event.target as Node));
      if (!inside) placeRef.current(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Captured first so an open mobile navigation drawer stays open.
      event.preventDefault();
      event.stopPropagation();
      placeRef.current(null);
      triggerRef.current?.focus();
    };
    const follow = () => placeRef.current(triggerRef.current && rowMenuAnchor(triggerRef.current));
    document.addEventListener("pointerdown", onLeave);
    document.addEventListener("focusin", onLeave);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    focusRowMenuItem(menuRef.current, 0);
    return () => {
      document.removeEventListener("pointerdown", onLeave);
      document.removeEventListener("focusin", onLeave);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open, menuRef, triggerRef]);
}

const moveWithArrows = (event: ReactKeyboardEvent<HTMLElement>) => {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : null;
  if (!step) return;
  event.preventDefault();
  focusRowMenuItem(event.currentTarget, step);
};

/** Everything a person can do with one folder of the sidebar. */
export function FolderMenu({ name, onNewChat, onSettings, onCreateSubfolder, onDelete }: {
  name: string;
  onNewChat: () => void;
  onSettings: () => void;
  /** Left out for a folder that is as deep as folders go. */
  onCreateSubfolder?: () => void;
  onDelete: () => void;
}) {
  const [anchor, setAnchor] = useState<RowMenuAnchor | null>(null);
  const [height, setHeight] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useOpenMenu(anchor !== null, triggerRef, menuRef, setAnchor);
  useLayoutEffect(() => {
    if (anchor) setHeight(menuRef.current?.offsetHeight ?? 0);
  }, [anchor]);

  const actions = [
    { label: "New chat in this folder", icon: Plus, run: onNewChat },
    { label: "Folder settings", icon: SlidersHorizontal, run: onSettings },
    ...(onCreateSubfolder ? [{ label: "Create subfolder", icon: FolderPlus, run: onCreateSubfolder }] : []),
    { label: "Delete folder", icon: Trash2, run: onDelete, danger: true },
  ];
  const choose = (run: () => void) => {
    setAnchor(null);
    // What opens next, such as a dialog, gives the keyboard back to this button.
    triggerRef.current?.focus({ preventScroll: true });
    run();
  };

  return (
    <>
      <button
        ref={triggerRef}
        className="pin-toggle chat-row-action chat-row-more folder-row-more"
        type="button"
        aria-label={`More actions for the folder ${name}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-tooltip="Start a chat in this folder, or change its settings"
        onClick={(event) => setAnchor(anchor ? null : rowMenuAnchor(event.currentTarget))}
      >
        <Ellipsis size={16} />
      </button>
      {anchor && createPortal(
        <div
          ref={menuRef}
          className="thread-folder-menu chat-row-menu folder-row-menu"
          style={{ ...rowMenuPosition(anchor, height, WIDTH), width: WIDTH }}
          role="menu"
          aria-label={`Actions for the folder ${name}`}
          onKeyDown={moveWithArrows}
        >
          {actions.map(({ label, icon: Icon, run, danger }) => (
            <button key={label} type="button" role="menuitem" className={danger ? "is-danger" : undefined} onClick={() => choose(run)}>
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
