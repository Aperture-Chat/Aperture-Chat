# Aperture Chat Architecture

## Runtime shape

Aperture Chat consists of a React/TypeScript web application and a FastAPI API.
The source and release Compose stacks run API/web and optionally Caddy for
HTTPS. The image-based release stack also includes an updater sidecar.

Scheduled automations and audit-outbox delivery run inside the API process.
There is no separate worker service. Some stores, rate limits, and scheduling
coordination remain process-local: do not add API replicas merely because a
relational database is available.

## Frontend

- Signed-session bootstrap, first-owner setup, local/OIDC sign-in, optional WorkOS AuthKit sign-in ([WORKOS_SSO.md](WORKOS_SSO.md)), access requests, and account security.
- Chat, model selection, attachments, connected sources, work traces, history, and session details.
- Drafts with document/deck switching, grouped formatting controls, templates, version comparison, history previews, archive/delete, and export.
- Agents (with Automations) and Library (Knowledge and Tools) workspaces with role-aware access.
- Tenant administration for users, groups, SSO, model restrictions, policies, connectors, knowledge, tools, and analytics.
- Platform-owner controls for providers, credentials, organizations, model availability, the connector ceiling, audit, branding, and release updates.
- Role-specific training and downloadable guides; access/sign-in guidance is available before authentication.

### Routes and deep links

The web application is a single-page app served with a history fallback, so
every path below resolves to `index.html` (nginx `try_files`, Vite dev server,
and Caddy `reverse_proxy` need no per-route configuration). Only `/api`, `/v1`,
`/scim/v2`, and `/health` are reserved for the API and edge.

| Path | Screen | Gate |
| --- | --- | --- |
| `/`, `/chat` | Chat (open conversation) | any signed-in role |
| `/chat/<threadId>` | A specific chat thread | must be in the actor's own thread list |
| `/drafts`, `/drafts/<draftId>` | Drafts workspace, optionally loading one server draft | owner-scoped by the API |
| `/agents`, `/automations` | Agents / Automations | any |
| `/library/knowledge`, `/library/tools` | Knowledge / Tools | any |
| `/admin/<section>` | Admin console tab (`users`, `groups`, `model-access`, `tools`, `sso`, `analytics`, `policies`, `audit`, `alerts`) | platform owner or tenant admin |
| `/platform/<section>` | Platform console tab (`setup`, `org-settings`, `models`, `providers`, `analytics`, `audit`, `alerts`) | platform owner |

The URL is a selector, never an authorization: a route outside the account's
role is replaced with the role's landing screen and an honest notice, thread
and draft ids are resolved through the actor's own scoped API calls, unknown
paths fall back to chat, and a deep link opened while signed out is restored
after sign-in only as a parsed route (never a raw redirect string). SSO
fragments and the development `?persona=` selector are consumed before routing
and are never written back into history.

### Code preview in chat

A code block in a reply can be opened in the artifact canvas. What the canvas
does with it depends on the kind of code:

| Code | Preview |
| --- | --- |
| HTML (an `html`, `htm`, or `xhtml` block, or code that starts as an HTML document) | Drawn as a web page |
| SVG (an `svg` block, or code that starts with an `<svg` tag) | Drawn |
| CSS (a `css` block) | Applied to a sample page |
| Python (`python`, `py`, `python3`, `py3`) | Run, and what it prints is shown |
| Anything else | No Preview button. The numbered source still opens from the canvas pull tab |

A web page, an SVG, or CSS previews while its reply is still being written.
Python waits until the reply that holds it has finished, because half a program
cannot run. One rule decides all of this, `codePreviewKind` in
`apps/web/src/lib/codeArtifacts.ts`. The Preview button on a code block and
the canvas both ask it, so the two cannot disagree.

#### Running Python

The code was written by a model, so it is treated as hostile. It runs only in
the reader's own browser. Nothing is sent to the API to run it, and no API
route, database table, or server behaviour is involved. Three layers keep the
code away from the workspace, and each one is required:

1. **The frame has no origin.** The canvas frame is `sandbox="allow-scripts"`
   and nothing else. It cannot read the workspace's cookies, local or session
   storage, IndexedDB, or page, and it cannot navigate the tab, open a window,
   or submit a form. `allow-same-origin` must never be added: it would hand
   model-written code the reader's session.
2. **The frame carries its own content policy.** The frame document
   (`pythonPreview.ts`) sets a Content-Security-Policy that denies everything
   by default. Script may come from the document itself, from a `blob:` (the
   worker), and from the interpreter's folder. Connections may go to the
   interpreter's folder and nowhere else, so the code cannot reach the Aperture
   API, the internet, or a host on the reader's network, whether through
   Python's own networking or through JavaScript called from Python. The
   policy needs `'unsafe-inline'`, `'unsafe-eval'`, and `'wasm-unsafe-eval'`
   for WebAssembly Python. They are acceptable only because the frame has no
   origin and can connect nowhere. They must never be copied into a policy for
   the application's own page.
3. **The code runs in a worker, and the frame holds every limit.** The
   interpreter runs in a Web Worker that the frame starts and owns
   (`pythonPreviewWorker.ts`). The code never runs in the frame itself, so a
   busy program cannot block the page, and the only thing it can do to the
   frame is send it messages, which the frame treats as data
   (`pythonPreviewFrame.ts`). Output is added to the page as text and is never
   parsed as markup. The worker's own constructors are removed before the code
   runs, so the code gets one thread.

The frame keeps these limits itself, with its own clock and its own count.
Every way a run ends terminates the worker, and an ending is final.

| Limit | Value | What the reader sees |
| --- | --- | --- |
| Start | 60 seconds to load the interpreter | Python could not start, with the reason |
| Run | 20 seconds | Stopped: the code was still running |
| Output | 200,000 characters, prints and error text together | Stopped: the code printed too much. Exactly the first 200,000 characters stay |
| Messages | Every message from the worker uses at least one character of the output allowance, even an empty one | Stopped: the code printed too much |
| Reading | One second of the frame's own time spent reading the worker's messages | Stopped: the code was sending output faster than it could be shown |

The last two rows exist because a program can talk to the frame without
printing. A flood of messages, or messages built to be slow to unpack, would
otherwise keep the frame's thread busy and hold up its timers, and in browsers
that run the frame on the page's own thread the page would stall with it. So
the frame also checks the clock itself on every message, and does not rely on
a timer alone to keep the run limit.

The interpreter also stops a program that prints too much, so an ordinary
overrun ends promptly and cleanly. That is a courtesy and not a boundary: the
code shares the worker with the interpreter and can remove anything in it,
which is why the frame counts for itself. For the same reason a program can
misreport how it ended, exactly as it could print the word "passed".

Two things are not bounded. Memory is not capped: a program can allocate until
the tab struggles, for at most the 20 seconds it is allowed to run. And a
single very large message still costs the frame whatever the browser takes to
unpack it: about half a second in Chromium for a message that carries twenty
million numbers. The reading budget can only count that time after it has
been spent.

The sandbox has been exercised in Chromium and WebKit. It has not been
exercised in Firefox.

Reload in the canvas discards the frame and starts a fresh interpreter. Edits
made in the canvas are what runs.

#### The interpreter

The interpreter is [Pyodide](https://pyodide.org), which is CPython compiled
to WebAssembly, licensed MPL-2.0 (source at
<https://github.com/pyodide/pyodide>). It is the `pyodide` npm package, pinned
to an exact version in `apps/web/package.json`. The build copies five files
from the installed package, unmodified, into `assets/pyodide-<version>/`
(`apps/web/pythonInterpreterAssets.ts`), and the browser loads them from
Aperture's own web server. No CDN is used, and the first Python preview
downloads about 6 MB once per interpreter version. The version in the folder
name is what makes caching the files for a year safe. The pin is exact because
the way the interpreter starts inside a worker depends on the Pyodide version
and has to be rechecked in real browsers before the version changes.

Only the Python standard library that ships with the interpreter is available.
Nothing can be installed, the code cannot open the reader's files, and it
cannot use the network. The output says so in plain words when the code
imports a module that is not there, and when it calls `input()`, since nobody
can type into the preview. A file that does not exist and a network call that
is refused show Python's own error.

#### What the web server must send

`apps/web/nginx.conf` has one rule for exactly those five files. A frame with
no origin is cross-origin to every site, including the one that created it, so
the browser lets it read the files only if they are served with
`Access-Control-Allow-Origin: *`. A browser also refuses a module that is not
served as JavaScript, and Pyodide starts its WebAssembly only when the file is
served as `application/wasm`, so the rule states the content types itself. The
files are public build output. The header exposes nothing else and must not be
widened to other paths. Any other server that hands out the built site needs
the same header and types for those files, and must serve them without a
redirect and without requiring a sign-in cookie, because the frame sends none.
The Vite dev and preview servers do the same from the installed package.

Aperture sends no Content-Security-Policy for the application's own page
today. If one is ever added, the preview frame inherits it and is bound by
both policies, so the application's policy would have to allow what the frame
needs. That change needs its own security review.

The HTML, SVG, and CSS previews use the same no-origin frame but carry no
content policy, so a previewed web page can still make network requests. Only
the Python preview is locked down as described here.

## API and access boundaries

Application routes handle identity, administration, chat, drafting, knowledge,
connectors, agents, and automation runs. SCIM provisioning requires its configured
bearer token. `/v1/chat/completions` and `/v1/responses` expose gateway-compatible
runtime routes; they still enforce application authentication and model policy.

Tenant-owned resources are scoped before repository access. Platform-owner
operations that select a tenant must provide the required tenant context.
Private drafts remain scoped to their owner and tenant; updates use an expected
revision to reject conflicting writes rather than silently overwriting them.
A draft is either a sanitized HTML document or a slide deck stored as canonical
deck JSON (`draft_documents.kind`); the kind is fixed at creation and the
server canonicalizer (`app/models/deck_document.py`) is the authority for what
deck content may be persisted.
Tenant-admin prompt activity does not include platform-owner prompts merely
because the administrator has access to analytics.

Model access combines provider readiness, platform/tenant availability,
group or user grants, and explicit denials. Administrative catalog visibility
is separate from permission to execute a model.

For a regular user to run an agent, the profile must be shared with them and
at least one of their groups must allow **Can use agents**. Chat, the model
catalog, search, and automation steps use that same decision. Removing the
grant leaves ordinary models available. A user can still pause a saved job
after losing access to one of its steps.

### Automation schedules

The editor preview and scheduler use the same occurrence calculation. A
recurring job resumes after the later of its last edit and its last scheduled
run. The scheduler checks the current record again if another save wins a
write race. A completed one-time job needs a different instant before it can
run on schedule again. Editing its name preserves the stored time and offset.

### Search

Global search (`GET /api/search`, the Ctrl/⌘ K palette) narrows candidates
through a relational index inside the application database
(`search_index_entries`, per-tenant state in `search_index_state`). Chat
threads and drafts write their index row in the same transaction as the
record; agent profiles, automations, and matters are re-derived on every
scheduler tick, and a per-tenant backfill runs in the API process until the
tenant is marked ready. The index is never an authority: every candidate is
loaded again through the actor's own owner-scoped repository call and passed
through the same policy checks as the scan path, and the response reports
`index_state` (`ready`, `backfilling`, or `disabled` via
`APERTURE_SEARCH_INDEX_ENABLED=false`, which restores per-request scans).
Text matching currently uses a portable LIKE mode over pre-lowercased text on
both SQLite and Postgres; FTS5/tsvector acceleration is a follow-up. Platform
owners can inspect and rebuild the index under Org Settings. The palette also
offers role-gated commands (type `>`) and recently opened items kept in
`sessionStorage`.

## Providers and external services

The gateway supports OpenAI-compatible endpoints, OpenRouter, Azure OpenAI,
and Anthropic paths. Individual operations depend on provider/model capability;
configuration alone does not establish support for every chat, image, search,
or transcription operation.

Cloud-source clients include Box, Google Drive, Microsoft Graph sources
(OneDrive/SharePoint), and iManage. Authentication and source access depend on
the configured connector and upstream permissions. Hiding a source removes it
from attachment menus while allowing knowledge sync. Disabling the connector
pauses live refreshes and retains the cached index. Uploaded knowledge supports
text extraction, optional local OCR, and a local dense-vector index; media
transcription can call the configured model provider. Extraction also returns
each file's own properties (`app/core/document_metadata.py`); connectors add the
metadata their systems hold (Box template instances and Shield classifications,
SharePoint columns, Google Drive properties, iManage profile fields). Properties
are stored on the document, made searchable as one "Document properties"
passage, and attached to every passage as `source_details` for the prompt.
Handwriting, stamps, and pictures are read by the best image-capable model the
tenant can use (`app/core/vision_ocr.py`, metered as `knowledge-ocr`), with
Tesseract as the fallback; a knowledge base can turn this off (`vision_ocr`).
Ethical walls (`app/core/knowledge_walls.py`) come from metadata fields that
name groups, or from an administrator's per-document override; every passage
carries `wall_group_ids`, and `policy.knowledge_chunk_visible_to_user` enforces
them for every role. A wall naming no known group admits nobody.

Uploads and connector downloads keep their original bytes beside runtime state
in `knowledge_originals/`, keyed by the SHA-256 of tenant, knowledge base, and
document id (`app/core/knowledge_originals.py`). A document removed by a delete,
a sync that no longer lists it, a knowledge base purge, or a tenant purge takes
its bytes with it; the two purges are stages of the resumable cleanup job. The
document viewer reads from this store through four routes under
`/api/knowledge` (`…/view`, `…/view/file`, `…/original`, and
`chunks/{id}/location`). All four share one gate: `knowledge_access`, the
readable-base check, the document, then the wall for every role. A base the actor
cannot read answers like a missing base and a walled document like a missing
document, both 404. Views and wall refusals are audited with ids only.

PDFs and images are shown as stored. Office, RTF, and OpenDocument files become
a PDF through headless LibreOffice on first view, cached beside the original
(`app/core/document_rendition.py`); TIFF scans go through a small worker in the
same sandbox (`app/core/scan_worker.py`). Conversion is treated as hostile input,
and parsers are what fail, so the layer that has to hold is not a parser:

- The operating system. LibreOffice runs as the image's `aperture-render` account
  (uid 10001, no other groups) in scratch space outside the data volume. That
  account cannot read the originals, the databases, or the API's environment. If
  the API cannot drop to it, or the data directories can be entered by anyone
  else, conversion is refused and documents open as text, except when
  `APERTURE_ENV=local`. Startup only logs a failed `chmod`, so this is checked at
  each conversion.
- What goes in. The format is sniffed from the bytes and pins the import filter.
  LibreOffice gets a package rebuilt from an allowlist: parts a rendition needs,
  internal relationships of known kinds pointing at those parts, and pictures whose
  headers really are pictures. Only an image relationship can reach a part not
  named as XML, and a repeated part name is refused. A document that nests another
  document, or an OpenDocument file naming an outside resource, is refused by its
  structure. RTF loses its field instructions.
- The profile. Each run gets a fresh one with macros, active content, and link
  updates off, every link from the document blocked, a proxy that goes nowhere, and
  the SVG, EPS, and HTML importers removed. Active content goes on for one case: a
  document with charts, which are embedded objects, and no OLE or DDE. A document
  with both opens with a blank chart.
- The process. Its own group, a minimal environment, resource limits, one at a
  time, a hard deadline, and a sweep of the account's processes afterwards.

There is no network wall: a process that fully escapes LibreOffice keeps the
container's network. A converter sidecar with no network would close that.

Any failure falls back to the indexed text, which is also how documents indexed
before originals were kept still open at their cited passage. A rendition's page
comes from matching the chunk's text against each page's text
(`app/core/document_view.py`), and `exact` is false when that is a guess.
`scripts/prove-rendition-image.sh` runs the crafted-document proof and the OS wall
tests inside the built image, on the LibreOffice production runs, with a real API
startup on a mounted volume. Any skip, xfail, or xpass fails it. The two builds
differ: 25.2.3 imports no HTML chunk and does not follow a PPTX OLE link, so the
proof holds a fixed list of what fires on each.

Web sources are parsed with a structured HTML reader (`app/core/html_extract.py`:
main content, headings, tables, links, a GET search form). With a crawl depth,
`app/core/site_crawl.py` reads same-site pages breadth-first through the same
SSRF guard, honoring robots.txt and seeding from sitemap.xml, and stores one
document per site whose passages cite each page's URL. Up to 300 unread links
are saved with the source. At question time `app/core/live_site_lookup.py`
ranks those links (and the site's own search form) against the question, reads
at most three pages within about six seconds, and adds their best passages to
the turn as cited "Live page" excerpts; nothing it reads is stored. It is
skipped when indexed passages already cover the question, honors the tenant's
web switch, and inherits the site document's sharing and wall. Knowledge web pages and
API sources are fetched through the same outbound guards (API redirects are
refused so credentials never follow them) and re-fetched on Sync. New content
is keyword-searchable as soon as it is stored; a background worker then adds
semantic vectors (`APERTURE_KNOWLEDGE_DENSE_BACKGROUND`).

Support tickets can be shared, after redaction and owner approval, with the
community intake hub (`APERTURE_SUPPORT_HUB_URL`), which files GitHub issues
on the project repository; see [Support tickets](SUPPORT_TICKETS.md).

Model requests, cloud-source access, and enabled web search can send data to
external services. Outbound guards block metadata/link-local destinations and
restrict private-network access; required internal hosts must be explicitly
allowed by operator configuration.

## Identity and secrets

Deployed environments require a unique, high-entropy signing secret and signed
sessions. Compose forces production security settings even in its local profile.
Development header authentication is limited to the environments allowed in
`app/core/config.py` and is disabled in deployed stacks.

Provider and connector credentials use encrypted secret references. Ordinary
responses expose masked previews; provider credential reveal and management
require platform-owner authorization, and workspace admins can replace their
own connectors' credentials without reading them back. Preserve the signing secret during
upgrades because it also participates in protecting stored credentials.

## Persistence

SQLAlchemy repositories and Alembic migrations manage relational application
state, including identity/configuration, sessions, chat, private drafts and
revisions, audit, and usage records. SQLite is the default application database.
Remaining runtime state and dedicated stores still exist alongside it.

| Configuration | Purpose |
| --- | --- |
| `APERTURE_APPLICATION_DB_PATH` | Default application SQLite path. |
| `APERTURE_DATABASE_URL` | Explicit alternative application database connection; PostgreSQL requires a reviewed migration. |
| `APERTURE_RUNTIME_STATE_PATH` | Remaining JSON runtime state and legacy import boundary. |
| `APERTURE_VECTOR_DB_PATH` | Dedicated local knowledge vector index. |
| `APERTURE_REVIEW_DB_PATH` | Dedicated Review Grid SQLite store; it does not move with the application database URL. |

The Compose data volume preserves local application files across API recreation.
Back up all configured databases, remaining state, uploaded/generated artifacts,
and private configuration together. A single copy of `runtime_state.json` is
not a complete backup. Use a consistent database backup method; do not copy a
live SQLite main file without its transaction state and assume it is complete.

The optional PostgreSQL profile starts a database service. It does not migrate
SQLite data or change API storage automatically. Review the explicit import and
transfer utilities under `services/api/app/db` before setting the connection
URL. Dedicated local stores and process-local scheduling still constrain scale.

## Releases and updates

Promotion follows `dev` to `test` to `main`, using merge commits. Each release
branch builds API/web images for amd64 and arm64, verifies the pair, and publishes
commit-addressed, branch, and version-qualified branch tags. Record digests for
reproducible deployment; rerunning a build can change a commit-addressed tag.

Main promotion requires inspectable test images. Stable publication verifies
the release tree against its inspected test parent and promotes those manifests
to the version and latest aliases without rebuilding.

The release updater is the only application service mounted to the Docker
socket. It has host-level control, so operators should review that access.
It updates API/web together, verifies health and version, and attempts recovery
when either fails. Recovery of images does not undo database migrations.
Source deployments retain their manual build/deploy workflow. See
[Docker deployment](DOCKER_RELEASE.md) for installation and upgrade instructions.
