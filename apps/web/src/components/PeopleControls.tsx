import { LogOut, Search, ShieldOff } from "lucide-react";
import { useRef, useState } from "react";
import { opensUp } from "../lib/opensUp";
import type { User } from "../lib/types";
import { OverflowMenu } from "./AgentWorkspaceConsole";
import "./people-controls.css";

/* The parts of the Users list that are about finding a person and about how
 * they sign in. */

export function matchesPerson(user: User, search: string): boolean {
  const words = search.trim().toLowerCase();
  return !words || user.display_name.toLowerCase().includes(words) || user.email.toLowerCase().includes(words);
}

export function PeopleSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="compact-select-field people-search">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        value={value}
        aria-label="Search people by name or email"
        placeholder="Name or email"
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function NobodyMatches({ search, onClear }: { search: string; onClear: () => void }) {
  return (
    <div className="audit-empty-state">
      <Search size={20} aria-hidden="true" />
      <span>
        <strong>Nobody matches "{search.trim()}"</strong>
        <small>Check the spelling, or look for part of the name or email.</small>
      </span>
      <button className="secondary-button compact" type="button" onClick={onClear}>Clear search</button>
    </div>
  );
}

/** Whether two-step verification is set up. Someone who signs in through the
 * firm's own provider has it there, so its absence here means nothing. */
export function TwoStepStatus({ user }: { user: User }) {
  const words = twoStepWords(user);
  return words ? <small className="two-step-status">{words}</small> : null;
}

function twoStepWords({ two_step_verification: set, auth_method: method }: User): string | null {
  if (set) return "Two-step on";
  if (method !== "local" || set === undefined) return null;
  return set === null ? "Two-step status unavailable" : "Two-step not set up";
}

export type PersonActions = {
  /** Left out where this administrator may not do it. */
  onResetTwoStep?: () => void;
  onSignOut?: () => void;
};

function ResetTwoStepItem({ user, onClick }: { user: User; onClick: (event: React.MouseEvent<HTMLElement>) => void }) {
  const nothingToReset = user.two_step_verification === false;
  return (
    <button type="button" role="menuitem" disabled={nothingToReset} onClick={onClick}>
      <ShieldOff size={15} aria-hidden="true" />
      <span>
        Reset two-step verification
        {nothingToReset && <small>Not set up for this person</small>}
      </span>
    </button>
  );
}

/** Room the menu's two items need. */
const MENU_HEIGHT = 120;

export function PersonMenu({ user, onResetTwoStep, onSignOut }: PersonActions & { user: User }) {
  const [open, setOpen] = useState<string | null>(null);
  const [up, setUp] = useState(false);
  const place = useRef<HTMLSpanElement>(null);
  if (!onResetTwoStep && !onSignOut) return null;
  const toggle = (next: string | null) => {
    const button = place.current?.querySelector("button");
    setUp(button ? opensUp(button, MENU_HEIGHT) : false);
    setOpen(next);
  };
  // The item goes away with the menu. Its button stays, so that is where focus
  // comes back to when the question that follows is closed.
  const choose = (action: () => void) => (event: React.MouseEvent<HTMLElement>) => {
    event.currentTarget.closest(".ws-overflow")?.querySelector("button")?.focus();
    setOpen(null);
    action();
  };
  return (
    <span className="person-menu" ref={place}>
      <OverflowMenu id={user.id} label={`More for ${user.display_name}`} openMenu={open} setOpenMenu={toggle} up={up}>
        {onSignOut && (
          <button type="button" role="menuitem" onClick={choose(onSignOut)}>
            <LogOut size={15} aria-hidden="true" /> Sign out everywhere
          </button>
        )}
        {onResetTwoStep && <ResetTwoStepItem user={user} onClick={choose(onResetTwoStep)} />}
      </OverflowMenu>
    </span>
  );
}
