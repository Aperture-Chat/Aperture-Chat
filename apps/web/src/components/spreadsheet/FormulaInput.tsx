import clsx from "clsx";
import { type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject, forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  activeFunctionCall,
  formulaSegments,
  functionPrefixAt,
  signatureParts,
  suggestFunctions,
  toggleAbsoluteAt,
} from "../../lib/sheet/formulaEditing";
import { besideField } from "../../lib/sheet/geometry";

export type CommitDirection = "down" | "up" | "right" | "left" | "none" | "fill";

export type FormulaInputHandle = {
  focus: () => void;
  caret: () => number;
  /** Replaces text in [start, end) and puts the caret after it. */
  replaceRange: (start: number, end: number, text: string) => void;
  /** Puts the typing point at a position once the text on screen has caught up. */
  placeCaret: (position: number) => void;
  element: () => HTMLTextAreaElement | null;
};

type Props = {
  value: string;
  onChange: (value: string, caret: number) => void;
  onCommit: (direction: CommitDirection) => void;
  onCancel: () => void;
  onCaretChange?: (caret: number) => void;
  className?: string;
  ariaLabel: string;
  autoFocus?: boolean;
  /** Formula bar grows to show several lines; the cell editor grows sideways. */
  variant: "bar" | "cell";
  style?: CSSProperties;
  placeholder?: string;
  disabled?: boolean;
  /** Arrow keys commit and move (Excel's "Enter" mode for freshly typed cells). */
  arrowsCommit?: boolean;
};

/** Function names or argument hints beside the field. They are drawn over the
 * page, because the grid and the formula bar both cut off what they hold. */
function FieldHelp({ field, children }: { field: RefObject<HTMLElement | null>; children: ReactNode }) {
  const help = useRef<HTMLDivElement>(null);
  const place = useCallback(() => {
    if (!field.current || !help.current) return;
    const { style } = help.current;
    style.maxHeight = "";
    const spot = besideField(field.current.getBoundingClientRect(), { w: help.current.offsetWidth, h: help.current.offsetHeight }, { w: window.innerWidth, h: window.innerHeight });
    for (const side of ["left", "top", "maxHeight"] as const) style[side] = `${spot[side]}px`;
  }, [field]);
  // The field grows as its text does, so the place is read again every time.
  useLayoutEffect(() => {
    place();
    help.current?.querySelector("[aria-selected='true']")?.scrollIntoView?.({ block: "nearest" });
  });
  useEffect(() => {
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [place]);
  // A click here is not a click on the cell the field sits over.
  return createPortal(<div ref={help} className="sheet-formula-help" onPointerDown={(event) => event.stopPropagation()}>{children}</div>, document.body);
}

/** A text input that colours each formula reference the way Excel does and
 * offers function names and argument hints as you type. A transparent
 * textarea sits over a mirror that draws the coloured text. */
export const FormulaInput = forwardRef<FormulaInputHandle, Props>(function FormulaInput(props, ref) {
  const { value, onChange, onCommit, onCancel, onCaretChange, variant, arrowsCommit } = props;
  const textarea = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(value.length);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const segments = useMemo(() => formulaSegments(value), [value]);
  // The cell and the formula bar show the same text; only the one being typed in offers help.
  const [focused, setFocused] = useState(false);
  const prefix = focused ? functionPrefixAt(value, caret) : null;
  const suggestions = prefix && dismissed !== `${prefix.start}:${prefix.prefix}` ? suggestFunctions(prefix.prefix) : [];
  const call = suggestions.length || !focused ? null : activeFunctionCall(value, caret);

  const placeCaret = useCallback((position: number) => requestAnimationFrame(() => {
    const node = textarea.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(position, position);
    setCaret(position);
  }), []);

  useImperativeHandle(ref, () => ({
    focus: () => textarea.current?.focus({ preventScroll: true }),
    caret: () => textarea.current?.selectionStart ?? value.length,
    replaceRange: (start, end, text) => {
      const next = value.slice(0, start) + text + value.slice(end);
      const position = start + text.length;
      onChange(next, position);
      placeCaret(position);
    },
    placeCaret,
    element: () => textarea.current,
  }), [value, onChange, placeCaret]);

  useEffect(() => {
    if (props.autoFocus) {
      const node = textarea.current;
      // The grid brings the cell into view itself; the browser would push the cells out from under their letters.
      node?.focus({ preventScroll: true });
      node?.setSelectionRange(node.value.length, node.value.length);
    }
  }, [props.autoFocus]);

  useEffect(() => setSuggestIndex(0), [prefix?.prefix]);

  useLayoutEffect(() => {
    const node = textarea.current;
    if (!node) return;
    if (variant === "cell") {
      // As wide as its longest line; past the room it has, the text wraps.
      node.style.whiteSpace = "pre";
      node.style.width = "0px";
      node.style.width = `${Math.min(640, Math.max(node.scrollWidth + 4, 40))}px`;
      node.style.whiteSpace = "";
    }
    node.style.height = "0px";
    node.style.height = `${node.scrollHeight}px`;
    if (mirror.current) mirror.current.scrollTop = node.scrollTop;
  }, [value, variant]);

  const reportCaret = () => {
    const position = textarea.current?.selectionStart ?? value.length;
    setCaret(position);
    onCaretChange?.(position);
  };

  const accept = (name: string) => {
    if (!prefix) return;
    const after = value.slice(caret);
    const insert = after.startsWith("(") ? name : `${name}(`;
    const next = value.slice(0, prefix.start) + insert + after;
    const position = prefix.start + insert.length;
    onChange(next, position);
    placeCaret(position);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // The field answers its own keys. The grid around it would take Tab or Escape again, for the whole cell.
    event.stopPropagation();
    if (suggestions.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setSuggestIndex((index) => (index + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey && suggestions[suggestIndex].name !== prefix?.prefix.toUpperCase())) {
        event.preventDefault();
        accept(suggestions[suggestIndex].name);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(`${prefix!.start}:${prefix!.prefix}`);
        return;
      }
    }
    if (event.key === "Enter" && (event.altKey || (variant === "bar" && event.shiftKey && event.altKey))) {
      event.preventDefault();
      const node = event.currentTarget;
      const start = node.selectionStart;
      const next = `${value.slice(0, start)}\n${value.slice(node.selectionEnd)}`;
      onChange(next, start + 1);
      requestAnimationFrame(() => node.setSelectionRange(start + 1, start + 1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      onCommit(event.metaKey || event.ctrlKey ? "fill" : event.shiftKey ? "up" : "down");
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      onCommit(event.shiftKey ? "left" : "right");
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key === "F4") {
      event.preventDefault();
      const toggled = toggleAbsoluteAt(value, event.currentTarget.selectionStart);
      onChange(toggled.text, toggled.caret);
      const node = event.currentTarget;
      requestAnimationFrame(() => node.setSelectionRange(toggled.caret, toggled.caret));
      return;
    }
    if (arrowsCommit && !value.startsWith("=") && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key) && !event.shiftKey) {
      event.preventDefault();
      onCommit(event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : event.key === "ArrowLeft" ? "left" : "right");
    }
  };

  return (
    <div ref={field} className={clsx("sheet-formula-input", `is-${variant}`, props.className)} style={props.style}>
      <div ref={mirror} className="sheet-formula-mirror" aria-hidden="true">
        {segments.map((segment, index) => (
          <span key={index} style={segment.color ? { color: segment.color } : undefined}>{segment.text}</span>
        ))}
        {"​"}
      </div>
      <textarea
        ref={textarea}
        value={value}
        rows={1}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-label={props.ariaLabel}
        aria-autocomplete="list"
        aria-expanded={suggestions.length > 0}
        placeholder={props.placeholder}
        data-tooltip={variant === "bar" ? "Shows the value or formula in the selected cell. Edit it here and press Enter." : undefined}
        disabled={props.disabled}
        onChange={(event) => {
          onChange(event.target.value, event.target.selectionStart);
          setCaret(event.target.selectionStart);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
        onKeyUp={reportCaret}
        onClick={reportCaret}
        onSelect={reportCaret}
        onScroll={(event) => { if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop; }}
      />
      {suggestions.length > 0 && (
        <FieldHelp field={field}>
          <ul className="sheet-function-suggestions" role="listbox" aria-label="Functions">
            {suggestions.map((item, index) => (
              <li
                key={item.name}
                role="option"
                aria-selected={index === suggestIndex}
                className={clsx(index === suggestIndex && "is-active")}
                onPointerDown={(event) => { event.preventDefault(); accept(item.name); }}
              >
                <strong>{item.name}</strong>
                <span>{item.spec.description}</span>
              </li>
            ))}
          </ul>
        </FieldHelp>
      )}
      {call && (
        <FieldHelp field={field}>
          <div className="sheet-function-hint" role="note">
            <strong>{call.name}</strong>(
            {signatureParts(call.spec.signature).map((part, index, parts) => (
              <span key={index} className={clsx(index === Math.min(call.argIndex, parts.length - 1) && "is-current")}>
                {part}{index < parts.length - 1 ? ", " : ""}
              </span>
            ))}
            )
          </div>
        </FieldHelp>
      )}
    </div>
  );
});
