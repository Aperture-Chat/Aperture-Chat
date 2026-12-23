# Docker Deployment

Aperture Chat ships a source-build Compose stack for development and an
image-based Compose stack for tagged releases. Runtime data and secrets stay
outside image layers.

## Requirements

- Docker Engine with Compose v2
- A writable Docker volume for application data
- A private `.env` created from `.env.example`, with a unique, high-entropy `APERTURE_SECRET_KEY` of at least 32 characters
- A reviewed `APERTURE_IMAGE_TAG` when using the image-based release stack

Never commit a populated `.env`, database, provider credential, session secret,
or exported runtime volume.

## Guided VPS installation

Download and inspect the Docker bundle attached to a release that includes
`scripts/install-release.py`, then extract it. Docker Engine with Compose v2
and Python 3 must already be installed. Point a DNS hostname at the VPS and
make ports 80/443 available to the bundled Caddy proxy.

From the extracted bundle, prepare a new installation:

```bash
python3 scripts/install-release.py --directory ./deployment --domain chat.example.com --tag vX.Y.Z --start
```

Replace the hostname and tag with your deployment and reviewed release. The
script generates a private session secret and stable Compose project identity,
configures HTTPS origins, and starts API, web, Caddy, and the updater. Complete
the first-owner setup immediately. Omit `--start` to prepare and review the
configuration before running Docker. Existing directories are refused so the
installer cannot replace another installation's secrets or data configuration.

Forks can add `--repository your-org/your-repo --registry ghcr.io/your-org`.
Publish public stable `vX.Y.Z` releases and matching `aperture-chat-api` and
`aperture-chat-web` image tags in that registry. Update `services/api/pyproject.toml` and the matching package versions for each
release; persistent `APERTURE_RELEASE_VERSION` overrides no longer change the
reported running version. Release checks derive their API endpoint from the
selected repository unless `APERTURE_PLATFORM_UPDATE_RELEASES_URL` is explicitly
configured. Private release APIs and registry authentication require additional
operator configuration; the guided path assumes publicly readable artifacts.

### Enable updates on an existing installation

An older deployment without the sidecar cannot install that capability by
clicking its existing version notice. First back up its application data and
private configuration. Use a reviewed release containing updater support to
update the existing deployment files and API/web images once, keeping the same
Compose project name, volume names, secret, proxy configuration, and environment
settings. Add `infra/updater/updater.sh` and the release Compose updater service,
shared state volume, and API state-directory mount. Start the release stack
from that same directory and confirm the owner update panel reports the updater
ready. Do not run the fresh installer over an existing deployment or start a
new Compose project against old data without a reviewed migration.

Subsequent compatible API/web releases can be installed from the owner panel.
Changes to Compose services, the updater itself, or release-specific migrations
still require the steps in the release notes. Source-build installations keep
their source deployment workflow; the panel does not promise automatic updates
when no ready updater is connected.

## Build from Source

```bash
cp .env.example .env
# Set APERTURE_SECRET_KEY in .env before starting Docker.
docker compose --profile local build
docker compose --profile local up -d
docker compose --profile local ps
```

Open the configured local URL and complete the first-owner bootstrap flow. Keep
the generated owner credentials and application secrets in a password manager.

## Run Published Images

Set `APERTURE_IMAGE_TAG` to a published release tag in the project's `.env`,
then start the release stack from that project directory:

```bash
# From the extracted release bundle or repository root:
# Copy .env.example to .env if it does not exist.
# Set APERTURE_IMAGE_TAG=vX.Y.Z and a strong APERTURE_SECRET_KEY first.
docker compose -f docker-compose.release.yml --profile local pull
docker compose -f docker-compose.release.yml --profile local up -d
docker compose -f docker-compose.release.yml --profile local ps
```

These examples select the `local` profile for the API and web services. Use
`--profile vps` or `--profile prod` when the deployment also runs the bundled
Caddy proxy. Keep the same profile for pull, start, upgrade, and status commands.

If the container packages are private, authenticate Docker to GitHub Container
Registry with a token that has package-read access before pulling.

## Branch Images and Failed Publications

The branch-image workflow publishes `dev`, `test`, and `main` images. It first
builds both `<branch>-<full-commit-sha>` tags and verifies their build digests
and `linux/amd64` / `linux/arm64` manifests. Only then does it update the moving
branch aliases from those verified digests. A build or inspection failure
before promotion leaves the branch aliases untouched.

The job summary records both new image digests and the previous alias digests.
Alias updates across the API and web repositories are not atomic. Runs for the
same branch are serialized to avoid automatic cancellation between updates;
manual cancellation, registry failures, or another publisher can still leave
a mixed pair. On a promotion or final verification failure, the workflow
attempts to restore each existing alias that still points to the digest it
attempted to publish. Recovery is best effort: inspect both aliases and the
recorded digests before deploying after a failed run. For a first publication
there may be no previous alias, and the workflow does not delete manifests.

If recovery requires manual intervention, restore both aliases from the prior
digest pair recorded in the job summary, then inspect them again:

```bash
docker buildx imagetools create --tag ghcr.io/your-org/aperture-chat-api:dev ghcr.io/your-org/aperture-chat-api@sha256:PREVIOUS_API_DIGEST
docker buildx imagetools create --tag ghcr.io/your-org/aperture-chat-web:dev ghcr.io/your-org/aperture-chat-web@sha256:PREVIOUS_WEB_DIGEST
docker buildx imagetools inspect ghcr.io/your-org/aperture-chat-api:dev
docker buildx imagetools inspect ghcr.io/your-org/aperture-chat-web:dev
```

Replace the organization, branch, and digest placeholders with the recorded
values. Prefer the verified SHA tag pair for branch deployments; retain the
digest pair for exact reproducibility because a workflow rerun can rebuild a
SHA tag. The `test` to `main` promotion gate and release-only `latest` tags
continue to use the existing release workflow.

Version-qualified branch tags follow `v<version>-<branch>`, for example
`v0.5.4-dev`, `v0.5.4-test`, and `v0.5.4-main`. Both the API and web package
use these tags. They advance with subsequent commits carrying that version;
use the recorded digest pair to pin an exact build. The workflow verifies the
version-qualified pair before moving the plain branch aliases. Stable
`v0.5.4` and `latest` remain exclusive to the tagged main release.

## Persistent storage and backups

Application state is split across a relational database (SQLite by default),
remaining JSON state, and dedicated local stores. Preserve the full configured
data volume, uploaded/generated files, signing secret, and private Compose
configuration. Backing up only `runtime_state.json` is insufficient. Use a
consistent database backup or stop writes during the backup; copying a live
SQLite main file alone can omit WAL transactions.

The volume also holds `knowledge_originals/`, a copy of every uploaded and
connector-synced knowledge file plus its cached rendition, so it grows with the
knowledge bases. Files stored there are readable by anyone with access to the
volume, the same as the databases.

The optional `postgres` profile starts PostgreSQL but does not migrate data or
switch the API. Review the dry-run/import procedures in
`services/api/app/db/transfer_database.py`, then configure
`APERTURE_DATABASE_URL` only after a verified transfer. Dedicated vector/Review
Grid stores and process-local scheduling remain separate. Keep the application
at its supported single-process deployment shape; adding PostgreSQL does not
by itself enable multiple API replicas.

## Upgrade

1. Back up the persistent application-data volume.
2. Read the release notes for migrations or configuration changes.
3. Set `APERTURE_IMAGE_TAG` to the reviewed release tag and record the API/web manifest digests.
4. Pull and recreate the services without deleting volumes.
5. Verify health, sign-in, chat, and the relevant admin surfaces.

```bash
docker compose -f docker-compose.release.yml --profile local pull
docker compose -f docker-compose.release.yml --profile local up -d
docker compose -f docker-compose.release.yml --profile local ps
```

Do not use `docker compose down -v` during a normal upgrade; `-v` deletes the
persistent data volume.

### Update from the Platform Owner Sidebar

The release stack includes an `updater` sidecar. Platform owners can check for
a newer tagged GitHub release, read its notes, and start the update from the
sidebar. Tenant administrators and ordinary users cannot manage platform
updates. The source-build stack uses the manual source deployment workflow.

Start the release stack from its project directory so the updater's `${PWD}`
mount preserves the host paths in Compose. Keep `APERTURE_IMAGE_TAG` in the
project's writable `.env` file; a shell-only override cannot record the version
for later restarts. Projects with multiple Compose environment files must use
their operator's manual upgrade command to preserve all overrides.

Before starting an update, back up application data and read the release's
migration instructions. The updater records the running API and web image IDs,
pulls the new pair, saves a private `.env.aperture-updater.bak`, and updates the
tag atomically. It then recreates only API and web and checks both services.
Slow pulls continue to report progress. If applying or checking the new pair
fails, it attempts to restore the recorded image IDs and the previous tag.
An unsuccessful rollback is reported as requiring manual attention. Image
rollback does not undo database migrations or replace a data backup.

The updater has the Docker socket and a writable project-directory mount,
which grant it host-level control. The API has only the shared status/request
volume and never receives the Docker socket. Keep the project directory and
its environment-file backup private. Private registries also require Docker
credentials to be available inside the updater; a host-only Docker login is
not automatically shared with this container.

To deploy without the updater, name the services explicitly:

```bash
docker compose -f docker-compose.release.yml --profile local up -d api web
# Include caddy when using the vps or prod profile.
```

If the updater is already running, stop only that service before starting the
explicit service list. Inspect progress and any failure with:

```bash
docker compose -f docker-compose.release.yml --profile local logs --tail=100 updater
docker compose -f docker-compose.release.yml --profile local ps
```

Keep logs private: Docker output may contain deployment-specific details.
After a successful update, reload the browser and verify sign-in and the
provider-backed workflows used by your organization.

## Health and Logs

```bash
docker compose -f docker-compose.release.yml --profile local ps
docker compose -f docker-compose.release.yml --profile local logs --tail=200 api
docker compose -f docker-compose.release.yml --profile local logs --tail=200 web
```

Use the health URL configured for your deployment and confirm that the API,
web application, and reverse proxy are healthy before routing production
traffic.

## New Since v0.5.35

Aperture Chat v0.5.36 adds Review tables, workspace-wide search, folders with
standing notes and knowledge, live MCP tool steps, local pictures and persisted
versions in Drafts, gateway content filter enforcement across all routes, and
broad authentication, sync, PDF, and interface hardening.

- **Review tables.** Ask the same questions of up to 40 documents (up to 20
  questions and 200 answers) and read cited answers in a table with Excel and
  CSV export. Each review stays private to its creator and re-checks document
  access and content filters on every read and run. Running reviews also poll
  slowly in background tabs so Answer alerts fire when a review finishes.
- **Search everything.** Open **Search** (`⌘K` or `Ctrl K`) to search chats,
  documents, drafts, reviews, agents, and automations in any word order and
  without regard to accents. Names rank ahead of mentions, and documents open
  at the matching page.
- **Folders with notes and knowledge.** Use **Folder settings** to set standing
  notes and knowledge bases inherited by chats in that folder and its
  subfolders, and start chats directly with **New chat in this folder**.
  Deleting a parent folder moves its child folders up to its parent instead of
  leaving them orphaned.
- **Chat actions and alerts.** Download a conversation as Word (`.docx`) or
  Markdown (`.md`), delete chats permanently unless held, queue messages,
  quote selections into a reply, listen with read-aloud, and get **Answer
  alerts** in the browser tab and optionally on the computer without naming the
  chat. The selection ask button no longer traps `Tab` focus or steals focus
  from open dialogs.
- **Drafts pictures, versions, and sync.** Insert local pictures from a file,
  paste, or drop directly inside a document. Saved versions persist on the
  server across reloads and devices (spreadsheet comparison considers the last
  20 saved versions). Shared-draft syncing prevents slow-connection overwrites
  and stops retrying cleanly on ended sessions (`401`) or required password
  changes (`403`), without flushing edits to a dead session. Shifted
  spreadsheet follow indices stay clamped within sheet bounds.
- **Prompts with blanks.** Write `{{field_name}}` in a prompt to fill in
  per-message values from a short form when picked in chat.
- **Live MCP tool steps.** Enabled MCP connections can execute tools during a
  reply and appear in the work trace. Tools not marked read-only run only when
  approved for that message. Discovery and error logs redact passed-through
  MCP environment values.
- **Content filters everywhere.** Model content filters apply on every gateway
  route — chat, document passages, web pages, Drafts, Review, automations, and
  saved memories — and screen all caller message roles (not just `user`).
  Blocked filter refusals do not fail over to another model, retry as transient
  errors, or get swallowed as continuations.
- **Plain-language copy and guides.** Rewrote user-facing text across the
  interface, tooltips, placeholders, error messages, Help Center screens,
  API responses, and all three regenerated PDF guides (`User`, `Administrator`,
  and `Platform Owner`) so non-technical readers get clear, natural guidance.
  Unifies Admin and Platform Owner console feedback labels (`Rated helpful` /
  `Rated unhelpful`) while preserving labels spoken in existing walkthrough
  audio (`Runtime Clock Metadata`, `Runtime Route`, `Completion tokens`). Fixes grammar and accuracy issues in support ticket
  timelines, security-report sharing notes, tenant-admin empty states, profile
  tooltips, group-removal confirmations, and paragraph alignment tooltips.
- **PDF ligatures and visual fixes.** PDF text extraction resolves common
  ligatures so words search and cite cleanly; PDFs uploaded before this release
  must be re-uploaded or re-synced to refresh extracted text. Contrast fixes,
  provider-editor action button layout fixes, and regenerated PDF guides ship
  together (including the updated **Versions and comparing** section).
- **Security and lifecycle hardening.** Tightens temporary-password, SSO, SCIM,
  legal-hold (preventing role swaps and handling malformed `responseVersions`
  safely), and group-removal checks, and stores agent creators by account ID.

**Upgrade.** Back up your database before upgrading. This release adds
migrations `20261221_0032` (`chat_threads.agent_id`, `chat_folders.parent_id`,
`chat_retention_tombstones.deleted_by_user_id`), `20261221_0033` (data-only:
converts unambiguous `model_configs.payload.created_by` names/emails to account
IDs, skipping non-string and whitespace-only values), and `20261221_0034`
(`chat_folders.instructions` and `chat_folders.knowledge_config_ids`). Rolling
back past `0032`–`0034` requires restoring your saved backup, not running a
migration downgrade.

- New optional environment variable: `APERTURE_MCP_PASS_ENV`. Local stdio MCP
  programs no longer inherit the server environment by default.
- Non-read-only MCP tools require per-message approval.
- Legal holds block account and workspace deletion.
- Deleting an agent or model pauses automations that reference it.
- One-time automations can start up to an hour late, and never after that.
- No new Compose service or dependency is required.

**Coverage.** All three downloadable guide PDFs are regenerated with the
plain-language copy pass. Existing walkthrough narration MP3s and labels spoken
in them were kept as-is. The README screenshots, product tour, and some lesson
narrations and frames come from earlier releases. Automated checks used
scripted stand-in models and do not cover live SSO providers, PostgreSQL, live
cloud connectors, or real model providers.

## New Since v0.5.34

Aperture Chat v0.5.35 refreshes all three training libraries and guides.
It also fixes when automations run, which agents and sources people can
use, and how protected values pass from one step to the next.

- **Learn a task from the start.** The sign-in walkthrough, 32 signed-in
  lessons, 18 administrator lessons and 20 platform owner lessons now show
  how to reach the controls they explain. The player keeps the caption
  above the controls, moves the highlight with the picture and provides
  fullscreen playback from the control bar. The chat lesson shows the
  pencil before the editor opens. The agent example shows how to check a
  citation against the answer. Downloads check for the current PDF before
  saving it. All three guides include those examples.
- **Answer a question right away.** If you choose **Always decide for me**
  as soon as a question appears, the assistant continues the current reply
  and remembers your preference. Previously, a quick click could save the
  preference but leave the reply waiting.
- **Schedule an automation.** The preview and scheduler now calculate the
  same next run. One-time jobs display in the selected time zone. Renaming
  keeps the exact time, including the repeated hour in autumn. To run a
  completed job on a schedule again, choose a different instant. Daily
  and weekly jobs move forward through a spring gap and use the first
  occurrence of a repeated time. Resuming a recurring job skips times
  missed while it was paused. A concurrent edit triggers another check.
- **Correct an invalid schedule.** A custom schedule needs five cron
  fields and a date that can occur. You can still open an older invalid
  schedule to fix it. The API rejects duplicate automation IDs, unknown
  workspaces and invalid edits before saving. A user who loses access
  to a step can still pause the job.
- **Protect personal data throughout a run.** With protection on, run
  history masks instructions, outputs and cited source names. Later steps
  get the masked answer. Protection also covers delivered titles and the
  automation name saved with a chat message. Turn on **Hide values from
  the model too** to screen the initial prompt, step instructions and
  assembled context before sending them. The original automation definition
  remains available to edit. Review saved instructions separately.
- **Check agent permissions.** Regular users need both access to the
  profile and **Can use agents** in at least one group. Check those grants
  if an agent disappears after the update. The same rule applies in the
  model list, chat, search, knowledge lookups and automations. Ordinary
  models retain their own access rules. Account changes and group creation
  also recheck the administrator’s authority before saving.
- **Keep connected knowledge current.** Hiding a source in attachment
  menus leaves sync available. Disabling the connector at platform level
  stops live refreshes and preserves the existing index. Sync ignores
  links to another workspace. Web search uses an active engine for the
  workspace even when an older, disabled configuration appears first.
  Search and cloud sync still need their respective services configured.
- **Keep pictures and document work.** Saving a version just after a
  picture is embedded captures the picture. Startup cleanup leaves
  another worker’s active uploads and conversions alone. A busy converter
  can be tried again without a cached failure.

**Upgrade.** Follow the usual backup and update steps. There is no new
migration, environment variable, Compose service or dependency. The changes
require no extra model calls. The walkthroughs and guides ship with the web
image and work without a model.

**Coverage.** The README shows the updated sign-in walkthrough. The other
pictures and product tour were not recaptured. Some lesson screens still
come from earlier versions. The examples do not demonstrate a live identity
provider, a real cloud connection or every clock change and concurrent edit.
Automated model checks use scripted responses.

## New Since v0.5.33

This release makes the workspace quicker and fixes three faults. Nothing a
person does changes, except that a newly saved draft now keeps its own
address. There is one small database migration that adds two indexes.

- **The workspace opens with less to download.** Drafts, the Admin,
  Platform, Library, Agents, and Automations consoles, and the Word, Excel,
  and PowerPoint import and export tools now load the first time they are
  opened. Shared libraries ship in their own files that browsers keep from
  one release to the next. In our build the first download fell from about
  1.28 MB to about 0.55 MB (gzip). The order of the style sheets is
  unchanged.
- **Consoles ask only for what is on screen.** The Admin and Platform
  consoles fetch each section's data when that section is first opened,
  instead of every section's data on open (10 and 11 requests became 1 and
  2).
- **Long chats stay smooth while a reply is written.** Earlier messages are
  no longer redrawn with every word or keystroke, each reply's text is read
  once and shared, a diagram is drawn once its block is complete, untagged
  code is coloured once its block is complete, and following the reply to
  the bottom of the page reacts to its growth instead of checking every
  frame. Scrolling up still stops following, and returning to the bottom
  resumes it.
- **Fewer requests and writes in the browser.** The chat list is fetched
  once at sign-in instead of twice. During a reply the browser saves its
  copy of the chat about every two seconds instead of on every update, and
  at once when the reply ends or the page is hidden or closed. The server
  clock is read once and refreshed in the background, so sending a message
  no longer waits for it. Pollers pause while the tab is hidden.
- **Less work on the server.** Page loads and the chat list read only chat
  titles and dates, not every message (on a test store, building the page
  load went from about 740 ms to under 1 ms). Routine audit events, such as
  each chat turn, no longer rewrite the whole settings store. Following a
  reply no longer holds one of the server's worker threads, so many open
  replies cannot starve other requests. Calls to model providers,
  OpenRouter, and web search reuse connections. The privacy filter checks a
  streamed reply in steps instead of on every word. Review grids reuse
  query embeddings and score only the document asked about, with the same
  results. Uploads, dictation, issue reports, and PDF preparation no longer
  block other requests while they work.
- **A newly saved draft keeps its address.** After the first save of a new
  document, deck, or spreadsheet the address stayed `/drafts`, so a reload
  opened a blank draft. It now becomes `/drafts/<id>`. Opening another
  draft from **Document history** updates the address too, and opening a
  draft by its address no longer adds a second history card for it.
- **The platform owner can read a workspace's usage budget.** Under
  **Admin → Analytics** the budget panel always failed for the platform
  owner. The usage budget and token allocation routes, and creating an
  alert rule, now accept the `X-Aperture-Tenant` header that other owner routes use, and
  fall back to the only workspace when there is one. A workspace
  administrator who names another workspace is refused.
- **Sample data is never used as the owner's workspace.** On a deployment
  with more than one workspace, the platform owner has none in scope, and
  the browser used to fill that gap with built-in sample data. Matters,
  drafts, budgets, and search could then fail with "Unknown tenant slug" or,
  where the demo seed created a matching workspace, act on that workspace.
  Those places now say plainly that no single organization is in scope.
- **Privacy filter fix.** While a reply streamed, the privacy filter could
  release part of a value that contains a space, such as a phone number
  written as "(415) 555-0134", before concealing the rest. The streamed text
  now matches what the filter produces for the whole reply.
- **For operators.**
  - Database migration `20261209_0031` adds two indexes: one on
    `chat_feedback (thread_id)` and one on
    `draft_shares (tenant_id, owner_user_id)`. It changes no data and runs
    at start-up like earlier migrations. Going back to v0.5.33 needs the
    database from before the upgrade, or a downgrade to `20261203_0030` run
    with this release first, because older code does not know the new
    revision.
  - There is no new environment variable, no new Compose service, and no
    new Python or npm dependency.
  - The web image's nginx keeps connections to the API open, caches
    `/brand/`, `/training/`, `/docs/`, and the favicon for an hour with
    revalidation, and compresses more file types. Files under those folders
    can be up to an hour old after an upgrade. A proxy in front of the API
    (such as the Caddy file in `infra/`) is unchanged.
  - The vector and review databases now use write-ahead logging, so
    `-wal` and `-shm` files appear beside them in the data volume. Back up
    the data volume as a whole, as before.
  - SQLite connections no longer run a liveness query on each use and keep
    a 16 MB page cache each.
- **Not shown or tried yet.** The speed figures above come from builds and
  synthetic data on a development machine, not from a large production
  workspace. The behaviour on a deployment with more than one workspace was
  tested automatically but not on a live multi-workspace server. Three
  things on such a deployment still need a decision: new chats the platform
  owner starts are filed under the sample workspace's id, Platform console
  branding writes to whichever workspace the browser treats as current, and
  the owner's memory, retention, privacy, and training settings apply to
  the first workspace. Pictures and training lessons
  are unchanged.

## New Since v0.5.32

This release changes how a chat looks, and nothing else. The two speakers
in a conversation are now easy to tell apart, and an account without a
photo gets a better-looking avatar. There is no database migration and
nothing for an operator to set.

- **Your messages and the replies look different.** In a long chat a
  person's own messages and the replies looked too much alike. A person's
  messages now sit a little to the right in a shallow carved well, and the
  replies lie open on the page as before.
- **A line follows the conversation.** A thin line runs down the side of
  the chat, under the avatars. It is gray beside the person's messages and
  the workspace accent colour beside the replies, and it crosses from one
  side to the other in a curve where the speaker changes. While a reply is
  being written, the accent colour runs down the person's line toward it;
  with "reduce motion" set on the device, the line stays still. On a phone
  the indent is half as deep and the line is a short stitch between
  messages.
- **Initials avatars have a shutter behind them.** An account with no
  photo showed its initials on a flat key. The initials now sit on a
  five-blade shutter in the family of the Aperture mark. The shutter is
  turned by an amount worked out from the person's name, so two people
  with the same initials usually look different, and a person's avatar
  stays the same from one release to the next. This applies wherever an
  account's avatar is shown: in a chat, on the account card, in
  **Account**, and in the user lists of the consoles. Accounts with a
  photo are unchanged. The small coloured initials that show who else has
  a shared draft open are a separate element and are unchanged.
- **For operators.**
  - There is no database migration, no new environment variable, no new
    Compose service, and no new Python or npm dependency. Only the web
    image changed in behaviour; the API image carries the new version
    number.
  - The change is styling only. No control or stored data changed, and the
    only change to the page's markup is a style value on the initials
    avatar, so going back to v0.5.32 needs no data restore.
  - A rebranded build can replace the avatar drawing by changing one
    setting, `--avatar-pattern`, in `apps/web/src/workspace-refresh.css`.
    The drawing uses only white and black at low opacity, so it follows
    whatever accent colour the workspace uses.
  - Two web tests that had each failed once on a busy pull request run
    (the Drafts export notice and the Knowledge rename notice) now wait
    longer for their notices.
- **Not shown or tried yet.** The training lessons, guide PDFs, and most
  README pictures still show the old avatars and the old chat layout. The
  chat panel inside Drafts does not have the indented well or the line.

## New Since v0.5.31

This release fixes Drafts exports (PDF letters, PDF speed, missing
pictures), keeps diagrams and charts in every exported file, saves a new
draft once, guards the PDF renderer against documents that hang it or
outgrow the server's memory, and lets every chat diagram be edited as a
list. There is one database migration.

- **PDF text reads in plain letters.** A PDF made from Drafts printed
  English in squared alternate letters that looked like another alphabet.
  The page asked for a font feature that the web fonts ignore and the font
  bundled in the API image honours. The PDF stylesheet now turns font
  features off. The text layer was always correct, so search and copy were
  not affected.
- **PDF export is fast.** Every export used to start a new browser and
  carry the fonts and the whole app stylesheet in the page. One warm
  renderer now serves every export (each in its own private context), fonts
  and pictures are answered from memory, the page carries a print-only
  stylesheet, and the browser waits on one held request instead of polling.
  On the development server a five-page document went from about 1.4
  seconds of rendering to about 0.15, and five pages with six photographs
  take about 0.6 seconds. The first export after the API starts takes about
  1.5 seconds longer.
- **Pictures stay in Word and PDF files.** Pictures on the same site, pasted
  pictures, and pictures inside a paragraph, a list, or a table were left
  out. The editor now stores a bounded copy of each picture in the draft
  when it arrives (JPEG or PNG, at most 900,000 characters a picture and
  3,000,000 a document, stepped down in size until it fits), and both
  exports read pictures directly. When a picture cannot be included, the
  export says so. A picture whose signed link had already expired before
  this release cannot be recovered.
- **Diagrams and charts reach every file.** An export draws any diagram the
  page has not drawn yet before it makes the file, and names a diagram it
  had to leave out. Charts go into Word as pictures. A slide shows a chart
  or a diagram whole instead of cropping it to fill the box, and a large
  one is made smaller as a PNG so it stays whole. Converting a page into
  slides draws its diagrams and charts first.
- **Diagrams are stored as their source.** The account keeps a diagram as
  its source at any length, and the page draws it on open, so a stored
  picture cannot go stale or fill the draft. The 60,000-character and
  8,000-character limits on stored diagram source are gone. A diagram that
  could not be drawn is tried again the next time the draft is opened.
- **Diagram text cannot load outside addresses.** Diagram source is cleaned
  against a list of allowed constructs before it is drawn, checked a second
  time by separate code, and the finished drawing is cleaned as well.
  Before this, crafted diagram text in a chat reply could make the page
  request an outside address. Drawing work is bounded: a diagram past the
  bound says it is too large to draw instead of freezing the page.
- **A new draft is saved once.** The first save of a draft carries a key,
  and the account makes one draft per key. A first save that is sent twice
  (a retry, a second tab, a slow connection) joins the first draft instead
  of making a second one. The account, not the browser, decides whether two
  copies are the same (`POST /api/drafts/{id}/versions/{revision}/match`).
  Draft saves and chat saves now share one write lock on SQLite, which stops
  the "database is locked" failures seen in testing when both wrote at once.
- **The PDF renderer is watched.** An export that makes no progress for 60
  seconds is ended and reported, and the next export gets a working
  renderer. Pages are loaded from private temporary files instead of one
  large message, which cut the memory used for a 100 MB document from about
  5 GB to about 130 MB. One export's renderer may use at most a quarter of
  the server's memory, and never less than 1 GB; an export that needs more
  ends with a sentence asking for the document in parts or with smaller
  pictures. On an 8 GB server that refuses a document of about 6,700 pages,
  which used to be accepted and could take the server down.
- **Every chat diagram edits as a list.** **Edit** on a diagram opened a
  list only for flowcharts and structure charts. Timelines, mind maps, pie
  charts, Gantt charts, journeys, and the other kinds now open as a list of
  their parts that can be renamed, moved, added to, and removed from. The
  source is still one click away.
- **For operators.**
  - Database migration `20261203_0030` adds a first-save key to drafts. It
    runs when the API starts and changes no existing row. To go back to
    v0.5.31, first downgrade to `20261103_0029` with this release's code
    (it drops only the new column), or restore a backup: v0.5.31 does not
    start on the upgraded database. A draft saved by this release with a
    diagram source over 60,000 characters cannot be opened by v0.5.31.
  - The API image installs `tini` and runs it as process 1, so finished
    browser processes are collected. There is no new environment variable,
    Compose service, or Python or npm dependency.
  - The default of `APERTURE_DRAFT_PDF_EXPORT_SOURCE_MAX_MB` is 150, down
    from 200.
  - The API's Playwright dependency is held below 1.65. The image already
    installs 1.64.1; the PDF renderer's watch on Playwright's driver process
    relies on that version, and 1.65 moved the handle it uses.
  - Update the API before the web container, or both together: the new web
    code sends the first-save key and asks the new route.
- **Not shown or tried yet.** The training lessons, guide PDFs, and README
  pictures do not show this release. A very tall organisation chart still
  goes onto one slide picture. A diagram's notes are not in the Markdown
  export. Word files were opened in LibreOffice, not Microsoft Word. The
  last pass on draft saving and on renderer memory was tested but not read
  by a second reviewer, unlike the rest. The renderer checks ran on the
  development server's Linux container; exports there were made by
  scripts, not by a signed-in person.

## New Since v0.5.30

This release runs Python from a code block's **Preview**, offers Drafts for
more of the requests that ask for a document, keeps a draft's title and a
slide's text out of picture searches, and fixes a number of places where
chat, Drafts, and the audit log said something that was not true. It also
carries the pale sage light theme that was merged after v0.5.30. There is no
database migration.

- **Python runs in Preview.** **Preview** on a Python code block runs the
  code in the reader's own browser and shows what it prints. Nothing is sent
  to the server and no outside site is contacted: the interpreter is Pyodide
  314.0.8 (CPython 3.14 on WebAssembly, MPL-2.0), installed from npm and
  shipped as five files inside the web image. The code is written by a
  model, so it runs in a frame with no origin and a content policy that
  allows only loading the interpreter. It cannot read the page, cookies,
  saved sign-ins, or the API, and it cannot reach the network. It has
  Python's built-in library only; a missing module and `input()` each get a
  plain sentence. Starting is given 60 seconds, a run 20 seconds, and output
  200,000 characters, and **Stop** ends a run. A Python block gets
  **Preview** once its reply has finished.
- **Preview only where there is something to show.** Code in a language
  that cannot be shown (Java, shell, and so on) no longer has a **Preview**
  button. Its source still opens in the artifact canvas from the pull tab at
  the right edge of the chat. HTML, SVG, and CSS preview as before.
- **Drafts is offered for more requests.** A request that states a page
  count, or 500 words or more, now gets the **Write in Drafts** card
  whatever the document is called, unless it asks for a message (an email, a
  text, a post, a comment) or a web page. Many more document names are
  known, such as an affidavit, a declaration, a stipulation, a petition,
  a subpoena, a term sheet, a client alert, board minutes, a closing
  checklist, a brochure, a glossary, and a chronology. A wish phrased as
  "what I'd love is for you to draft..." counts as a request. The card is
  still skipped in Agent mode, with a connector tool picked, or with a link
  attached. The **Transfer to Drafts** chooser reads the same rule for its
  default format.
- **A failed web search no longer fails the reply.** With **Web** on, a
  search that fails used to end the request with an error. Now the reply is
  written without web results. The work trace shows **Could not search the
  web** as a flag, with the engine and a short reason, the model is told it
  has no web results, and the failure is an audit event,
  `chat.web_search_failed`. Drafts does the same, and a new draft's reply,
  status line, and Version 1 summary say it was written without web results.
  The `/v1` routes still answer 503, and a search refused by policy still
  answers 400. Error text names the engine and never an internal address.
- **Picture searches use only the words you give.** **Insert**, then **Web
  image**, now asks what the picture should show and puts the picture where
  the caret was. It may start from selected
  text and never from the draft's title, and nothing is sent until **Find
  picture** is chosen. A typed picture request with no subject asks instead
  of searching. The slide picture panel no longer starts from the slide's or
  the draft's title.
- **Slide pictures come through the server.** Slide picture searches used to
  go from the browser straight to Wikipedia. They now use the same server
  route as pictures in papers: **Web** must be on for the request and
  allowed for the workspace, only freely licensed photos from Wikimedia
  Commons are returned, and each search is audited before it leaves. A
  photo's credit goes into the slide's notes, once for each picture. A photo
  whose credit would not fit in the notes is not placed, and the panel says
  so.
- **Web backgrounds are no longer searched for.** When a deck request asked
  for imagery and no image model was usable, the browser searched Wikipedia
  with each slide's first line or the deck's title and used the result as a
  background. That search is removed, because those words can name a client
  or a matter. The reply now says why no backgrounds were added. Backgrounds
  from an image model and from uploads are unchanged.
- **Picture notices say what happened.** A search the server refused reads
  that nothing was searched, with the reason. A search that was sent and
  failed reads that it could not be completed. A deck request that asked for
  pictures always ends with a line saying how many were filled, or why none
  were.
- **A shared draft you lost access to.** After access to a shared draft is
  removed, or its owner deletes it, no save, **Save version**, or **Share**
  click sends anything, and **Share** reads **No longer shared**. That
  notice, archive and delete results, and a picture that could not be placed
  are now shown on screen as well as announced to a screen reader.
- **Ratings belong to one version of a reply.** **Regenerate** no longer
  shows the rating given to the earlier version, and a branched chat cannot
  overwrite the rating in the chat it came from. The server accepts a rating
  only for a reply held in that chat, and the model recorded with it must be
  one the person may use. The training export records the model of the
  version that was rated. A rating given before this release on a later
  version now reads as the first version's.
- **Memory notes stay on the reply.** The "used 2 memories" and "saved a
  memory" notes under a reply were kept only in the browser. They are now
  stored with the reply, so they are still there after a reload, on another
  device, and on a reply the server finished while the browser was closed.
- **The audit row for a handed-over reply says what happened.** It names the
  model that failed, why, the provider's HTTP status when there was one (for
  example 404 for a deployment that no longer exists, 429 for a rate limit),
  the model that answered, and who served it. The status is the metadata
  entry `provider_http_status` on `chat.completion_fallback`; it is absent
  for a dropped connection, a timeout, an empty reply, and a withheld reply.
- **Only me connections.** When an administrator is demoted or moved, their
  **Only me** connections return to the administrators' view, so someone
  can still see, switch off, or delete a tool that keeps running. The secret
  and the OAuth sign-in saved on such a connection are removed at that
  moment, and also when someone other than its owner takes a connection out
  of **Only me** or its owner's account is deleted, because other
  administrators can then use the connection. The audit event says so, and
  the person signs in again to go on using it. Another administrator's audit
  page is no longer cut short by the events they may not see. **Duplicate**
  on a shared agent keeps only the connections, prompts, and skills the
  person copying it can see, so the copy can be saved.
- **Sign-in addresses must be web addresses.** An OAuth authorization
  address that does not start with `https://` or `http://` is refused when
  it is used, for a connection, the Google Drive connector, a person's own
  cloud connection, and an API knowledge source. A `javascript:` or `data:`
  address would otherwise have run in the browser of whoever chose to sign
  in. **Authorize** on a connection's row now opens the server-signed
  sign-in address in a new window, and says so when the browser blocks the
  window.
- **Smaller fixes in chat.** A spent token budget is refused at once and is
  not retried. The finished work-trace step reads **Started writing after**
  the wait it measures, and a reply the server finished no longer reports
  its whole run as that wait. The privacy step says the model saw
  placeholders only when the workspace hides the values from the model. A
  cloud source the workspace switched off is gone from the attach menus in
  chat and in Drafts and is refused for that reason. A picture-only model
  gets the latest request with up to two earlier ones as context, 4,000
  characters at most. An attached prompt or skill keeps its lines. The
  feedback preview in the consoles still marks the exchange that was rated
  when the rating was on a regenerated reply.
- **Smaller fixes in the consoles.** Group member counts shown to
  administrators and users come from current membership. Tenant
  administrators are told "your service team" where only the people who run
  the service can act. The **Generate AI picture** notice names the **Model
  Access** tab and no longer guesses whether a model is off or not shared.
  A person adding a connection is told only what their role can do.
  Retention messages say "1 year" and "1 chat". Search no longer lists
  results it cannot open. The buttons under an SSO card's IdP group mapping
  no longer touch.
- **Diagrams and spreadsheets.** Arrow labels in a structure chart no longer
  overlap each other or a card. Two arrows between the same two cards are
  drawn apart. A gap with three or more labelled arrows is drawn taller, a
  label moved below the last row makes the chart taller instead of being cut
  off, and a long label between neighbouring cards wraps. A spreadsheet cell
  with a dropdown rule shows its whole value, with the list button beside
  the cell.
- **Light theme.** Light mode is a pale sage green instead of warm
  porcelain, at the same lightness and with the same or better text
  contrast. Dark mode is unchanged.
- **What an operator has to do.** There is no database migration, no new
  environment variable, and no Compose change. `.env.example` changes only
  the image tag. The web image gains one dependency, Pyodide, which adds
  about 13.5 MB to the image; a browser downloads about 6.4 MB the first
  time someone opens a Python preview and caches it. The web image's own
  nginx configuration serves those five files with the right content types
  and `Access-Control-Allow-Origin: *`, because a frame with no origin reads
  them as cross-origin; no other path gains that header. A reverse proxy in
  front of the web container that requires a signed-in cookie for `/assets/`
  will stop the Python preview from starting.
- **Alerts.** `chat.web_search_failed` and `chat.completion_fallback` are
  now rated as warnings. An alert rule for warnings and above will start
  sending mail for them, and hand-overs recorded before the upgrade read as
  warnings too.
- **People with the page open during the upgrade.** A browser tab still
  running the old page gets a refusal from picture search and a silent
  refusal when rating a reply the server has not saved yet. A reload fixes
  both.
- **Rolling back to v0.5.30.** Going back is an image swap. Replies saved by
  this release carry two new fields for memory notes; v0.5.30 loads those
  replies and leaves the fields out. A rating given on a regenerated version
  is stored under a key v0.5.30 does not look for, so it does not show
  there. Back up the application-data volume before upgrading all the same.
- **Known limits.** A sign-in address that is not a web address can still be
  saved; it is refused when used. The signed **Authorize** address is not
  bound to the administrator's browser and can be used for ten minutes. The
  server trusts the browser that **Web** was on for a picture search. Export
  still fetches outside picture addresses already in a draft, and older
  decks keep their remote picture links. Connections stranded with a former
  administrator before this release are not repaired by the upgrade; a
  platform owner can still open them. One very large message from a Python
  program can stall the page for about half a second, and memory is not
  capped beyond the browser's own limit.
- **Not shown or tried yet.** The training lessons, recorded narration, and
  guide PDFs do not cover this release; the lesson text that quoted changed
  wording was corrected, and the frames and audio were not. The guide PDF
  generator fixes (a lesson's header stays with its lesson, long tables
  break between rows, cron examples print whole) take effect the next time
  the guides are rebuilt. The Python preview was run in Chromium and WebKit
  and not in Firefox. Everything was tried with scripted stand-in models, not
  a real provider; photo searches did reach Wikimedia Commons. The
  clean-install check ran the release files on an empty volume: Python from
  Preview through the release web image, the Drafts card, a failed web
  search in chat and through `/v1`, the picture route and the Web image form,
  ratings, memory notes, the hand-over audit row, an Only me connection after
  a demotion, and a refused sign-in address. It upgraded data written by
  v0.5.30, v0.5.29, and v0.5.18, and started v0.5.30 again on a volume this
  release had written to. It did not cover slide pictures and their credits,
  a shared draft after access is lost, the diagram and spreadsheet fixes, or
  alert mail. Pulling the published images from GHCR without signing in was
  not checked for this release; it was refused on 2026-11-25.

## New Since v0.5.29

This release has another model take over when the chosen one fails, in chat
and in Drafts. Until now that happened only when a provider's safety filter
kept withholding a reply or a router said the upstream would not serve the
model. Model records now store one new field, so read the rollback item
before upgrading.

- **Another model takes over when the chosen one fails.** A dropped
  connection, a timeout, a rate limit, a server error, or any other error
  from the provider now sends the reply to another model the person may use.
  The first model is not asked again. When none of the reply has been shown,
  the other model gets the same conversation. When part of a chat reply has
  been shown, those words stay and the other model goes on from them. A
  reply that arrives whole, as Drafts replies do, is asked again from the
  start on the other model, whichever of its calls failed.
- **An empty reply counts as a failure.** A reply with no words and no tool
  call is handed to another model instead of being delivered empty. A reply
  cut at its token budget before a word was written is still asked again on
  the same model with more room, and a reply the browser is resuming is left
  alone.
- **Which model takes over.** The one nearest in ability, read from what the
  catalog reports and never from a list of model names. A small model (one
  with mini, nano, lite, tiny, micro, small, flash, haiku, or instant
  standing alone in its name) comes after every full-size one. A model
  priced under a quarter of the first comes after the comfortable ones. A
  model that cannot read pictures or files the first can read comes last.
  Among equals, another vendor's model comes before the same vendor's, and
  then the nearest in price. The other rules are unchanged: a model the
  person may use themselves, with the same content filters, from the same
  workspace or the platform, with a configured route, and searching the web
  the same way when web search is on.
- **Listed prices.** The OpenRouter model sync now records each model's
  price for a million output tokens. It is used only to rank stand-ins. A
  model has no price until the next sync, and models added by hand or
  through another provider have none; they are ranked by size word, vendor,
  and catalog order.
- **What people see.** The work trace says which model answered instead and
  why: the first one ran into an error, or returned an empty reply. When the
  first model had written part of the reply, the step reads "finished the
  reply" and says the error came part-way through. Drafts shows the same
  step once in a run's trace, and its closing line, version name, and the
  stamp on each edit name the model that wrote the work.
- **What is recorded.** Each switch is an audit event,
  `chat.completion_fallback`, with the reason `model_failed` or
  `empty_reply` beside the two reasons from earlier releases. A turn that
  failed is not recorded as usage; the turn the other model completes is.
- **What is not handed over.** A rejected provider key or a broken route is
  reported as it is, because every model behind it fails the same way and it
  needs an administrator. A custom agent's reply is never handed to another
  model, which would answer without the agent's instructions, knowledge, and
  tools. One switch is made for each request: if the other model fails too,
  a chat reply ends with the error and the browser resumes it as before, and
  a Drafts request shows the error.
- **What an operator has to do.** There is no database migration, no new
  environment variable, no new Compose service or Compose change, and no new
  dependency. `.env.example` changes only the image tag. Run **Sync models**
  on the OpenRouter provider once after upgrading so prices are recorded. A
  switch is one extra model call for a chat reply. For a Drafts request it
  repeats the request on the other model, including any research steps. Both
  count toward usage and budgets as usual and happen only after a failure.
- **Records saved before this release.** Model records saved by v0.5.29 load
  as they were, with no price.
- **Rolling back to v0.5.29.** Back up the application-data volume before
  upgrading. A model record that this release saves with catalog details
  carries the new field (`output_price`), and the v0.5.29 code rejects such a
  record as "not canonical" and cannot start. A model sync writes them, and
  so does saving a model in the console. Until one of those happens, going
  back is an image swap. After it, restore the backup together with the
  v0.5.29 images; changes made after the upgrade are lost.
- **Known limits.** A stream that ends cleanly without a finish reason and
  without its closing marker is still taken as a complete reply. Chat title
  naming is a separate call that does not move to another model. The `/v1`
  proxy does not move a request to another model. A hand-over part-way
  through a reply joins the two parts with a paragraph break when the first
  part did not end in a space.
- **Not shown or tried yet.** The training lessons, recorded narration, and
  guide PDFs do not cover this. The hand-over was tried against scripted
  stand-in models that fail on purpose (an HTTP 500, a connection closed
  part-way through a streamed reply, and an empty reply), not against a real
  provider that was failing at the time. The ranking by price was tried in
  tests and, on a clean install, against a stand-in catalog that lists
  prices; the live catalog had no recorded prices when this was written. The
  clean-install check upgraded data written by v0.5.29 and by v0.5.18.
  Pulling the published images from GHCR still required signing in on
  2026-11-25.

## New Since v0.5.28

This release lets the creator of a prompt or skill choose who gets it, and
has another model answer when a provider cannot serve the chosen one. Prompts
and skills now store new fields, so rolling back is not an image swap. Read
the rollback item before upgrading.

- **Who can use a prompt or skill.** The prompt and skill editors in Library
  → Tools gain **Who can use it**: **Only me**, **Everyone**, or **Specific
  groups**. A new prompt or skill starts as **Everyone**, as before. Creating
  them is still for administrators.
- **Only me prompts and skills.** An Only me prompt or skill reaches its
  creator and platform owners alone. Other administrators in the workspace do
  not see it in the Library or in the **/** and **$** menus, get "not found"
  when they ask for it by address, cannot attach it to an agent, and do not
  see its events in the workspace audit log. Those events stay hidden after
  it is deleted. Only the person who created a prompt or skill, or a platform
  owner, can make it Only me, and a platform owner who does so gives it to
  its creator. Only me cannot be combined with groups. When an account is
  deleted, its Only me prompts and skills are turned off and left to platform
  owners, and its shared ones stay shared.
- **Group shares are now enforced in the menus.** A prompt or skill limited
  to groups used to reach every person in the workspace in the **/** and
  **$** menus; only its use through an agent was checked. A regular user now
  receives only the prompts and skills shared with them. Administrators still
  receive every prompt and skill in their workspace that is not another
  person's Only me, because they manage the Library. Prompts and skills
  already limited to groups disappear from the menus of people outside those
  groups after the upgrade. Until this release the editor could not set
  groups, so this affects only items given groups through the API, an import,
  or the Hermes companion.
- **Agents.** An agent can carry an Only me prompt or skill. Chat then refuses
  everyone but its owner and platform owners, the same way it refuses people
  outside a group-limited one. The agent's readiness list warns its owner
  about this. An administrator who cannot see an Only me item on a shared
  agent sees it as an unavailable item, can leave it or untick it, and cannot
  add it back.
- **Another model answers when the provider cannot serve the chosen one.** A
  router such as OpenRouter can answer HTTP 200 with a stream that holds only
  an error, when the upstream behind the model would not serve the request.
  Chat showed "The model returned an empty response." and kept asking
  again. The gateway now reads that error, and a 502 or 503 that names
  the upstream, as a refusal by the upstream. When none of the reply has been
  shown, chat moves straight to another model the person may use, without
  retrying the first, and the work trace says which model was not available
  and where. With no other model to move to, the error names the upstream and
  its reason. The audit trail records the switch with the reason
  `provider_unavailable`.
- **What an operator has to do.** There is no database migration, no new
  environment variable, no new Compose service or Compose change, and no new
  dependency. `.env.example` changes only the image tag. A switch to another
  model is one extra model call, counted toward usage and budgets as usual,
  and it happens only when the upstream refused the first.
- **Records saved before this release.** Prompts and skills saved by v0.5.28
  load as they were: shared with everyone, or with their groups, and not Only
  me. They have no recorded creator, so only a platform owner can make one
  Only me. Skills the Hermes companion saves also have no recorded creator.
- **Rolling back to v0.5.28.** This is not an image swap. Prompts and skills
  saved by this release carry new fields (`owner_user_id`, `only_me`). The
  v0.5.28 code rejects those records as "not canonical" and cannot load
  them. Back up the application-data volume before upgrading. To go back,
  restore that backup together with the v0.5.28 images; changes made after
  the upgrade are lost.
- **Known limits.** The Elastic export sends every audit event, including
  those about Only me prompts and skills. The workspace audit log applies its
  `limit` before it hides Only me events, so a page can hold fewer events
  than asked for. An administrator who is demoted keeps their Only me prompts
  and skills in their own menus but can no longer edit them. Chat title
  naming is a separate call that does not move to another model, so it can
  fail while an upstream is refusing. The `/v1` proxy still passes an
  upstream's in-stream error through unchanged.
- **Not shown or tried yet.** The training lessons, recorded narration, and
  guide PDFs do not cover these changes; the Library lessons on prompts and
  skills are stale. The move to another model was tried against a scripted
  stand-in that replays the error OpenRouter sent, not against a provider
  that was refusing at the time. The clean-install check upgraded data
  written by v0.5.18, not by v0.5.28. Pulling the published images from
  GHCR still required signing in on 2026-11-25.

## New Since v0.5.27

This release adds block editing on deck slides, OpenRouter picture-only
models, Only me connections, and group self-membership for administrators. It
also carries over the chat changes made in S.F. Steward v0.6.29. Users,
groups, and connections now store new fields, so rolling back is not an image
swap. Read the rollback item before upgrading.

- **Delete and add blocks on a slide.** In a Drafts deck, any block on a slide
  can be selected and deleted. Its words or picture go with it, on screen and
  in the PowerPoint export. Undo brings it back. **Put back deleted blocks**
  returns the deleted blocks of the slide's layout, empty. An added block
  that is deleted comes back only with Undo. A plus in the slide's
  largest empty area, or a right-click on empty space, opens a menu with
  **Ask AI**, **Text box**, **Bullet list**, and **Picture**. **Ask AI** asks
  the deck's assistant to fill that spot. A slide holds up to 12 added blocks.
  Added blocks appear in thumbnails, the fit check, and the PowerPoint export.
  The server now keeps the deleted and added blocks when a deck is saved. It
  clears the content of a deleted block, and the text of added blocks is
  included in search.
- **Generate AI picture says why it is off.** When no image model can be
  used, the greyed **Generate AI picture** button and the picture panel now
  say what is missing and whose step it is. A platform owner is told to sync
  and turn on an image model, or to reconnect its provider. A workspace
  administrator whose group cannot use an image model that is on is told to
  share it in **Models & workspace**. Everyone else is told to ask their
  administrator.
- **OpenRouter picture-only models.** **Sync Models** on an OpenRouter
  provider asked only for text models, so picture-only models such as
  MAI-Image never reached the catalog. The sync now asks OpenRouter's
  zero-data-retention catalog for models that output text or pictures. A
  model whose catalog entry lists picture output and no text output is called
  through OpenRouter's images endpoint. That call sends the words of the
  user's last turn as the prompt. Pictures sent along with the request are not
  passed on.
- **Agent Profile form.** The **AI model** list leaves out picture-only
  models and says that an agent needs a model that writes. An agent already
  saved on a picture model shows it as "(makes pictures only)" and asks for
  another model before the agent is saved again. Only the form changed; the
  server does not move such an agent to another model. **Agent name** now
  lines up with **AI model**. **Start from a template** is folded away and
  starts closed.
- **Administrators can join groups they created.** A workspace administrator
  can add or remove themselves in a group they created, from the group's
  member list, or with **Add me to this group** when creating it. Placing
  other administrators in a group works as before. Platform owners are not
  group members and cannot join. Each change is audited as
  `admin.group_self_membership`.
- **Only me connections.** A connection's **Who can use it** setting now
  offers **Only me** to administrators, beside **Everyone** and **Specific
  groups**. An Only me connection cannot be shared with groups. Other
  administrators in the workspace do not see it in their lists, get "not
  found" when they ask for it by address, and do not see its events in the
  workspace audit log. Platform owners see and manage every connection. Only
  the person who created a connection, or a platform owner, can make it Only
  me. When an account is deleted, its Only me connections are turned off and
  left to platform owners. An Only me connection on a shared agent stays on
  the agent when another administrator edits it, and only its owner and
  platform owners can run it.
- **Code follows as it is written.** A code block that is still being written
  keeps its newest lines in view. Scrolling up stops the following, and
  scrolling back near the bottom starts it again. An older reply opened at
  its top stays where it is.
- **Auto reasoning.** **Send options** in chat and **Assistant settings** in
  Drafts gain an **Auto** box, off by default. When it is on, the browser
  picks **Fast**, **Balanced**, or **Smart** for each request from its words,
  its attachments, and in Drafts the length of the document. The rail shows
  the pick. The choice is kept per person in that browser.
- **Follow-up passes keep the reasoning level.** When the server continues a
  reply that stopped at its length limit, or revises one after its own
  checks, the extra call now sends the reasoning level the person chose.
  Before, it sent none, so the model used its own default.
- **Switches on phones.** At phone widths a switch no longer shows a faint
  circle around its track.
- **Attached prompts and skills reach agents whole.** Each prompt template and
  skill file attached to an agent or an automation step was cut to its first
  4,000 characters. The limit is now 65,000 characters for each one, in chat,
  in automation steps, and in the count the Library editor shows.
- **A request to star the project.** A small card in the top right asks a
  signed-in person to star Aperture Chat on GitHub. It first asks three days
  after the person's first visit on this release, and once more 14 days later
  unless they clicked **Star on GitHub**. Then it never asks again. **Not
  now** closes it. A showing counts when it is handed out, so a reload does
  not bring it back. The card waits while the first-run welcome or the install
  prompt is open, and it does not show while viewing as another role. In a
  renamed workspace it says the workspace runs on Aperture Chat. The button is
  a link to `https://github.com/Aperture-Chat/Aperture-Chat`; the browser
  contacts GitHub only when someone clicks it. There is no setting to turn the
  card off or to change the address. The address is fixed in
  `apps/web/src/components/GitHubStarPrompt.tsx`, so a fork changes it there
  and builds its own web image.
- **What an operator has to do.** There is no database migration, no new
  environment variable, no new Compose service or Compose change, and no new
  dependency. `.env.example` changes only the image tag. Picture-only
  OpenRouter models appear only after the platform owner presses **Sync
  Models** on the OpenRouter provider again. New models arrive turned off, so
  the owner then turns one on and shares it as usual. A long attached prompt
  or skill file now sends up to 65,000 characters on every message that uses
  it, roughly 16,000 more input tokens for each one, counted toward usage and
  budgets as usual.
- **Records saved before this release.** Users, groups, and connections saved
  by v0.5.27 load with their old behavior. A user's star clock starts on their
  next visit. A group made before this release has no recorded creator, so no
  administrator can add themselves to it. A connection made before this
  release is not Only me and has no recorded creator, so only a platform owner
  can make it Only me.
- **Rolling back to v0.5.27.** This is not an image swap. Users, groups, and
  connections saved by this release carry new fields (`star_prompt`,
  `created_by_user_id`, `only_me`). The v0.5.27 code rejects those records as
  "not canonical" and cannot load them. Every person's first visit saves their
  user record. Back up the application-data volume before upgrading. To go
  back, restore that backup together with the v0.5.27 images; changes made
  after the upgrade are lost. Decks are the smaller case: v0.5.27 does not
  show added blocks and drops them the next time a deck is saved.
- **Known limits of Only me.** The Elastic export sends every audit event,
  including those about Only me connections. Once an Only me connection is
  deleted, its audit events become visible to other administrators. The
  workspace audit log applies its `limit` before it hides Only me events, so
  a page can hold fewer events than asked for. An administrator who is
  demoted keeps their Only me connections, still hidden from administrators.
- **Not shown or tried yet.** The training lessons, recorded narration, and
  guide PDFs do not cover these changes. The Groups, Tools and connections,
  deck editing, and Send options lessons are stale; only the training text
  about a greyed **Generate AI picture** button was updated. The deck **Ask
  AI** choice and the **Auto** box have been run only against a scripted
  stand-in model, and the clean-install check opened the **Ask AI** menu
  entry without having it write. Picture-only OpenRouter models were tried
  once, on the development instance, with one model (MAI-Image 2.5 Pro). The
  clean-install check upgraded data written by v0.5.18, not by v0.5.27. The
  second star request, 14 days after the first, is covered by unit tests
  only. Pulling the published images from GHCR still required signing in on
  2026-11-24.

## New Since v0.5.26

This release carries over the reasoning and picture-model changes made in
S.F. Steward v0.6.27 and v0.6.28, and brings the same **Reasoning** levels to
Drafts.

- **Fast, Balanced, and Smart are low, medium, and high.** **Balanced** used
  to send no effort, so each model used its own default (Claude Sonnet 5.5
  defaults to high, Opus and Haiku 5.5 to medium), and **Fast** reached GPT-5
  models as "minimal", a level newer GPT models no longer take. Now every
  provider Aperture Chat talks to directly (OpenAI, Azure OpenAI, Azure AI
  Foundry, Anthropic, and the other native dialects) receives **Fast** as
  low, **Balanced** as medium, and **Smart** as high. **Fast** still asks for
  a short chat answer, skips research steps, and prefers the quickest
  provider on OpenRouter. xAI documents only low and high for Grok, so
  **Balanced** leaves Grok at its own default. **Balanced**'s help line now
  reads "A middle ground between speed and depth."
- **Reasoning in Drafts.** **Assistant settings** in Drafts now shows the same
  three named stops as chat's **Send options**, **Fast**, **Balanced**, and
  **Smart**, with the same help line. The choice is shared with chat and is
  sent the same way for documents, decks, and workbooks. Before, Drafts had a
  slider labelled only Fast and Smart, and its middle position sent no effort.
- **GPT-6 models get the Reasoning control.** GPT-6.1 Sol and the rest of the
  GPT-6 family now count as models that take a reasoning effort, in the
  browser and in the API, as the GPT-5 family already did.
- **Drafts lists only models that write text.** Picture models (gpt-image,
  MAI image, Gemini image, and other image-output models) cannot draft a
  document, yet the Drafts **Model:** menu and the **Drafting agent** setting
  offered them. They are gone from both. An image model the person may use
  still draws AI slide pictures, slide backgrounds, and paper illustrations
  behind the scenes. A saved
  picture-model default falls back to a text model, and a workspace with only
  a picture model shows "No models connected". A picture model with no
  reported capabilities, such as an Azure AI Foundry deployment added by hand,
  is known by its deployment name (`gpt-image-1`, `MAI-Image-1`, `dall-e-3`,
  `imagen-4`), the way the server already knew it, so it is hidden from the
  menu and still draws pictures.
- **Foundry Claude tests.** The Azure AI Foundry Claude tests now pin the
  `anthropic-version` header for token sign-in too. No product code changed.
- **What an operator has to do.** Nothing. There is no database migration, no
  new environment variable, no new Compose service, and no new dependency.
  Only API and web code, tests, and the version number change, so rolling
  back to v0.5.26 is an image swap. Models that took their own default under
  **Balanced** now receive medium; for Claude Sonnet 5.5 that is less
  reasoning than before, for most others it is the same.
- **Not shown or tried yet.** The effort each provider receives is proven by
  tests and by the clean-install check's stand-in model, not by a live call
  to each provider from an Aperture instance. S.F. Steward has run the same
  gateway change against a live Azure AI Foundry resource. The training
  lessons still say "Balanced for the model's usual pace" and show the old
  Drafts slider; they are tied to recorded media.

## New Since v0.5.25

This release carries over the Azure and Azure AI Foundry hardening made in
S.F. Steward v0.6.24 to v0.6.26, plus the picture features built there.

- **Claude on Azure AI Foundry.** Foundry serves Claude only on its Anthropic
  endpoint (`/anthropic/v1/messages`) and answers Claude on its `/models`
  endpoint with `404 api_not_supported`, so a Foundry provider could not use
  its Claude Opus, Sonnet, or Haiku 5.5 deployments. An `azure-foundry` model
  whose deployment name starts with `claude-` now uses that endpoint on the
  same resource and key: `x-api-key`, or `Authorization: Bearer` when the
  provider signs in with a token. Chat and streaming both go there. Claude
  Haiku 5 now takes reasoning effort, on the server and in the effort control.
- **A reply that thinks through its budget says so.** A reasoning model could
  spend its whole output budget on hidden thinking; the reply ended empty, as
  a success, and the browser asked again every minute. A streamed reply that
  reaches the length limit before writing anything is now asked once more
  with the largest budget. If it still writes nothing, or the request set its
  own budget, it ends with an error that names the model and the budget.
- **The filter fallback, corrected.** When a provider's filter keeps
  withholding a reply, the model chosen to answer instead is never a
  speech-to-text model, and a workspace agent's reply is never handed to a
  bare model (it would answer without the agent's instructions, knowledge,
  and tools). With web search on, the model that answers must search the way
  the first one did, so a switch neither drops the search nor runs it twice.
  A candidate whose route cannot be resolved is skipped instead of ending the
  reply with no error. `chat.completion_fallback` audit rows now record
  `fallback_from`, the reason, and whether the reply was streamed.
- **Chats are not named after a refusal.** AI chat naming refuses a reply the
  provider's filter withheld, so a chat is no longer named "I'm sorry, but I
  cannot assist with that request."
- **Pictures in chat replies.** A streamed reply that asks for pictures,
  photos, or images marks where each belongs, and the server fills each place
  as the reply streams: a freely licensed Wikimedia Commons photo with its
  credit and source (only when **Web** is on for the message), else an
  illustration from the best image model the person may use, labelled as an
  illustration, else a line saying no picture was added. Illustrations are
  billed as image usage and audited as `chat.images_generated`; temporary
  access accounts get no illustrations.
- **Pictures in papers.** Drafts papers that ask for pictures, and **Add a
  picture**, place pictures the same way in the browser. Pictures are stored
  inside the document as data, so they are kept when it saves. Before, the
  writer could only use web image links, which the server's sanitizer removes,
  so pictures vanished on save. Deck pictures are unchanged.
- **Commons searches.** `POST /api/assets/licensed-pictures` searches
  Wikimedia Commons, keeps only public domain, CC0, CC BY, and CC BY-SA
  files, downloads only from Wikimedia hosts with no redirects and capped size
  and pixels, and re-encodes each to a bounded JPEG. Every search is audited
  as `assets.licensed_picture_search` with the words sent. Only the words of
  the request leave the deployment, never a document's title or text.
- **Saves that say why.** Documents may now hold 8 MB, like decks and
  workbooks (the database already allowed it). A save refused as too large
  says so and waits for a change or **Retry**; **Retry** on a shared draft
  retries the live copy, and the warning no longer pushes the toolbar out of
  shape.
- **New chat stays in view.** In a zoomed-out window, or one about 780 to
  1,000 pixels tall, the empty New chat screen no longer scrolls the logo
  under the header.
- **What an operator has to do.** Nothing is required. There is no database
  migration, no new environment variable, no new Compose service, and no new
  dependency. Picture photos need the API to reach `commons.wikimedia.org` and
  `upload.wikimedia.org` over HTTPS; where outbound traffic is blocked, papers
  and replies fall back to illustrations or say no picture was added.
  Illustrations need an enabled image-generation model. Rolling back to
  v0.5.25 is an image swap, but there a document saved above 2 MB here cannot
  be saved again until it is smaller.
- **Not shown or tried yet.** Claude on Foundry and the thinking-budget retry
  are proven by tests here and were tried against a live Foundry resource in
  S.F. Steward, not on an Aperture instance. The README and training do not
  picture chat or paper pictures yet.

## New Since v0.5.24

- **A provider's safety filter no longer answers for the model.** Some
  upstreams run their own content filter (Azure does for the OpenAI models it
  hosts, and an OpenRouter allowlist can send a model only there). When it
  trips, the provider sends "I'm sorry, but I cannot assist with that
  request." in the model's place, and Aperture delivered that as the answer.
  The opening of each turn is now held back while it could still be that
  sentence. A turn the provider withheld, by reporting `content_filter` or by
  sending only that sentence, is asked again twice. If the provider still
  reports its filter, another model answers the same conversation. The model
  is chosen from those the user may use, with the same content filters, from
  the same tenant or the platform, and never a workspace agent or an image
  model. Another vendor's model comes first, and the same upstream model is
  never chosen. Each switch is written to the audit log as
  `chat.completion_fallback`, and the work trace shows the retries and which
  model answered. The stand-in sentence without a filter report may be the
  model's own refusal, so it is delivered after the retries. Drafts calls
  switch the same way. A request from a `/v1` gateway client is never
  switched to another model.
- **A reply the filter cuts off goes on.** A long reply the filter stopped
  partway was marked delivered while it ended mid-sentence. It now continues
  from where it stopped, on another model if needed. If every model withholds
  the rest, the reply ends with the reason and keeps the text already shown,
  instead of passing for a finished answer.
- **An empty "continue" no longer ends a reply.** When a reply's connection
  dropped and the server no longer had its run, the browser asked the model
  to continue from the text so far, and an empty answer ended the reply. It is
  now asked again up to twice before the reply ends with the text it has.
- **Drafts keeps writing when you leave it.** Leaving Drafts while the
  assistant was writing threw its model request away, and coming back showed
  a blank draft. The workspace now stays loaded, hidden, until that work is
  done, and opening **Drafts** again returns to it. An idle workspace closes
  as before. Reloading or closing the browser still stops a Drafts reply.
- **What it costs.** A withheld turn costs up to three calls to the first
  model, and a switch adds the other model's calls, all counted toward usage
  and budgets as usual. There is no setting to turn the switch off; a model
  should not be a fallback only if its users should not have it at all.
- **No migration, no new settings.** This release adds no database migration,
  no environment variable, no Compose service, and no new dependency. Only API
  and web code change, so rolling back to v0.5.24 is an image swap.
- **Not shown or tried yet.** The retries and the switch are proven by tests
  and by a browser run against a scripted stand-in model that answered every
  try with the filter's sentence and a `content_filter` finish. A real
  provider filter has not been seen tripping since this change. Restarting the
  API still ends replies that are being written; the browser continues them
  as new requests. The training lessons and PDF guides do not show the switch
  yet, and only one README picture is new.

## New Since v0.5.23

- **Azure AI Foundry replies work across model families.** These fixes come
  from S.F. Steward's runs against a live Azure AI Foundry resource.
  GPT-5-class deployments refused every reply because Aperture sent
  `max_tokens`; `azure-foundry` routes now send `max_completion_tokens`, and a
  provider's `max_tokens_param` setting still wins. Mistral Large streams its
  answer as typed parts with its thinking among them, so every streamed
  Mistral reply ended in an error; the gateway now joins the answer text and
  keeps the thinking out of it. Mistral on Foundry refuses temperature 0
  unless `top_p` is 1, which sent page reading to plain OCR and dropped video
  still notes; Foundry routes now send both.
- **Research steps however a model asks for them.** Mistral asks for research
  steps with a native tool call and no text, so its reply came back empty.
  Kimi K3 sometimes writes the request in its own tool markup, so the reader
  saw markup and no answer. Both are now read as the steps or questions they
  ask for, in chat and in Drafts. A call for something Aperture does not offer
  is reported to the model as unavailable, and the reply goes on. Tool calls
  on a turn that sent its own tools (a `/v1` client's, or the gateway's web
  search tool) are left alone, and no step can run that the turn was not
  already allowed.
- **Pictures reach more models.** Image attachments now go to Kimi K3,
  Mistral Large 4, and DeepSeek V4, which read images but report no
  capabilities on Foundry. Their earlier text-only generations are unchanged.
  Aperture decides this by the model name, so keep the model's own name in
  the deployment name.
- **Grok usage is recorded.** xAI Grok counts its reasoning tokens in the
  total but not in the completion count, so every Grok reply failed with
  "Provider usage could not be recorded exactly". When the reported reasoning
  count closes the gap exactly, those tokens now count as output. Any other
  mismatch still fails closed.
- **Sync Models keeps your context windows.** When a provider's model list
  reports no context window (most OpenAI-compatible `/models` answers report
  none), a sync blanked the value an owner had entered, which cut attachments
  to the small default budget. A sync now keeps it, and still takes a value
  the provider reports.
- **Tool approvals are checked again when the tool runs.** Approving an MCP
  tool records the user's consent to one run and has never granted access.
  Approving now requires that the user can use the tool at that moment, so a
  user who has lost access gets a 403 and the audit log no longer records an
  approval that could not have run. Starting the MCP server and each
  configured tool call read the live user and tool first. If an administrator
  removes the user from the tool's group, turns tools off for the user's
  groups, deactivates the user, or turns off or deletes the tool while the
  reply is still gathering context, the tool does not run, and the turn
  records it as skipped ("Not run: the user no longer has access to this
  tool"). One rule (`policy.tool_use_allowed`) decides all three checks: the
  group's tools policy, the tool's own access rules, and the Hermes grant.
- **A research step reads only addresses it was given.** A **read page** step
  now reads only an address the reply already holds: a search result, a link
  in the user's own messages or link list, a page already read, or a knowledge
  source's address. Text the model has read can tell it what to write, so an
  address of its own making could send what the reply knows to another
  server. The model is told why a page was refused, and the audit record
  names the host of each page a step asked for, read or refused.
- **Fixes.** A numbered list with a paragraph under each item showed "1." on
  every item; each item now keeps the number it was written with, and
  three-digit numbers get a wider margin. Two people typing in one shared
  slide could crash the editor of whoever was typing; it now stays up. After
  the Drafts assistant asked its questions, a word such as "start" or "images"
  in a question could turn an edit to a finished deck into a rebuild; an edit
  now stays an edit. A platform owner can sign in through an SSO configuration
  that a platform owner created, and a configuration a workspace
  administrator created or last edited never signs an owner in. A malformed
  run id in a chat run address is refused with 422, `round()` with infinite
  places is refused with a reason, and the Month-end variance recipe's caption
  says "the 3rd of each month", which is when it runs.
- **Running models on Azure AI Foundry.** Azure reports no context window
  for a deployment, so enter each chat model's context window in Models.
  Each deployment has a per-minute token limit set in Microsoft Foundry; a
  research-style reply used 8,000 to 34,000 tokens on Steward's pilot, and a
  reply over the limit fails with Azure's rate-limit message. Azure's content
  filter refused about one web-research reply in fifty there. Azure reports
  no cost with a reply, so its usage counts toward token budgets but never
  reaches a budget set in dollars. Aperture does not sync an Azure catalog;
  add each deployment as a model by name.
- **No migration, no new settings.** This release adds no database migration,
  no environment variable, no Compose service, and no new dependency. Only API
  and web code change, so rolling back to v0.5.23 is an image swap.
- **Not shown or tried yet.** The Azure AI Foundry fixes were proven live on
  S.F. Steward's Foundry resource; in Aperture they are covered by tests built
  from the response shapes those deployments sent, and Aperture's development
  instance has no Foundry provider. The README pictures, training lessons, and
  PDF guides are unchanged by this release.

## New Since v0.5.22

- **Research steps in chat.** Before it answers, a chat reply can ask the
  platform to search the user's knowledge again, search the web again, read a
  linked page, or work out a figure exactly. It may take up to four steps at a
  time and up to three rounds, and each step shows in the work trace. A step
  can only use what the message was already allowed: knowledge the user
  attached, web search the user switched on. Fast replies, `/v1` clients, and
  code edits take no steps. The audit log records `chat.research_steps` with
  each step's kind and count and the sources it added, never the search text.
- **Drafts asks before it writes.** With **Ask me when unclear** on, a
  drafting request for a document, deck, or spreadsheet first gets a short
  check. If something is open, the assistant shows the chat's question card
  under the request and writes with the answers. This adds one short model
  call to each drafting request; turn the switch off in the assistant's
  settings, or in chat's Send options, to skip it. The switch is shared with
  chat and remembered per user in this browser.
- **Research steps in Drafts.** A request that writes a document, deck, or
  workbook can take the same steps before it writes. They are listed in the
  draft chat when the draft arrives, not while it is being written.
- **Check.** A **Check** key in the document status bar lists blanks and
  placeholders, defined terms that are unused or undefined, references to a
  section or exhibit that is not there, and numbering that skips or repeats.
  It runs in the browser and uses no model. Section references are checked
  once a document numbers three sections, exhibits and schedules only when the
  document holds at least one of that kind (otherwise they are taken to be
  separate documents), and automatically numbered lists are not read.
- **Legal, finance, and consulting starting points.** Four agent templates
  (Contract Reviewer, Deposition Summarizer, Financial Analyst, Client Memo
  Writer), three automation recipes (Weekly matter status, Month-end variance
  commentary, Regulatory watch), a **Legal & business** group of AI actions in
  documents, and new slide and spreadsheet actions.
- **Fixes.** "Under 50 words" was read as a minimum and is now a limit. A
  linked page gave the model 1,000 characters and now gives 6,000. When web
  search is unavailable the reply shows that message at once instead of
  retrying for minutes as a dropped connection. Warning colors now have dark
  theme values.
- **No migration, no new settings.** This release adds no database migration,
  no environment variable, no Compose service, and no new dependency. Research
  steps and questions work with every provider because the model writes them
  as text; a model that ignores the instruction simply answers as before.
- **Not shown or tried yet.** Research steps and Drafts questions were
  exercised with a scripted stand-in model, not a real one, and the README's
  four new pictures use that stand-in. No training lesson or PDF guide covers
  research steps, Drafts questions, Check, or the new templates.

## New Since v0.5.21

- **Replies keep running when you leave.** A chat reply now runs on the server
  instead of inside the browser tab. Reload the page, close the browser, or
  switch to another chat, and the reply keeps going; come back and it picks up
  where it is, with its work trace, or shows the finished answer. **Stop** ends
  the run on the server. This also fixes "Unknown model 'agent-client-update'"
  after clicking away from a running chat: the reload had resumed the reply
  before the account's models loaded.
- **How runs are kept.** Live runs are held in the API process, which runs one
  worker in the published image; keep it that way, because a second worker or
  replica would not see the first one's runs. A finished run stays available
  to reattach for 30 minutes. Restarting or updating the API ends any run in
  progress, and the browser then continues that reply as a new request. New
  routes: `GET /api/chat/runs/{id}/events?after=N` and
  `POST /api/chat/runs/{id}/cancel`; `/api/chat/complete` takes `run_id` and
  `thread_id`. Drafts and automations do not use server runs yet.
- **Clarifying questions.** When a request is unclear, a chat reply can pause
  to ask up to three multiple-choice questions, one at a time, with a
  recommended choice marked. **Decide for me** lets the assistant choose and say
  what it assumed, and **Always decide for me** stops the questions. Answers
  continue the same reply, and its time leaves out the wait. Reply settings has
  a new **Ask me when unclear** switch, on by default and remembered per user in
  this browser. Questions work with every provider, apply only to streamed chat
  replies, and change nothing for `/v1` clients.
- **No migration.** This release adds no database migration and changes no
  stored row format; a paused reply is an ordinary saved message.
- **Training and the README do not show clarifying questions yet.** No lesson,
  PDF guide, or README picture covers the question card or the new switch.

## New Since v0.5.20

- **Share a draft and edit it together.** Documents, decks, and spreadsheets have
  a **Share** button beside the version label. Every draft starts private; choose
  **My group** (one or more of the owner's groups) or **Specific people**.
  Regular users can add members of their own groups, tenant administrators
  anyone in the organization except platform owners, and platform owners
  anyone. Group shares follow current membership, and a draft in a matter is
  shared only with people on that matter. Only the owner changes sharing,
  archives, deletes, or moves a draft, and each change writes a
  `draft.sharing_updated` audit event.
- **One live copy, merged edits.** A shared draft autosaves into a single live
  copy on the server, so its edits never spend the 200-version history. When two
  people edit at once, the later save merges: documents by paragraph and then by
  word, decks by slide and field, spreadsheets by cell. Where both changed the
  same words, the person saving last keeps their wording. Colored initials show
  who else is in the draft. **Save version** records who saved each version, and
  **Bring back** restores one for everyone. Private drafts keep the explicit
  Save version flow unchanged, and drafts shared with someone are never written
  to that person's browser cache.
- **Folders in Library > Knowledge.** Drop whole folders, several at once, or use
  **choose a folder**. A file's folder path is its identity: adding the folder
  again updates changed files in place (same document, so walls and citations
  stay), skips unchanged ones, and never brings back a file deleted in Aperture.
  Files deleted on the computer are not deleted in Aperture. **Keep in sync**
  (off by default, remembered per browser profile) re-checks kept folders when
  Aperture opens, every few minutes, and when the tab returns. Browsers without
  the folder access API (Safari, Firefox) can upload folders, and **Sync now**
  asks for the folder again. New routes: `POST /api/knowledge/{id}/folder-files`
  and `GET /api/knowledge/{id}/folders`.
- **Client-matter numbers.** A knowledge base takes an optional client-matter
  number when it is created or in its settings, and a chat takes one from the
  new **Matter** row in Send options. A number is an existing matter, so Data
  Retention finds a matter's chats by number, and Library search lists its
  knowledge bases. Typed numbers are saved for reuse.
- **Dictation with speech models.** Dictation and audio transcription now use
  `/audio/transcriptions` for Whisper and gpt-4o-transcribe models on
  OpenAI-compatible providers (Groq, OpenAI), Azure OpenAI deployments, and
  Azure AI Foundry's v1 route, alongside Gemini Flash models. Fast tiers are
  tried first, and a rate-limited or unreachable model hands the recording to
  the next one, up to three. Dictation had failed on OpenRouter's zero-data
  retention catalog once it no longer listed Gemini models. Azure AI Foundry
  speech is covered by tests but has not been run against a live Azure
  resource; check it on yours.
- **Migration 20261103_0029.** It adds `draft_shares`, `draft_live_states`, and
  `draft_revision_authors`, rebuilds no existing table, and changes no existing
  row. It runs when the API starts. Back up the data volume first; rolling back
  the images does not undo the migration.
- **Training and the README follow the changes.** The dictation lesson names the
  new error messages. The README screenshots and tour are recaptured from this
  interface and now show the Share dialog, a folder kept in sync, and the Matter
  row. Training lessons and PDF guides do not yet picture sharing, folders, or
  matter numbers, and the knowledge lessons still say to browse for files.

## New Since v0.5.19

- **The consoles fit the window you have.** Layouts answered to the window's
  width even though the sidebar takes 226 pixels of it, so Budget and Reports
  could run off the screen at some sizes. Grids now size to their own room, and
  tables and lists answer to the space the console really has. The same pass
  brought Delete back into the Users table at laptop widths, put audit trail
  times back in their column, and stopped a fade from veiling the last row of a
  list.
- **Export to Excel or CSV everywhere.** Every console export is now an **Export**
  button: choose **Excel workbook** or **CSV file**, pick dates or All dates, and
  download. The workbook is a real table with a frozen header and real dates, and
  text stays text. A CSV file keeps each value exactly as recorded, including text
  that looks like a formula, so use the workbook for files that will be opened in
  Excel.
- **Filter by one person or several.** The single person picker is replaced by
  checkboxes in Analytics, where no one ticked means everyone. On the API,
  `user_id` can repeat on the usage routes. One id outside what the viewer may see
  still answers 404 for the whole query.
- **The runtime log says what ran.** Each run shows its conversation or draft by
  name, who ran it, the model, and the provider, and a chat run opens its
  conversation. New `/thread-titles` routes on the platform and admin APIs supply
  those names, concealed like the prompts and limited to 100 ids per lookup.
  Opening a conversation from the log is not itself written to the audit trail.
- **Only real runs count.** The log used to take any event that carried a surface
  as a run, so flagged prompts and newly created or failed automations raised the
  Runtime events, Chat, and Drafts totals. Those totals can read lower after this
  update. The events themselves stay in the audit trail, and a finished automation
  is listed as **Automation**, since one automation can use several models.
- **Usage cards name people.** Activity and usage cards show full names and say
  what each count means.
- **No migration and no new settings.** Back up as usual before upgrading.
- **Training and the README follow the changes.** The admin and owner analytics
  and audit lessons are recaptured and re-narrated for Export and the checkbox
  filters, owner lessons say **Platform owner console** as the button does, and
  the three PDF guides are rebuilt. The README screenshots and tour are recaptured
  from this interface and now show spreadsheets. Other lessons teach the right
  steps but may still picture the earlier sidebar, Help blade, and account button.

## New Since v0.5.18

- **Attached files are kept and read like knowledge documents.** A file attached
  to a chat used to leave only a short preview behind, so the model saw its
  opening. The original now stays on the data volume
  (`chat_attachment_documents/`), so plan for that growth, and its text is indexed.
  A turn sends as much of a file as fits, up to a third of the model's context
  window or 200,000 characters, and every passage sent is screened by the input
  filters. File chips and sources open in the document viewer, and only the person
  who attached a file can open it. Kept files go with their chat, including under
  retention. No migration. Files attached before this release open as text and
  must be attached again before they can go to Drafts.
- **Edit an attached document in Drafts.** Asking for a change to an attached file
  offers **Edit in Drafts**, which opens it with its formatting. Whole-document
  edits come back block by block, so untouched text keeps its formatting. A Word
  blank drawn as a line stays a blank.
- **`#` brings the real document in.** Choosing a file or a knowledge base after
  `#` adds a block you can open before you send. A block holds only a pointer, so
  an ethical wall or a deletion reaches blocks already in chats, and access is
  checked on every turn. A base that fits the turn is read whole; a larger one is
  searched. The `#` menu now fits the room above the message box and folds into it
  when there is none.
- **The Drafts assistant matches chat.** Document, Deck, and Spreadsheet share
  chat's `#` picks, file blocks, and viewer, and citations reach the page as plain
  text such as `(Lease, p. 3)`, never as `[K1]`. Only `#` came over; `/ @ $ >` and
  Send options stay in chat.
- **Send options is redesigned and smaller.** On and Off switches, Fast, Balanced,
  and Smart for Reasoning, category tiles under Resources, and a Send now button
  that stays in place. Drafts keeps its Reasoning slider.
- **Consoles open from your Account panel.** Admin console and Platform owner
  console left the sidebar so more chats fit. Waiting model access requests now
  show as a count on the account card. That count never reached the page before
  this release, because the client dropped it, so administrators may see a backlog
  for the first time.
- **Carved panels.** The Help blade, both documentation panels, and the account
  button use the carved look: the panel stands still and its contents scroll
  beneath a fixed rim. Code and diagram toolbars wrap to the reply's width.
- **Fixes.** Chats on a retired model save again, so unpinning one sticks. Capture
  screen in a report takes a real picture of the page instead of a grey blur, and
  says so when no picture was taken. Guide PDFs are checked before they are saved,
  so a slow download can no longer leave a file that will not open. Rail switch
  thumbs sit centered on their labels.
- **Training follows the changes that alter a lesson's steps.** The Send options
  and message symbol lessons are recaptured, four admin and owner lessons are
  re-narrated, and the three PDF guides are rebuilt. Other lessons teach the right
  steps but may still picture the earlier sidebar, Help blade, and account button.

## New Since v0.5.17

- **Document viewer for knowledge sources.** Citations and Knowledge Library
  names open the document itself at the cited page. Uploads and connector syncs
  now keep the original file on the data volume (`knowledge_originals/`), so
  plan for that growth; documents indexed earlier still open, as text, at their
  cited passage until they are uploaded or synced again.
- The API image now includes headless LibreOffice (Writer, Calc, Impress), and
  grows by about 450 MB, to about 2.9 GB. It converts Office, RTF, and OpenDocument
  files on first view, one at a time, using up to
  `APERTURE_KNOWLEDGE_RENDITION_MEMORY_MB`
  (default 4096, minimum 2048) of address space, for at most
  `APERTURE_KNOWLEDGE_RENDITION_TIMEOUT_SECONDS` (default 120). No migration.
- Conversions run as the image's unprivileged `aperture-render` account, which
  cannot read the data volume, so the API must start as root to drop to it, as the
  shipped image does. If it runs under another `user:`, or the data directory can
  be entered by anyone else, documents open as text with a notice. Both compose
  files set `APERTURE_ENVIRONMENT=production`. A container started by hand with no
  environment defaults to `local`, where that refusal does not apply, so do not
  rely on it outside a laptop. `scripts/prove-rendition-image.sh` builds the image
  and proves the conversion sandbox inside it, on the LibreOffice it ships.
  A relative `APERTURE_APPLICATION_DB_PATH`, as `.env.example` ships it, is checked
  at the directory the database really uses.
- **Citations list only what the reply used.** A knowledge document appears as a
  source only when the reply cites it, and web results the reply did not cite
  are marked as consulted. Citations gain new stored fields. No migration, but
  the fields are forward-only: v0.5.17 refuses to load any chat row that holds
  them, so rolling back to v0.5.17 needs the data volume backup taken before the
  upgrade as well as the older images. This release reads rows from newer
  versions, so later field additions will not repeat this.
- **Search finds the passage that answers.** A term past three mentions in a
  passage no longer adds to its score, so naming what was asked beats repeating
  one word. Existing indexes need no rebuild.
- **Chat offers the slide deck editor for more requests.** Requests for slides,
  a deck, or anything PowerPoint are recognized by their grammar, including
  typos, and pasted text no longer triggers an offer as often.
- **Account drawer rebuilt.** Profile, workspace consoles, View as, security, API
  access, this month's usage, and archived chats share one design, and every
  item was validated. `GET /api/auth/me/usage-summary` is new. `POST
  /api/auth/api-key` now returns 409 over a live key unless the request sends
  `{"replace": true}`. The web and API images must ship together.
- **Drafts stays in view.** Documents scroll in their own pane above 560 px, so
  the page navigator and status bar stay on screen and the page count follows
  the scroll. Documents and decks use the same work trace as chat. Library file
  rows gain a Preview button that opens the document viewer.
- **The sidebar collapses with one smooth motion**, from a short bar on its edge.
- **Training covers everything above.** The library grows to 71 lessons with
  spreadsheets, checking sources, code in chat, editing tables and diagrams, and
  ethical walls, and 27 lessons are re-narrated. The three PDF guides are rebuilt.

## New Since v0.5.16

- **Spreadsheets in Drafts.** Drafts gains a third format beside Document and
  Deck: an Excel-style workbook with multiple sheets, a formula engine with
  hundreds of Excel functions, dynamic arrays, and structured table
  references, tables with a style gallery, pivot tables, charts, conditional
  formatting, data validation, filters, sorting, named ranges, notes, freeze
  panes, find, and column and row autofit. Workbooks open from and export to
  `.xlsx` and `.csv`, start from templates (budget, sales tracker, project
  plan, invoice, expenses, loan, inventory), keep saved versions with a
  side-by-side compare, and have a **Spreadsheet Assistant** that edits a
  selection or builds whole tables and shows its work trace. Chat requests for
  budgets, trackers, or tables offer **Build this as a spreadsheet?**.
- **Real PDF export.** The Export panel's new **PDF document** builds the file
  on the server: headless Chromium lays out the saved version offline with
  JavaScript off, and the API finishes it as **PDF/A-2b** with embedded fonts,
  searchable text, bookmarks from the headings, tagged structure, and a
  linearized file. Exports run as jobs with progress and **Cancel**, sized for
  documents of thousands of pages, and each one is audited as
  `draft.pdf_exported`. **Print / Save as PDF** is now **Print**.
- **Editable chat tables and Transfer.** Tables in chat replies can be edited
  in place (Tab and Enter move between cells; add or delete rows and columns;
  undo), and edits save into the reply. **Transfer to Drafts** asks for a Word
  document, slide deck, or spreadsheet and suggests one; a spreadsheet
  transfer puts each table on its own sheet with a frozen header.
- **Live work trace.** A reply's work trace reveals its steps one at a time
  while it runs, and the thinking row becomes **Thought for Ns** in place.
- **Phones.** Every screen fits an iPhone: no sideways scrolling or page
  zoom-out from wide tables or long links, larger touch targets, a fixed app
  bar on console pages, no iOS zoom when a field takes focus, and the
  selection toolbar below the highlight on touch screens.
- **Clean titles and menus.** AI-written chat and draft titles no longer show
  markdown, search snippets drop stray headings, and the remaining native
  dropdowns use the platform's themed select.
- One database migration, `20261029_0028`, adds the `spreadsheet` draft kind.
  On SQLite it rebuilds the draft tables with foreign keys off so every
  revision is kept; back up the data volume before upgrading as usual.
- The API image now includes Chromium's headless shell and metric-compatible
  fonts (Liberation, Carlito, Caladea, Noto Color Emoji) for the PDF export,
  so it is larger. Very long PDF exports need roughly 2–4 GB of memory.
  Optional settings: `APERTURE_DRAFT_PDF_EXPORT_SOURCE_MAX_MB`,
  `APERTURE_DRAFT_PDF_EXPORT_CONCURRENCY`, `APERTURE_DRAFT_PDF_EXPORT_QUEUE_MAX`,
  `APERTURE_DRAFT_PDF_EXPORT_TIMEOUT_SECONDS`, and
  `APERTURE_DRAFT_PDF_EXPORT_RETENTION_MINUTES`. Upgrading from v0.5.16
  changes both the API and web images.
- API and web images publish as `v0.5.18-dev`, `v0.5.18-test`, and
  `v0.5.18-main`. Stable `v0.5.18` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.15

- **Knowledge that keeps what files carry.** Uploads keep their own
  properties (Office core and custom properties, Microsoft Purview
  sensitivity labels, PDF and email headers, photo EXIF without location),
  and connectors add Box metadata, SharePoint columns, Google Drive
  properties, and iManage profile fields. Properties are searchable and shown
  beside every cited passage. Extraction also keeps Word headers, footers,
  footnotes, and comments, slide speaker notes, PDF reviewer comments and
  filled form fields, and email attachments.
- **Handwriting and pictures.** Scanned pages, stamps, and handwriting are
  read by the workspace's best image-capable model (for example Gemini Flash
  on OpenRouter or GPT-4.1 on Azure AI Foundry), metered as `knowledge-ocr`,
  with Tesseract as the fallback. Each knowledge base can switch this off to
  keep pages on the server.
- **Ethical walls.** A file whose metadata has an **Ethical wall** or
  **Information barrier** field naming a group is limited to that group's
  members, administrators and platform owners included; administrators can
  also set a wall per document. A wall naming no known group admits nobody.
- **Web sites, not just pages.** Adding a web page can bring in the linked
  pages of the same site (robots.txt and sign-in pages respected, up to 100
  pages), cite each exact page, and, when a question needs a page that was
  not read up front, look it up on that site live (its links and its own
  search box) and cite it without storing it.
- **Code in chat.** Code blocks are colored with highlight.js, can be edited
  in place and saved into the message, and offer **AI edit** on a highlighted
  selection with a line-by-line review. **Download** names the file from its
  contents, and HTML previews open in a canvas at the right edge.
- **Diagrams and work trace.** Structure diagrams gain eight themes,
  connector and corner styles, draggable cards, bendable arrows, per-card
  colors, and **Reset layout**; PNG, Word, and Drafts exports keep the font
  chat used. A work trace shows what a reply is doing while it streams.
- **Decks and Drafts.** Decks gain seven theme designs and statement,
  big-number, and picture-with-bullets layouts. The Export panel starts with
  **Save your edits first** when edits are unsaved, one save status sits
  beside **Insert** in both document and deck toolbars, and the visual
  redline is restyled and draws fill-in blanks as lines.
- **Carved controls.** Dropdowns, code blocks, and the Transfer to Drafts
  button use the carved tactile style, and dark-mode wells are deeper.
- Fixes: Word export downloads the document when the browser or desktop host
  refuses file-system access instead of leaving an empty file, a saved
  version no longer reads **Editing** right after saving, and inline AI
  edits keep blank lines.
- No database migrations. Optional settings:
  `APERTURE_KNOWLEDGE_VISION_OCR_ENABLED` (default on),
  `APERTURE_KNOWLEDGE_VISION_OCR_MAX_PAGES`,
  `APERTURE_KNOWLEDGE_VISION_OCR_CONCURRENCY`, and
  `APERTURE_KNOWLEDGE_VISION_OCR_MODEL`. Upgrading from v0.5.15 changes both
  the API and web images.
- API and web images publish as `v0.5.16-dev`, `v0.5.16-test`, and
  `v0.5.16-main`. Stable `v0.5.16` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.14

- **Optional WorkOS sign-in with your own account.** Single sign-on can now
  run through WorkOS AuthKit: choose **Protocol › WorkOS AuthKit** in
  **Platform console › Org Settings › Single Sign-On** (or **Identity
  provider › WorkOS (AuthKit)** in **Admin console › SSO**) and enter your
  own WorkOS client ID and API key, plus an optional organization ID. The
  sign-in screen shows **Sign in with WorkOS**, the typed email prefills the
  WorkOS page, **Test connection** checks the key, client ID, and
  organization with WorkOS, and WorkOS role slugs map to workspace groups.
  The code is redeemed server side with PKCE and the WorkOS access token is
  verified before the usual domain, provisioning, MFA, and enforcement rules
  apply. Nothing is shared: every deployment uses its own WorkOS account, and
  a deployment that never saves WorkOS keys never contacts WorkOS. Setup and
  design are in `docs/WORKOS_SSO.md`.
- **Training for the current interface.** Every walkthrough in Help and in
  the consoles' Documentation was recaptured from the current interface:
  the warm light palette, tactile buttons and toggles, and the Aperture Chat
  wordmark and icon. The library now holds 65 lessons and 704 scenes (about
  170 minutes); 31 narration tracks were regenerated and checked against
  their scripts with speech recognition.
- **Nine new lessons.** Users: **Report a problem and follow it up**,
  **Hand a chat request to Drafts**, **Open a Word or PDF file and keep its
  formatting**, **Start from a template and set the page layout**, and
  **Edit slides: layouts, pictures, and text**. Administrators: **Manage
  workspace connectors** and **Work reported problems in Reports**. Platform
  owners: **Share reports with the Aperture Chat maintainers** and **Single
  sign-on with WorkOS**.
- **Lessons that follow the current layout.** Connector setup is taught in
  **Admin console › Connections**, and the owner lesson is now **Policies,
  budget, and the connector ceiling** (Off for all / Allow all). Branding
  teaches the separate Logo and Icon cards; the deck lesson teaches the slide
  panel and fit check; knowledge, tools, agents, groups, policies, SSO, and
  alerts lessons show the current locks, permissions, and templates.
- **Guides.** The User, Administrator, and Platform Owner PDFs are
  regenerated with sections for every new lesson (including **Single
  sign-on: WorkOS AuthKit with your own account**), the current tab counts and
  permissions, and the shipped icon on the cover. The README screenshots and
  product tour show the current interface.
- Fixes: bold text in an automation's run output no longer renders as
  separate headings, the Tools library's MCP Servers and Prompt Library
  notices point to **Admin console › Connections › Connectors**, and new SSO
  configurations keep the display name you type.
- No database migrations. WorkOS needs no environment variables: owners
  enter their keys in Single Sign-On. `APERTURE_WORKOS_API_BASE_URL` exists
  only to point tests at the WorkOS emulator. Upgrading from v0.5.14 changes
  both the API and web images.
- API and web images publish as `v0.5.15-dev`, `v0.5.15-test`, and
  `v0.5.15-main`. Stable `v0.5.15` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.13

- **Problem reports become support tickets.** **Help › Report a problem**
  files a problem, idea, question, feedback, or security concern with an
  optional screenshot (choose, paste, drop, or capture the screen) and
  opt-in technical details that show exactly what they add. Each
  organization numbers its tickets, and the reporter's unfinished draft
  survives closing the drawer.
- **A Reports tab to work them.** Admins (in the Admin console) and owners
  (in the Platform console) set status, priority, type, and assignee, reply
  publicly, add internal notes reporters never see, and filter to **Needs
  reply**. Tenant admins see only the people they administer. Every change is
  audited under `support.*`, and the new **Support-reports template** in
  **Alerts** emails admins about new tickets, replies, and reopens.
- **Reporters follow their tickets.** **Help › My reports** shows public
  replies, status changes, and GitHub progress, with a dot on **Help** for
  news. Reporters can reply while a ticket is open and reopen it once it is
  resolved or closed. With SMTP configured they are also emailed.
- **Optional sharing with the maintainers.** Owners can send a redacted copy
  of a ticket to the community hub, which files it as a GitHub issue on the
  project repository and reports its status back, so no deployment needs a
  GitHub token. **Review each report** is the default: nothing leaves until
  an owner reviews and sends it. **Share automatically** and **Off** are in
  **Platform console › Reports › Settings**. Personal data, people and
  organization names, private hostnames, and token-like strings are replaced
  with placeholders before sending; security concerns and screenshots never
  leave. See [Support tickets](SUPPORT_TICKETS.md).
- **Write in Drafts from chat.** When a chat message asks for a document or a
  slide deck, an inline card offers **Write in Drafts** or **Continue in
  chat**. Drafts starts the document or deck with the same model, web,
  knowledge, files, and earlier conversation, with no retyping.
- **Inline AI edits keep the formatting.** When an instruction does not ask
  for a new look or shape, such as "fill the blank lines", only the changed
  words are written back into the original text, so tab stops, underlines,
  and blank-line fields from imported Word documents survive. The **Edit with
  AI** composer follows the workspace accent.
- **Tactile controls.** Buttons and toggles across the platform share the
  Drafts Document/Deck rail style: choices sit in a recessed track with the
  selected one lit, primary actions are lit keys, and everyday buttons press
  in. Panels, menus, and dialogs have crisp edges. Layout is unchanged.
- Fixes: Drafts with a long, request-derived title no longer stay **Local
  only — server save failed** (titles are clamped to the 240-character
  limit, and subjects stop at the first sentence); Word exports with long
  titles no longer save as empty files from Chrome's save picker; a reply a
  provider withholds with its content filter is reported as an error that
  names the provider instead of being saved as the document; and history
  papers are no longer formatted as legal instruments.
- New setting: `APERTURE_SUPPORT_HUB_URL` (default
  `https://chat.aperturechat.com`) names the community hub. Leave it blank to
  turn hub sharing off; nothing is sent while sharing is in review mode until
  an owner approves a report.
- Database migration `20261021_0027` adds the ticket fields, ticket timeline,
  hub link, support settings, and hub intake queue. Existing reports become
  **Received** tickets marked as seen. Back up the data volume before
  upgrading; rolling back to v0.5.13 needs that backup as well as the older
  images.
- Training videos and guide PDFs show the earlier report form and control
  style until the next training recapture.
- API and web images publish as `v0.5.14-dev`, `v0.5.14-test`, and
  `v0.5.14-main`. Stable `v0.5.14` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.12

- **Connectors move to Admin → Connections.** Workspace admins manage their
  own workspace's connectors there (the switch, credentials, Test, and the
  Google Drive workspace sign-in), and platform owners use the same panel.
  The Connectors panel is no longer in **Platform → Org Settings**.
- **Hide a cloud source without turning it off.** Each of Google Drive,
  OneDrive / SharePoint, Box, and iManage has a **Hide** button that takes it
  out of the chat and Drafts attach menus for that workspace. Knowledge sync
  keeps working on its credentials, and the cloud attachment API refuses a
  hidden source. When every source is hidden, the attach menu drops its
  "Attach from source" heading.
- **The owner keeps the deployment ceiling.** Turning a connector off in the
  platform catalog still turns it off for every workspace: tenant admins see
  "Off for all workspaces" and cannot reopen it, and owners get an **Off for
  all / Allow all** control on each row. Web search, MCP, and Prompt Library
  switches are read per workspace everywhere, including the OpenAI-compatible
  `/v1` routes and automation steps.
- **Risky self-service is off for regular users by default.** Adding their
  own MCP connections (**Can build tools**), API sources (the new **Can add
  API sources** grant, which also needs **Can build knowledge bases**), and
  Hermes agents and connections (**Can use Hermes companion**) stay off for
  standard users until a tenant admin grants them per group. Ungranted
  controls are shown locked with an explanation. MCP connections shared by
  admins stay usable, and admins and owners keep Hermes access to build and
  test profiles. Revoking API sources pauses their refreshes and keeps what
  was already indexed.
- **Tighter boundaries.** A user's own knowledge base can no longer sync
  through a workspace connector's account; custom script tools, including
  test runs, are admin-only, and a standard user's older script can be paused
  or renamed but only an admin turns it back on; Hermes memory authors see
  and delete only memories from their own chats, and a private Hermes profile
  keeps what it learns as its own memories instead of tenant-wide skills.
- Fixes: editing an automation's steps no longer returns a 500 error.
- No database migrations. The connector `hidden` flag and the
  `api_source_authoring` group permission are forward-only: an older image
  rejects records that contain them, so rolling back to v0.5.12 needs the data
  volume backup taken before the upgrade as well as the older images.
- The owner "Policies, budget, and connectors" lesson and the admin
  Connections lesson still show connectors under Org Settings until the next
  training recapture.
- API and web images publish as `v0.5.13-dev`, `v0.5.13-test`, and
  `v0.5.13-main`. Stable `v0.5.13` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.11

- **Deck panels slide out from the left.** In the Drafts deck editor, **Add
  slide**, **Change layout**, **Slide picture**, and **Edit slide with AI**
  open as one panel along the editor's left edge instead of popping up from
  the bottom. Each has a close button and closes on Escape, the slide moves
  over so it stays in view, the panel's width can be dragged and is
  remembered, and on phones the panel fills the screen. The layout gallery
  shows live previews with jump buttons for each group. Themes, brand
  templates, deck starters, and slide backgrounds are unchanged.
- **Slide text formatting toolbar.** Clicking into slide text shows a small
  toolbar above the box: Ask AI, font size steps and a size list, bold,
  italic, underline, strikethrough, theme colors, list level, and clear
  formatting. Highlighted text formats only that text; with nothing
  highlighted the whole box is formatted. Shift+Cmd/Ctrl+> and < step the
  size, Alt+F10 moves into the toolbar, and the toolbar warns when text no
  longer fits its box. Formatting carries into the PowerPoint export.
- **Slide pictures.** The picture panel previews the picture in its slide,
  takes uploads, drag and drop, or a description to search the web with
  and choose from the results, and has editable alt text that is exported to
  PowerPoint. A slide whose layout has no picture is offered layouts with a
  picture that keep its text.
- **Text shrinks to fit, and AI decks check their own fit.** A text box that
  holds more than it can show shrinks its text on the slide, and the
  PowerPoint export opens with the same shrink. After the AI writes or revises
  a deck, and before an **Edit slide with AI** suggestion is shown, every box
  is measured the way the editor and export draw it; overflowing slides go
  back to the model with what is too large (at most two rounds, kept only when
  they measure better). Deck prompts now state each box's capacity, and every
  deck prompt is kept free of long-document instructions.
- **Open in editor keeps Word and PDF formatting.** A Word or PDF file opened
  as a draft keeps its paper size, margins, fonts and sizes, line and
  paragraph spacing, alignment, indents, tab stops, tables, lists, and its
  headers, footers, and page numbers, including a different first page. Word
  files are read in the browser. PDFs are converted by the new authenticated
  `POST /api/drafts/document-import/pdf` route, which stores nothing and is
  capped at `APERTURE_DOCUMENT_IMPORT_UPLOAD_MAX_MB` (default 40). Headers and
  footers are drawn on every page of the editor, and the Word download and
  print use the document's own page setup.
- **Real document templates.** Drafts templates are set in proper formats
  (legal agreement, letter, memorandum, court filing, business report,
  academic paper, screenplay, and standard document) with numbered clauses,
  signature blocks, and exhibits where they belong. **Legal Contract** is now
  a complete services agreement, and **Mutual NDA** and **Contract
  Amendment** are new. Choosing a template on a blank draft places it;
  choosing one on an existing draft restyles its layout without changing its
  text.
- **Layout in plain English.** Asking the assistant for a layout such as
  "Times New Roman 12 pt, double spaced, 1-inch margins, page numbers at the
  bottom center" sets the page exactly. A request that asks only for layout is
  applied in the editor without a model call.
- **Platform Branding takes a separate logo and icon.** **Platform → Org
  Settings → Platform Branding** has Logo and Icon cards (upload, drop, or an
  https URL, and Remove). Full-width spaces show the logo; the browser tab,
  collapsed sidebar, and home-screen install icon show the icon. Wide art is
  never squeezed into an icon, and the platform name is optional so a logo
  that contains the name can stand alone.
- **New default Aperture Chat wordmark and icon** for the sidebar, sign-in,
  favicon, and install icons, and a warmer single-tone light palette. Dark
  mode is unchanged. Existing uploaded branding is kept.
- Fixes: a Markdown line of four or more underscores is a fill-in line, not a
  page break; `###` headings keep their level; template matching uses whole
  words; signature lines follow margin changes; pages no longer keep
  repaginating after edits; Word exports no longer end with a blank page after
  a final table; editing a bulleted slide box keeps its bullets and levels;
  and PDF processing is serialized so knowledge OCR and PDF imports cannot
  crash each other.
- No database migrations and no deck or draft schema change. Draft saves now
  accept table column widths and the spacing, border, and indent styles that
  imported documents carry; rolling the API back to v0.5.11 would make stored
  draft revisions that contain them fail its content check.
- Training videos, PDF guides, and README screenshots still show the previous
  deck panels and logo; they are recaptured separately.
- API and web images publish as `v0.5.12-dev`, `v0.5.12-test`, and
  `v0.5.12-main`. Stable `v0.5.12` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.10

- **Diagrams render reliably everywhere.** Chat, hover previews, Drafts,
  automation output, and drafts created by automations now make the same
  decision about every diagram block, so a diagram that draws in chat draws
  the same way after **Transfer to Drafts**, export, or reload.
- Diagrams the model writes in other notations are drawn instead of shown as
  code: Graphviz (`dot`), PlantUML, arrow chains (`A → B → C`), numbered
  **Layer**/**Step** lists, and box-drawing art are converted to Mermaid.
  Mermaid sources are normalized before rendering (model `%%{init}%%` and
  theme directives are dropped and `classDef` colors map to the palette by
  meaning), and common syntax mistakes are repaired only when Mermaid rejects
  the original.
- **One visual theme** for Mermaid charts, structure charts, timelines, mind
  maps, and fallbacks, in light and dark mode. Timelines and mind maps use
  Aperture's own renderers, which keep every word of each label (Mermaid's
  mind map dropped words before parentheses and misplaced text).
- **Drafts keep their diagrams.** Saving a draft preserves diagram figures and
  their source, so a diagram can still be edited later; edits to a converted
  drawing are saved back as Mermaid. Drafts created by automations turn
  diagram blocks into diagrams when they open. Diagram images are drawn at 2×
  for sharp print and Word export, and converting a draft to slides carries
  rendered diagrams as image slides.
- Automation run output renders formatting, tables, and diagrams the way the
  chat it is delivered to does, instead of plain text.
- Models are told to draw every visual as a structure chart or Mermaid block,
  never as text, and not to append JSON or YAML metadata blocks to prose
  answers unless asked.
- Code and diagram toolbars use the interface font again (they had fallen back
  to the monospace font).
- No database migrations. Draft saves now accept `figure` and `figcaption`
  with validated `data-diagram-*` attributes; rolling the API back to an
  earlier release would make stored draft revisions that contain diagram
  figures fail its content check.
- API and web images publish as `v0.5.11-dev`, `v0.5.11-test`, and
  `v0.5.11-main`. Stable `v0.5.11` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.9

- **Personal Data Protection** (**Admin → Policies**) conceals Social Security
  numbers, card and bank numbers, contact details, health identifiers, secrets,
  and other personal data in chats, model replies, User Prompt Activity,
  feedback, alerts, tags, memories, search, and the Elastic export. Each value
  becomes a typed placeholder such as `⟦SSN⟧`. **Hide values from the model
  too** also conceals prompts and attached file text before the provider call.
  Detection runs inside the deployment and uses checksums (Luhn, SSA ranges,
  ABA, IBAN, VIN) to reject look-alikes. Off by default.
- **Training Datasets** (**Admin → Datasets**) captures de-identified ratings
  and corrections, routes them by practice area, department, and kind of work,
  and lets administrators review examples and download `sft`, `preference`,
  or `kto` JSONL bundles for fine-tuning an open-weight model. Sensitive chats
  and excluded groups are never captured, and examples follow their chat
  through deletion and retention. Off by default.
- **Hardening:** the PII/HIPAA content-filter preset adds ITIN, passport,
  driver's license, Medicare MBI, VIN, address, and IP rules; card and routing
  rules are checksum-verified; filters match through zero-width and full-width
  evasion; attached file text is now screened by input filters; streamed
  `/v1/chat/completions` responses pass output filters; and memory refuses
  identity, financial, health, and credential data.
  See `docs/PRIVACY_AND_TRAINING_DATA.md`.
- **Training** is rebuilt so every one of the 53 lessons runs a complete loop,
  from the first click to a visible result, and covers every path the product
  offers. Each lesson now has a written guide beside the video with **Before
  you begin**, **Step by step**, **Check it worked**, and **Troubleshooting**
  tabs, instruction cards for steps outside the product, and the libraries are
  grouped into curriculum tracks. All narration and about 450 frames are new.
- **Single sign-on** training becomes a five-lesson track: an end-to-end setup
  against a real identity provider, **Microsoft Entra ID**, **Okta**, and
  **Google Workspace** with the built-in presets, and a go-live lesson that
  maps groups, enforces SSO, and shows the expected refusals.
- Three new lessons teach the privacy features: **Protect personal data** and
  **Build training datasets from ratings and corrections** for administrators,
  and **Personal data in your chats** for users (56 lessons in total).
- The user, administrator, and owner guides are regenerated with each lesson's
  written procedure (78, 124, and 178 pages). `docs/TRAINING.md` documents the
  training methodology.
- **SSO fixes:** the SSO panel now shows an absolute redirect URI in
  same-origin deployments (it previously showed a relative path that identity
  providers reject), and the OIDC token exchange prefers
  `client_secret_basic`, retrying once with `client_secret_post` when the
  provider answers `invalid_client`. Okta apps configured for basic
  authentication now complete sign-in.
- This release adds one database migration (`20261004_0026`, personal data
  policies, training datasets, and training examples). Back up the complete
  application data volume before upgrading.
- API and web images publish as `v0.5.10-dev`, `v0.5.10-test`, and
  `v0.5.10-main`. Stable `v0.5.10` and `latest` promote inspected test images
  without rebuilding.

## New Since v0.5.8

- **Elastic Analytics** moves from server-only settings to **Platform → Org
  Settings → Elastic Analytics**: an endpoint or Elastic Cloud ID, a vaulted
  API key, and an index prefix, with **Save and check**, connection checks,
  **Sync now**, and **Re-send everything**. The export now sends five streams
  (audit, usage, chats with their messages, uploaded documents, and users).
  Tags, legal holds, archiving, matters, and retention state stay current, and
  deleted chats and users are flagged rather than erased. The
  `APERTURE_ELASTIC_URL`, new `APERTURE_ELASTIC_CLOUD_ID`, and
  `APERTURE_ELASTIC_API_KEY` server values remain fallbacks for blank fields.
- **Alerts** can email on chosen prompt detections. A **Prompt-injection
  template** and an **Only these detections** filter target one detector,
  rules that could never fire are rejected, and emails name the detection
  without including the flagged text. SMTP now verifies the relay's TLS
  certificate, adds `Date` and `Message-ID` headers, and retries failed
  deliveries with backoff. `/v1/responses` prompts are scanned like chat
  prompts, and **Send test email** waits until SMTP edits are saved.
- **Audit** dashboards for administrators and owners group signals by what
  needs attention, add **Audit Insights** trend charts, and open the matching
  records from any chart mark or signal row.
- **Drafts**: the paperclip's **From this device** menu adds **Open in
  editor**, which opens a Word, Markdown, or text file as the document or a
  PowerPoint file as the deck.
- Training adds the owner **Elastic Analytics export** lesson and refreshes the
  owner and administrator audit and alert lessons and the **Draft documents**
  lesson, with new narration and screenshots. The user, administrator, and
  owner guides are regenerated.
- This release adds one database migration (`20261002_0025`, Elastic export
  stream cursors). Back up the complete application data volume before
  upgrading.
- API and web images publish as `v0.5.9-dev`, `v0.5.9-test`, and `v0.5.9-main`.
  Stable `v0.5.9` and `latest` promote inspected test images without rebuilding.

## New Since v0.5.7

- **Session details** (ⓘ in a chat's top bar) now ends with a **Symbol
  shortcuts** list of the five characters you can type in the message box
  and what each one pulls in: `/` prompts and MCP connections, `@` agents,
  `#` knowledge bases and files, `$` skill files, and `>` automations.
- **Chat Feedback** rows in the administrator and owner consoles show the
  reply as readable text. Markdown, HTML tags and entities, and math source
  are flattened (for example, `E=mc^2` reads as E=mc²).
- The **Composer symbol shortcuts** lesson is renamed **Symbol shortcuts:
  / @ # $ >** and grows from four scenes to seven, one per symbol menu plus
  the Resources browser. **Session details and context** gains a scene for
  the new list. Both are re-narrated with new screenshots, and the user,
  administrator, and owner guides describe what each symbol menu does.
- This release adds no database migrations. Back up the complete application
  data volume before upgrading as usual.
- API and web images publish as `v0.5.8-dev`, `v0.5.8-test`, and `v0.5.8-main`.
  Stable `v0.5.8` and `latest` promote inspected test images without rebuilding.

## New Since v0.5.6

- Drafts has one **Edit with AI** composer for documents and slides. Select
  text and choose **Ask AI** (or press Ctrl/⌘+J) to rewrite a passage, or
  place the cursor to write new text there. Actions, tones, translations, or a
  typed instruction stream a suggestion you review as **Changes** or
  **Result** before choosing **Replace**, **Insert below**, **Try again**, or
  **Discard**; follow-up instructions refine the same suggestion. Nothing
  reaches the page until you accept it, and accepted edits appear in the AI
  edit trail.
- In decks, **Edit slide with AI** rewrites a whole slide (improve, punchier,
  shorter, speaker notes, better layout, split into two, spelling, tone, or
  translation) and shows before/after thumbnails before **Apply to slide**.
- The document editor adds a floating selection toolbar, a `/` command menu,
  Markdown shortcuts, find and replace, a heading outline, and a status bar
  with page, word, character, and reading-time counts and zoom from 50% to
  200%. Tables and pictures get their own toolbars; picture size and
  alignment carry into Word export. Pasted content keeps its structure but
  drops the source's fonts and colors, and heading sizes now step down
  properly from Heading 1 to Heading 3. A keyboard shortcut list opens from
  the status bar.
- The deck editor adds a **Layouts** and **Themes** strip above the slide,
  a **Deck starters & brand themes** drawer, a slide sorter, snapping guides
  for text boxes, and **Presenter view** with a timer, next slide, and notes.
- The Drafts assistant rail shows a status line, context chips, and starter
  requests, with **Document history** at its top. On narrower screens it
  becomes a drawer that opens from a pull tab on its edge. History entries
  show whether each item is a document or a deck.
- Fixed: asking AI to edit a passage near words like "source" or "current"
  no longer forces a web search, which had caused errors and repeated
  retries.
- The **Draft documents**, **Build a slide deck**, and **Save, organize, and
  recover your drafts** lessons are re-narrated with new screenshots, and the
  user, administrator, and owner guides and README images are refreshed. The
  deck AI image frame still shows the earlier toolbar.
- This release adds no database migrations. Back up the complete application
  data volume before upgrading as usual.
- API and web images publish as `v0.5.7-dev`, `v0.5.7-test`, and `v0.5.7-main`.
  Stable `v0.5.7` and `latest` promote inspected test images without rebuilding.

## New Since v0.5.5

- The sign-in screen is simpler. Under the Sign in button there is one
  "Trouble signing in?" link and a "New to <workspace>?" section with a
  full-width Request access button, replacing the old "Need an account?" row,
  which looked clickable but was not, and a separate help block. The screen
  also gets a softer backdrop and brand accents, and the access request form
  wording is fixed.
- The access and sign-in walkthrough now starts on the sign-in page, with new
  scenes for opening the workspace address and finding Request access. Its
  narration and screenshots are refreshed, along with the README sign-in image.
- Aperture Chat is now released under the MIT License (replacing the Aperture
  Chat Community Source License 1.1), and `NOTICE.md` is no longer part of the
  release bundle. `SECURITY.md` lists a direct security contact email.
- This release adds no database migrations. Back up the complete application
  data volume before upgrading as usual.
- API and web images publish as `v0.5.6-dev`, `v0.5.6-test`, and `v0.5.6-main`.
  Stable `v0.5.6` and `latest` promote inspected test images without rebuilding.

## New Since v0.5.4

- Agents and Automations are redesigned. Agent cards show the model, who can
  use the agent, attached knowledge and tools, and a readiness check. Start
  from a template, duplicate, search, and filter. New agents no longer start
  with knowledge, templates, or skills pre-attached.
- An automation step that uses an agent now applies that agent's instructions,
  skills, and knowledge (agent tools remain chat-only). Results are delivered
  to a new chat or a new draft, and every run, including Run now, is recorded
  in a run history of the last 10 runs.
- Each schedule has its own time zone and a live preview of its next runs.
  Invalid cron expressions are rejected when an automation is saved or enabled
  instead of silently never firing, and a scheduled automation pauses itself
  after three failed runs in a row.
- Library Knowledge and Tools share the Agents design. A knowledge base can
  combine uploaded files, web pages, and API sources (GET or POST with an
  optional credential or provider sign-in). Sync re-fetches web pages and API
  sources and leaves uploaded files untouched; API requests pass the outbound
  guards and refuse redirects so credentials never follow them.
- Uploads become keyword-searchable as soon as their text is extracted, and a
  background worker adds semantic vectors afterwards. The Library shows
  indexing progress and upload limits, and scanned pages are OCR'd in parallel.
  Optional settings: `APERTURE_KNOWLEDGE_DENSE_BACKGROUND`,
  `APERTURE_KNOWLEDGE_EMBEDDING_THREADS` (now defaults to half the CPU cores,
  between 2 and 4), and `APERTURE_KNOWLEDGE_OCR_WORKERS`.
- MCP connections are tested before they are saved, and a saved access token
  can be cleared. Changing a local (stdio) server's launch command stays
  platform-owner-only. Chat sends only the tools the current user may run, so
  one restricted tool no longer fails a whole Agent-mode reply.
- Refreshed README screenshots and product tour for the current interface.
- This release adds no database migrations. Back up the complete application
  data volume before upgrading as usual.
- API and web images publish as `v0.5.5-dev`, `v0.5.5-test`, and `v0.5.5-main`.
  Stable `v0.5.5` and `latest` promote inspected test images without rebuilding.

## New Since v0.5.3

- The sidebar is simpler: Search sits under New chat, Agents and Library have
  their own entries, and chat history lives under a CHATS heading that each
  person can hide. A single More actions menu on each chat pins, moves, or
  archives it. Console links, Help, and the theme buttons sit at the bottom.
- Unread markers follow a read position saved with each account, so chats read
  in one browser no longer appear unread in another.
- Release-update notices remain visible only to platform owners. The admin
  role picker matches the rest of the console.
- Refreshed user, administrator, and owner training screens, narration, and
  downloadable PDF guides for the new sidebar.
- Back up the complete application data volume before upgrading. This release
  adds the chat read-position migration, which marks existing chats as read
  through their latest message. Image rollback does not undo migrations.
- API and web images publish as `v0.5.4-dev`, `v0.5.4-test`, and `v0.5.4-main`.
  Stable `v0.5.4` and `latest` promote inspected test images without rebuilding.

## New Since v0.5.2

- Added tenant-scoped chat retention governance with previewed policies, explicit
  enablement, classification review, named legal holds, and scheduled cleanup.
  Existing installations keep automatic deletion disabled until an administrator
  enables it; Forever and legal holds take precedence over automatic deletion.
- Added an atomic deletion ledger so stale workspace saves cannot restore deleted
  conversations, while retaining uploads referenced by surviving chats.
- Refined the owner and admin consoles, retention navigation, search-index controls,
  and first-run routing; removed the redundant platform setup wizard.
- Refreshed user, administrator, and owner training decks, narration, screenshots,
  and downloadable PDF guides for the current application.
- Includes all v0.5.2 drafting, model-access, search, and workspace improvements
  listed below, which were previously available on the development branch.
- Back up the complete application data volume before upgrading. This release
  includes the retention deletion-ledger migration, plus the v0.5.2 migrations
  when upgrading from v0.5.1. Image rollback does not undo database migrations.
- API and web images publish as `v0.5.3-dev`, `v0.5.3-test`, and `v0.5.3-main`.
  Stable `v0.5.3` and `latest` promote inspected test images without rebuilding.
  See [retention scope and behavior](RETENTION.md) before enabling cleanup.

## New Since v0.5.1

- Draft history reliably opens saved documents and decks, with visible loading
  and retry states. Restored documents automatically rebuild page breaks and
  show page counts outside the editable body; generated page labels are removed.
- Deck editing offers more starting layouts and theme previews while preserving
  slide content. Model favorites and selection controls fit the drafting rail.
- Local-work reminders can be cleared without deleting drafts or chats, or hidden
  for an account in a browser. Archived drafts leave the reminder list.
- Model access explanations, request tracking, and administrator decisions make
  provider and policy restrictions easier to understand without bypassing them.
- A guided platform setup view, persistent workspace routes, and searchable
  commands improve navigation and configuration.
- A tenant-scoped relational search index supports global search and owner
  rebuild/status controls while retaining live-record authorization checks.
- Document and deck storage, model-access requests, and the search index add
  database migrations. Back up the complete application data before upgrading.
  The SQLite deck migration preserves existing draft revisions; schema rollback
  and image rollback do not restore data that was lost before this fix.
- API and web images publish as `v0.5.2-dev`, `v0.5.2-test`, and `v0.5.2-main`.
  Stable `v0.5.2` and `latest` promote the inspected test images without rebuilding.

## New Since v0.5.0

- Optional theme schedules switch between light and dark mode at the times
  chosen by each user. The schedule control shares the existing theme row.
- Dictation uses a faster transcription path and avoids repeated model discovery
  on each recording, reducing the delay after stopping.
- Send options brings reply settings and searchable resources into one compact
  menu. MCP connections have one selection state and one summary, with clear
  in-chat shortcut guidance and layouts that fit phone screens and keyboards.
- The mobile composer places attachment and active-tool controls together,
  keeping the full toolbar on one row when space permits.
- Model favorites stay available on each row, search previews render safe
  Markdown, and theme changes honor reduced-motion preferences.
- Access and sign-in guidance is available before login without discarding the
  access request form. The signed-in Help playlist begins with chat guidance.
- API and web images are published as `v0.5.1-dev`, `v0.5.1-test`, and
  `v0.5.1-main`; stable `v0.5.1` promotes the inspected test image pair.
- No new database migrations are introduced in this patch release.

## New Since v0.4.7

- Version 0.5.0 brings the latest workspace, training, document, and slide-deck
  changes into one release, including MLA layout, cleaner reference styling,
  draft history preview/archive/delete, and compact formatting controls.
- Section switches use a shared sliding indicator and stable positioning.
  Mobile switches, status labels, user actions, model search, and prompt
  dialogs now fit compact screens; chat tools have a dedicated chip row.
- Training videos offer an explicit fullscreen control and expand when a
  phone rotates to landscape, with an in-page fallback when native fullscreen
  is unavailable.
- Each release branch publishes version-qualified API and web image pairs:
  `v0.5.0-dev`, `v0.5.0-test`, and `v0.5.0-main`. Stable `v0.5.0` and `latest`
  are published only after the inspected test build reaches main.
- Draft archive persistence includes migration `20260905_0019_draft_archive`.
  Follow the normal backup and migration procedure when upgrading.

## New Since v0.4.6

- Populated Drafts now treat whole-document formatting, tone, citation-style,
  and template requests as preservation-first revisions. Provider output is
  staged transactionally, checked for content and protected-asset retention,
  and cannot replace the current document unless replacement is explicit.
- Structured JSON and YAML summaries render as responsive visual diagrams in
  chat and transfer into Drafts as images, while response validation accepts
  only diagram sources the client can actually render.
- Tool Library status notices can be dismissed without interrupting the
  underlying connection or tool state.

## New Since v0.4.5

- Model routing is hardened following a CRAP and mutation-testing audit of the
  API, with expanded network-guard and OpenRouter chat coverage locking in the
  provider-routing contract.
- Every permanent branch (`dev`, `test`, `main`) now publishes and verifies
  immutable multi-architecture container images on each commit, and the
  test-to-main promotion gate confirms the inspected image pair exists before
  merge.
- Audit dashboard metrics become inspectable investigation cards: each opens
  an accessible dialog listing every record behind the metric, with filtering
  when a metric covers many records.
- Admin and platform console tables are responsive, stacking into labeled
  rows on narrow viewports, with matching retention panel styling.

## New Since v0.4.4

- Users can report platform issues from Help with a subject, detailed message,
  and optional screenshot. Tenant admins and platform owners can review the
  reports alongside response-feedback analytics. Migration 20260820_0018.
- Prompt editors now expand into focused writing surfaces and share the chat
  prompt improver, progress rail, and one-click restore behavior across chat,
  agent system/meta prompts, and reusable prompt templates.
- Knowledge-base visibility now enforces user-only access strictly and labels
  group-shared collections with the assigned group instead of a single user.
- Mermaid plus structured JSON and real YAML diagrams remain visual when a
  response is transferred into Drafts. Mixed responses hydrate every diagram,
  and one malformed figure no longer blocks the rest.

## New Since v0.4.3

- Response sentiment goes server-side: thumbs ratings and an optional
  written note (inline, dismissible composer under every reply) persist per
  user and message, and the console Chat Feedback panels show every user's
  feedback with a click-through preview of the full rendered conversation,
  the note, and the rated exchange highlighted. Migration 20260817_0017.
- Drafts gains the chat-style model menu: a fully clickable trigger and a
  star that pins a persistent default drafting model.

## New Since v0.4.2

- Data retention program: chats gain authoritative retention clocks, and a
  per-tenant policy can tag them by MCP connection, file uploads, and an
  LLM-classified subject taxonomy (all off by default). Migration
  20260816_0016 backfills thread clocks from message history on upgrade.
- The audit User Prompt Activity panel adds a Prompts | Tags switcher with
  phrase search, client/matter-number search, full-conversation previews,
  and batch archive/delete that always skips chats under an active legal
  hold. The prompt preview now shows a thread's complete history.
- Temporary users: an access-request sign-up flow and lifetime token grants
  with exact, fail-closed metering.
- Training decks add narrated "Data retention and tagging" walkthroughs for
  the admin and owner consoles.

## New Since v0.4.1

- Chat replies stay resumable after a hard refresh: pending bubbles are kept,
  partial streams persist, and a silent SSE socket reconnects instead of
  dropping the answer.
- Mermaid and structure diagrams always render as visuals in chat, and
  Transfer to Drafts rasterizes those figures so the document keeps the image.
- Composer prompt-improver rail and streaming visualizer polish.

## New Since v0.3.14

- Chat and knowledge uploads transcribe audio and video with Gemini Flash.
  Videos without a soundtrack still produce visual notes from extracted stills.
- The API image includes ffmpeg so MP4/MOV and similar formats can be processed
  on the same path as composer dictation.
- Drafting workspace: structural inline AI edits, quieter status chrome, and
  related document-craft adjustments from the v0.4.0 line.
- Role guides include identity-provider and troubleshooting appendices.

## Test Promotion Images

Pull requests promoted from `dev` to `test` publish immutable review images.
The promotion pull request records their exact digests so reviewers can inspect
the same containers that are later considered for `main`. See
[promotion and releases](RELEASING.md) for the full branch and review workflow.
