import { apiBase, authHeaders } from "./api";

export type ServerTime = { iso: string; unix: number; timezone: string };
export type PlatformTimestamp = ServerTime & { label: string; source: "server" | "local-fallback" };

/**
 * Authoritative platform time from the API. Prefer this over the device clock
 * for anything the platform records or schedules, so run-time metadata is
 * consistent regardless of a user's local clock.
 */
export async function fetchServerTime(userId: string, signal?: AbortSignal): Promise<ServerTime> {
  const response = await fetch(`${apiBase}/api/time`, { headers: authHeaders(userId), signal });
  if (!response.ok) throw new Error(`Could not read platform time (HTTP ${response.status}).`);
  return (await response.json()) as ServerTime;
}

/** How long one reading of the platform clock is trusted before it is
 * refreshed in the background. */
const CLOCK_REFRESH_MS = 15 * 60_000;

/** The platform clock as this device last read it: how far the platform runs
 * ahead of (or behind) the device clock, and when that was measured. */
type ClockReading = { offsetMs: number; timezone: string; readAt: number };

let reading: ClockReading | null = null;
let refreshing = false;

/** Forgets the platform clock reading, so the next timestamp asks the API. */
export function forgetServerClock() {
  reading = null;
  refreshing = false;
}

async function readServerClock(userId: string, signal?: AbortSignal): Promise<ServerTime> {
  const server = await fetchServerTime(userId, signal);
  const parsed = Date.parse(server.iso);
  const serverMs = Number.isFinite(parsed) ? parsed : server.unix * 1000;
  const now = Date.now();
  reading = { offsetMs: serverMs - now, timezone: server.timezone, readAt: now };
  return server;
}

function refreshInBackground(userId: string) {
  if (refreshing) return;
  refreshing = true;
  readServerClock(userId)
    .catch(() => undefined)
    .finally(() => {
      refreshing = false;
    });
}

/** The platform's time now from a reading, written the way the API writes it
 * (ISO 8601 in UTC with microseconds and a +00:00 offset). */
function timestampFrom(clock: ClockReading): PlatformTimestamp {
  const serverMs = Date.now() + clock.offsetMs;
  const iso = new Date(serverMs).toISOString().replace("Z", "000+00:00");
  return { iso, unix: Math.floor(serverMs / 1000), timezone: clock.timezone, label: formatTimeLabel(iso), source: "server" };
}

/**
 * The platform's time. The first call reads the API; later calls add the
 * measured offset to the device clock, so a send never waits on the network
 * for it, and a reading older than 15 minutes is refreshed in the background.
 */
export async function platformTimestamp(userId: string, signal?: AbortSignal): Promise<PlatformTimestamp> {
  if (reading) {
    if (Date.now() - reading.readAt > CLOCK_REFRESH_MS) refreshInBackground(userId);
    return timestampFrom(reading);
  }
  try {
    const server = await readServerClock(userId, signal);
    return { ...server, label: formatTimeLabel(server.iso), source: "server" };
  } catch {
    const fallback = new Date();
    const unix = Math.floor(fallback.getTime() / 1000);
    return {
      iso: fallback.toISOString(),
      unix,
      timezone: "local-fallback",
      label: formatTimeLabel(fallback.toISOString()),
      source: "local-fallback",
    };
  }
}

export function formatTimeLabel(iso: string | null | undefined): string {
  if (!iso) return "Just now";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Just now";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * Render an ISO timestamp in the viewer's locale and timezone. Returns "—" for
 * empty input so callers can pass optional timestamps directly.
 */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
