# Document and slide workspace validation

The drafting workspace keeps model instructions outside the deliverable, preserves document edits when switching modes, and provides previews, archive/unarchive, and confirmed deletion in history.

The document toolbar keeps undo/redo, block style, bold/italic/underline, and inline AI editing on the main row. **Text** holds font, size, advanced styles, color, and highlighting; **Paragraph** holds alignment, lists, and quotes; **More** holds Copy document and the AI edit trail. **Insert** includes links and citations alongside visual content. Secondary panels preserve text selection, open from the keyboard with Arrow Down, and dismiss with Escape, focus moving outside, or an outside click. On phones, the formatting row remains collapsible.

Selecting text shows a floating toolbar with **Ask AI**, block style, emphasis, link, and highlight. Typing `/` at the start of a line opens the command menu (AI actions, blocks, table, divider, page break, web image, date), and Markdown shortcuts format headings, lists, quotes, dividers, and inline emphasis as you type. The status bar under the page shows page, word, character, and reading-time counts (including selected words) and opens **Outline**, **Find and replace**, the keyboard shortcut list, and zoom (50–200%, screen only). Tables and pictures show their own contextual toolbars; picture size and alignment are figure classes shared by the editor CSS and the Word export. Pasted HTML keeps structure and emphasis but drops the source's fonts, sizes, and colors.

## Edit with AI

**Ask AI** (or Ctrl/⌘+J) opens one composer for documents and slides. With a selection it rewrites that passage; with a collapsed caret it writes new text there. Actions, tones, translations, or a typed instruction stream a suggestion that is reviewed as **Changes** or **Result** before **Replace**, **Insert below**, **Try again**, or **Discard**; follow-up instructions refine the same suggestion. Nothing reaches the page until accepted, and accepted edits are recorded in the AI edit trail.

The highlighted-passage prompt keeps `User instruction:` immediately before `Highlighted passage:`. The API reads the text between those headings as the instruction when deciding whether an inline edit asks for live web research, so surrounding document context, the placement hint, and the passage HTML come earlier in the prompt. A regression test guards the order.

In decks, **Edit slide with AI** rewrites the whole slide (improve, punchier, shorter, speaker notes, better layout, split into two, spelling, tone, translation) and shows before/after thumbnails and any new notes before **Apply to slide**. Highlighted slide text uses the same composer as documents.

## Formatting and export

MLA requests use double-spaced 12-point Times New Roman, a student heading before the title, a plain centered title, first-line body indents, hanging reference indents, and a new page for Works Cited. The editor, Word package, and print surface share the formatting markers. Word and PDF do not prepend the internal draft filename above the student heading. Markdown preserves the body without the filename prefix; typography is not represented by Markdown.

For an existing paper, open **Assistant settings → Apply MLA layout**, then save a version. This formats the existing text without calling a model, removes positively identified validator preambles, and supports Undo. Missing student details and unverified citations remain the author's responsibility; formatting does not verify scholarship.

The export panel offers **Choose a location** and **Browser downloads** where a file picker is available. **Print** uses the browser print dialog.

**PDF document** builds a real file on the server from the same print surface Print uses. The browser embeds the saved version's pictures and uploads the surface with the page styles (gzip JSON, `POST /api/drafts/pdf-exports`). The API lays it out in headless Chromium with JavaScript off, the context offline, every request refused, and a data:-only Content-Security-Policy. It then finishes the file as **PDF/A-2b**: embedded fonts (static Plus Jakarta Sans and JetBrains Mono, plus metric-compatible stand-ins for Times New Roman, Arial, Calibri, and Cambria), text without ligature glyphs so search and e-discovery tools read every word, an sRGB output intent, XMP metadata (title, author, conformance), bookmarks from the headings with the bookmarks panel open, tagged structure, the document language, described links, and a linearized file for fast web view. The export runs as a job: the panel shows queue, layout, finishing, and download progress, and Cancel stops the server render. One render runs at a time by default (`APERTURE_DRAFT_PDF_EXPORT_CONCURRENCY`). Each person may have two in progress, renders stop after `APERTURE_DRAFT_PDF_EXPORT_TIMEOUT_SECONDS` (20 minutes), and finished files are deleted after download or after `APERTURE_DRAFT_PDF_EXPORT_RETENTION_MINUTES`. Each finished export records a `draft.pdf_exported` audit event. On a Mac mini benchmark, a 2,200-page tagged document rendered in about 6 seconds with renderer memory near 2 GB. Since v0.5.32 one export's renderer may use at most a quarter of the server's memory (never less than 1 GB): an export that needs more is ended with a plain message asking for the document in parts or with smaller pictures, so a 6,700-page document (about 4 GB of renderer memory) is refused on an 8 GB server. An export that stops making progress for 60 seconds is ended and reported, and the upload limit is 150 MB (`APERTURE_DRAFT_PDF_EXPORT_SOURCE_MAX_MB`).

## History and persistence

- Opening a saved draft shows a loading state; failed loads show a visible retry message without clearing the editor.
- Archiving a local draft clears its device-only reminder and keeps its contents under Archived. Exporting alone leaves the reminder in place.
- Hovering or keyboard-focusing a history entry opens a text preview without moving its buttons. Previews never render stored HTML as executable content.
- Account documents retain archive state on the server. Archived documents remain recoverable through **Archived → Unarchive**.
- Decks save to the server exactly like documents: a `kind: "deck"` draft holding canonical deck JSON (`deck-json-v1`, 8 MB ceiling, owner + tenant scope, `expected_revision` CAS with 409 on conflict, revision history, archive, search by slide text). The browser cache is a working copy; the "only on this device" rail badge lists decks and documents that have not reached the account, chats whose last save failed, and quarantined legacy history.
- Delete asks for confirmation and permanently removes that draft's saved revisions. Server deletion and archiving check ownership, tenant, and the displayed revision. A conflicting edit prevents the mutation.
- Deleting the open draft keeps its editor buffer as a working copy; saving it creates a new history entry.

## Sharing and live co-editing

- Every document, deck, and spreadsheet starts private. **Share** (top bar, beside the version label) offers three choices: **Only me**, **My group** (everyone in one or more of the owner's groups), or **Specific people**. Choosing Specific people lists, right away and searchable by name or email, everyone the owner may add: for most people, the members of their own groups (Default Users included); for an administrator, everyone in the organization except platform owners; for a platform owner, everyone. A draft that is not in the account yet is saved first.
- Group shares follow current membership: leaving the group ends access. A draft in a matter can be shared only with people on that matter, and a group share never opens it to someone outside the matter.
- Only the owner changes sharing, archives, deletes, or moves a draft to another matter. Collaborators open the draft from **Document history → Shared with you**, edit it, and save versions. Sharing changes record a `draft.sharing_updated` audit event.
- A shared draft saves itself. Edits autosave into one live copy on the server (`draft_live_states`, compare-and-set on `seq`), so they never spend the 200-version history. When two people edit at once, the later save merges: documents by paragraph and then by word (markup stays whole), decks by slide and field, spreadsheets by cell. Where both changed the same words, the person saving last keeps their wording; two insertions at the same spot keep both. Colored initials show who else is in the draft.
- **Save version** on a shared draft copies the live copy into the numbered history and records who saved it. **Document history → Saved versions** lists every version with its author for everyone sharing the draft; **Bring back** restores one for everyone after saving the current text as a version first.
- Drafts shared with someone are never written to their browser's local draft cache, so losing access leaves no copy behind. Their open window says when the draft stopped being shared or was deleted.
- Live updates use `GET /api/drafts/{id}/live/events` (server-sent events with a 15-second keep-alive, a 3-second database poll for saves made by other API processes, and an access and session re-check every 20 seconds). Other routes: `GET|PUT /api/drafts/{id}/sharing`, `GET|PUT /api/drafts/{id}/live`, `POST /api/drafts/{id}/live/version`, `PUT /api/drafts/{id}/live/presence`, `GET /api/drafts/{id}/versions[/{revision}]`, `GET /api/draft-sharing/directory`, `/shared-with-me`, and `/mine`.

## Coverage

Automated component and package checks cover:

| Surface | Behavior checked |
| --- | --- |
| Assistant composer | Model selection, source and file context, template application, web toggle, reasoning, request submission, unavailable-provider states |
| Document editor | Text styles, colors, highlighting, alignment, links, citations, insertions, page navigation, undo/redo, selection toolbar, Edit with AI review and prompt order, slash menu, find and replace, outline, zoom, Markdown autoformat, paste cleanup, tables, pictures, and edit trail |
| Draft persistence | Save/version comparison/restore, scoped caches, account saves, conflicts, interrupted runs, quota failures, unsaved navigation recovery |
| MLA | Preamble removal, title handling, preservation of paper text, layout undo, Word XML typography and indents, print heading order |
| History | Preview, archive/unarchive across remounts, deletion confirmation, ownership and tenant isolation, stale-revision rejection |
| Deck editor | Conversion, layouts and themes, slide add/duplicate/reorder/delete/undo, slide sorter, text box snapping, text formatting, notes, presentation, templates, image gating, whole-slide AI edits |
| Exports | Word and PowerPoint OOXML packages, embedded media, notes, Markdown, save picker, browser-download fallback, print preparation, clipboard rejection and retry |
| Accessibility | Keyboard mode switching, hover/focus preview, dialog focus, mobile drawers and reduced-motion styling |

Live verification uses synthetic documents and decks on the development deployment. Hardware microphone input, every external connector, and every provider/model combination require their own configured environment; component tests do not certify those external services. Native save/print dialogs remain browser/operating-system flows.

The live pass exercised generation, editing, version saving, reload/restore, account archive/unarchive, local deck archives, slide conversion and manipulation, presentation navigation, and browser downloads. The downloaded Word package was checked for the student heading, double spacing, and 12-point text; the downloaded five-slide PowerPoint package retained the edited title and speaker notes.

## Deployment

Migration `20260905_0019` adds the `draft_documents.archived` flag with a false default. Existing content and revisions are preserved. Deploy the API schema-head update with the migration, then rebuild the web client. Do not remove the archive column when rolling back application containers; older code can ignore it.

The deck editor exposes seven layout previews and five color palettes in the **Layouts** and **Themes** strip above the slide, plus **Deck starters & brand themes**, which opens the starter decks and brand-template upload. Palette changes preserve slide text, media, and layout and support Undo. **Slide sorter** shows the whole deck as a reorderable grid, text boxes snap to slide and neighbor guides, and presenting offers **Presenter view** (timer, next slide, notes), notes, black/white screens, and jump-to-slide.

The deck-kind migration uses a direct SQLite column addition with an inline check. Rebuilding the parent draft table would trigger cascading deletion of revision rows. The migration regression test seeds two revisions and checks their exact preservation through upgrade and downgrade with foreign keys enabled.


Migration `20261103_0029` adds `draft_shares`, `draft_live_states`, and `draft_revision_authors`. All three hang off their draft (or revision) with `ON DELETE CASCADE`; no existing table is rebuilt and no existing row changes, so a draft has no live copy until someone edits it while shared. Back up the database, deploy the API (the migration runs at startup), then rebuild the web client. Rolling back the containers is safe; the downgrade drops only the three new tables.

## Automatic document pagination

Opening an account draft, cached draft, or earlier document version rebuilds its page layout automatically, including older saved HTML that has no page containers. The editor removes its old page-label elements and generated “Page N —” heading prefixes while keeping section titles, links, quotations, and inline page references. The page navigator sits outside the editable document and derives its current/total count from the rendered sheets.

Account saves flatten automatic page containers, join paragraphs split by layout, and retain explicit manual page breaks as durable markers. Page labels never become body text. Browser font/image measurement refines the initial layout; manual edits reflow when focus leaves the document so typing does not move the caret.
