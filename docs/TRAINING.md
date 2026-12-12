# Training content and publication

Training ships with the web application. Help contains 32 signed-in lessons. The sign-in page offers a separate access walkthrough. Documentation in the Admin console contains 18 lessons and Documentation in the Platform owner console contains 20. The player combines real screen captures with timed MP3 narration, captions and transcripts.

## Current inventory

The training set contains **71 lessons, 1034 scenes, 71 MP3 tracks, and 13,964 seconds of narration timelines (232 minutes 44 seconds)**. Its 857 measured focus-map entries comprise 422 user targets and 435 administrator/owner targets. Scene counts and reusable focus-map entries are counted independently.

| Audience | Lessons | Scenes | Measured focus entries | MP3s | Seconds | Guide sections |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| User | 33 | 460 | 422 | 33 | 6232 | 35 |
| Administrator | 18 | 284 | 235 | 18 | 3620 | 54 |
| Platform owner | 20 | 290 | 200 | 20 | 4112 | 75 |
| Total | 71 | 1034 | 857 | 71 | 13964 | — |

All three downloadable guides have byte-identical copies in `apps/web/public/docs/` and `docs/`: `aperture-user-guide.pdf`, `aperture-admin-guide.pdf`, and `aperture-owner-guide.pdf`. The 35/54/75 section counts are role-filtered: administrator guides include user sections, and the owner guide includes both user and administrator sections.

Lesson counts and timings below are generated from the TypeScript catalog with `--include-drafts`; focus maps, MP3 counts, guide sections, and PDF-copy equality are checked separately. Including drafts inventories proposed content; it never publishes a lesson.

## Training methodology

Every lesson teaches one task as a complete loop: it starts where a person actually starts and ends at a result they can see. A lesson is a narrated video and a written guide built from the same source, so the two cannot drift apart. The same structured guidance also feeds the downloadable PDFs and the website guide.

### Lesson anatomy

Each lesson object in `apps/web/src/components/trainingDecks/{user,admin,owner}.tsx` carries:

| Field | Purpose |
| --- | --- |
| `track` | Curriculum heading. Libraries group lessons under their track, in deck order. |
| `title`, `description` | The task, in the learner's words, and what they will be able to do. |
| `outcomes` | Two to four observable results, shown as chips under the video. |
| `prerequisites` | Role or permission, prior setup, and any outside accounts or values. Shown as **Before you begin**. |
| `setupSteps` | The full numbered procedure for the primary path, one action per step, using exact on-screen labels and ending with verification. Shown as **Step by step**. |
| `paths` | Alternative routes through the same task (an identity provider, a provider kind, a delivery target, a device), each complete from start to finish. Shown as a path picker inside **Step by step**. |
| `verify` | What proves the task worked end to end. Shown as **Check it worked**. |
| `troubleshooting` | Real messages and symptoms, quoted from the product, each with its fix. Shown as **Troubleshooting**. |
| `scenes` | The video: one idea per scene, each tied to a measured control on a real capture or to an instruction card. |

Show the route into the task before the destination. In console lessons, show the account card, the console choice and the tab. Introduce a role change when the learner needs to switch between the requester and the administrator. Keep failed example requests in troubleshooting. Label deliberate denial tests, recovery examples and alternate paths before showing them.

### Coverage

- **Complete loop.** No scene ends on "then configure it". Setup lessons finish on the evidence: the passing test, the saved item, the delivered email, the signed-in person.
- **Every path.** When the product offers alternative ways to do a task, each one is taught completely, either as its own lesson (substantial, vendor-specific paths such as Microsoft Entra ID, Okta, and Google Workspace sign-in) or as a `paths` entry with scenes wherever its screens differ.
- **Real messages.** Troubleshooting entries quote strings that exist in the product source, so a learner can match what they see.

### Evidence rules

- Every screenshot is a real state captured from an isolated instance with synthetic data. Screens are never staged, edited, or composited, and success is never simulated.
- A small local model may refuse something hosted models accept, such as two system messages. A capture may then use a transport-only proxy that merges them, so the frames show the real flow and the model's real output. The `code-in-chat` Ask AI frames were captured this way. Never change a reply or a frame.
- A trace shows real elapsed time. Run model-backed captures one at a time, so a queue never makes a reply look slow.
- **Instruction cards** (`card` scenes) are drawn by the video composition and are labeled with where the steps happen (for example "Do this in · Microsoft Entra admin center"). They are used only for steps outside the product, such as a vendor console or a phone's share sheet, and for opening checklists. They never imitate another product's interface.
- When a path cannot run locally (a paid vendor account, an image model), the lesson shows the real product state that can be produced, teaches the outside steps with a card, and says plainly what the learner will see. For example, the Entra and Okta presets are typed into the real form but not saved as working, while Google's public issuer is genuinely tested.
- Captures never contain filled password or one-time-code fields, authenticator QR codes, setup secrets, or recovery codes; the walkthrough runner refuses them.

### Narration and captions

Narration is second person, imperative, and present tense, and says each label exactly as it appears. Allow short navigation steps to finish as soon as their narration and closing beat are complete. Acronyms that text-to-speech misreads are spelled out in the narration ("S S O", "I D"), never in captions or guides. The player uses a 1185 × 707 picture. It lays out the step number, title and caption separately so the text stays readable when the picture shrinks. The caption sits beside the picture on landscape phones. Standalone frame exports include the caption in the lower 148 pixels of the 1185 × 855 frame. The player starts with an overview, then zooms the capture and its outline together. It preloads the next image and pauses when narration or a visible capture buffers. Update the media revision in `trainingVideoKit.tsx` whenever the underlying files change.

### Capturing a complete walkthrough

`apps/web/scripts/capture-walkthroughs.cjs` runs modules from `apps/web/scripts/walkthroughs/`. A module performs its task for real against an isolated instance (for SSO: register the application at a local Keycloak, save and test it in the console, sign a synthetic person in, map groups, and enforce), staging a frame at each step. At every `shot()` the runner measures the focus regions the deck declares for that frame from the live DOM, and writes `<role>/measured-rects.json` beside the PNGs for `apply-training-focus.cjs`. External origins such as the identity provider must be declared by the module; every other origin except the app's web font is blocked. `--publish` copies a complete, hash-checked batch into `public/training/<role>/`.

## Sources

| Source | Responsibility |
| --- | --- |
| `apps/web/src/components/trainingDecks/{user,admin,owner}.tsx` | Lesson content, setup steps, narration, timing, and measured frame targets. |
| `apps/web/src/components/TrainingVideoLibrary.tsx` | Role libraries, player, transcript, and guide downloads. |
| `apps/web/src/components/trainingVideoKit.tsx` | 30 fps playback with measured highlights, camera position and synchronized captions. |
| `apps/web/scripts/training-catalog.cjs` and `audit-training.cjs` | Inventory, media/timing checks, capture contracts, and PDF-copy checks. |
| `apps/web/scripts/capture-walkthroughs.cjs` and `walkthroughs/*.cjs` | Complete, path-by-path walkthroughs performed for real against an isolated instance, with measured focus regions. |
| `apps/web/scripts/training-focus-measurement.cjs` and `apply-training-focus.cjs` | DOM measurements and imports verified against the exact public PNG bytes. |
| `apps/web/scripts/training-frame-aliases.cjs` | Byte-identical onboarding views of reviewed model access, account management, and a genuine user reply. |
| `apps/web/scripts/generate-training-narration.py` | Per-scene speech, MP3 encoding, timing updates, and private build evidence. |
| `apps/web/scripts/guide-pdfs/{content,render,generate}.cjs` | Written guides, print layout, contents pagination, and matching PDF publication. |
| `apps/web/public/training/{user,admin,owner}/` | Served screenshots and narration. |
| `docs/images/` and `README.md` | Product overview screenshots and role-guide links. |

## Lesson inventory

Lessons are listed in each library's curriculum order. Seconds are the sum of each lesson's scene durations; Cards counts instruction-card scenes.

| Audience | Track | Title | Lesson ID | Scenes | Cards | Seconds |
| --- | --- | --- | --- | ---: | ---: | ---: |
| User | Get started | Request access and enter your workspace | `access-and-sign-in` | 15 | 2 | 215 |
| User | Get started | Start chatting | `chat-basics` | 10 | 0 | 113 |
| User | Get started | Choose models and request access | `model-access` | 9 | 0 | 123 |
| User | Get started | Protect your account and recover access | `account-security` | 14 | 1 | 190 |
| User | Chat | Symbol shortcuts: / @ # $ > | `composer-commands` | 14 | 0 | 148 |
| User | Chat | Knowledge, Web, Agent, and reply settings | `send-options` | 14 | 0 | 199 |
| User | Chat | Attach files and sources | `attachments` | 11 | 1 | 143 |
| User | Chat | Dictation, images, and diagrams | `dictation-images` | 8 | 1 | 111 |
| User | Chat | Follow the work trace and act on replies | `work-traces` | 15 | 0 | 215 |
| User | Chat | Work with code in chat | `code-in-chat` | 18 | 0 | 229 |
| User | Chat | Edit tables and diagrams in a reply | `edit-replies` | 15 | 0 | 194 |
| User | Chat | Session details and context | `session-details` | 5 | 0 | 71 |
| User | Chat | Check a source: open the cited document | `check-sources` | 19 | 0 | 270 |
| User | Chat | Preview chats at a glance | `chat-previews` | 3 | 0 | 33 |
| User | Chat | Personal data in your chats | `personal-data` | 6 | 0 | 81 |
| User | Drafts, decks, and spreadsheets | Draft documents | `drafts` | 24 | 0 | 381 |
| User | Drafts, decks, and spreadsheets | Hand a chat request to Drafts | `chat-to-drafts` | 11 | 0 | 167 |
| User | Drafts, decks, and spreadsheets | Open a Word or PDF file and keep its formatting | `draft-word-pdf` | 12 | 0 | 152 |
| User | Drafts, decks, and spreadsheets | Start from a template and set the page layout | `document-templates` | 11 | 0 | 140 |
| User | Drafts, decks, and spreadsheets | Build a slide deck | `deck-basics` | 19 | 0 | 256 |
| User | Drafts, decks, and spreadsheets | Edit slides: layouts, pictures, and text | `deck-editing` | 19 | 0 | 258 |
| User | Drafts, decks, and spreadsheets | Build a spreadsheet with the assistant | `spreadsheet-basics` | 24 | 1 | 376 |
| User | Drafts, decks, and spreadsheets | Work in a spreadsheet: formulas, tables, charts, and files | `spreadsheet-editing` | 30 | 0 | 482 |
| User | Drafts, decks, and spreadsheets | Save, organize, and recover your drafts | `save-and-recover-work` | 15 | 0 | 204 |
| User | Agents, knowledge, and automations | Agent profiles | `agents` | 10 | 0 | 129 |
| User | Agents, knowledge, and automations | Knowledge bases | `knowledge` | 17 | 0 | 260 |
| User | Agents, knowledge, and automations | Tools and the Library | `tools-automations` | 9 | 0 | 95 |
| User | Agents, knowledge, and automations | Scheduled automations | `scheduled-automations` | 17 | 0 | 176 |
| User | Organize and personalize | Organize and find your work | `organize` | 10 | 0 | 101 |
| User | Organize and personalize | Search, commands, and workspace links | `search-and-commands` | 8 | 0 | 86 |
| User | Organize and personalize | Personalization memory | `personalization-memory` | 8 | 0 | 103 |
| User | Organize and personalize | Personalize, use mobile, and get help | `account-mobile-help` | 21 | 1 | 280 |
| User | Organize and personalize | Report a problem and follow it up | `report-and-follow-up` | 19 | 2 | 251 |
| Administrator | Accounts and access | Approve access and finish sign-in | `admin-access-onboarding` | 20 | 1 | 233 |
| Administrator | Accounts and access | Users and accounts | `admin-users` | 15 | 0 | 182 |
| Administrator | Accounts and access | Groups and permissions | `admin-groups` | 13 | 0 | 145 |
| Administrator | Accounts and access | Tenant model access | `admin-model-access` | 11 | 0 | 125 |
| Administrator | Accounts and access | Review model requests and explain access | `admin-model-requests` | 12 | 0 | 125 |
| Administrator | Sign-in | Tenant SSO and provisioning | `admin-sso` | 23 | 2 | 314 |
| Administrator | Workspace controls | Policies and memory governance | `admin-policies` | 13 | 0 | 179 |
| Administrator | Workspace controls | Manage workspace connectors | `admin-connectors` | 23 | 5 | 348 |
| Administrator | Workspace controls | Response actions and Library connections | `admin-tools` | 15 | 0 | 179 |
| Administrator | Privacy and training data | Protect personal data | `admin-personal-data` | 16 | 0 | 234 |
| Administrator | Privacy and training data | Build training datasets from ratings and corrections | `admin-training-datasets` | 21 | 0 | 297 |
| Administrator | Privacy and training data | Wall off documents and read file properties | `admin-ethical-walls` | 24 | 1 | 352 |
| Administrator | Oversight and compliance | Tenant analytics | `admin-analytics` | 12 | 0 | 149 |
| Administrator | Oversight and compliance | Tenant audit | `admin-audit` | 10 | 0 | 114 |
| Administrator | Oversight and compliance | Alerts and delivery | `admin-alerts` | 12 | 1 | 153 |
| Administrator | Oversight and compliance | Data retention and tagging | `admin-retention` | 13 | 0 | 156 |
| Administrator | Oversight and compliance | Review feedback and reported issues | `admin-feedback-issues` | 11 | 0 | 121 |
| Administrator | Oversight and compliance | Work reported problems in Reports | `admin-reports` | 20 | 0 | 214 |
| Platform owner | Get started | Set up the first workspace | `owner-first-workspace` | 14 | 1 | 240 |
| Platform owner | Get started | Providers and connections | `provider-setup` | 21 | 7 | 315 |
| Platform owner | Get started | API Key Vault and replacement | `api-key-vault` | 11 | 0 | 141 |
| Platform owner | Get started | Organization model availability | `model-availability` | 11 | 0 | 146 |
| Platform owner | People and access | Users and role boundaries | `users-roles` | 12 | 0 | 159 |
| Platform owner | Single sign-on | Single sign-on, start to finish | `sso-setup` | 26 | 1 | 373 |
| Platform owner | Single sign-on | Single sign-on with Microsoft Entra ID | `sso-entra` | 15 | 4 | 204 |
| Platform owner | Single sign-on | Single sign-on with Okta | `sso-okta` | 14 | 5 | 172 |
| Platform owner | Single sign-on | Single sign-on with Google Workspace | `sso-google` | 11 | 4 | 140 |
| Platform owner | Single sign-on | Single sign-on with WorkOS | `sso-workos` | 21 | 4 | 296 |
| Platform owner | Single sign-on | Go live: groups, MFA, and enforcement | `sso-security` | 10 | 1 | 148 |
| Platform owner | Policies and branding | Policies, budget, and the connector ceiling | `policies-connectors` | 18 | 1 | 262 |
| Platform owner | Policies and branding | Platform branding | `branding` | 14 | 0 | 209 |
| Platform owner | Policies and branding | Review workspace search readiness | `search-index` | 7 | 0 | 85 |
| Platform owner | Monitoring and compliance | Analytics: runtime, activity, and usage | `runtime-analytics` | 12 | 0 | 155 |
| Platform owner | Monitoring and compliance | Share reports with the Aperture Chat maintainers | `owner-reports-sharing` | 20 | 2 | 339 |
| Platform owner | Monitoring and compliance | Owner audit signals | `owner-audit` | 12 | 0 | 160 |
| Platform owner | Monitoring and compliance | Alerts and email delivery | `owner-alerts` | 14 | 3 | 218 |
| Platform owner | Monitoring and compliance | Elastic Analytics export | `elastic-analytics` | 14 | 2 | 173 |
| Platform owner | Monitoring and compliance | Data retention and tagging | `owner-retention` | 13 | 0 | 177 |

## Rebuild workflow

### 1. Freeze the UI and prepare real synthetic fixtures

Review lessons and written guides against final UI labels and behavior. Use Node 24 or newer, Playwright with Chromium, and FFmpeg/FFprobe. Capture scripts require `playwright`; PDF generation requires `playwright-core` and Python with `pypdf`. Resolve tooling through the installed environment or `NODE_PATH`.

Use loopback application/API origins and synthetic accounts for each role. Prefer `CAPTURE_SESSION_FILE` containing an actual sign-in response in an ignored, privately readable file. Keep passwords, tokens, provider keys, authenticator QR secrets, and recovery codes out of tracked files and public screenshots. Set `CAPTURE_PUBLIC_SYNTHETIC_CONFIRMATION=I_HAVE_REVIEWED_SYNTHETIC_DATA` after reviewing the fixture; each script header documents its additional inputs.

Provider-dependent scenes require a real configured provider, successful runtime validation, persisted replies or generated images, and actual reported usage. A saved key, selected model, imported example, or empty panel does not establish a successful provider result. Teach unavailable states honestly; never substitute fabricated success.

Use a separate disposable store for authoring fixtures requiring broader permissions. Its synthetic knowledge file must actually index; saved agent/tool definitions and a paused automation demonstrate configuration, not successful execution. Do not copy a working provider credential or broaden the main instance's policy for a configuration screenshot.

### 2. Capture the required states

Run from the repository root with the intended synthetic role session. Read each script's fixture prerequisites and mutation scope.

| Capture task | Scripts under `apps/web/scripts/` |
| --- | --- |
| Every lesson's complete walkthrough (current library) | `capture-walkthroughs.cjs` with the modules in `walkthroughs/` (one file per role and topic) |
| Workspace, account and console entry screens | `capture-walkthroughs.cjs user-navigation,admin-navigation,owner-navigation` |
| User chat and navigation | `capture-training-frames.cjs` |
| Session details, its Symbol shortcuts list, and the five composer symbol menus | `capture-training-refresh.cjs symbols` |
| Admin and owner audit signals, Audit Insights, a chart drill-down, security alerts or prompts, and the trail | `capture-training-refresh.cjs audit` |
| Admin and owner alert email, both rule templates, the Only these detections form, and real deliveries | `capture-training-refresh.cjs alerts` |
| Owner Elastic Analytics connection, data streams, connection checks, and delivery | `capture-training-refresh.cjs elastic` |
| Drafts paperclip From this device menu and a synthetic file opened in the editor | `capture-training-refresh.cjs open` |
| Administrator console, policies, analytics, and audit | `capture-admin-frames.cjs`, `capture-admin-analytics-frames.cjs` |
| Owner configuration, connectors, usage, audit, and retention | `capture-owner-frames.cjs` |
| Account, Help, and mobile installation UI | `capture-user-support-frames.cjs` |
| Real request, approval, password, authenticator, recovery, and logout lifecycle | `capture-auth-onboarding-frames.cjs` |
| Actual first-owner bootstrap and welcome | `capture-first-owner-frames.cjs` |
| One authorized synthetic issue with a reviewed attachment | `capture-report-submission.cjs` |
| Existing feedback and the selected issue detail | `capture-admin-support-frames.cjs` |
| Actual policy-restricted SSO panel | `capture-admin-sso-readonly-frames.cjs` |
| Model requests, unsynced work, schedules, search, and current console detail | `capture-training-refresh.cjs` |
| Forever defaults, source labels, sensitive-data review, holds, and policy previews | `capture-retention-governance.cjs` |
| Already validated provider card with its key vault closed | `capture-owner-provider-readiness.cjs` |

The auth lifecycle requires `CAPTURE_AUTH_MUTATION_CONFIRMATION=I_APPROVE_SYNTHETIC_AUTH_MUTATIONS` and a new private recovery-state file. The refresh script requires isolated synthetic role sessions, stages complete hash-checked batches, and leaves publication to review; its header documents the selected modes. First-owner capture requires an empty isolated API with demo/owner seeds disabled, a private owner fixture, and `CAPTURE_MUTATION_ACK=isolated-synthetic`; relogin mode checks persistence after a controlled isolated restart. Issue submission requires its explicit one-report acknowledgment and a new receipt. Use `CAPTURE_ISSUE_ID` to review that exact saved report. Read-only support scripts do not create missing ratings or reports.

SSO footage depends on actual service policy. The editable `sso-form.png` must come from an isolated fixture that really permits delegated administration; the restricted state uses `sso-readonly.png`. Preserve the main policy and never use one state as evidence of the other's controls. `users-actions.png` similarly records a real horizontal scroll to expose account actions at the capture viewport.

Baseline scripts stage complete batches under ignored `tmp/training-captures/` before copying declared frames to public assets; failed batches retain the prior files. Auth and support captures remain in review storage until publication. Inspect every image before release for synthetic data, hidden secrets, hover tooltips, current styling, and the narrated controls. Retain image hashes and measured targets together.

Retention captures require owner/admin synthetic session files, an inactive Forever policy, a configured synthetic source, and a matching saved conversation. The script allows scan and preview requests only; it does not save a finite policy or delete records. It stages ten frames per role under `tmp/retention-capture/` with centered, measured targets for review before publication. Both consoles group retention under Audit → Data Retention, with Schedule and rules and Tags and holds views. The two retention lessons start with a measured Audit-tab navigation shot and a written sidebar-link checklist. Location captions identify the view and control, and outlines identify the source-entry fields, duration slider, label actions, hold form, and Preview/Save buttons. They teach review of suggested labels, explicit activation, minimum review periods, and the limits of chat-only cleanup.

### 3. Regenerate narration without concurrent source edits

Use Python 3.12 with Kokoro, SoundFile, NumPy, and FFmpeg. Keep the environment, intermediate WAVs, and manifest under ignored `tmp/tts/`; the selected model and voice must be installed.

```bash
python3 apps/web/scripts/generate-training-narration.py --dry-run
tmp/tts/.venv/bin/python apps/web/scripts/generate-training-narration.py
```

Use `--decks` and `--videos` for bounded regeneration. `--include-drafts` is explicit and does not promote content. The generator pads scenes to whole seconds, encodes MP3s, updates scene durations, and preserves unselected manifest records. Keep the selected role source unchanged until synthesis finishes. Listen to changed lessons against their transcripts; matching duration alone does not verify speech.

### 4. Apply reviewed measurements and publish complete lessons

Use DOM bounds from the exact captured state. Normalize auth/support metadata into the importer's `{ frame, rect, zoom: 1 }` format and retain each source PNG beside its measurements. Desktop targets use the 1185 × 855 composition. Portrait captures use `fit: "contain"`: scale the source viewport proportionally, center it in the composition, and transform each rectangle with the same scale and offset. Do not stretch phone images or apply the transform twice.

```bash
node apps/web/scripts/apply-training-focus.cjs ROLE MEASUREMENTS.json
node apps/web/scripts/training-frame-aliases.cjs --reviewed-captures
```

The importer requires fresh role coverage by default and rejects public PNGs that differ from measured files. Reserve `--allow-partial` for a deliberate bounded recapture. Apply source edits after narration generation finishes. Publish aliases only after reviewing their source images; their bytes must remain identical. A lesson enters the active library only when its real frames, measured focus regions, narration, and timing are complete.

### 5. Rebuild written guides and README media

```bash
node apps/web/scripts/guide-pdfs/generate.cjs
```

Set `GUIDE_PDF_PYTHON` when needed. The generator verifies section coverage and stable contents pagination, then writes matching copies to both distribution directories. Render every PDF page with Poppler or an equivalent renderer and inspect clipping, wrapping, tables, headings, links, and page numbers. Refresh reviewed screenshots in `docs/images/`, confirm the README represents the same UI, and check its three role-guide links.

### 6. Validate the libraries and release artifacts

```bash
node apps/web/scripts/training-catalog.cjs user --include-drafts
node apps/web/scripts/training-catalog.cjs admin --include-drafts
node apps/web/scripts/training-catalog.cjs owner --include-drafts
node apps/web/scripts/training-focus-measurement.cjs
python3 apps/web/scripts/test_training_narration.py
node --test apps/web/scripts/walkthrough-registry.test.cjs apps/web/scripts/lesson-coverage.test.cjs apps/web/scripts/training-catalog.test.cjs apps/web/scripts/training-capture-run.test.cjs apps/web/scripts/training-focus-measurement.test.cjs apps/web/scripts/apply-training-focus.test.cjs
node apps/web/scripts/audit-training.cjs --check
npm --workspace apps/web run typecheck
npm --workspace apps/web run test -- --run
npm run build:web
git diff --check
```

Exercise every role playlist: start narration, seek through every scene, check image/audio requests, captions and transcripts, use keyboard/back/close controls, and download each PDF. Check desktop and mobile layouts and compare downloaded guide bytes with repository copies. Inventory and unit checks do not certify playback or visual quality. Follow [promotion and releases](RELEASING.md) for release promotion, then verify deployed assets and playback again.

## Chat examples and player refinements — December 2026

- Replaced 58 captures in nine lessons, including the first completed reply during administrator and platform owner onboarding. Measured the highlight positions against the new images. Unchanged scenes still use their existing captures.
- Separated the optional stop demonstration from the editing example. *Start chatting* now shows the pencil, the open editor, then both sides of the completed exchange. *Agent profiles* follows the connecting line to the cited bullets and explains why the additional diagram goes beyond the requested format.
- Re-recorded four narration segments in those two lessons. Both running times stayed the same. Compared the encoded audio with the source speech at all 1,034 scene offsets.
- Reduced caption padding and reserved enough space for the longest steps at each breakpoint. Tested all captions at 24 widths, plus phone rotation and fullscreen controls. The picture and highlight pan and zoom together over 1.8 seconds and return to the overview before each cut.
- Rendered all 1,034 scenes and checked highlight and caption bounds. Rebuilt all three PDFs with examples of a normal reply and an agent reply, using the same captures as the videos. Checked all 538 pages for empty content, page-edge clipping and footer numbering. The two examples are on pages 22 and 93 in the user and administrator guides and pages 23 and 94 in the owner guide.
- Started all 71 lessons in the published player and used the seek bar to check every step. Verified captions, images and transcripts. The signed-in checks used isolated sample accounts. Checked all three guide downloads against their reviewed copies.

## Navigation and playback review — December 2026

- Added 20 navigation and setup captures across the three audiences. Re-recorded the Help screens after finalizing playback times. The access lesson remains on the sign-in page and first-owner setup starts on a new installation.
- Replaced failed sample tests in connector, provider, alert email and Elastic setup. The examples distinguish entering settings from verifying access. Dictation shows the microphone and recording, followed by an instruction card for checking the transcript. Cloud accounts and transcription require their own services.
- Checked 1,033 rendered scenes for visible controls and caption clearance. Compared the encoded audio at every scene boundary with the corresponding narration segment. Transcribed the 90 new segments for review.
- Separated playback controls from captions after finding an overlap while paused. Checked all caption texts at eight widths and exercised fullscreen and phone rotation for each audience.
- Started playback in all 71 lessons. Used the seek bar to check each step against its expected capture or instruction card, step number and caption. Compared each transcript with the narration script. Signed-in checks used isolated sample accounts.
- Regenerated all three guides from the same procedures. Checked contents pagination and rasterized each page. The user guide has 119 pages, the administrator guide has 177 and the platform owner guide has 239.

## September 2026 coverage refresh

The refresh follows the current user, administrator, and platform-owner interfaces, including the matching interactive website guide. The owner Documentation header now includes **Interactive platform guide** as its third help destination, linking to `https://aperturechat.com/guide.html`.

| Current behavior | Walkthrough coverage | Written guidance |
| --- | --- | --- |
| Authenticator enrollment, verification at sign-in, recovery, and local password changes | `account-security`; owner SSO boundary guidance | All role PDFs; website account security and sign-in |
| Model availability, access requests, default stars, administrator decisions, and owner catalog policy | `model-access`, `admin-model-requests`, `policies-connectors` | All role PDFs; website role-specific model access |
| Saved drafts, history previews, archived work, unsynced work, and document layout | `save-and-recover-work`, `drafts`, `deck-basics` | All role PDFs; website Drafts and recovery |
| Search results, Recent, commands, route links, and index readiness | `search-and-commands`, `search-index` | All role PDFs; website search and owner indexing |
| Resources, reply settings, streaming, agent selection, and estimated versus reported context | `composer-commands`, `send-options`, `session-details`, `agents` | All role PDFs; website chat, Resources, and context |
| Theme schedules, scheduled automation timing, mobile navigation, and Help | `account-mobile-help`, `scheduled-automations` | All role PDFs; website appearance, automation, and mobile |
| Provider validation, catalog sync, enabled models, and group grants | `provider-setup`, `users-roles` | Owner PDF; website provider and access guidance |
| Conditional memory controls, visible tag chips, branding actions, and CSV export | `admin-policies`, both retention lessons, `branding`, analytics and audit | Administrator/owner PDFs; website governance and operations |

Captures use isolated synthetic accounts. The authenticator lifecycle was exercised through actual enrollment, subsequent verification, recovery, and session revocation; secrets were masked in published frames. Updated connected-model captures used a real validated local model. Tagging examples contain explicitly synthetic manual tags. Configuration screenshots do not claim that scheduled automations, external connectors, or SSO authentication have completed an end-to-end run.

## Drafts editor refresh

The Drafts document and deck editor upgrade refreshed `drafts`, `deck-basics`, and the two Drafts frames in `save-and-recover-work`. `drafts` gained scenes for Edit with AI, the slash menu, and the status bar's outline, find, and zoom; `deck-basics` now teaches the Layouts and Themes strip, Deck starters & brand themes, Edit slide with AI, and presenter view. All three lessons were re-narrated; `save-and-recover-work` now points to the **Document history** button at the top of the assistant rail, because the composer's separate history button was removed. The user, administrator, and owner guides describe the same controls.

The document frames come from `capture-training-refresh.cjs drafts`, which types a synthetic checklist, saves it, and requests one real Edit with AI suggestion from the connected model before discarding it. `capture-deck-frames.cjs` converts a synthetic memo into slides, applies one real Edit slide with AI result, and uploads `fixtures/deck-background.jpg` (drawn by `fixtures/generate-deck-background.py`) as the user's own background. Both captures load the app's web font; every other outside origin stays blocked. The isolated instance had no image-generation model, so `deck-ai-image.png` was kept with `CAPTURE_KEEP_PUBLISHED_FRAMES=deck-ai-image`; it still shows the earlier toolbar and should be recaptured when an image model is available.

## Symbol shortcuts refresh

Session details now ends with a **Symbol shortcuts** list of the five message-box symbols (`/`, `@`, `#`, `$`, `>`). The `composer-commands` lesson was renamed **Symbol shortcuts: / @ # $ >** so the symbols show in the Help list, and it grew from four scenes to seven: where to find the list, one scene per symbol menu with real synthetic items, and the Resources browser. `session-details` gained a third scene for the new list. Both lessons were re-narrated and transcribed with speech recognition against their scripts.

`capture-training-refresh.cjs symbols` is read-only: it opens a saved synthetic chat, captures Session details at the top and scrolled to the list, then types each symbol into the composer without sending. It needs at least one saved prompt, agent profile, knowledge base, skill file, and automation, and it fails rather than capture an empty menu. It recaptured `chat-session-panel`, `composer-slash`, `composer-agent`, and `composer-hash`, and added `session-shortcuts`, `composer-skill`, and `composer-automation`. Other frames that show the Session details panel incidentally still show it without the new list. The written guides' symbol table now matches what each menu does, and their Session details section points to the list.

## Current verification

The September 16, 2026 review rendered all **219 scenes** and inspected every lesson, with follow-up native-size checks for corrected captures and callouts. All **126 PDF pages** were rendered and visually checked; all fonts are embedded, contents links resolve, and the two copies of each guide are byte-identical.

Browser integration covered **12 role, viewport, and theme combinations**: user, administrator, and owner at desktop and phone widths in light and dark mode. All **49 signed-in library entries** were present and reachable; the separate pre-sign-in walkthrough remains available. Representative playback, seeking, transcripts, back/close controls, and phone fullscreen passed without page or media errors. All **50 MP3 tracks** decoded with nonzero audio and matched their scene timelines. All three actual UI downloads matched the generated PDFs. Relative PDF links now resolve correctly from nested console routes, and the phone player stays inside its viewport.

The interactive website guide was checked across **90 topics, three viewport widths, and two themes** (540 topic renders), including search, progress, navigation, and printing. Website publication is a separate operation from editing that repository.

The application build, full web suite, training inventory, focus coverage, capture/import tests, and narration-generator tests pass. Repeat the commands above after changing these sources. Audio decoding and timing checks are technical verification; they do not substitute for editorial listening.

The September 17 location review refreshed the Audit and Policies captures, added explicit Audit navigation to both retention lessons, regenerated the four affected narration tracks, and reviewed 39 scenes across the six affected lessons. Source fields, the duration slider, preview/save actions, CSV export, and connector configuration use measured control targets. Title cards, captions, and highlighted controls were checked for clipping and overlap.

## Owner console navigation review — September 17, 2026

The dedicated Setup tab and its four-scene lesson have been retired. Existing links resolve to Org Settings, and the first-run model action opens Providers. General configuration advice remains in the role documentation libraries and interactive platform guide. The owner PDF and local website guide describe the six current tabs.

The remaining owner library contains 14 lessons and 64 scenes. Four screenshots were recaptured from the isolated synthetic app; five focus regions were remeasured against those exact images. Providers and connections and Users and role boundaries received new narration. All 64 owner scenes were rendered with no clipped title cards or overlaps between title cards, captions, and highlighted controls. Earlier owner scenes received explicit overlay placement where needed.

The current complete catalog contains 49 lessons and 49 MP3 tracks (48 signed-in entries plus the pre-sign-in walkthrough). All media and PDF-copy checks pass. Legacy navigation, the 14-lesson owner library, and desktop/phone layouts were checked in light and dark themes.

## Sidebar redesign refresh — September 23, 2026

The sidebar now lists Search, Drafts, Agents, and Library below New chat. Chat history sits under a collapsible CHATS heading with folder, Pinned, and Recent groups, and each chat row has a single ⋯ menu. Admin console and Platform console links, Help, and the appearance buttons sit at the bottom, and unread markers follow a read position saved to the account. The training library was refreshed to match.

- **Screens:** 133 published screenshots were recaptured from the isolated synthetic app and two were added (`sidebar-chat-menu.png`, `sidebar-chats-hidden.png`). The chat fixtures behind them were created through the real UI with a local model, so every reply shown is genuine. Twelve frames were kept unchanged: `chat-images.png` and `chat-images-download.png`, which need a live image-generation provider, and the ten `deck-*` frames that carry generated slide imagery. Those two chat frames still show the earlier sidebar; the deck frames show only the collapsed rail.
- **Lessons:** Organize and find your work gained a sixth scene, Hide your chat list, and teaches the ⋯ menu for pinning, moving, and archiving. All three libraries and guides use the current Agents, Library, Admin console, and Platform console labels.
- **Narration:** six tracks were regenerated (`tools-automations`, `scheduled-automations`, `organize`, `account-mobile-help`, `admin-users`, `admin-tools`). Each was transcribed with speech recognition and compared with its script.
- **Focus and layout:** 220 focus regions were imported against the exact published PNG bytes. All 224 scenes were rendered through the training composition, measured for overlap between title cards, captions, and highlighted controls, and reviewed visually. Four scenes received explicit callout placement: both Search palette scenes, the problem-report form, and the temporary-password dialog. The Connections scenes highlight the Chat output actions header. Review corrected two owner frames: Policy Controls is now scrolled into view, and the retention tags frame shows a filtered scan with a suggested label.
- **Guides:** the three PDFs were regenerated (28, 42, and 58 pages), every page was rendered with Poppler and inspected, and each pair of copies is byte-identical.

## Audit, alerts, Elastic, and Drafts refresh

The October 2026 interface changes refreshed five lessons and added one. `owner-audit` and `admin-audit` now teach the grouped signal board (the attention banner, Expand all, List and Cards), Audit Insights trends, and the investigation that opens from any chart mark or signal row. `owner-alerts` and `admin-alerts` cover the Prompt-injection template, the Only these detections filter, the SMTP relay guidance with verified TLS, and the rule that Send test email uses saved settings. The new owner lesson `elastic-analytics` walks through the Elastic Analytics connection, data streams, Save and check, the connection checks, delivery, and Kibana data views. `drafts` gained two scenes for the paperclip's From this device menu: Attach to chat versus Open in editor, and a file opened as a new draft. All six lessons were narrated with the same Kokoro voice, and the user, administrator, and owner guides describe the same controls.

Frames came from an isolated copy of the synthetic training fixture. Two weeks of back-dated synthetic audit events and security alerts were added so the trend charts have data; alert snippets came from the real DLP scanner run on synthetic prompts. Today's flagged prompts were real chats with the local training model, and their alert emails were really delivered over verified STARTTLS to a local SMTP relay trusted only through a private test CA. The Elastic frames show a real single-node Elastic cluster the panel was saved against, with an API key minted from the panel's own recommended request; the delivery counts are its actual sends. The opened document is a generated synthetic Markdown file.

- **Narration:** six tracks were regenerated (`owner-audit`, `owner-alerts`, `elastic-analytics`, `admin-audit`, `admin-alerts`, and `drafts`). Each was transcribed with speech recognition and compared with its script.
- **Focus and layout:** 33 focus regions were imported against the exact published PNG bytes. All 42 scenes of the changed lessons were rendered through the training composition, measured for overlap between title cards, captions, and highlighted controls, and reviewed visually. Eight scenes received explicit callout or caption placement so the card does not cover the control it describes.
- **Guides:** the three PDFs were regenerated (30, 45, and 62 pages), the changed pages were rendered with Poppler and inspected, and each pair of copies is byte-identical.

## Complete walkthrough overhaul — October 2026

Every lesson was rebuilt to the methodology above: a complete loop from the first click to a visible result, every path the product offers, and a written guide (Before you begin, Step by step with paths, Check it worked, Troubleshooting) beside the video. The libraries are grouped into curriculum tracks. The downloadable guides embed each lesson's procedure, and the website guide shows the same written guide under every video.

- **Single sign-on** became a five-lesson track. *Single sign-on, start to finish* performs the whole loop against a real Keycloak: realm, confidential client with PKCE, group mapper, groups, and a test person in the identity provider's console; then save, Test connection, a first sign-in that creates the account, and verification in Users. *Microsoft Entra ID*, *Okta*, and *Google Workspace* teach each vendor console with instruction cards checked against current vendor documentation, with the real Aperture Chat presets; Google's public issuer is genuinely tested. *Go live* maps groups and proves they sync, enforces SSO, and records the real refusals for a local password on an enforced domain and for an address outside the allowed domains. The administrator lesson repeats the loop through the Admin console SSO tab with its own realm.
- **Captures:** about 450 frames were captured by walkthrough modules on four isolated synthetic instances while each task was really performed, including real cloud-provider rejections, a real Kibana import, real SMTP deliveries to a local relay, and real budget refusals. Frames still current from earlier refreshes were kept only after comparison (masked authenticator screens, image-generation frames that need an image model, a few editor frames, and the two portrait phone frames). The 140 superseded frames and the onboarding frame aliases were retired.
- **Narration:** all 53 tracks were regenerated with the same Kokoro voice and transcribed with Whisper; every track matched its script (the two lowest word-agreement scores came from Whisper repeating text over trailing silence past the end of the audio).
- **Layout:** all 545 scenes were rendered through the composition and measured for overlap between title cards, captions, and highlights; flagged scenes received explicit placements, with one accepted 8% caption overlap on a full-height phone frame.
- **Guides:** the PDFs were regenerated (76, 113, and 167 pages) and every page was rasterized and inspected; each pair of copies is byte-identical.
- **Product fixes found by the walkthroughs:** the SSO panel showed a relative redirect URI in same-origin deployments, and the OIDC token exchange now prefers `client_secret_basic` with a one-time `client_secret_post` fallback, which Okta's per-app authentication method requires. Other defects found while recording are taught as they currently behave and are listed for follow-up rather than hidden.

## Privacy and training data lessons — October 2026

Personal Data Protection (Admin console › Policies) and Training Datasets (Admin console › Datasets) are taught by three new lessons, each a complete loop performed for real on an isolated synthetic instance with the local training model:

- **Protect personal data** (`admin-personal-data`, new administrator track *Privacy and training data*) turns protection on, reads the categories, previews the panel's synthetic sample, follows a person's real message with a synthetic SSN and email into the chat, User Prompt Activity, and the Audit Trail (`PROMPT_CONCEALED`, `POLICY_UPDATED`), lets the model read values so a reply that writes out a synthetic phone number and email arrives concealed, and turns protection off to show that saved chats stay concealed.
- **Build training datasets from ratings and corrections** (`admin-training-datasets`) starts from real prior work: three synthetic people chat with the model, rate replies, and correct the assistant while capture is off. On camera the administrator turns capture on, excludes a group, scans the existing chats, watches a live correction and rating be captured, creates the suggested litigation preference dataset, reviews and approves its examples, downloads the ZIP, and finds every step in the Audit Trail. The capture module checks the downloaded `train.jsonl` and confirms no raw name or phone number is in the bundle.
- **Personal data in your chats** (`personal-data`, user track *Chat*) shows the footer note, a concealed prompt, the placeholders the model received, a concealed value in a reply, and the rating-note disclosure shown when training capture is on.

Capture modules: `walkthroughs/admin-privacy.cjs` (`admin-personal-data`, `admin-training-datasets`) and `walkthroughs/user-privacy.cjs` (`user-personal-data`). Policies and synthetic people are set up through the API and are never captured as if the UI produced them.

Behaviour recorded honestly rather than staged:

- The local model refused to repeat a synthetic card number, so the output-concealment scenes use a signature block with a synthetic phone number and email instead.
- Regenerate returns 404 against the self-hosted OpenAI-compatible model (a known product bug), so regeneration is taught in the written guides but not shown.
- A chat containing a Social Security number is tagged *suggested sensitive* and is therefore skipped by capture; the de-identification example uses a configured client name, a workspace person's name, and a phone number instead.
- The practice-area keyword classifier labels a question about a "contractor" as Legal, because `contract\w*` also matches "contractor". The capture avoids the word; the classifier is reported for follow-up.

The user, administrator, and owner guides gained matching sections (*Personal data in your chats*, *Personal Data Protection*, *Training datasets*), the Admin console overview now lists ten tabs, and the Policies section describes the current Service policy note. The website guide has three matching topics with the rendered videos.

## Interface and feature refresh — October 21, 2026

The product was restyled after the October walkthrough overhaul: a warm light palette, tactile buttons and toggles, and the Aperture Chat wordmark and icon as the default brand. New features also shipped without lessons. This refresh recaptured every lesson in the current interface and added a lesson for each new feature, so the in-product videos, the three guides, and the website guide describe the same product.

- **Captures:** every walkthrough module was re-run on four isolated synthetic instances (two user, one administrator, one owner) plus an empty instance for first-run setup. 604 of the 606 published frames were recaptured; `chat-images.png` and `chat-images-download.png` were kept because no image-generation model is available locally, and the lesson says so. Modules that the new interface broke (branding uploads, the moved connectors, the API-source grant) were fixed. The deck, document, and mobile frames that legacy scripts produced now come from walkthrough modules (`user-drafts.cjs`, `user-deck-editing.cjs`, `user-documents.cjs`) or `capture-user-support-frames.cjs`; `capture-deck-frames.cjs` is retired to a stub and the `drafts` mode of `capture-training-refresh.cjs` is removed.
- **New lessons (8):** user *Report a problem and follow it up* (`report-and-follow-up`), *Hand a chat request to Drafts* (`chat-to-drafts`), *Open a Word or PDF file and keep its formatting* (`draft-word-pdf`), *Start from a template and set the page layout* (`document-templates`), and *Edit slides: layouts, pictures, and text* (`deck-editing`); administrator *Manage workspace connectors* (`admin-connectors`) and *Work reported problems in Reports* (`admin-reports`); owner *Share reports with the Aperture Chat maintainers* (`owner-reports-sharing`).
- **Reworked lessons:** connector setup moved from the owner's *Policies, budget, and the connector ceiling* to the administrator connectors lesson, leaving the owner the Off for all / Allow all ceiling; *Platform branding* teaches the separate Logo and Icon cards; *Build a slide deck* now teaches the slide panel and fit check; *Draft documents*, *Save, organize, and recover your drafts*, *Knowledge bases*, *Tools and the Library*, *Agent profiles*, *Groups and permissions*, *Policies and memory governance*, *Tenant SSO and provisioning*, both alerts lessons, and *Review feedback and reported issues* follow the current labels and locks; *Response actions and connector responsibilities* is now *Response actions and Library connections*.
- **Real services:** replies come from a local Qwen 3.5 9B; sign-in uses a local Keycloak 26.8; the Elastic lesson used a real Elasticsearch and Kibana; alert email was delivered over verified STARTTLS to a local relay with a private test CA; a local SearXNG passed the Web Search test; cloud connector tests show the vendors' real rejections of synthetic credentials. Support tickets were filed, answered, resolved, and reopened through the real user and administrator interfaces, and a redacted copy was sent to the instance's own community hub. Publishing from the hub to GitHub, web image search, AI pictures, and provider content-filter messages could not be produced locally; they are taught with an instruction card, the real unavailable state, or the written guide.
- **Narration:** 30 tracks were regenerated with the same Kokoro voice and compared with their scripts by Whisper (agreement 0.943–0.998; the lowest scores are number and acronym spellings).
- **Focus and layout:** every focus region was measured against the exact published PNG bytes, and every scene of every lesson was rendered through the composition and checked for overlap; the remaining accepted overlaps are full-height highlights on a phone frame and a Keycloak dialog.
- **Guides:** the user, administrator, and owner PDFs were regenerated (95, 150, and 208 pages) with sections for every new lesson, the connector and reports changes, the current tab counts and permissions, and the shipped icon on the cover. Every page was rasterized and inspected, and each pair of copies is byte-identical.
- **Product fixes made during the refresh:** bold text in an automation's run output no longer renders as separate headings, and the Tools library's MCP and Prompt Library notices point to Admin console → Connections → Connectors.

## WorkOS sign-in lesson — October 26, 2026

Optional WorkOS AuthKit sign-in (see [WORKOS_SSO.md](WORKOS_SSO.md)) is taught by a new owner lesson, *Single sign-on with WorkOS* (`sso-workos`, 15 scenes, 4 instruction cards, 250 seconds), placed in the *Single sign-on* track after Google Workspace. It is a complete loop: choose WorkOS AuthKit, copy the redirect URI, enter the client ID and organization ID, set allowed domains (Group claim switches to roles), paste the API key last, save, pass Test connection, add the Initiate login URI, sign a new person in from a fresh browser, confirm the account in Users, map the WorkOS `litigation` role to the Litigation group, and prove membership syncs at the next sign-in.

- **Evidence:** `walkthroughs/sso-workos.cjs` ran against the official WorkOS API emulator (`@workos/emulate`, the emulator behind `workos emulate`), with the isolated API's `APERTURE_WORKOS_API_BASE_URL` pointed at it. The module creates the WorkOS side (the role, the Example Corporation organization and its verified domain, and the synthetic person with a membership) through the WorkOS API, so the same calls work against a real staging environment. Test connection, the code redemption, access-token verification, provisioning, and role sync all ran for real. The emulator's own sign-in page is not captured; the lesson teaches the real AuthKit page and the WorkOS dashboard with instruction cards. The API key is pasted after the form frames and cleared before the next one, so no published frame contains it.
- **Narration:** one new Kokoro track, checked with Whisper (agreement 0.982; the misses are "bills"/"billed" heard as "builds"/"build").
- **Focus and layout:** 11 focus regions were measured from the live DOM and imported against the published PNG bytes; all 15 scenes were rendered through the composition with no overlap between title cards, captions, and highlights.
- **Administrator guidance:** *Tenant SSO and provisioning* gained a WorkOS (AuthKit) path, and its troubleshooting now reflects that new SSO cards keep the display name you type.
- **Guides:** the owner guide gained the section *Single sign-on: WorkOS AuthKit with your own account*; the user, administrator, and owner PDFs were regenerated (95, 150, and 212 pages), the changed pages were rasterized and inspected, and each pair of copies is byte-identical.

## Spreadsheets, sources, and code lessons — October 31, 2026

The Drafts spreadsheet format, the document viewer, the Account drawer, chat code blocks, editable chat tables and diagrams, ethical walls, and the chat work trace in Drafts all shipped after the October 21 recapture. This refresh added six lessons, re-recorded every lesson those changes touched, and rebuilt the guides.

- **New lessons (6):** user *Build a spreadsheet with the assistant* (`spreadsheet-basics`), *Work in a spreadsheet: formulas, tables, charts, and files* (`spreadsheet-editing`), `code-in-chat`, `edit-replies`, and `check-sources`; administrator *Wall off documents and read file properties* (`admin-ethical-walls`). The Drafts track is now *Drafts, decks, and spreadsheets*.
- **Evidence:** walkthrough modules ran on isolated synthetic instances against a local Qwen 3.5 9B, one model-backed capture at a time, because a trace shows real elapsed time. Frames that show a long "Worked for" time keep it, and their narration says a small local test model was used. Frames from modules that were not re-run still show the older sidebar collapse control, which no narration mentions. `account-authenticator-verify.png` and `account-recovery-save.png` keep the older Account panel because the capture kit refuses frames with secret fields. `chat-images.png` is unchanged because no local image model was available.
- **Narration:** 27 tracks were regenerated with the same Kokoro voice and compared with their scripts by Whisper (agreement 0.970–1.000).
- **Help count:** `help-drawer.png`, `report-help.png`, and `report-unread.png` print the playlist total, so any change to a lesson's timing needs those frames recaptured from `user-account` and `user-reports`.
- **Guides:** the user, administrator, and owner PDFs were regenerated (122, 180, and 242 pages). Every page was rasterized and checked for blank pages and ink at the page edges, and the new sections were inspected. Each pair of copies is byte-identical.

## Console exports and filters — November 2, 2026

Every console export became an **Export** button that offers an Excel workbook or a CSV file, user filters became checkbox panels, and the Runtime Clock Metadata list now names each run and opens its conversation. This refresh recaptured the four lessons that teach those screens (`admin-analytics`, `admin-audit`, `runtime-analytics`, and `owner-audit`) and corrected the owner console's name everywhere it is taught.

- **Evidence:** the four walkthrough modules ran one at a time on a freshly reset isolated synthetic instance against a local Qwen 3.5 9B, and 34 frames were published. The exports in `admin-analytics`, `runtime-analytics`, and `owner-audit` really downloaded and were checked. `admin/an-runtime.png` and `owner/an-usage-user.png` are taken with the checkbox panel open and the person ticked. The fixture's activity had aged past the 30-day filters, so its activity dates were moved forward 30 whole days, which keeps the hour-of-day charts, and the 68 seeded `chat.completion` audit rows that named a person as their target now name a catalog model, as the product records. The flagged prompt in `admin-audit` was sent through the real chat on the day of capture. Chat Feedback, Model Activity, User Usage, and alert detail lines print a model's id rather than its name, as they have since the first release; audit records print their literal fields.
- **Label:** the 54 mentions of "Platform console" in owner steps, captions, and narration now read "Platform owner console", the Account panel button that opens it. The guides' four mentions match, and the guide's sidebar list now says the consoles open from the account card.
- **Narration:** the scenes that said C S V or described a single-person picker were rewritten, and every count spoken or printed comes from the final capture. 24 segments across 17 tracks were synthesized with the same Kokoro voice. Kokoro varies slightly between runs, so unchanged scenes kept their saved speech. Each track was compared with its script by Whisper (agreement 0.932–0.997), and all 24 new segments were checked alone; the differences are spoken numbers written as digits, split words, vendor names, and "owner" misheard in two segments.
- **Focus and layout:** 34 focus regions were measured from the live DOM and imported against the exact published PNG bytes. The 34 scenes of the four lessons were rendered through the composition with no overlap between title cards, captions, and highlights.
- **Guides:** the user, administrator, and owner PDFs were regenerated (122, 180, and 242 pages) with the Export and checkbox wording. Every page was rasterized and checked for blank pages and ink at the page edges, the changed passages were inspected, and each pair of copies is byte-identical.
- **Inventory:** the tables above also pick up timing changes from v0.5.19 that were not recorded at the time.
