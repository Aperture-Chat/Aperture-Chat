import { vi } from "vitest";
import { sampleData } from "../../data/sampleData";

/** QA-only stand-in for the account behind App-level Drafts tests. */

export function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

export function serverDraft(id: string, title: string, content: string, kind: string) {
  const now = "2026-12-01T12:00:00Z";
  return {
    document: { id, tenant_id: "tenant-example", owner_user_id: "user-admin", matter_id: null, title, kind, current_revision: 1, created_at: now, updated_at: now },
    revision: { draft_id: id, tenant_id: "tenant-example", owner_user_id: "user-admin", revision: 1, title, content, content_sha256: "0".repeat(64), sanitizer_version: "sanitized-html-v1", created_at: now },
  };
}

const SHARING = { owner: { id: "user-admin", display_name: "Alex Morgan", email: "alex@example.test" }, role: "owner", can_manage: true, matter_bound: false, groups: [], people: [] };

/** The account: makes each draft it is asked to (`draft-<n>`), and records
 * every request and every draft it made. */
export function installDraftAccount() {
  const creates: string[] = [];
  const kinds: string[] = [];
  const contents: string[] = [];
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    asked.push(`${method} ${url}`);
    if (url.includes("/api/bootstrap")) return json(sampleData);
    if (url.includes("/api/server-time")) return json({ unix: Math.floor(Date.now() / 1000) });
    const sharing = url.match(/\/api\/drafts\/([^/?]+)\/sharing$/);
    if (sharing) return json({ draft_id: sharing[1], ...SHARING });
    if (/\/api\/drafts$/.test(url) && method === "GET") return json([]);
    if (/\/api\/drafts$/.test(url) && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { title?: string; content?: string; kind?: string };
      creates.push(body.title ?? "");
      kinds.push(body.kind ?? "document");
      contents.push(body.content ?? "");
      return json(serverDraft(`draft-${creates.length}`, body.title ?? "Untitled", body.content ?? "", body.kind ?? "document"), 201);
    }
    return new Response("Unavailable", { status: 503 });
  }));
  return { creates, kinds, contents, asked };
}
