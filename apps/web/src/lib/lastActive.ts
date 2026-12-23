/* When a person was last here, in words. The server stores a time at sign-in
 * and renews it as they come back; accounts from before that hold a word. */

/** What an account holds until its first sign-in. The server keeps the same
 * words in services/api/app/core/last_active.py (_NEVER_SIGNED_IN): a word
 * added there belongs here too. "invited now" is this app's own, shown between
 * making an account and hearing back from the server. */
const NEVER_SIGNED_IN = new Set(["", "never", "pending", "provisioned", "provisioned via scim", "invited now"]);

const HERE_NOW_MS = 5 * 60_000;

export function hasSignedIn(lastActive: string | undefined): boolean {
  return !NEVER_SIGNED_IN.has((lastActive ?? "").trim().toLowerCase());
}

export function describeLastActive(lastActive: string | undefined, now = new Date()): string {
  if (!hasSignedIn(lastActive)) return "Not signed in yet";
  const time = new Date(lastActive!);
  // "2h ago" and "Now" were true once, but nobody knows when that was.
  if (Number.isNaN(time.getTime())) return "Not recorded";
  // A time slightly ahead of this computer's clock is still "now".
  if (now.getTime() - time.getTime() < HERE_NOW_MS) return "Active now";
  const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(time);
  if (sameDay(time, now)) return `Today, ${clock}`;
  if (sameDay(time, dayBefore(now))) return `Yesterday, ${clock}`;
  if (time.getFullYear() !== now.getFullYear()) return dayName(time, { year: "numeric" });
  return `${dayName(time)}, ${clock}`;
}

function dayBefore(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
}

function sameDay(left: Date, right: Date): boolean {
  return left.toDateString() === right.toDateString();
}

function dayName(date: Date, extra: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...extra }).format(date);
}
