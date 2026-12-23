/* Renders a role guide (content.js) to a print-ready HTML document.
 * The palette, radii, and type mirror apps/web/src/styles.css so the PDFs
 * read as part of the product. Rendered to PDF by generate.cjs.
 */

const { GUIDES, partsForRole, sectionsForRole } = require("./content.cjs");
const { parseDeck } = require("../training-catalog.cjs");
const fs = require("node:fs");
const path = require("node:path");

/* Lesson blocks print the same prerequisites, steps, checks, and fixes that
 * the narrated walkthrough shows, read from the training decks, so the guide
 * and the video cannot describe different procedures. */
const LESSONS = Object.fromEntries(["user", "admin", "owner"].map((role) => {
  const source = fs.readFileSync(path.join(__dirname, "../../src/components/trainingDecks", `${role}.tsx`), "utf8");
  return [role, new Map(parseDeck(source, role).map((lesson) => [lesson.id, lesson]))];
}));
const WATCH_IN = {
  user: "Help › Learn",
  admin: "Admin console › Documentation",
  owner: "Platform owner console › Documentation",
};

function lessonFor(role, id) {
  const lesson = LESSONS[role]?.get(id);
  if (!lesson) throw new Error(`Guide references an unknown ${role} walkthrough: ${id}`);
  return lesson;
}

function renderLesson(block) {
  const lesson = lessonFor(block.role, block.id);
  const location = lesson.id === "access-and-sign-in"
    ? "Sign-in page › Watch the access walkthrough"
    : WATCH_IN[block.role];
  const seconds = lesson.scenes.reduce((sum, scene) => sum + scene.duration, 0);
  const minutes = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const list = (items, className = "plain") => `<ul class="${className}">${items.map((item) => `<li>${richText(item)}</li>`).join("")}</ul>`;
  const steps = (items) => `<ol class="steps">${items.map((item) => `<li>${richText(item)}</li>`).join("")}</ol>`;
  const parts = [
    `<div class="lesson-head"><span class="lesson-kicker">Walkthrough · ${minutes} · ${escapeHtml(location)}</span><strong>${escapeHtml(lesson.title)}</strong><span>${escapeHtml(lesson.description || "")}</span></div>`,
  ];
  if (lesson.prerequisites.length) parts.push(`<h4>Before you begin</h4>${list(lesson.prerequisites)}`);
  if (lesson.setup_steps.length) parts.push(`<h4>Step by step</h4>${steps(lesson.setup_steps)}`);
  for (const route of lesson.paths) parts.push(`<h4>Path: ${escapeHtml(route.label)}</h4>${steps(route.steps)}`);
  if (lesson.verify.length) parts.push(`<h4>Check that it worked</h4>${list(lesson.verify, "checks")}`);
  if (lesson.troubleshooting.length) {
    const rows = lesson.troubleshooting.map((item) => [item.symptom, item.fix]);
    parts.push(`<h4>Troubleshooting</h4>${renderReferenceTable(["What you see", "What to do"], rows, true)}`);
  }
  return `<div class="lesson-box">${parts.join("")}</div>`;
}

// Orientation images share the reviewed training assets, so guides cannot
// silently retain a separate set of screenshots after the interface changes.
const SECTION_FIGURES = {
  agents: ["user/agent-reply.png", "Follow the line to the agent’s reply. Each of the three bullets has a citation. The extra diagram shows why it helps to check the requested format, too."],
  "chat-basics": ["user/chat-edited.png", "Your message is set in a shaded box. Follow the line between the two avatars to the reply. The work trace appears above the answer."],
  layout: ["user/start-workspace.png", "The chat workspace: navigation on the left, the model picker at the top, and the message box in the center."],
  drafts: ["user/start-drafts.png", "Drafts pairs the document editor with a built-in AI assistant and formatting controls."],
  "settings-account": ["user/start-account.png", "Your account includes profile settings, password controls, and two-step verification."],
  "admin-overview": ["admin/start-account.png", "Open Account from your name at the bottom left. Under Workspace, select Admin console."],
  help: ["user/help-drawer.png", "Open Help above your name. Scroll below My reports to find the User guide (PDF) and lessons by topic."],
  "admin-users": ["admin/start-console.png", "Open Users to find an account. Each user card includes Access and Password controls."],
  "admin-connectors": ["admin/cn-panel.png", "Admin console → Connections → Connectors: each source's switch, Configure, Hide, and test results for this workspace."],
  "admin-reports": ["admin/rp-queue.png", "Admin console → Reports lists the tickets people send from Help, with Needs reply first."],
  "owner-overview": ["owner/start-account.png", "Select Platform owner console under Workspace. Use Admin console for user groups and workspace access."],
  "owner-org-users": ["owner/start-console.png", "Org Settings opens the organization panels. Expand Role Boundary to manage roles."],
  "owner-providers": ["owner/pv-overview.png", "Each provider card shows its current connection status and available models."],
  "owner-connectors": ["owner/pc-ceiling-off.png", "Off for all in Admin console → Connections turns a connector off across every workspace; Allow all lets workspace admins turn it back on."],
};

function renderSectionFigure(sectionId) {
  const figure = SECTION_FIGURES[sectionId];
  if (!figure) return "";
  const [frame, caption] = figure;
  const png = fs.readFileSync(path.join(__dirname, "../../public/training", frame));
  if (!png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error(`Guide figure is not a PNG: ${frame}`);
  }
  return `<figure class="ui-figure"><img src="data:image/png;base64,${png.toString("base64")}" alt="${escapeHtml(caption)}"><figcaption>${escapeHtml(caption)} <span>Example workspace with synthetic data.</span></figcaption></figure>`;
}

/* The shipped Aperture Chat icon (apps/web/public/brand), so the guides carry
 * the same mark as the product rather than a separately drawn copy. */
const LOGO_PNG = fs.readFileSync(path.join(__dirname, "../../public/brand/aperture-chat-icon.png"));
const LOGO_MARK = `<img class="cover-mark" src="data:image/png;base64,${LOGO_PNG.toString("base64")}" alt="Aperture Chat">`;

const CSS = `
  :root {
    --bg: #f4f8f9; --surface: #ffffff; --surface-soft: #f5f9fa; --surface-sunken: #eef4f6;
    --rail-dark: #001f2b; --rail-dark-2: #052b38;
    --text: #0c1a26; --text-strong: #061722; --muted: #5c6b7a; --faint: #8593a2;
    --border: #e2e9ee; --border-strong: #cfdae2;
    --teal: #087d8b; --teal-strong: #006a77; --teal-2: #0aa4b5; --teal-soft: #e6f6f7; --teal-border: #b7dfe5;
    --orange: #b9700a; --orange-soft: #fef4e4; --orange-border: #f0cd95;
    --blue: #2563eb; --blue-soft: #eef4ff; --blue-border: #c4d8fb;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    font-family: "Plus Jakarta Sans", "Segoe UI", ui-sans-serif, system-ui, sans-serif;
    font-size: 10.4pt; line-height: 1.58; color: var(--text);
    font-feature-settings: "cv01", "ss01"; text-rendering: optimizeLegibility;
  }
  code { font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; font-size: 0.86em;
    background: var(--surface-sunken); border: 1px solid var(--border); border-radius: 4px; padding: 0 4px; }
  code.cron { white-space: nowrap; }
  a { color: var(--teal-strong); text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
  .sec-marker { position: absolute; font-size: 2px; color: #fff; }

  /* ---- cover ---- */
  .cover { height: 9.05in; display: flex; flex-direction: column; page-break-after: always; position: relative; }
  .cover-brandline { display: flex; align-items: center; gap: 12px; }
  .cover-brandline .cover-mark { width: 44px; height: 44px; }
  .cover-brandline strong { font-size: 15pt; font-weight: 800; letter-spacing: -0.01em; color: var(--text-strong); }
  .cover-brandline span { font-size: 9pt; color: var(--muted); display: block; margin-top: 1px; }
  .cover-main { margin-top: auto; }
  .cover-badge { display: inline-block; background: var(--teal-soft); border: 1px solid var(--teal-border);
    color: var(--teal-strong); font-weight: 700; font-size: 9.5pt; border-radius: 999px; padding: 4px 14px; }
  .cover h1 { font-size: 34pt; font-weight: 800; letter-spacing: -0.02em; color: var(--text-strong);
    margin: 14px 0 4px; line-height: 1.12; }
  .cover .cover-product { font-size: 15pt; font-weight: 700; color: var(--teal-strong); margin-bottom: 18px; }
  .cover .cover-sub { font-size: 11.5pt; color: var(--muted); max-width: 5.9in; line-height: 1.6; }
  .cover-meta { margin-top: auto; padding-top: 24px; border-top: 3px solid var(--teal); display: flex;
    justify-content: space-between; font-size: 9pt; color: var(--faint); }
  .cover-rule { position: absolute; top: 84px; left: 0; right: 0; height: 1px; background: var(--border); }

  /* ---- table of contents ---- */
  .toc { page-break-after: always; }
  .toc h2 { font-size: 17pt; font-weight: 800; letter-spacing: -0.01em; color: var(--text-strong); margin-bottom: 12px; }
  .toc-part { margin: 12px 0 4px; font-size: 8.5pt; font-weight: 800; letter-spacing: 0.09em;
    text-transform: uppercase; color: var(--teal-strong); break-after: avoid; page-break-after: avoid; }
  .toc-row { display: flex; align-items: baseline; gap: 8px; padding: 1.8px 0; font-size: 10.2pt;
    break-inside: avoid; page-break-inside: avoid; }
  .toc-row .toc-num { color: var(--faint); min-width: 22px; font-variant-numeric: tabular-nums; }
  .toc-row .toc-title { font-weight: 600; color: var(--text); }
  .toc-row .toc-dots { flex: 1; border-bottom: 1.5px dotted var(--border-strong); transform: translateY(-3px); }
  .toc-row .toc-page { color: var(--muted); font-variant-numeric: tabular-nums; min-width: 20px; text-align: right; }

  /* ---- part banners ---- */
  .part-banner { page-break-before: always; break-before: page; margin-bottom: 22px;
    background: linear-gradient(120deg, var(--rail-dark), var(--rail-dark-2)); border-radius: 14px;
    padding: 20px 24px; color: #eaf6f8; position: relative; overflow: hidden; }
  .part-banner::after { content: ""; position: absolute; inset: 0; border-radius: 14px;
    border: 1px solid rgba(10, 164, 181, 0.45); pointer-events: none; }
  .part-banner .part-kicker { font-size: 8.5pt; font-weight: 800; letter-spacing: 0.12em;
    text-transform: uppercase; color: #7fd6e0; }
  .part-banner h2 { font-size: 16pt; font-weight: 800; letter-spacing: -0.01em; margin-top: 2px; color: #f4fbfc; }

  /* ---- sections ---- */
  .doc-section { margin-bottom: 26px; position: relative; }
  .doc-section[data-section="help"] { break-inside: avoid; page-break-inside: avoid; }
  .section-intro { position: relative; break-inside: avoid; page-break-inside: avoid;
    break-after: avoid; page-break-after: avoid; }
  .doc-section h3 { font-size: 13.5pt; font-weight: 800; letter-spacing: -0.01em; color: var(--text-strong);
    display: flex; align-items: baseline; gap: 10px; break-after: avoid; page-break-after: avoid; }
  .doc-section h3 .sec-num { color: var(--teal); font-variant-numeric: tabular-nums; }
  .doc-summary { color: var(--muted); font-size: 10.2pt; margin: 3px 0 10px; padding-bottom: 8px;
    border-bottom: 1px solid var(--border); break-after: avoid; page-break-after: avoid; }
  .doc-section h4 { font-size: 10.8pt; font-weight: 700; color: var(--text-strong); margin: 13px 0 5px;
    break-after: avoid; page-break-after: avoid; }
  .doc-section p { margin: 7px 0; }
  .ui-figure { margin: 12px 0 16px; break-inside: avoid; page-break-inside: avoid; }
  .lesson-box { margin: 12px 0 14px; padding: 12px 16px 6px; border: 1px solid var(--teal-border); border-radius: 12px;
    background: linear-gradient(180deg, var(--teal-soft), var(--surface) 64px); }
  .lesson-head { display: grid; gap: 3px; padding-bottom: 6px; border-bottom: 1px solid var(--teal-border); margin-bottom: 4px;
    break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid; }
  .lesson-kicker { font-size: 7.8pt; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--teal-strong); }
  .lesson-head strong { font-size: 11.6pt; color: var(--text-strong); }
  .lesson-head span:last-child { font-size: 9.4pt; color: var(--muted); }
  .lesson-box h4 { break-after: avoid; }
  ul.checks { list-style: none; margin: 6px 0 8px; }
  ul.checks li { position: relative; padding: 0 0 5px 22px; break-inside: avoid; }
  ul.checks li::before { content: "✓"; position: absolute; left: 4px; top: 0; color: var(--teal); font-weight: 800; }
  .ui-figure img { display: block; width: 100%; max-height: 3.8in; object-fit: contain;
    border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface-sunken); }
  .ui-figure figcaption { margin-top: 6px; font-size: 8.4pt; line-height: 1.45; color: var(--muted); }
  .ui-figure figcaption span { color: var(--faint); }
  ol.steps { list-style: none; counter-reset: step; margin: 8px 0; }
  ol.steps li { counter-increment: step; position: relative; padding: 0 0 8px 34px; break-inside: avoid; }
  ol.steps li::before { content: counter(step); position: absolute; left: 0; top: 1px; width: 21px; height: 21px;
    border-radius: 999px; background: var(--teal-soft); border: 1px solid var(--teal-border); color: var(--teal-strong);
    font-size: 9pt; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  ul.plain { margin: 7px 0 7px 4px; list-style: none; }
  ul.plain li { position: relative; padding: 0 0 6px 18px; break-inside: avoid; }
  ul.plain li::before { content: ""; position: absolute; left: 2px; top: 8px; width: 6px; height: 6px;
    border-radius: 999px; background: var(--teal-2); }
  .note { border-radius: 10px; padding: 10px 14px 10px 14px; margin: 10px 0; font-size: 9.8pt;
    break-inside: avoid; page-break-inside: avoid; border: 1px solid; }
  .note .note-label { display: block; font-size: 8pt; font-weight: 800; letter-spacing: 0.09em;
    text-transform: uppercase; margin-bottom: 2px; }
  .note-tip { background: var(--teal-soft); border-color: var(--teal-border); }
  .note-tip .note-label { color: var(--teal-strong); }
  .note-info { background: var(--blue-soft); border-color: var(--blue-border); }
  .note-info .note-label { color: var(--blue); }
  .note-warning { background: var(--orange-soft); border-color: var(--orange-border); }
  .note-warning .note-label { color: var(--orange); }
  table.ref { width: 100%; border-collapse: separate; border-spacing: 0; margin: 10px 0; font-size: 9.8pt; }
  table.ref.one-page { break-inside: avoid; page-break-inside: avoid; }
  table.ref tr { break-inside: avoid; page-break-inside: avoid; }
  table.ref thead { display: table-header-group; break-inside: avoid; page-break-inside: avoid; }
  table.ref th { text-align: left; background: var(--surface-sunken); color: var(--text-strong); font-size: 8.6pt;
    font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; padding: 7px 10px;
    border-bottom: 1.5px solid var(--border-strong); }
  table.ref td { padding: 7px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  table.ref tr td:first-child, table.ref tr th:first-child { padding-left: 12px; }
  table.ref th:first-child { border-top-left-radius: 8px; }
  table.ref th:last-child { border-top-right-radius: 8px; }
  table.ref td:first-child { font-weight: 700; color: var(--text-strong); white-space: nowrap; }
  table.ref.wrap-first td:first-child { white-space: normal; }
`;

const escapeHtml = (value) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/* Bold the exact UI labels the prose calls out. Kept deliberately dumb: the
 * content marks labels by matching them against this list. */
const UI_LABELS = [
  /* navigation and shell */
  "Continue with SSO", "Password", "New chat", "Drafts", "Agents", "Library", "Chats", "Folders", "Pinned",
  "Recent", "View all chats", "Search past work", "Search", "Help", "Dark mode", "Light mode", "Install app",
  "Management", "Admin console", "Platform owner console", "View as", "Usage this month", "Archived chats",
  "Sign out", "Save profile", "Cancel", "Create", "Profile", "Account", "Share",
  "Security", "Manage security", "Set up authenticator", "Verify authenticator", "Authenticator code",
  "Copy recovery codes", "Replace recovery codes", "Turn off verification", "Verify and turn on",
  "Begin authenticator setup", "Use a recovery code instead", "Theme schedule", "Switch automatically",
  "Light mode at", "Dark mode at", "Save schedule", "Only on this device", "Retry all", "Open Drafts",
  "Clear list", "Hide this reminder", "Import to my account", "Commands",
  /* chat */
  "Ask anything...", "Shift+Enter", "Web search", "Tools", "Knowledge", "Web", "Agent", "Chat", "Send now",
  "Reasoning", "Fast", "Balanced", "Smart", "Copy", "Branch", "Regenerate response", "Stop this response", "Edit message",
  "Load prompt in new chat", "Transfer to Drafts", "Download", "PNG", "SVG", "Code", "Upload from computer",
  "Web page by link", "Attach from source", "Messages and model", "Token usage", "Sources gathered",
  "Context window", "Tokens used", "Current chat", "Agent profile",
  "Models in your organization", "Usable now", "Not available to you", "Provider offline", "Locked",
  "Request access", "Withdraw request", "Refresh model access", "Why isn't a model listed?",
  "Typing shortcuts", "All resources", "Knowledge files", "Reply style", "Use in this chat", "Stream replies",
  "Send options", "Reply settings", "Resources", "Interactive platform guide", "Admin documentation", "Chat help",
  /* drafts and decks */
  "Draft format", "Document", "Deck", "Text size", "Superscript", "Subscript", "Highlight", "Clear formatting",
  "Web image", "Chart", "Table", "Divider", "Page break", "Inline AI edit", "Save version", "Compare versions",
  "Export deck", "Export", "Word document", "Markdown outline", "Markdown", "PowerPoint deck",
  "Print / Save as PDF", "Save your edits first", "Save version and export", "Save version and print",
  "Start a blank deck", "Convert into slides", "Add slide", "Title + bullets", "Title", "Two columns",
  "Image + caption", "Quote", "Section", "Closing", "Ask AI", "Edit slide with AI", "Apply to slide",
  "Improve writing", "Make shorter", "Make longer", "Continue writing", "Summarize the document", "Insert below",
  "Try again", "Replace", "Discard", "Changes", "Result", "Outline", "Find and replace", "Match case",
  "Keyboard shortcuts", "Copy document", "Copy deck outline", "Layouts", "Themes", "Slide sorter",
  "Presenter view", "Deck starters &amp; brand themes", "Make it punchier", "Write speaker notes",
  "Fix spelling &amp; grammar", "Simplify language", "Turn into a bulleted list", "Turn into a table",
  "Use active voice", "Improve this slide", "Cut the text in half", "Pick a better layout", "Split into two slides",
  "Generate AI slide image", "Generate image", "Toggle AI slide images", "Use templates in chat",
  "Upload brand template", "Apply to deck", "Pitch deck", "Quarterly review", "Project kickoff",
  "Client proposal", "Training session", "Upload background…", "Use on every slide", "Remove from this slide",
  "Clear from all slides", "Speaker notes", "Present deck", "Exit", "Notes",
  "Text", "Paragraph", "More", "Insert", "AI edit trail", "Assistant settings", "Apply MLA layout",
  "Document history", "Draft history", "Archived", "Unarchive", "Choose a location", "Browser downloads",
  /* agents (the tab label matches the HTML-escaped text the renderer bolds) */
  "New Agent", "Prompts &amp; Skills", "Access", "Hermes",
  /* library */
  "Knowledge Bases", "Add Knowledge Base", "Add a web link", "Connect an API", "Tools Library and Connectors",
  "Connections", "Prompts", "Skills", "New Prompt", "New Skill",
  /* automations */
  "New automation", "Run now", "Save automation", "Add step", "Once", "Daily", "Weekly", "Cron expression", "Cron",
  "Draft",
  /* admin console */
  "Users", "Groups", "Model Access", "SSO", "Analytics", "Audit", "Alerts", "Documentation", "Add User",
  "Deactivate", "Activate", "Delete", "Generate", "Temporary password", "Set password", "Pending",
  "Add Group", "Permissions", "Import", "User emails", "Add users to group", "Can use chat",
  "Can use knowledge", "Can use agents", "Can use tools", "Can use API", "Can use Hermes companion",
  "Can build agents", "Sync models", "Choose groups", "Model", "Provider", "User Access", "Filters",
  "Credentials saved", "Saved · disabled", "Needs credentials", "Configure", "Test connection",
  "Connect Google", "Chat output actions", "Add SSO configuration", "Refresh monitor", "Runtime Clock Metadata",
  "Chat Feedback Analytics", "Model Activity", "User Usage", "Workspace Usage Budget", "Token Allocations",
  "Set cap", "Filter analytics by user", "All admins and users", "Filter usage by user", "Filter audit by user",
  "Prompt activity user", "Search actions, people, targets…", "Admin Audit", "Recent Governance Activity",
  "User Prompt Activity", "Security Alerts", "Audit Trail", "Acknowledge", "Reopen", "CSV", "Email Delivery",
  "Alert Rules", "Alert Deliveries", "Suspicious-activity template", "New rule", "Action patterns",
  "Minimum severity", "Watched user", "Archive", "Show archived", "Restore",
  "Access requests", "Grant through group", "Approve", "Decline", "Model access trace",
  "Allowed, provider offline", "Usable", "Blocked",
  /* owner console */
  "Models", "Providers", "API Key Vault", "API Keys", "Org Settings", "Add Provider", "Sync Models",
  "Edit Connection", "Add Key", "Reveal", "Replace", "Edit details", "Connected", "Adapter needed",
  "Needs key", "Catalog scope", "Vault reveal", "Copy key", "Done", "Model lab", "Runtime route",
  "Default group for enabled models", "Default Users", "Role Boundary", "Owners, admins, and users",
  "Create account", "Single Sign-On", "Protocol", "OIDC (supported)", "SCIM base URL", "SCIM",
  "Duo API hostname", "Authenticator app", "Microsoft Authenticator", "Duo Mobile", "Identity provider",
  "Client ID", "Client secret", "Save SSO", "Enforce SSO", "Platform Branding", "Platform logo URL",
  "Browser icon URL", "Platform domain", "Theme colors", "Accent color", "Sidebar gradient start",
  "Sidebar gradient end", "Interface text color", "Upload PNG", "Apply branding", "Reset defaults",
  "Policy Controls", "Always on", "Downstream API access", "Tenant admins can create admins",
  "Require SSO for admins", "Tenant admins can manage SSO mappings", "Users can build their own agents",
  "Budget measure", "Token allowance", "Dollar amount (USD)", "Reset period", "Every day", "Every week",
  "Every month", "Save budget policy", "Elastic Analytics", "Platform Connectors",
  "All owners, admins, and users", "Critical events", "Connector availability", "Agent approval activity",
  "Connectors", "Owner Audit", "SMTP host", "Port", "STARTTLS", "SSL/TLS", "From address",
  "Save Email Settings", "Send test email", "Create the first platform owner",
  "Users can browse the model catalog",
  "Require the platform authenticator after SSO", "Search index", "Rebuild index", "Backfilling",
  /* personal data protection and training datasets */
  "Personal Data Protection", "Conceal personal data", "Hide values from the model too", "What to conceal",
  "Try it with sample text", "Preview concealment", "Where it applies", "Datasets", "Save and run", "Reload server copy", "Only these detections",
  "Training Data Capture", "Capture training signals", "Capture these signals", "Review before export",
  "Skip sensitive or regulated chats", "Conceal people and client names", "Never capture from these groups",
  "Scan existing chats", "Captured Signals", "Suggested datasets", "New dataset", "Training format",
  "Create dataset", "Review Examples", "Approve all shown", "Exclude all shown", "Include examples waiting for review",
];
const LABEL_PATTERN = new RegExp(
  `(?<![\\w>])(${[...UI_LABELS].sort((a, b) => b.length - a.length).map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w<])`,
  "g",
);
const CODE_PATTERN = /\{\{variables\}\}|\{issuer\}\/\.well-known\/openid-configuration|\{tenant-id\}|you@company\.com/g;
/* A whole five-field cron expression. A field is a star, a number, or a range,
 * each with an optional step, or a comma list of those. */
const CRON_FIELD = String.raw`(?:\*|\d+(?:-\d+)?)(?:/\d+)?(?:,(?:\*|\d+(?:-\d+)?)(?:/\d+)?)*`;
const CRON_PATTERN = new RegExp(String.raw`(?<![\w*/,-])${CRON_FIELD}(?: ${CRON_FIELD}){4}(?![\w*/])`, "g");

/* Shown as code in one piece, so a line never ends in the middle of it. Five
 * plain numbers in a row ("Seats 3 4 5 6 7") are ordinary text: a cron
 * expression in the guides always has a star in it. */
function cronAsCode(expression) {
  return expression.includes("*") ? `<code class="cron">${expression}</code>` : expression;
}

function richText(text) {
  /* The product name contains the "Chat" nav label, and "Social Security"
   * contains the "Security" label — shield both from bolding. */
  const BRAND = "BRAND";
  const SSA = "SSA";
  return escapeHtml(text)
    .replaceAll("Aperture Chat", BRAND)
    .replaceAll("Social Security", SSA)
    .replace(CRON_PATTERN, cronAsCode)
    .replace(CODE_PATTERN, (match) => `<code>${match}</code>`)
    .replace(LABEL_PATTERN, "<strong>$1</strong>")
    .replaceAll(BRAND, "Aperture Chat")
    .replaceAll(SSA, "Social Security")
    .replaceAll("https://aperturechat.com/guide.html", '<a href="https://aperturechat.com/guide.html">https://aperturechat.com/guide.html</a>');
}

/* A table this short is kept on one page. A longer one may break between
 * rows: forcing it whole onto the next page left most of a page blank. */
const ONE_PAGE_MAX_ROWS = 3;

function renderReferenceTable(headers, rows, wrapFirst) {
  const classes = ["ref", wrapFirst && "wrap-first", rows.length <= ONE_PAGE_MAX_ROWS && "one-page"].filter(Boolean);
  return `<table class="${classes.join(" ")}"><thead><tr>${headers
    .map((header) => `<th>${escapeHtml(header)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${richText(cell)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

/* A first column with long entries wraps; short labels stay on one line. */
function hasLongFirstCells(rows) {
  return rows.some((row) => row[0].length > 28);
}

const NOTE_LABELS = { warning: "Careful", tip: "Tip" };

function noteLabel(tone) {
  return NOTE_LABELS[tone] ?? "Good to know";
}

function renderBlock(block) {
  switch (block.type) {
    case "p":
      return `<p>${richText(block.text)}</p>`;
    case "sub":
      return `<h4>${richText(block.text)}</h4>`;
    case "steps":
      return `<ol class="steps">${block.items.map((item) => `<li>${richText(item)}</li>`).join("")}</ol>`;
    case "list":
      return `<ul class="plain">${block.items.map((item) => `<li>${richText(item)}</li>`).join("")}</ul>`;
    case "note":
      return `<div class="note note-${block.tone}"><span class="note-label">${noteLabel(block.tone)}</span>${richText(block.text)}</div>`;
    case "table":
      return renderReferenceTable(block.headers, block.rows, hasLongFirstCells(block.rows));
    case "lesson":
      return renderLesson(block);
    default:
      throw new Error(`Unknown guide block type: ${block.type}`);
  }
}

/**
 * @param {"user"|"admin"|"owner"} role
 * @param {Record<string, number>} [pageMap] section id → 1-based page number (second pass)
 */
function renderGuideHtml(role, pageMap = {}) {
  const guide = GUIDES[role];
  const parts = partsForRole(role);
  const sections = sectionsForRole(role);
  const numberOf = new Map(sections.map((section, index) => [section.id, index + 1]));
  const generatedOn = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  const toc = parts
    .map((part, partIndex) => {
      const rows = sections
        .filter((section) => section.part === part.id)
        .map(
          (section) => `<div class="toc-row"><span class="toc-num">${numberOf.get(section.id)}</span><span class="toc-title">${escapeHtml(
            section.title,
          )}</span><span class="toc-dots"></span><span class="toc-page">${pageMap[section.id] ?? ""}</span></div>`,
        )
        .join("");
      return `<div class="toc-part">Part ${partIndex + 1} · ${escapeHtml(part.label)}</div>${rows}`;
    })
    .join("");

  const body = parts
    .map((part, partIndex) => {
      const partSections = sections
        .filter((section) => section.part === part.id)
        .map(
          (section) => `<section class="doc-section" data-section="${escapeHtml(section.id)}"><div class="section-intro"><span class="sec-marker">[[s:${section.id}]]</span><h3><span class="sec-num">${numberOf.get(
            section.id,
          )}.</span>${escapeHtml(section.title)}</h3><p class="doc-summary">${escapeHtml(section.summary)}</p>${renderSectionFigure(section.id)}</div>${section.blocks
            .map(renderBlock)
            .join("")}</section>`,
        )
        .join("");
      return `<div class="part-banner"><div class="part-kicker">Part ${partIndex + 1}</div><h2>${escapeHtml(part.label)}</h2></div>${partSections}`;
    })
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>Aperture Chat — ${guide.docTitle}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;0,500;0,600;0,700;0,800;1,500&family=JetBrains+Mono:wght@500;600&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<div class="cover">
  <div class="cover-brandline">${LOGO_MARK}<div><strong>Aperture Chat</strong><span>Secure, source-aware answers across your connected workspace</span></div></div>
  <div class="cover-rule"></div>
  <div class="cover-main">
    <span class="cover-badge">${escapeHtml(guide.badge)}</span>
    <h1>${escapeHtml(guide.docTitle)}</h1>
    <div class="cover-product">Aperture Chat</div>
    <p class="cover-sub">${escapeHtml(guide.subtitle)}</p>
  </div>
  <div class="cover-meta"><span>${sections.length} sections · clear, step-by-step instructions</span><span>Generated ${generatedOn}</span></div>
</div>
<div class="toc"><h2>Contents</h2>${toc}</div>
${body}
</body></html>`;
}

module.exports = { renderGuideHtml, renderBlock, richText, GUIDES };
