/* Source of truth for the downloadable role guides (user / admin / owner).
 *
 * Every section is tagged with the minimum role that should read it:
 *   "user"  → appears in all three guides
 *   "admin" → appears in the admin and owner guides
 *   "owner" → appears in the owner guide only
 *
 * The prose is grounded in the real UI (labels, tabs, tooltips) — if a control
 * is renamed or removed, update the matching section here and regenerate the
 * PDFs with scripts/guide-pdfs/generate.cjs.
 */

const p = (text) => ({ type: "p", text });
const steps = (items) => ({ type: "steps", items });
const list = (items) => ({ type: "list", items });
const note = (tone, text) => ({ type: "note", tone, text });
const table = (headers, rows) => ({ type: "table", headers, rows });
const sub = (text) => ({ type: "sub", text });
/* The complete procedure from a narrated walkthrough: prerequisites, steps
 * for each path, checks, and troubleshooting, read from the training deck. */
const lesson = (role, id) => ({ type: "lesson", role, id });

const PARTS = [
  { id: "basics", minRole: "user", label: "Getting started" },
  { id: "chat", minRole: "user", label: "Chat" },
  { id: "workspace", minRole: "user", label: "Drafts, decks, and agents" },
  { id: "toolsauto", minRole: "user", label: "Library and automations" },
  { id: "account", minRole: "user", label: "Appearance, your account, and help" },
  { id: "admin", minRole: "admin", label: "The Admin console" },
  { id: "owner", minRole: "owner", label: "The Platform owner console" },
];

const SECTIONS = [
  /* ---------------------------------------------------------------- basics */
  {
    id: "welcome",
    part: "basics",
    minRole: "user",
    title: "Welcome",
    summary: "What Aperture Chat is and how to read this guide.",
    blocks: [
      p(
        "Aperture Chat is your organization's workspace assistant. You can chat with approved AI models, draft documents, slide decks, and spreadsheets, search your organization's knowledge, and schedule recurring work. Review the sources and work trace when a response uses connected knowledge or tools.",
      ),
      p(
        "This guide explains where to look and what to choose. Words in bold — like Save version — match the labels on screen. If a step says “hover”, rest your pointer on the item without clicking; controls that offer extra help show it nearby.",
      ),
      sub("How each task is taught"),
      p(
        "Select Help above your name in the sidebar. Below My reports, choose a lesson under Learn. Use Fullscreen video to see small controls. Each step starts with the whole screen, then zooms toward the outlined area. To find the access lesson before you sign in, choose Watch the access walkthrough on the sign-in page.",
      ),
      table(
        ["In each walkthrough box", "What it gives you"],
        [
          ["Before you begin", "The role, access, earlier setup, and outside accounts or values you need first."],
          ["Step by step", "Every action in order, with the exact labels on screen. Where there are several ways to do the task (an identity provider, a delivery target, a device), each path has its own complete list."],
          ["Check that it worked", "What you should see when the task succeeded."],
          ["Troubleshooting", "Messages you may meet, quoted as the product shows them, and what to do about each."],
        ],
      ),
      p(
        "Examples use sample accounts. Names, counts, permissions and layouts can differ in your workspace. Follow the control labels. For an access check, a refusal can be the expected result. For setup, use the verification steps before you rely on a connection. A saved form alone does not prove it works.",
      ),
      table(
        ["Guide", "Who it is for", "What it covers"],
        [
          ["User Guide", "Everyone", "Chat, model access requests, personalization memory, documents and decks, account sync, agents, knowledge and tools, search and commands, appearance, account security, and reporting a problem."],
          ["Administrator Guide", "Workspace admins", "Everything in the User Guide, plus the Admin console: users, groups, model access, connectors, response actions, SSO, analytics, support tickets, policies and memory governance, personal data protection, training datasets, audit, and alerts."],
          ["Platform Owner Guide", "Platform owners", "Everything in the other guides, plus setup readiness, providers and keys, organization policy, the connector ceiling, branding, releases, search indexing, and platform governance."],
        ],
      ),
      note(
        "tip",
        "If a feature is not configured — a connector without credentials, a model that is not enabled — the screen reports that state. Ask your administrator about account, model, or connector access; workspace connectors are configured in Admin console → Connections.",
      ),
    ],
  },
  {
    id: "signing-in",
    part: "basics",
    minRole: "user",
    title: "Signing in",
    summary: "Reach the sign-in screen and get into your workspace.",
    blocks: [
      list([
        "Open the web address your organization gave you for Aperture Chat in a modern browser (Chrome, Edge, Safari, or Firefox).",
        "On the sign-in screen, type your work email address in the field marked you@company.com.",
        "If your organization uses single sign-on (SSO), the screen recognizes your email domain and offers Continue with SSO. Click it — you are sent to your organization's identity provider (for example Microsoft, Google, or a WorkOS sign-in page), sign in there as usual, and return to Aperture Chat already signed in.",
        "When both methods are offered, choose Organization SSO or Email & password. The password field appears in Email & password mode; enter your password and click Sign in. Pressing Enter submits the method you selected.",
      ]),
      note(
        "info",
        "If both SSO and a password are available, either works. If your organization enforces SSO for your email domain, password sign-in is blocked on purpose — use the SSO button.",
      ),
      note(
        "info",
        "See a message you do not expect? The sign-in screen reports real problems plainly (for example, a domain that is not allowed for SSO). Copy the message and send it to your administrator.",
      ),
      lesson("user", "access-and-sign-in"),
    ],
  },
  {
    id: "request-access",
    part: "basics",
    minRole: "user",
    title: "Request access and finish your first sign-in",
    summary: "Submit a request, understand the administrator handoff, and enter the workspace.",
    blocks: [
      steps([
        "On the sign-in screen, choose Request access. Enter your first name, last name, and work email, then submit the form.",
        "The Request received screen confirms submission for your email. If this email is new to the workspace, an administrator reviews the request. This form does not email you or create a password.",
        "Contact your administrator for an update. After approval, they provide the workspace address and confirm whether to use organization SSO or a temporary password.",
        "Choose Back to sign in. Your submitted email remains filled in. Use the sign-in method your administrator arranged.",
        "If you received a temporary password, sign in with it and complete Set a new password. Enter a new password of at least 12 characters twice. After saving, the app continues with a new authenticated session and revokes your older sessions.",
        "Complete any required authenticator verification. Once in the workspace, select an available model and send a short first message. If no model is available, ask your administrator to check your account, group, and model access.",
      ]),
      note("info", "Submitting another access request does not approve an account or recover an existing password. Trouble signing in explains the recovery path: contact your administrator for local password access, or use your organization identity provider for SSO. If sign-in settings cannot load, choose Retry connection."),
    ],
  },
  {
    id: "two-step-verification",
    part: "basics",
    minRole: "user",
    title: "Two-step verification and recovery codes",
    summary: "Set up an authenticator, complete required verification, and manage recovery codes.",
    blocks: [
      p("To add an authenticator after signing in with a local password, open your account drawer, find Security, choose Manage security, and select Set up authenticator. Confirm your current password, add the QR code or setup key to your authenticator, acknowledge that you added it, and choose Verify authenticator with a current six-digit code. Copy the one-time recovery codes into secure storage, acknowledge that you saved them, and choose Done. Copying alone does not store them for you; finish verification and code storage before leaving the panel."),
      list([
        "If sign-in asks you to set up an authenticator, choose Begin authenticator setup. Add the displayed QR code or setup secret to your authenticator app.",
        "Confirm that you added the account, enter the current six-digit Authenticator code, and choose Verify and enable MFA before the setup expires.",
        "Use Copy recovery codes and save the codes privately when they are shown. They are not saved to a file automatically. Each recovery code can be used once when your authenticator is unavailable; do not include these codes in screenshots or issue reports.",
        "On later sign-ins, enter your current authenticator code. Use a recovery code instead switches to a single-use recovery code when necessary.",
        "If you cancel or the challenge expires, return to sign-in and start again. A cancelled setup or failed verification does not finish sign-in.",
      ]),
      p("When verification is enabled, the account card shows how many recovery codes remain. Replace recovery codes requires a fresh authenticator code or an unused recovery code; after replacement, all previous recovery codes stop working. Save the new set before leaving the dialog."),
      p("Turn off verification appears only when your organization's policy allows it. Confirm with an authenticator or recovery code; successful removal signs you out. Organization-required verification cannot be turned off here."),
      p("If you lose both the authenticator and all unused recovery codes, contact your administrator for the organization's verified recovery process. A new password does not remove the authenticator requirement. For identity-provider MFA, use that provider's recovery process."),
      note("tip", "Use the code currently shown for this workspace in your authenticator app. If it expires while you are typing, use the next code. Read the attempts, expiry, and any cooldown shown; wait for a cooldown to finish before trying again. If Security cannot load, choose Retry security settings. Keep setup keys and recovery codes out of shared documents, videos, and support attachments."),
      note("info", "SSO accounts manage voluntary authenticator setup in their identity-provider settings. Your identity provider may also require its own verification during SSO. Follow the provider's screen for that check; these instructions describe Aperture Chat's authenticator screens."),
      lesson("user", "account-security"),
    ],
  },
  {
    id: "layout",
    part: "basics",
    minRole: "user",
    title: "Finding your way around",
    summary: "The sidebar, the main area, and what each navigation button opens.",
    blocks: [
      p(
        "The screen has two areas: a sidebar on the left and the main work area on the right. The sidebar is how you move between the platform's views and your saved chats.",
      ),
      sub("Your first visit"),
      p("The Getting started card explains what is ready for your account and what comes next. Open quick-start guide opens user help. Administrators see Open admin guide and Manage access. Follow the setup action offered for your role when no model is available. A missing model is an access or setup task, not a successful chat connection."),
      p("Choose a guide, take the suggested action, or select I'll explore on my own (or Dismiss welcome) when you are ready. Simply loading the page does not dismiss this card. You can return to guides from Help or console Documentation later."),
      table(
        ["Sidebar button", "What it opens"],
        [
          ["New chat", "A fresh conversation with your workspace assistant. This is the default view."],
          ["Search", "Search past work for chats (including archived), documents and decks, agents, and indexed documents, plus commands. Shortcut: Ctrl+K (Windows) or ⌘K (Mac)."],
          ["Drafts", "A document and slide-deck editor with an AI assistant beside it."],
          ["Review", "Ask the same questions of many documents at once and read the answers in a table."],
          ["Agents", "Reusable agent profiles, plus an Automations tab for scheduled runs."],
          ["Library", "Two tabs: Knowledge (searchable document collections) and Tools (connections, prompts, and skills)."],
        ],
      ),
      p(
        "Below the navigation buttons, your chat history is always listed under a small CHATS heading — folders first, then pinned chats, then recent chats. The next section covers organizing them.",
      ),
      sub("Resizing and collapsing the sidebar"),
      list([
        "Click the short bar at the top of the sidebar's edge to collapse it and give your work more room. Click it again to bring the sidebar back.",
        "Drag the sidebar's right edge to make it wider or narrower. Double-click that edge to collapse it.",
        "On a narrow window or a phone, the sidebar hides behind a menu button (three stacked lines, ☰) in the top-left corner. Tap it to open the menu; tap the dimmed area to close it.",
      ]),
      sub("Using the keyboard"),
      p("Use Tab and Shift+Tab to move between controls and Enter or Space to activate the focused control. In a dialog, keyboard focus stays with that dialog. Use its Close or Cancel button, or Escape when available, to return to the control that opened it. Confirmations explain when an action is permanent before you commit it."),
      sub("The bottom of the sidebar"),
      list([
        "Consoles — administrators and platform owners open Admin console and Platform owner console from the account card, not from a sidebar link (see “Where the consoles live”). Platform owners may also see a Release available notice here.",
        "Help — opens the guided walkthrough videos and this downloadable guide.",
        "Dark mode / Light mode and Theme schedule — two small buttons beside Help: the moon or sun switches the appearance instantly, and the clock sets a schedule (see “Light and dark mode” later in this guide).",
        "Install app — appears on phones and tablets, and adds the workspace to your home screen (see “Install the app on your phone”).",
        "Your account card — your initials or photo, name, and role. Click it to open the account drawer, including Personalization memory when your organization has enabled it.",
      ]),
      sub("Where the consoles live"),
      p(
        "Administrators select their name at the bottom of the sidebar, then choose Admin console in the account drawer's Workspace section; platform owners also see Platform owner console there. Regular users see neither. The account drawer also holds View as role previews, Usage this month, and your Archived chats — all covered in “Your account”.",
      ),
      sub("Returning to a view"),
      p("The browser address follows the workspace view and console tab. Browser Back and Forward return to those views; opening a saved chat or draft link still checks your account's access. A link does not share private content or grant permission to another person."),
    ],
  },
  {
    id: "organize",
    part: "basics",
    minRole: "user",
    title: "Organizing chats: folders, pins, and the chat menu",
    summary: "Keep the chats you care about easy to find.",
    blocks: [
      p(
        "Your chat history is always visible under the CHATS heading: folders first, then a Pinned group when something is pinned, then your recent chats (labeled Recent only when a group sits above them). Click the CHATS heading to hide or show the whole list; this is remembered for your account on this device. While hidden, it shows a count and a dot for unread replies, and Search still finds every chat.",
      ),
      sub("Folders"),
      list([
        "Click the folder icon with a plus sign next to the CHATS heading.",
        "Type a name for the folder — a client, a matter, a project — and click Create.",
        "To file a chat into a folder, hover or focus its row, click the ⋯ (More actions) button, and choose Move to folder. Pick a folder, choose New folder to create one right there, or choose Remove from folder to take it out.",
        "Click a folder to expand or collapse the chats inside it.",
      ]),
      sub("Notes and knowledge for a whole folder"),
      steps([
        "Hover or focus the folder's row, click its ⋯ button, and choose Folder settings.",
        "Under Notes for every chat in this folder, write what the assistant should always know or do. For example: \"We act for the tenant. Keep answers to one page.\"",
        "Tick the knowledge bases the assistant should look in for every message, and click Save.",
      ]),
      p("Every chat in the folder, and in the folders inside it, uses these from its next message. A line above the message box says so, and Change opens the same settings. To start a chat there, choose New chat in this folder from the ⋯ menu."),
      note("info", "Deleting a folder deletes its notes, but not its chats — they move back to the Recent list."),
      sub("Pinned chats"),
      list([
        "Hover or focus any chat row, click ⋯ (More actions), and choose Pin chat.",
        "The chat moves to the Pinned group, just below your folders, where it stays until you choose Unpin chat from the same menu.",
      ]),
      sub("Recent chats"),
      list([
        "Recent chats — below folders and pinned chats — list your latest conversations. Click one to reopen it exactly where you left off.",
        "Hover or focus a row to reveal its ⋯ (More actions) button. The menu offers Pin chat (or Unpin chat), Move to folder, Download, Archive, and Delete.",
        "Download saves the whole conversation as a Word document or a text file. It says who wrote what and when, and names each source.",
        "Delete asks once, then removes the chat for good. A chat your organization has placed on hold cannot be deleted.",
        "A dot beside a chat marks a newest assistant reply you have not opened. Read status is saved to your account, so it matches in every browser and device.",
        "Archiving moves a chat out of the sidebar without deleting it — use it to tidy up. Archived chats are listed in your account drawer, where you can restore or permanently delete them.",
        "Click View all chats at the bottom of the list to browse your full history, including everything that no longer fits in the sidebar.",
      ]),
      lesson("user", "organize"),
      lesson("user", "chat-previews"),
    ],
  },
  {
    id: "search-everything",
    part: "basics",
    minRole: "user",
    title: "Searching everything",
    summary: "Find saved work, preview a result, or run an available command.",
    blocks: [
      list([
        "Click Search near the top of the sidebar, just below New chat, or press Ctrl+K (Windows) or ⌘K (Mac) from anywhere.",
        "The Search past work box opens. Type a few words from what you remember: a chat title, message text, an agent or draft name, slide text, or text from an indexed document.",
        "Results are grouped by kind. Chat results lead, matching text is highlighted, and archived conversations are labeled explicitly. Saved documents and decks open in their matching editor.",
        "Hover over or keyboard-focus a supported chat or draft result to preview it. The chat row also offers folder, pin, and archive or restore actions when that conversation is available in the current workspace.",
        "Click a result to open it, or use Up and Down followed by Enter. A document opens at the page that matched, and a draft, review, agent, or automation opens on its own screen. Escape closes search. Recently opened results are available when the query is empty.",
        "Type words in any order, with or without accents. Names that match are listed before items that only mention the words.",
      ]),
      sub("Commands and saved work"),
      p("Commands appear in a separate section from search results. Type > at the start of this search box to see all commands available to your role and permissions, then keep typing to narrow them. Commands can open workspace views and permitted actions; an unavailable feature does not become accessible through search. The same > symbol inside a chat message has a different purpose: choosing an automation for that message."),
      note(
        "info",
        "Search includes only work your account can access. If the panel says Indexing your workspace, results may be incomplete until indexing finishes; try again after it completes. A missing result is not proof the work was deleted. Unsaved device-only changes may need saving to your account before server search can find them.",
      ),
      lesson("user", "search-and-commands"),
    ],
  },

  /* ------------------------------------------------------------------ chat */
  {
    id: "chat-basics",
    part: "chat",
    minRole: "user",
    title: "Your first chat",
    summary: "Send a message, pick a model, and control web search.",
    blocks: [
      list([
        "Click New chat in the sidebar. A fresh chat greets you by the time of day — “Good morning”, “Good afternoon”, or “Good evening” with your first name (late at night it asks if you are burning the midnight oil) — above the tagline “Your approved models, your sources, your guardrails — ask Aperture Chat anything.” (The name reflects your organization's branding.)",
        "Click into the message box (the composer) — it reads Ask anything... — and type your question.",
        "Explore an idea, Compare options, and Draft a message offer starting points. Selecting one fills an editable prompt; review it before sending.",
        "Press Enter to send. Press Shift+Enter when you want a new line without sending.",
      ]),
      sub("Picking the model"),
      p(
        "The model selector sits in the top bar of every chat. Click it to choose which AI model answers this conversation. Each chat remembers its own choice, and the list only ever shows models your workspace has approved for you.",
      ),
      p("Use the arrow keys, Home, End, or type a model name to move through available models; Enter selects the highlighted model. Each row has its own star: Set [model name] as default model selects that model and remembers it for new chats. The filled star marks the single current default. Selecting a row without its star changes this conversation's model without changing the default. Drafts has a separate default drafting model, set with the star beside a row in its own selector."),
      sub("Web search and the active-tools chip"),
      list([
        "When the selected model supports it, public web search starts turned on. A chip at the bottom of the composer shows what is active: with one tool on it names it — for example Web search — and with several on it reads Tools with a count.",
        "Click the small × on that chip to clear the next message's active tools: Knowledge, Web, and Agent, selected MCP connections, and queued automations. Every new chat starts with web search on again when the model supports it.",
        "Replies that used the web come back with citations you can click, and every source is listed in the session details panel (covered below).",
      ]),
      sub("Sending"),
      list([
        "The paper-plane button sends your message with the current settings.",
        "The chevron (˅) beside it opens send options — per-reply switches for Knowledge, Web, and Agent, plus the Reasoning level (covered in their own section).",
      ]),
      sub("Dictate instead of typing"),
      list([
        "Click the microphone button in the send controls at the bottom-right of the composer to start dictating. A live waveform shows that the platform is hearing you.",
        "Click the button again — it becomes a stop square — and your words are transcribed and inserted into the composer as editable text. Nothing sends until you press Enter.",
        "If the microphone is blocked or no speech was heard, the composer says so plainly so you can fix the problem and try again. The Drafts workspace has the same dictation button for drafting instructions.",
      ]),
      lesson("user", "chat-basics"),
      lesson("user", "dictation-images"),
    ],
  },
  {
    id: "model-access-requests",
    part: "chat",
    minRole: "user",
    title: "Understand model availability and request access",
    summary: "Read the server's reason, ask for a model when permitted, and follow its request status.",
    blocks: [
      list([
        "Open the chat model selector and choose Why isn't a model listed? If no model is usable, the No models available control opens the same explanation.",
        "Models in your organization separates Usable now from Not available to you. Read the reason on the model row: Locked describes an access restriction; Provider offline means you already have access but the provider needs attention.",
        "Choose Request access only where it is enabled. The request goes to an administrator for review; sending it does not grant immediate access.",
        "While a request is pending, the row shows its date and Withdraw request. Use Refresh model access after your administrator resolves it, then select the usable model in the chat picker.",
      ]),
      note("info", "Your organization may show only models you can already use. Its browsing policy controls whether you can inspect other enabled models and request access. Some restrictions cannot be lifted by a request; ask your administrator about the stated reason. An offline provider needs a platform-owner repair, not another group-access request."),
      lesson("user", "model-access"),
    ],
  },
  {
    id: "replies",
    part: "chat",
    minRole: "user",
    title: "Reading and acting on replies",
    summary: "The work trace, citations, and the actions under every message.",
    blocks: [
      sub("The work trace"),
      list([
        "While a reply is being produced, the trace runs on the page above it: the assistant's name and is working, a live timer, each step as it really happens, and what comes next.",
        "Choose · stop beside the timer to halt a reply. The conversation is kept.",
        "When the reply finishes, the line says how long it took, for example Worked for 12s, with the number of steps and any checks or flags.",
        "Click that line at any time to expand or fold the trace. It lists what actually happened: the model used, the sources searched, how long the model thought, and the checks that ran.",
      ]),
      sub("Actions under each response"),
      list([
        "Copy — copies the response as clean, readable text.",
        "Thumbs up / thumbs down — sends feedback your administrators can review.",
        "Branch — starts a new chat that continues from that response, leaving the original untouched.",
        "Regenerate response — asks the model to answer the same prompt again. Version arrows appear on the response with a counter (for example “2 / 3”) so you can flip between the versions it has produced.",
        "Transfer to Drafts — opens a chooser with Word document, Slide deck, and Spreadsheet, and suggests the one that fits the reply. The result opens in Drafts, where you can edit, version, and export it.",
      ]),
      sub("Actions under your own messages"),
      list([
        "Edit message — reopens your prompt for editing. Sending the edit removes the later replies and asks again from that point.",
        "Load prompt in new chat — copies the prompt and its attachments into a fresh chat's composer, ready to adjust and resend.",
      ]),
      sub("Diagrams in replies"),
      p(
        "When a reply contains a diagram (a flowchart, sequence, or similar), it renders as a real figure, not a code block. The figure's toolbar offers Copy for the diagram source, PNG and SVG to download it as an image file, and Code to flip between the drawing and its source text.",
      ),
      sub("Generated images"),
      list([
        "When the selected model can generate images, just ask for one — the finished images appear directly in the reply.",
        "Click Download under an image to save it as a file.",
      ]),
      sub("Citations and token usage"),
      list([
        "When a reply cites your knowledge bases or the web, numbered markers appear in its text and a button sits under it. It reads View 2 citations when every row was cited, and View 2 sources when the list also holds a consulted web result, an attachment, or a tool result.",
        "Click a knowledge source or marker to open the real document at the cited passage (see “Check a source”). Web sources open their page in a new tab.",
        "A small token count appears under a reply only when the model provider actually reported one — the platform never shows an estimate dressed up as a real number.",
      ]),
      lesson("user", "work-traces"),
    ],
  },
  {
    id: "code-in-chat",
    part: "chat",
    minRole: "user",
    title: "Work with code in chat",
    summary: "Edit code in place, ask AI to change a selection, download a file, and preview it in the canvas.",
    blocks: [
      p("Code in a reply is a working block, not just text. It is highlighted by language, and its toolbar lets you edit it where it sits, have AI change only the part you select, download it under a sensible file name, and open a preview in the canvas at the right edge."),
      note("tip", "Select the smallest piece that needs changing before you use Ask AI, and say what should stay the same. You review the result before it replaces anything."),
      lesson("user", "code-in-chat"),
    ],
  },
  {
    id: "edit-replies",
    part: "chat",
    minRole: "user",
    title: "Edit tables and diagrams in a reply",
    summary: "Correct a table in place, send it to a spreadsheet, and shape a diagram before you share it.",
    blocks: [
      p("Tables and structure diagrams in a reply can be changed directly, so a small fix does not need another prompt. Edits to a table save into the reply, and Transfer to Drafts carries them into a spreadsheet. Structure diagrams have themes, connector and corner styles, cards you can drag, arrows you can bend, and per-card colors, and their PNG export keeps what you see."),
      lesson("user", "edit-replies"),
    ],
  },
  {
    id: "symbols",
    part: "chat",
    minRole: "user",
    title: "Symbol shortcuts: / @ # $ >",
    summary: "Five characters that pull prompts, agents, knowledge, skill files, and automations into a message.",
    blocks: [
      p(
        "Start a word in the message box with one of five symbols and a menu opens with matching items. You can also choose Send options → Resources to browse without memorizing a symbol. Forgot one? The bottom of Session details (ⓘ) lists all five, and Help → Symbol shortcuts: / @ # $ > shows each menu in action.",
      ),
      table(
        ["Type", "What it opens"],
        [
          ["/", "Saved prompts (inserted as text) and enabled MCP connections (turned on for this message)."],
          ["@", "Agent profiles — the reply routes through the one you pick."],
          ["#", "Knowledge bases and the files inside them. Picking one turns on Knowledge for that source."],
          ["$", "Saved skill files. The one you pick is attached to the message."],
          [">", "Automations, including paused ones. The one you pick runs on your message when you send."],
        ],
      ),
      list([
        "Type the symbol, then keep typing to filter the list.",
        "Use the ↑ and ↓ arrow keys to move through the menu.",
        "Press Enter to insert the highlighted item, Tab to complete it, or Escape to dismiss the menu.",
      ]),
      sub("Browse resources"),
      p("On the Resources tab, search by name, or choose a category: Knowledge bases, Knowledge files, Connections, Prompts, Agents, Skill files, Automations, or All resources. Back returns to the categories, and a category with something selected says how many are in use. A selected connection or automation shows a check; choose it again to remove it. Read an empty or failed-loading state before retrying. Typing shortcuts, at the bottom of the tab, opens a reference for each symbol."),
      note("tip", "The expanded composer focuses on editing a longer message. Return to the normal composer to browse resources, adjust send options, and send with the visible controls."),
      lesson("user", "composer-commands"),
    ],
  },
  {
    id: "attachments",
    part: "chat",
    minRole: "user",
    title: "Attaching files, web pages, and connected sources",
    summary: "Upload from your computer, fetch a page by link, or pull from your organization's drives.",
    blocks: [
      list([
        "Click the paperclip button at the bottom-left of the composer.",
        "Click Upload from computer to attach files from this device. The model reads them as context for your next message.",
        "Or click Web page by link and paste one or more web addresses — the platform fetches up to 3 public pages and attaches them as cited sources for this message.",
        "Attached items appear as chips above the composer. Click the × on a chip to remove one before sending.",
      ]),
      sub("Attach from source"),
      p(
        "Below those options, under the Attach from source heading, the menu lists your organization's workspace sources: Google Drive, OneDrive, SharePoint, Box, and iManage. Which ones appear depends on your administrator: a source that is switched off or hidden in Admin console → Connections does not appear in the menu, and its files cannot be attached.",
      ),
      sub("Connecting your own account"),
      list([
        "Cloud sources read from your own account. The first time you pick one, the picker may ask you to connect it — click the Connect button for that source and a sign-in window opens.",
        "Approve read access in that window. The file list refreshes on its own once access is granted, and only you can see files from your account.",
        "The picker shows files at the top level of the drive or the folder configured for the source, within your account's permissions.",
      ]),
      note(
        "info",
        "If a source you expect is missing or needs configuration, ask your administrator: workspace connectors are set up, tested, and hidden or shown in Admin console → Connections. Your own Connect action in the attach menu remains separate and grants access only through your source account.",
      ),
      lesson("user", "attachments"),
    ],
  },
  {
    id: "send-options",
    part: "chat",
    minRole: "user",
    title: "Send options: Knowledge, Web, Agent, and Reasoning",
    summary: "Control what the model may use, one reply at a time.",
    blocks: [
      list([
        "Click the chevron (˅) beside the paper-plane send button.",
        "The panel opens on Reply settings. Use in this chat holds three On/Off switches, and Reply style holds Reasoning and Stream replies.",
        "Send now, at the bottom of the panel, simply sends with the current settings.",
      ]),
      table(
        ["Switch", "What it does when on"],
        [
          ["Knowledge", "The reply searches your enabled knowledge bases and cites what it finds, with links back to the sources. A picker lets you choose which bases to use."],
          ["Web", "The reply uses public web search. Results come back as clickable citations, and the sources are listed in session details. Available when the selected model supports it."],
          ["Agent", "The reply uses the selected agent profile and its permitted tools. Turning this on can choose the first available profile if none is selected; confirm the Agent profile field before sending, or choose a profile with @."],
        ],
      ),
      sub("Reasoning level"),
      p(
        "Reasoning, under Reply style, has three stops: Fast, Balanced, and Smart. Fast favors quicker answers; Smart makes the model think longer for more detailed output; Balanced keeps the model's usual pace. The stops only work when the selected model supports reasoning levels — otherwise they are locked and the panel says so.",
      ),
      p(
        "Whenever tools are on, the active-tools chip appears next to the paperclip: the single tool's name, or Tools with a count. Click its × to turn off Knowledge, Web, and Agent and clear selected MCP connections and queued automations for the next message.",
      ),
      p("On the Reply settings tab, Stream replies controls whether text appears as the model produces it or only after the reply finishes. The Resources tab opens the searchable resource picker. These controls change how the next reply is prepared or displayed; they do not supply missing provider or connector access."),
      lesson("user", "send-options"),
    ],
  },
  {
    id: "session-details",
    part: "chat",
    minRole: "user",
    title: "Session details and sources",
    summary: "Real token usage, active tools, every source this chat gathered, and the symbol shortcuts.",
    blocks: [
      list([
        "Click the round information button (ⓘ) at the right end of the chat's top bar.",
        "The session details panel opens for the current chat.",
      ]),
      list([
        "Current chat and Model — the user-message and response counts, and which model is active.",
        "Tokens used — shown only when the model provider reported real numbers. Otherwise the panel says “Not reported by the provider”.",
        "Tools — exactly what is switched on for your next message: web search, knowledge, agent mode, plus any automations or MCP connections you added in the composer. “Off” means nothing is active.",
        "Sources gathered — the web sources and knowledge documents replies in this conversation cited, each with the passage it relied on. Click a knowledge row to open the document at that passage.",
        "Symbol shortcuts — at the bottom of the panel, the five symbols you can type in the message box and what each one pulls in. See “Symbol shortcuts: / @ # $ >”.",
      ]),
      p("The Context window meter describes how much context this conversation uses. For older conversations without provider counts it can show ≈ and estimated from message length. Treat that as an estimate; Tokens used remains based on actual provider reports. When the context window fills, start a new chat and include the details it needs to continue reliably."),
      lesson("user", "session-details"),
    ],
  },
  {
    id: "check-sources",
    part: "chat",
    minRole: "user",
    title: "Check a source: open the cited document",
    summary: "Open the document behind an answer, land on the cited passage, and verify it before you rely on it.",
    blocks: [
      p("A cited answer is only as good as the passage behind it, so Aperture Chat takes you to that passage. Click a source row or an inline marker such as [K1] and the real document opens beside the chat, at the cited place, with the passage marked and quoted in a Cited passage callout."),
      list([
        "PDF, Word, PowerPoint, Excel, and scanned files open as real pages on servers that can convert them, with page, zoom, and go-to-page controls. Text files open as pages of text.",
        "Go to the cited passage returns to the mark after you browse. Download original saves the file as it was uploaded.",
        "A document is listed only when the reply wrote its marker. Passages that were searched but not cited stay out of the list, so a reply can show no sources at all. That can mean the documents did not apply, or that the reply drew on them without marking it. To get markers, ask again and add: cite the source after each sentence. Treat an unsourced answer as unchecked.",
        "A marker shows where the reply says a claim came from. Read the passage to confirm it says what the reply says.",
        "Library rows open the same viewer: click a file's name or its Preview button.",
      ]),
      note("info", "Files uploaded before this feature have no stored original, so they open as their indexed text with a note, and there is no Download original. You can still read the passage. For real pages, ask whoever manages the knowledge base to upload the file again and remove the old copy. Uploading adds a new document."),
      lesson("user", "check-sources"),
    ],
  },

  {
    id: "personal-data",
    part: "chat",
    minRole: "user",
    title: "Personal data in your chats",
    summary: "Locked chips for concealed values, what the model receives, and how rated answers are kept.",
    blocks: [
      p(
        "Your organization can conceal personal data in chats. When it does, the line under the message box ends with Personal data is concealed. As soon as you send a message, values such as Social Security, card, and account numbers, email addresses, phone numbers, health identifiers, and passwords or keys are replaced with a locked chip such as SSN or Email. The original value is not saved anywhere in the workspace, so it cannot be recovered from the chat later.",
      ),
      table(
        ["You see", "What it means"],
        [
          ["A locked chip in your message, such as SSN", "The value was concealed before the chat was saved. Reopening the chat shows the chip, not the value."],
          ["[SSN] or [EMAIL] in a reply", "Your organization keeps values from the model, so the model received a placeholder. Add the real value yourself in the system where it belongs, not in the chat."],
          ["A locked chip in a reply", "Your organization lets the model read values for work that needs them. A value the model writes is concealed before you see it."],
          ["A note in the rating box about a de-identified copy", "Your organization captures training examples from rated answers and notes. The copy is de-identified and never sent to a model provider."],
        ],
      ),
      note(
        "info",
        "Concealment recognizes values by their format and check digits. It does not recognize names or free-text descriptions of someone's health, and it does not alter drafts or uploaded files. Follow your organization's policy for those.",
      ),
      lesson("user", "personal-data"),
    ],
  },

  /* ------------------------------------------------------------- workspace */
  {
    id: "drafts",
    part: "workspace",
    minRole: "user",
    title: "Drafting documents",
    summary: "Generate, edit, version, and export documents with the drafting assistant.",
    blocks: [
      p(
        "Click Drafts in the sidebar. The view pairs a full document editor with an AI assistant rail on the left that writes into the editor for you. The rail at the top of the editor has three formats: Document, Deck, and Spreadsheet. This section covers documents; “Building a slide deck” and “Build a spreadsheet” cover the others.",
      ),
      note("info", "If the model selector says No models connected, AI drafting, AI rename, inline AI edits, and AI deck prompts are unavailable. You can still edit manually, import, save, use document history, and export. Follow the setup guidance for your role or ask your administrator for access to a working model."),
      sub("Generating a draft"),
      list([
        "Look at the Sources, Web, and Templates chips at the top of the assistant rail first: they show which context is on before you generate anything.",
        "In the assistant's message box, describe the document you need: a memo, an engagement letter, a summary. Be specific about audience and tone if it matters. The suggested requests under the heading fill the box for you.",
        "The assistant writes the document directly into the editor. You can also send any chat response here with Transfer to Drafts, or, when you ask for a document in chat, choose Write in Drafts on the card that appears (see “Hand a chat request to Drafts”).",
        "Use the model selector in the toolbar area to choose which approved model writes and edits this draft.",
      ]),
      sub("Opening a file from this device"),
      p(
        "Click the paperclip in the assistant's message box. Under From this device are two choices. Attach to chat gives files to the assistant to read with your next request; they become sources, not the document. Open in editor opens one file as the document itself, so you can edit it directly or select text and use Ask AI.",
      ),
      list([
        "Open in editor accepts Word (.docx, .dotx, .doc), PDF (.pdf), Markdown (.md), plain text (.txt), and web page (.html) files. Word and PDF files keep their page setup, headers, footers, page numbers, tab stops, and tables; web pages keep their formatting; Markdown keeps its headings, lists, and emphasis. When something could not be carried over, an import note in the assistant rail says what. “Open a Word or PDF file and keep its formatting” walks through it.",
        "The file opens as a new draft and is saved to your account as one. The draft you had open stays in Document history; if it has unsaved changes, the unsaved-changes dialog asks first.",
        "Open in editor is unavailable while the assistant is still working on a request. In deck mode the same choice opens a PowerPoint file; see “Building a slide deck”.",
      ]),
      sub("Editing like a document"),
      p(
        "The main toolbar keeps undo and redo, block style, bold, italic, underline, and inline AI editing close at hand. Text opens font, size, advanced styles, color, highlighting, and Clear formatting. Paragraph opens alignment, lists, and quotes. More opens Copy document and the AI edit trail. Select the intended text before opening a panel; Escape returns to the editor.",
      ),
      list([
        "The plus (+) Insert button opens links and citations alongside Picture from a file, Web image, Chart, Table, Divider, and Page break. You can also paste a picture or drop it on the page. A manual page break starts a new page at your cursor; the editor also paginates longer documents automatically.",
        "Selecting text shows a floating toolbar beside it with Ask AI, block style, bold, italic, underline, strikethrough, link, and highlight.",
        "Type / at the start of a line for the command menu: AI actions such as Continue writing and Summarize the document, headings, lists, quotes, a table, a divider, a page break, a web image, or today's date. Keep typing to filter and press Enter to insert.",
        "Typing shortcuts format as you go: start a line with “#”, “##”, or “###” and a space for a title, heading, or subheading; “-” or “1.” for a list; or “>” for a quote. Type “---” and press Enter for a divider, and wrap words in “**”, “*”, or “`” for bold, italic, or code.",
        "Click inside a table to insert or delete rows and columns, turn the header row on or off, or delete the table. Click a picture to set its size (Small, Half, Large, or Full width), alignment, and alt text, or to delete it.",
        "Pasting from Word, Google Docs, or a web page keeps headings, lists, tables, links, pictures, and emphasis but drops the source's fonts, sizes, and colors so the text matches your document. Ctrl+Shift+V (⌘⇧V on a Mac) pastes plain text.",
      ]),
      sub("Editing with AI"),
      list([
        "Select a passage and choose Ask AI in the floating toolbar, or press Ctrl+J (⌘J on a Mac). With nothing selected, the same command writes new text at the cursor.",
        "Pick an action — Improve writing, Fix spelling & grammar, Make shorter, Make longer, Simplify language, Turn into a bulleted list, Turn into a table, Summarize, or Use active voice — or a tone or language, or type your own instruction.",
        "Review the suggestion. Changes marks what was added and removed; Result shows the finished text. Nothing in the document changes yet.",
        "Choose Replace, Insert below, Try again, or Discard. To adjust the suggestion instead, type a follow-up such as “shorter” or “add a number” in the box underneath.",
        "When the instruction asks only for different words (fill the blanks, fix the wording, translate), the suggestion is written into the original text and the review says Original formatting kept: fonts, underlines, tab stops, and blank lines stay as they were. You do not need to add “keep the formatting”. Requests to restyle or restructure replace the passage instead.",
      ]),
      p("An accepted AI edit stays highlighted briefly and is recorded with the document; More → AI edit trail highlights the recorded edits again so you can review what changed."),
      sub("Revise the document you already have"),
      p("Describe the change in the assistant: shorten a section, change tone, apply a template, or transform the existing paper. Revision requests work from the current document. Ask explicitly to start over, replace, or clear it when that is your intention. The editor keeps instructions separate from the deliverable; review the resulting document and use Undo or a saved version when a change needs correction."),
      p("Ask for page layout in plain words, such as “Times New Roman 12, double spaced, 1-inch margins”, and the editor applies it to the page setup directly, with no model call. The rail says Applied … Nothing was rewritten., and the change is one step you can undo. “Templates and page layout” covers templates and layout requests together."),
      p("For an existing paper, Assistant settings → Apply MLA layout applies double-spaced 12-point Times New Roman, a student heading, centered title, body and reference indents, and a separate Works Cited page without asking a model. It preserves the paper's text and supports Undo. Fill missing student details and verify quotations and sources yourself; formatting is not citation verification."),
      p("The page navigator shows the current sheet and total pages outside the document text. Older drafts are paginated when opened, and manual edits reflow after you leave the editor. Page labels do not become part of the exported body."),
      sub("Status bar, outline, find, and zoom"),
      list([
        "The status bar under the page shows the current page, word and character counts, and reading time. When text is selected, it counts the selected words too.",
        "Outline lists the document's headings; select one to jump to that section.",
        "Find (Ctrl+F, or ⌘F on a Mac) searches the document, with Match case and whole-word options. Find and replace (Ctrl+H, or ⌘⇧H on a Mac) replaces one match at a time or all of them.",
        "The keyboard button lists every editor shortcut (Ctrl+/, or ⌘/ on a Mac). The zoom controls resize the page on screen from 50% to 200% without changing the document or its exports.",
      ]),
      sub("Versions and comparing"),
      list([
        "Click Save version whenever the draft reaches a good state. Saved versions stay with the draft on your account, so you can reopen them, compare any two, and return to an earlier version after a reload or on another computer. Entries marked Local only stay in this browser until saved.",
        "Compare versions opens a read-only visual redline of two saved versions, so you can see exactly what changed between them. It needs two genuinely different saved versions before it activates.",
        "Open Document history to browse saved documents, decks, and spreadsheets. Hover or keyboard-focus an entry for a preview. Archive moves finished work into Archived, where Unarchive restores it; Delete requires confirmation and permanently removes the saved item and revisions.",
        "Read the save status: account-backed documents, decks, and spreadsheets can be reopened after sign-in on another device. A pending or failed save stays a working copy in this browser. If the status reads Local only, choose Retry beside it; if it reads Draft changed elsewhere, choose Reload server copy and review the account version before saving again.",
      ]),
      sub("Leaving with unsaved changes"),
      p("When you leave an edited draft through workspace navigation, open another chat or draft, or choose Sign out, the unsaved-changes dialog lets you Keep editing, Save copy and continue, or Discard and continue. The saved copy goes into local document history in this browser. If browser storage fails, the app keeps you in the draft so you can recover it. A forced security sign-out can still interrupt work; save important changes regularly."),
      sub("Exporting"),
      list([
        "Click Export to open the export panel. In document mode it offers a Word document (an editable Word file with preview page breaks and embedded images), Markdown (best for plain text or web publishing), PDF document (an archival PDF/A file built on the server, with searchable text, embedded fonts, and bookmarks from your headings), and Print, which opens your browser's print dialog with the saved version.",
        "Choose PDF document when the file will be filed, sent, or kept. Long documents show progress and can be canceled.",
        "Exports always run from a saved version. If you have unsaved edits, the panel says Save your edits first and offers a one-click Save version and export (or Save version and print) button.",
        "When your browser supports it, choose Choose a location to select a destination, or Browser downloads to use its download folder. If the chosen location cannot be written, the file is sent to your browser downloads instead and the status says so. Word and print retain document formatting; Markdown preserves the text without its typography. Exporting a file does not by itself upload pending work to your account.",
      ]),
      note("info", "If a provider's content filter withholds the model's reply, Drafts changes nothing and says which service withheld it, starting with No local draft was substituted. or No revision was applied. Choose a different model or try again."),
      note(
        "tip",
        "On a narrow window, the assistant rail becomes a slide-out drawer so the editor gets the full screen. Open it with the pen tab on the left edge or Ctrl+. (⌘. on a Mac); resting the mouse on that edge previews it. Press Escape or click the dimmed area to close it.",
      ),
      lesson("user", "drafts"),
    ],
  },
  {
    id: "chat-to-drafts",
    part: "workspace",
    minRole: "user",
    title: "Hand a chat request to Drafts",
    summary: "Send a document, deck, or spreadsheet request from chat straight into the editor.",
    blocks: [
      p("When a chat message asks for a document (a memo, a letter, a report), a slide deck, or a spreadsheet, the message waits above the composer with a card. Write this in Drafts? offers Write in Drafts or Continue in chat; for slides, Build this as a slide deck? offers Build in deck editor or Draft slides in chat; spreadsheets, trackers, and budgets get the same choice. Nothing is sent until you choose."),
      list([
        "Write in Drafts (or Build in deck editor) opens Drafts and starts the document or deck from your request, with no retyping. The rail says Writing the document you asked for in chat. The chat's model (unless you starred a drafting default), its Web and knowledge choices, your attached files, and earlier messages in the conversation travel with the request; the card notes when your files and this conversation come along.",
        "Continue in chat (or Draft slides in chat) sends the message to the chat as usual.",
        "Edit request puts the message back in the composer so you can change it. While the card is waiting, Send is disabled: Choose Drafts or chat for the request above first.",
        "The card is not offered in Agent mode, with selected tools, for fetched links, or for queued automations, and outlines, summaries, emails, poems, code, and questions about writing stay in chat. Transfer to Drafts under any reply still sends a finished answer to the editor.",
      ]),
      lesson("user", "chat-to-drafts"),
    ],
  },
  {
    id: "word-pdf",
    part: "workspace",
    minRole: "user",
    title: "Open a Word or PDF file and keep its formatting",
    summary: "Edit an existing Word or PDF document in Drafts without losing its layout.",
    blocks: [
      p("Open in editor turns a file from your device into the document itself. Word files (.docx, .dotx, .doc) and PDF files keep their page size and margins, headers and footers, page numbers, tab stops, and tables, so a contract or form looks the way it did. Edits and AI suggestions then work on that layout."),
      list([
        "Click the paperclip in the assistant's message box, choose Open in editor under From this device, and pick the file. It opens as a new draft and is saved to your account.",
        "Select a passage and choose Ask AI. When you ask only for different words, the review says Original formatting kept and the result keeps the original fonts, underlines, and tab stops.",
        "Save version, then Export → Word document to take it back to Word. The import note in the assistant rail lists anything that could not be carried over.",
        "To reuse a Word file's look for new drafts instead, open Templates in the assistant rail and choose Upload Word template.",
      ]),
      lesson("user", "draft-word-pdf"),
    ],
  },
  {
    id: "document-templates",
    part: "workspace",
    minRole: "user",
    title: "Templates and page layout",
    summary: "Start from a template, restyle a draft, and set the page layout in plain words.",
    blocks: [
      p("Templates in the assistant rail lists document templates by category: Client Update, Approval Email, Legal Contract, Mutual NDA, Contract Amendment, Investment Memo, Board Update, Project Brief, Research Paper, Screenplay, and Implementation Plan. On an empty draft a template starts the document; on a draft with text it sets the draft in that template's layout without changing its words."),
      list([
        "Use templates in chat (off by default) lets the selected template shape what the assistant writes for new drafts.",
        "Upload Word template uses your own .docx or .dotx file as the layout.",
        "Type a layout request in the assistant, such as “Times New Roman 12, double spaced, 1-inch margins”. It is applied directly with no model call: Applied … Nothing was rewritten. Undo reverses it in one step.",
        "Assistant settings → Apply MLA layout formats a student paper; see “Drafting documents”.",
      ]),
      lesson("user", "document-templates"),
    ],
  },
  {
    id: "slide-decks",
    part: "workspace",
    minRole: "user",
    title: "Building a slide deck",
    summary: "Turn a draft into slides, edit them, brand them, and export real PowerPoint.",
    blocks: [
      p(
        "Deck mode turns the Drafts workspace into a slide editor with a real PowerPoint export. Choose Deck on the format rail. If the draft already has document content, a dialog asks “Turn this draft into slides?” — choose Start a blank deck to keep the document untouched, or Convert into slides to split its headings and text into slides. Your document versions are kept either way.",
      ),
      sub("The filmstrip"),
      list([
        "Slide thumbnails run along the side. Click one to select it, or drag it to reorder the deck.",
        "Hover a thumbnail for its actions: move up, move down, duplicate, and delete (undo restores a deleted slide).",
        "Add slide at the end of the filmstrip opens the Add a slide panel on the left, where you pick the new slide's layout.",
        "Slide sorter, at the right of the deck toolbar, lays every slide out in a grid. Drag to reorder, double-click a slide to edit it, and use each slide's duplicate and delete buttons.",
      ]),
      sub("Slide layouts"),
      p(
        "Above the slide, Layouts previews the arrangements, including Title, Title + bullets, Two columns, Image + caption, Picture + bullets, Statement, Big number, Section, Quote, and Closing. Select one to switch the selected slide. The layout chip in the slide's corner opens the Change layout panel on the left, with the same layouts grouped as Openers, Content, Pictures, and Highlights. Themes offers seven designs — Aperture, Signal, Violet, Editorial, Midnight, Forest, and Swiss. Each has its own colors, fonts, and slide shape; a change restyles every slide, keeps text, media, and layout, and can be undone. The chevron beside Layouts folds the strip away to give the slide more room.",
      ),
      sub("Editing slide text"),
      list([
        "Click any text region on a slide to edit it in place. A floating text toolbar appears beside the box: Ask AI, font size, Bold, Italic, Underline, Strikethrough, Text color with the deck's Theme colors, list level, and Clear formatting. With nothing highlighted it formats the whole box; highlight words to format only those. The deck toolbar above keeps undo and redo, Text, and More (copy the deck outline, keyboard shortcuts).",
        "When text no longer fits its box, the toolbar says Text overflows this box · shorten it, size it down, or drag a corner. Until you do, the slide shrinks the text to fit (Shrunk to fit, as PowerPoint does), and the PowerPoint export uses the same shrink.",
        "Drag a text box by its frame to move it. Guides snap it to the slide's edges and center and to other boxes; arrow keys nudge the selected box (Shift moves ten times as far).",
        "Inside bullet lists, press Tab to indent a bullet one level and Shift+Tab to outdent it.",
      ]),
      sub("Editing slides with AI"),
      list([
        "Edit slide with AI (the AI pen in the deck toolbar, or Ctrl+J / ⌘J) opens the Edit slide with AI panel on the left and reworks the whole slide: Improve this slide, Make it punchier, Cut the text in half, Write speaker notes, Pick a better layout, Split into two slides, Fix spelling & grammar, a tone or language, or your own instruction.",
        "The review in the panel shows the slide before and after, plus any new speaker notes. Choose Apply to slide, Try again, or Discard; undo restores the previous slide.",
        "When the deck assistant builds or revises slides, it runs a fit check before you review them. Checking slide fit appears while it measures; Fit check: every slide's text fits its boxes. means nothing needed changing, otherwise it rewrites the text that was too large and says which slides it changed.",
        "To rewrite only part of a slide, highlight the text and choose Ask AI, then review the suggestion before replacing it.",
      ]),
      sub("Opening a PowerPoint file"),
      list([
        "In deck mode, click the paperclip in the assistant's message box and choose Open in editor (Edit slides directly) to open a .pptx file as the deck itself.",
        "Each slide keeps its title, subtitle, bullets with their indent levels, two-column text, speaker notes, one picture, and its layout artwork as the background. Text with no place in the chosen layout moves into that slide's speaker notes instead of disappearing.",
        "If the presentation is larger than the deck limit, pictures are left out first and then layout artwork, and the assistant rail says so. The opened deck is a new deck; the deck you had open stays in Document history.",
      ]),
      sub("Starter templates and your brand template"),
      list([
        "Deck starters & brand themes, above the slide (or the Templates chip in the assistant rail), opens the templates panel with five starter structures: Pitch deck, Quarterly review, Project kickoff, Client proposal, and Training session. Pick one and start it to get scaffold slides you replace.",
        "A Use templates in chat toggle (off by default) lets the selected template guide the deck assistant when it drafts for you.",
        "Upload brand template accepts your firm's own file — “.pptx or .potx — brand colors, fonts, logo, and every slide's text are extracted.” The extracted theme is stored only on this device.",
        "Once a brand theme is loaded, Apply to deck restyles the current deck with its colors, fonts, and logo, and a “Load all N slides” button can replace the deck with every slide from the uploaded template.",
      ]),
      sub("Slide pictures"),
      list([
        "Slide pictures in the deck toolbar opens the Slide picture panel on the left. Upload from this device adds a PNG, JPEG, WebP, or GIF; or type a description under Or describe the picture and choose Find web images (needs web search) or Generate AI picture (needs an image-generation model for your workspace).",
        "Alt text describes the picture for screen readers and is kept in the PowerPoint export. If the slide's layout has no place for a picture, the panel offers layouts that do.",
      ]),
      sub("Backgrounds and AI images"),
      list([
        "The background button in the toolbar opens a per-slide menu: Upload background… (a PNG, JPEG, or WebP from this device), Use on every slide, Remove from this slide, and Clear from all slides.",
        "Generate AI slide image writes an image prompt for you, prefilled from the slide's content; press Generate image and the result becomes that slide's background. This needs an image-generation model enabled for your workspace — the button says so honestly when none is.",
        "In the assistant rail, Toggle AI slide images makes the assistant also generate an image for every slide whenever it drafts a deck.",
      ]),
      sub("Speaker notes"),
      p(
        "Every slide has a Speaker notes field below the stage. Notes export with the deck: they land in each slide's notes pane in the PowerPoint file, they appear in the Markdown outline, and they follow you into presentation mode.",
      ),
      sub("Presenting from Aperture"),
      list([
        "Click Present deck in the deck toolbar (the monitor icon), or press F5 (⌘Enter on a Mac); add Shift to start from the current slide. The deck opens full screen.",
        "Advance by clicking the slide or with the arrow keys or Space; move back with the left arrow. Type a slide number and press Enter to jump to it.",
        "The Notes button (or N) shows your speaker notes under the slide. Presenter view (or P) shows the current slide, the next slide, a timer you can pause or reset, and your notes side by side.",
        "Press B or W to black or white out the screen; press it again to return. Leave with Escape or the Exit button in the top corner.",
      ]),
      sub("Saving and exporting"),
      list([
        "Save version stores decks to your account with revision history, like documents. Read the status to confirm the save reached the server. A local working copy or pending save remains only in this browser until synchronization succeeds; use the Only on this device reminder to find unfinished saves.",
        "Document history includes decks. Preview, reopen, archive, unarchive, and confirmed deletion use the same account controls as documents. A concurrent account edit can prevent a stale save or deletion; read the conflict message before retrying.",
        "Click Export to open the Export deck panel: PowerPoint deck produces an editable .pptx that mirrors the slides on screen — speaker notes included in each slide\u2019s notes pane — and Markdown outline exports slide titles, bullets, and speaker notes as text.",
        "Limits: a deck holds up to 100 slides and 8 MB of content. The editor tells you plainly if a deck exceeds them.",
      ]),
      lesson("user", "deck-basics"),
    ],
  },
  {
    id: "deck-editing",
    part: "workspace",
    minRole: "user",
    title: "Editing slides: layouts, pictures, and text",
    summary: "Add slides, change layouts, place pictures, format text, and edit with AI in the slide panel.",
    blocks: [
      p("The panel on the left of the deck editor handles slide-by-slide work. Add slide opens Add a slide, the layout chip on a slide opens Change layout, Slide pictures opens Slide picture, and Edit slide with AI opens the AI review. Close the panel with its X or Escape; drag its edge to resize it."),
      list([
        "Pick a layout from Openers, Content, Pictures, or Highlights. Changing layout keeps the slide's text; if some items have no slot in the new layout, the status says so and Undo restores them.",
        "Add a picture with Upload from this device, Find web images, or Generate AI picture, and give it Alt text.",
        "Select text for the floating text toolbar: size, Bold, Text color with Theme colors, list level, and Clear formatting. Overflowing text shrinks to fit until you shorten it or enlarge the box.",
        "Save version when the slides look right; the PowerPoint export matches what you see.",
      ]),
      lesson("user", "deck-editing"),
    ],
  },
  {
    id: "spreadsheets",
    part: "workspace",
    minRole: "user",
    title: "Build a spreadsheet",
    summary: "Have the assistant build a workbook, check its work, and finish it with formulas, tables, charts, and files.",
    blocks: [
      p("Choose Spreadsheet on the format rail for an Excel-style workbook beside the Spreadsheet Assistant. It can build a whole workbook from a plain request, or change one cell or one table, and it writes real formulas you can read and change. Your workbook saves to your account like any other draft."),
      note("tip", "Always check the totals. Click the numbers you care about and read the status bar, press F2 on a total to see its formula, and ask the assistant to fix anything that looks wrong. A recalculation only proves a formula has no error, not that it adds the right cells."),
      lesson("user", "spreadsheet-basics"),
      lesson("user", "spreadsheet-editing"),
    ],
  },
  {
    id: "unsynced-work",
    part: "workspace",
    minRole: "user",
    title: "Recover work kept only on this device",
    summary: "Distinguish a browser working copy from a completed account save.",
    blocks: [
      p("The sidebar's Only on this device reminder appears when work has changes kept in this browser that have not reached your account. It can include chats whose last save failed, documents or decks with unsent changes, and older history from before account sync."),
      list([
        "Open the reminder to review the named items. For chats whose last save failed, choose Retry all and check the resulting save state.",
        "For documents and decks, choose Open Drafts, open the item, and save it to your account. Review any load, quota, connection, or conflict error before leaving the browser.",
        "Older browser history remains separate until you explicitly import each item from Drafts → Document history with Import to my account. Confirm the item belongs in this account before importing.",
        "Archive finished drafts when you want them out of the active list. Account archives remain recoverable; archiving a browser-only item does not prove it has been uploaded.",
      ]),
      note("info", "Clear list dismisses these reminders without deleting or uploading work. New edits may appear again. Hide this reminder turns off this account's sidebar notice in this browser; save status remains in Drafts and chats. Downloading an export also leaves pending account saves to be resolved."),
      lesson("user", "save-and-recover-work"),
    ],
  },
  {
    id: "review",
    part: "workspace",
    minRole: "user",
    title: "Review many documents at once",
    summary: "Ask the same questions of up to 40 documents and check every answer against its page.",
    blocks: [
      p("Review reads a set of documents for you and fills in a table: one row for each document and one column for each question. Use it to compare contracts, check a stack of leases for the same terms, or pull dates and amounts out of many files."),
      sub("Set up a review"),
      steps([
        "Click Review in the sidebar, then choose New review. You can also start from one of the ready-made sets of questions.",
        "Choose the documents. Pick them from your knowledge bases, or add files from your computer to a knowledge base you manage.",
        "Write your questions. For each one, say whether you want text, yes or no, a date, or an amount. A short column heading is optional.",
        "Give the review a name and choose a model.",
        "Choose Start review. To come back to it later, choose Save for later.",
      ]),
      note("info", "A review holds up to 40 documents, 20 questions, and 200 answers in all. The editor counts the answers as you go."),
      sub("Read and check the answers"),
      list([
        "Answers appear as they are ready. You can close the page: the review keeps going on the server.",
        "Choose an answer to read it in full. Where this comes from lists the pages it relies on. Choose a page to open the document there, with the passage marked.",
        "Not in this document means the model found no answer there. It does not guess.",
        "For a long document, the model reads the opening and the passages closest to your question. The answer says so when that happens.",
        "Ask again repeats one question for one document. Stop ends a review that is running and keeps the answers it has.",
      ]),
      sub("Change it, copy it, take it with you"),
      list([
        "Edit changes the documents, the questions, or the model. Save and answer asks only what changed.",
        "Excel downloads the table as a workbook, with the sources beside the answers. More actions also offers Download as CSV, Ask everything again, Make a copy, and Delete.",
      ]),
      note("warning", "Check an answer against its page before you rely on it. A review is private to you, and it can use only documents and models you may use. If you lose access to a document, its answers disappear from the table."),
    ],
  },
  {
    id: "agents",
    part: "workspace",
    minRole: "user",
    title: "Agent profiles",
    summary: "Reusable bundles of model, prompts, knowledge, and tools.",
    blocks: [
      p(
        "An agent profile bundles a model route, meta prompts, knowledge bases, and MCP tools into one reusable configuration. A usable profile needs an approved, enabled model backed by a working provider. A saved profile marked not connected is a configuration example, not proof that it can run.",
      ),
      sub("Creating an agent"),
      list([
        "If your account has agent authoring permission, click Agents in the sidebar, then New Agent.",
        "Give it a name and a short description of what it is for.",
        "Work through the editor tabs: Profile (name, model, and description), Knowledge (assign knowledge bases), Tools (select MCP tools), Prompts & Skills (attach system prompts and skill files), Access (who can use it), and Hermes (the optional learning companion).",
        "Click the save button. Standard users create private profiles; administrators control group sharing and organization publishing. Check model readiness and access before trying the profile in chat.",
      ]),
      sub("Using an agent in chat"),
      list([
        "Type @ in the composer and pick an available profile to use its configured model route, instructions, knowledge, and tools.",
        "The Agent switch in Send options can choose the first available profile when none is selected. Check Agent profile and select the intended configuration before sending.",
        "If no profiles appear, ask your administrator to check that a ready profile is available to your account.",
      ]),
      p(
        "From the Agents view you can also open a profile to edit it, jump straight into a chat with it, or delete it. The Automations tab at the top of this view holds your scheduled runs — covered in “Scheduled automations”.",
      ),
      lesson("user", "agents"),
    ],
  },

  /* -------------------------------------------------------------- toolsauto */
  {
    id: "knowledge",
    part: "toolsauto",
    minRole: "user",
    title: "Knowledge bases",
    summary: "Give chats grounded, citable access to your documents, web pages, and APIs.",
    blocks: [
      p(
        "Knowledge lives in the Library: click Library in the sidebar, then the Knowledge tab. The Knowledge Bases panel lists every collection with its status, security posture, and whether it is enabled.",
      ),
      list([
        "Click New knowledge base and name the collection.",
        "Choose what feeds it. A knowledge base can start from Upload files (PDFs, Office files, email, images, audio, and video), Add web pages (public pages, re-fetched whenever you sync), or Connect an API (JSON or text from an endpoint, with a key or sign-in).",
        "Connect an API needs its own permission. Without it the choice is locked and says Connecting APIs needs approval. Ask your administrator to turn on Can add API sources for one of your groups.",
        "Create the base, then check its row in the table: it shows the status, the security posture, and whether the base is enabled.",
      ]),
      note(
        "info",
        "Only enabled knowledge bases can be searched from chat, and access control is enforced per source — people only ever retrieve what they are allowed to see.",
      ),
      sub("Using knowledge in a conversation"),
      list([
        "Type # in the composer to reference a knowledge source or choose from Files in knowledge sources. A file choice references its name in your prompt and searches that file's knowledge source; the row says which source will be searched.",
        "Or turn on the Knowledge switch in send options to let the reply search your enabled bases.",
        "Replies grounded in knowledge carry markers that open the cited document at the passage (see “Check a source”).",
      ]),
      sub("Going deeper"),
      list([
        "When you add a web page, Pages to read chooses how far to go: This page, Linked pages, or Two levels. Linked pages stay on the same site, and anything its robots.txt excludes is skipped.",
        "Look for fresh pages on this site when answering lets a question fetch a page that was not read up front. The reply marks it Live page. Turn it Off to answer only from the pages already read.",
        "Handwriting and images, on the knowledge base's Settings, decides how scans and pictures are read. AI reading on uses an image-capable model for handwriting, stamps, and pictures. Standard OCR only keeps pages on your server and still reads printed scans.",
        "Each file keeps its own properties, such as author, dates, and sensitivity labels. Open a file's details under Indexed files to read them. Click a file's name or Preview to read the file itself.",
      ]),
      note("info", "The # shortcut menu shows Loading files… while retrieving file choices. If Some files could not be loaded appears, use Retry in that menu. Files from sources that loaded successfully remain usable. If access was removed or a source needs configuration, ask your administrator to resolve it."),
      lesson("user", "knowledge"),
    ],
  },
  {
    id: "tools",
    part: "toolsauto",
    minRole: "user",
    title: "The Tools library",
    summary: "MCP connections, saved prompts, and skill files inside the Library.",
    blocks: [
      p(
        "Click Library in the sidebar, then the Tools tab. The Tools Library and Connectors panel has three sections:",
      ),
      table(
        ["Tab", "What lives there", "Where it appears in chat"],
        [
          ["Connections", "MCP tools and connections available to models and agents.", "Type / in the composer."],
          ["Prompts", "Saved prompt templates, including {{variables}} you fill in when using them.", "Type / in the composer."],
          ["Skills", "Skill files — reusable instructions for recurring workflows.", "Type $ in the composer."],
        ],
      ),
      list([
        "Click New Prompt or New Skill to create one: give it a name, a category, a description, and the content itself, then save.",
        "To leave a blank in a prompt, write its name in double braces, such as {{client_name}}. When someone picks the prompt in chat, a short form asks for each blank. A blank left empty stays in brackets, such as [client name].",
        "Turn on a connection for a message and the assistant can use its tools while it writes the reply. The work trace names each tool it used. A tool that may change something runs only if you approve the connection for that message.",
        "Click any existing card to review or edit it; the trash icon deletes it permanently.",
        "Every tool row shows its real status — draft, approval required, or enabled — so you always know whether a connection is actually live before relying on it.",
        "Add connection is locked until an administrator grants Can build tools to one of your groups; its tooltip says so. Hermes connections and Hermes agents show Locked until your administrator approves Hermes for you.",
      ]),
      lesson("user", "tools-automations"),
    ],
  },
  {
    id: "automations",
    part: "toolsauto",
    minRole: "user",
    title: "Scheduled automations",
    summary: "Recurring chat or drafting runs, as one model call or a multi-step chain.",
    blocks: [
      p(
        "Automations are saved workflows that run a chat or drafting task on a schedule. They are useful for recurring digests, weekly status checks, report refreshes, policy reviews, and any workflow where the same model chain should run the same way each time. Enabled schedules run automatically in the background (times are UTC), and each scheduled run delivers its output as a new chat thread in your sidebar.",
      ),
      sub("Creating an automation"),
      list([
        "Click Agents in the sidebar, then the Automations tab, then New automation.",
        "Name it — for example “Monday client digest”.",
        "Choose what it runs against: chat or draft.",
        "Pick a trigger: Daily (a time each day), Weekly (a day and time), Once (a specific date and time), or Cron expression (such as 0 9 * * 1 for 9:00 every Monday, in UTC).",
        "Write the initial input — what the first step should work on.",
        "Build the model chain: each step has a model and an instruction, and each step's output feeds into the next step. Use Add step for multi-step chains and the × to remove a step.",
        "Click Save automation.",
      ]),
      sub("What to check before saving"),
      list([
        "Models — every step must use a model you can actually access. If a model is missing, your admin may need to approve it for your group.",
        "Context — write the initial input as if the automation will run without you watching. Include the matter, audience, date range, source expectations, and desired output format.",
        "Cadence — use Once for a single future run, Daily or Weekly for regular recurring work, or a reviewed Cron expression for another schedule. All times are UTC; check the intended local-time equivalent before saving.",
        "Ownership — name the automation so another person can tell what it does later.",
      ]),
      sub("Running and managing"),
      list([
        "Each automation card shows its schedule, its steps, and its last run with an honest result — succeeded or failed, with the reason.",
        "Run now executes the whole chain immediately and shows a transcript of every step's output.",
        "The toggle pauses or resumes the schedule; the pencil edits it; the trash deletes it.",
        "You can also queue an automation into any chat by typing > in the composer — it runs when you send.",
        "The list shows the automations you created. Organization administrators can review the automations in their workspace.",
      ]),
      note(
        "tip",
        "Always use Run now once after creating or editing an automation. If the run fails, the card shows the reason so you can fix the model choice, input, or instructions before depending on the saved schedule.",
      ),
      lesson("user", "scheduled-automations"),
    ],
  },

  /* ---------------------------------------------------------------- account */
  {
    id: "appearance",
    part: "account",
    minRole: "user",
    title: "Light and dark mode",
    summary: "Switch appearance now or schedule it for this browser.",
    blocks: [
      steps([
        "Find the moon or sun button beside Help near the bottom of the sidebar — a moon (Dark mode) while in light mode, a sun (Light mode) while in dark mode.",
        "Click it. The entire platform switches immediately — no reload, nothing to save.",
        "Click it again to switch back.",
      ]),
      sub("Schedule light and dark mode"),
      p("Choose the clock button beside it to open Theme schedule. Enable Switch automatically, set different Light mode at and Dark mode at times, then choose Save schedule. The schedule uses this device's local time every day and is saved in this browser. You can still switch manually until the next scheduled change; disable the switch to stop automatic changes."),
    ],
  },
  {
    id: "settings-account",
    part: "account",
    minRole: "user",
    title: "Your account",
    summary: "Your profile, personalization memory, password, role previews, usage, archives, and signing out.",
    blocks: [
      p(
        "Click your account card (your initials or photo) at the very bottom of the sidebar. The account drawer opens with everything about you in one place.",
      ),
      list([
        "Profile — choose Edit on the card with your name to change your display name, firm, website, bio, phone number, and photo (upload an image up to 5 MB, or paste a URL). Choose Save profile when done, or Cancel to discard. The card also shows your role, your organization, any personal token caps, and how you sign in.",
        "Workspace — administrators and platform owners see the consoles they can open here, plus View as, which previews the workspace as a lower role. A note reminds you which role you are previewing; switch back the same way.",
        "Personalization memory — opens your private memory manager when the feature is enabled. Use it to control, review, add, correct, pin, forget, or clear what the assistant remembers about you.",
        "Security — choose Manage to set up an authenticator for a local account, review the remaining recovery-code count, or replace codes after verifying your identity. Turning verification off is available only when organization policy permits it and signs you out. SSO accounts follow their identity provider.",
        "Password — accounts that sign in with a password choose Change, then enter the current password and the new one twice (at least 12 characters). The app continues with a new authenticated session after saving and revokes previous sessions. Accounts that sign in through SSO change their password with their identity provider.",
        "API access — when your role allows it, create a personal key for OpenAI-compatible tools. A key is shown once. Rotate replaces it and Revoke removes it, and each asks you to confirm.",
        "Answer alerts — turn this on and your computer tells you when an answer or a review finishes while you are looking at something else. The alert never names the chat, because it can show on a locked screen. The browser tab shows how many answers are ready either way.",
        "Usage this month — your Requests, Chats, and Tokens, counted from the first of the month in UTC. Requests include automatic chat titles.",
        "Archived chats — choose View to restore a chat you archived or delete it permanently.",
        "Sign out — ends your session and returns to the sign-in screen.",
      ]),
      lesson("user", "account-mobile-help"),
    ],
  },
  {
    id: "personalization-memory",
    part: "account",
    minRole: "user",
    title: "Personalization memory",
    summary: "Save and recall private preferences in plain English across chats and sessions.",
    blocks: [
      p(
        "Personalization memory belongs to your account, not to one conversation. When service policy and your organization administrator allow it, administrators and regular users can each build their own private memory. A saved item can influence a new chat immediately and still be available after you sign out and return in a later session.",
      ),
      sub("Save a memory in ordinary English"),
      list([
        "In any chat, state what should persist in natural language — for example: “Remember that I prefer a short summary before the detail,” “Please remember that I work in commercial litigation,” or “Remember my project codename is Silver Horizon.”",
        "Send the message. The assistant confirms the memory after it is saved; you do not need a slash command or special syntax.",
        "Start a new chat, or return in a later sign-in session, and ask a natural question such as “What do you remember about me?”, “What are my writing preferences?”, or “What is my project codename?” The same account memory is available across those sessions.",
      ]),
      note(
        "info",
        "Memory is different from the context window shown in Session details. The context window describes how much of the current chat the selected model can hold at once; personalization memory is durable account context that follows you into other chats and sessions.",
      ),
      sub("Open and control the memory manager"),
      list([
        "Click your account card — your name and role at the bottom-left of the sidebar.",
        "Click Personalization memory. The dialog titled “What the assistant remembers about you” opens.",
        "Use memory in my chats controls whether saved items are applied to answers. Learn from my conversations controls whether the assistant may notice durable preferences automatically. Turning a switch off does not expose or silently erase existing items.",
        "To add something directly, type it under Add something you want remembered, choose Standing instructions, Preferences, About you, Your work, or Other details, and click Add.",
        "Review the list below. Click a memory's wording to correct it; pin an important item; use Forget to remove one item; or choose Forget everything to clear the list.",
      ]),
      note(
        "info",
        "Only you can read your memory content. Administrators can see counts and purge memories for compliance, but the platform never shows them what an individual memory says.",
      ),
      note(
        "tip",
        "If Personalization memory is missing from your account drawer, the feature is not currently available at the platform, organization, or group level. Ask your administrator; refreshing the page cannot override that policy.",
      ),
      note(
        "warning",
        "Do not use memory as a password or secret vault. Credentials, keys, and sensitive identifiers are rejected on purpose.",
      ),
      lesson("user", "personalization-memory"),
    ],
  },
  {
    id: "install-app",
    part: "account",
    minRole: "user",
    title: "Install the app on your phone",
    summary: "Put your workspace on the home screen with its own icon and name.",
    blocks: [
      p(
        "On a phone or tablet, tap Install app near the bottom of the sidebar. The “Add … to your home screen” dialog previews your organization's app name and icon.",
      ),
      list([
        "On Android, choose Install app if offered, then follow the native install sheet. Otherwise open your browser's menu and choose “Add to Home screen” or “Install app”.",
        "On iPhone and iPad, tap the browser's Share button, scroll the share sheet, choose “Add to Home Screen”, then tap Add.",
        "Open the new home-screen icon to return to the same workspace in a full-screen app.",
      ]),
    ],
  },
  {
    id: "help",
    part: "account",
    minRole: "user",
    title: "Getting help",
    summary: "Walkthrough videos and this guide, always one click away.",
    blocks: [
      list([
        "Click Help at the bottom of the sidebar for guided videos, captions, transcripts, and this PDF. The guide also covers additional procedures.",
        "For console lessons, choose your name, then the console under Workspace. Choose Documentation at the top right for the role-specific videos and PDF.",
        "Choose Report a problem in Help to describe a problem, the affected screen, and the expected result. Share only permitted details with your administrators; omit passwords, keys, and recovery codes.",
        "Choose My reports in Help to see each report's status (Received, In review, In progress, On hold, Resolved, or Closed), read replies, answer questions, or reopen a report that is still a problem.",
      ]),
      lesson("user", "report-and-follow-up"),
    ],
  },

  /* ------------------------------------------------------------------ admin */
  {
    id: "admin-overview",
    part: "admin",
    minRole: "admin",
    title: "Opening the Admin console",
    summary: "Where the console lives and what its eleven tenant-governance tabs control.",
    blocks: [
      steps([
        "Select your name at the bottom of the sidebar, then click Admin console in the account drawer's Workspace section. (Only workspace administrators and platform owners see it.)",
        "The console opens with eleven tabs across the top: Users, Groups, Model Access, Connections, SSO, Analytics, Reports, Policies, Datasets, Audit, and Alerts. Policies sits between Reports and Datasets. Tabs can wrap to a second line. Service settings determine which controls are available.",
      ]),
      p(
        "When a form includes Save or Apply, choose it and wait for confirmation. Reopen the section and check the saved value. If an update fails, read the status message before retrying.",
      ),
      note(
        "tip",
        "The Documentation button at the top of the console opens narrated video walkthroughs of every tab, plus this guide as a PDF.",
      ),
    ],
  },
  {
    id: "admin-users",
    part: "admin",
    minRole: "admin",
    title: "Users",
    summary: "Create tenant accounts, manage passwords, and remove leavers safely.",
    blocks: [
      p(
        "The Users tab lists the organization accounts you administer, with each person's role, groups, sign-in method, and status.",
      ),
      sub("Reading and filtering the list"),
      list([
        "Use the group filter to work one team at a time.",
        "Check Auth and Status on the account. Auth shows sso or local, and Status shows Active, Inactive, or Pending for an approved person who has not signed in yet. When the default group is on, new SSO accounts start in Default Users; otherwise they have no groups until you add them.",
      ]),
      sub("Per-row actions"),
      p("On a wide screen, look in Actions. On narrower screens, look at the bottom of the person’s card. The available controls depend on your role."),
      list([
        "Access — opens the read-only Model access trace for this person, with their groups, each model's status, and the gates that explain it. See Resolve model requests and trace access for the full workflow.",
        "Password — opens the password dialog for that person: type a password or click Generate for a strong random one, optionally mark it a Temporary password (they must choose their own at first sign-in), and click Set password. The password is shown only here — share it over a safe channel.",
        "Deactivate / Activate — ends or restores sign-in access immediately, keeping the account's audit history intact. You can also select several accounts with their checkboxes and use the Deactivate button at the top.",
        "Delete (trash icon) — permanently deletes an eligible account and its chat history. The tooltip spells it out per person: “Permanently delete … and their chat history”. Administrator-account actions that are unavailable under current service policy remain disabled with an explanation.",
      ]),
      note("info", "Password reset and authenticator recovery are separate. The current Users screen has no authenticator-reset action. If someone has lost their authenticator and recovery codes, verify their identity and follow the organization's authorized recovery process; setting a temporary password alone does not clear MFA. Identity-provider recovery remains with the SSO provider."),
      note(
        "info",
        "Administrative continuity rules are enforced by the service. When an account action would violate them, the console blocks the action and explains that it is restricted by administrative continuity policy.",
      ),
      lesson("admin", "admin-access-onboarding"),
      lesson("admin", "admin-users"),
    ],
  },
  {
    id: "admin-groups",
    part: "admin",
    minRole: "admin",
    title: "Groups",
    summary: "Groups carry permissions and model access — everything flows through them.",
    blocks: [
      p(
        "Groups are how access flows in the tenant: model grants, knowledge access controls, and permissions all attach to groups, not to individual people. Someone in no group has no group-based access, and a group that SSO group mapping manages follows the identity provider at every sign-in.",
      ),
      sub("Runtime access and authoring permissions"),
      table(
        ["Toggle", "What it grants"],
        [
          ["Can use chat", "Start conversations and use assigned models."],
          ["Can use knowledge", "Query approved knowledge bases."],
          ["Can use agents", "Run approved agent workspaces."],
          ["Can use tools", "Invoke enabled tools and MCP actions."],
          ["Can use API", "Create personal keys for approved models when service policy allows API access."],
          ["Can use Hermes companion", "Build and run agent profiles with the Hermes learning companion. Off until approved."],
          ["Can build agents", "Create private agent profiles when service policy permits. Organization publishing stays admin-only."],
          ["Can build knowledge bases", "Create private knowledge bases. Group sharing and organization management stay admin-only."],
          ["Can add API sources", "Connect API endpoints, with keys or provider sign-in, to their own knowledge bases. Off until approved; needs Can build knowledge bases."],
          ["Can build tools", "Add their own private MCP connections. Off until approved. Group sharing and stdio commands stay admin-only."],
          ["Can use memory", "Allow personal preferences to be learned and reused within the workspace memory policy."],
        ],
      ),
      note("warning", "Deleting a group removes its members' access that flowed through it. Check what the group grants before deleting."),
      lesson("admin", "admin-groups"),
    ],
  },
  {
    id: "admin-model-access",
    part: "admin",
    minRole: "admin",
    title: "Model Access",
    summary: "Decide which synced models users can see, and which groups can use them.",
    blocks: [
      p(
        "Model Access starts from the catalog available to your organization. You decide what portion of it your users actually see.",
      ),
      sub("The catalog at a glance"),
      list([
        "Click Sync models to refresh the catalog whenever service availability changes.",
        "Read the counters: the All, Enabled, and Disabled status counters carry live totals alongside how many groups are available for scoping.",
        "Use the search box and the funnel filters in the column headers to cut through the catalog: check off providers, check off model labs, or type text to match runtime routes, and Clear filter resets one. The table has seven columns: Model, Provider, User Access, Groups, Filters, Knowledge, and Tools. Everything starts hidden until you decide otherwise.",
        "Flip the User Access toggle on a row to make that model visible, and use Choose groups to narrow it to specific teams.",
        "Use the Filters column to attach per-model content filters, and the Knowledge and Tools columns to scope what each model may search and call.",
      ]),
      note(
        "info",
        "Because model access flows through groups, a tenant with no groups yet sees the guard up front — “Create a group before enabling models.” — and the access switches stay off until one exists.",
      ),
      note(
        "info",
        "Newly synced models arrive disabled until service availability and organization policy permit them. If a model you expect is missing, it is not currently available to this organization.",
      ),
      lesson("admin", "admin-model-access"),
    ],
  },
  {
    id: "admin-model-requests",
    part: "admin",
    minRole: "admin",
    title: "Resolve model requests and trace access",
    summary: "Review requests through groups and diagnose each user's actual model access.",
    blocks: [
      note("warning", "Approval changes group membership. When the chosen group does not carry the model yet, it can also widen that model's availability for all group members. Review the group's purpose and members before approving."),
      note("info", "The trace is read-only and scoped to users you can administer. It explains existing permissions; opening it does not grant access, change a role, or bypass the organization's model ceiling."),
      lesson("admin", "admin-model-requests"),
    ],
  },
  {
    id: "admin-connectors",
    part: "admin",
    minRole: "admin",
    title: "Connections: workspace connectors",
    summary: "Turn sources and tools on or off, configure and test them, and hide cloud sources from the attach menu.",
    blocks: [
      p("Admin console → Connections → Connectors lists the sources and tools for this workspace: Web Search, Google Drive, OneDrive / SharePoint / Outlook, Box, iManage, MCP, and the other connectors your deployment allows. Off removes a connector everywhere: chat, pickers, the tool library, and the API. Hide only takes a cloud source out of the attach menu, so people don't see it as an option."),
      list([
        "Use a connector's switch to turn it on or off for everyone in this workspace. The status confirms it, for example “Box is now off for everyone in this workspace.”",
        "Choose Configure to fill in the connector's settings and secret, then Save configuration. Secrets are stored encrypted and are never shown again; replace them by saving a new value.",
        "Choose Test connection after saving. The result reports what the provider actually returned; a test before saving says Save the configuration first, then test the connection.",
        "Choose Hide on Google Drive, OneDrive / SharePoint / Outlook, Box, or iManage to take it out of the attach menu without switching it off. It shows a Hidden pill until you choose Show.",
        "A connector marked Off for all workspaces has been switched off for every workspace by your service team. You cannot turn it back on from this workspace until they allow it again.",
      ]),
      note(
        "info",
        "Users still connect their own Google, Microsoft, Box, or iManage account from the attach menu, and those delegated connections respect each person's own source permissions. The workspace configuration here supports sign-in and background knowledge sync; it never grants someone else's files.",
      ),
      sub("Configure and test a source"),
      list([
        "Choose Configure on the source row. Select Authentication method and fill in the fields shown for that method. Read the source's setup notes for its required permissions and redirect URI.",
        "Choose Save configuration. For an existing saved secret, leave its password field blank to retain it, or enter a new value to replace it. Wait for the save result before testing.",
        "For Google OAuth, save the client ID and secret first, then choose Connect Google Drive to authorize the workspace account used for knowledge sync. Complete the consent flow before checking the connection.",
        "Choose Test connection and read its result and individual checks. An incomplete, failed, or missing result is not proof of access. Resolve the reported issue before relying on the source.",
        "Set the source's switch and verify the resulting status. Configure the intended users' source-account access separately when they will attach files in chat.",
      ]),
      table(
        ["Source", "Configuration shown by the form"],
        [
          ["Google Drive", "Google OAuth client ID and secret, with an optional Drive folder ID and source label. Paste access token is a testing option."],
          ["OneDrive / SharePoint / Outlook", "Microsoft Graph directory ID, application ID, and client secret for app-only access, with optional site, drive, and root-folder IDs."],
          ["Box", "Client ID, enterprise ID, and client secret for Client Credentials Grant; an optional folder ID limits the starting location. Developer token is a testing option."],
          ["iManage", "Instance URL, API key (client ID), and OAuth client secret for Each user signs in. Service account for background sync adds the service username and password; chat still requires each user's OAuth sign-in."],
        ],
      ),
      sub("Clear saved configuration"),
      p("Clear configuration removes the source's saved fields, stored secret, shared OAuth data, and service-account password, and disables its saved configuration. Use it only when that removal is intended. An empty secret field alone retains the saved secret; clearing all visible fields and saving an existing configuration also performs a clear."),
      sub("Web Search"),
      p("Choose Configure on Web Search, then select Search engine and Results per search (1 to 10). DuckDuckGo is keyless. SearXNG requires an instance URL with JSON search output enabled. OpenAI, Anthropic, and OpenRouter choices use the corresponding saved provider key and bill searches to that provider account. Choose Save configuration, then Test connection to run a real query."),
      p("The engine choice applies to models without hosted web search of their own. OpenRouter-backed models use OpenRouter's built-in search regardless of this selection. The Web Search switch still governs availability for the workspace."),
      lesson("admin", "admin-connectors"),
    ],
  },
  {
    id: "admin-tools",
    part: "admin",
    minRole: "admin",
    title: "Connections: response actions and Library connections",
    summary: "Add admin-approved buttons to replies and know where MCP connections are managed.",
    blocks: [
      sub("Chat output actions"),
      p(
        "Chat output actions, also on the Connections tab, adds admin-approved buttons to assistant responses for export, formatting, or handoff. Choose New response action to create one; existing custom actions offer Edit and Delete. Each row shows Enabled or Draft and an enable switch. Creating these actions does not configure a source connector.",
      ),
      p("MCP connections and model-callable tools remain in Library → Tools → Connections. Prompts and Skills also remain in the Tools library. People add their own MCP connections only with Can build tools. When the MCP Servers connector is off in Connectors, nobody can use these connections."),
      lesson("admin", "admin-tools"),
    ],
  },
  {
    id: "admin-automations",
    part: "admin",
    minRole: "admin",
    title: "Automations: preparing scheduled runs",
    summary: "What admins need to configure before users can rely on recurring model chains.",
    blocks: [
      p(
        "Users create and run automations from the Automations tab of the Agents view, and enabled schedules fire automatically in the background, delivering each run's output as a new chat or draft. Admins manage group and model access and the workspace connectors in Connections. Check the actual failure details to determine which setup needs attention.",
      ),
      sub("Admin readiness checklist"),
      steps([
        "Open Model Access and confirm the automation's model is visible to the user's group.",
        "Open Groups and confirm the user belongs to the group that receives the model grant.",
        "Open Connections and confirm any connector the automation needs is on, configured, and passes Test connection. Users complete their own source-account connection when the workflow needs delegated access.",
        "If the automation uses knowledge, confirm the knowledge base is enabled and its source ACL allows the user's group.",
        "Ask the user to press Run now after saving the automation; the transcript and last-run status will show whether the setup is complete.",
      ]),
      note(
        "info",
        "Admins do not need to expose every model to make automations work. Grant the smallest approved model set that fits the scheduled workflow, then expand only when a run proves it needs more capability.",
      ),
    ],
  },
  {
    id: "admin-sso",
    part: "admin",
    minRole: "admin",
    title: "SSO: single sign-on for your tenant",
    summary: "Connect an identity provider, provision on first sign-in, and map IdP groups.",
    blocks: [
      p(
        "The SSO tab lists every identity provider for your tenant as a card. When Policy Controls shows SSO configuration as available, you can add providers for your domains, test them, map identity-provider groups to tenant groups, and enforce SSO. Otherwise the tab is read-only and says so.",
      ),
      lesson("admin", "admin-sso"),
      note(
        "info",
        "The steps inside each identity provider's console (Microsoft Entra ID, Okta, Google Workspace, Keycloak) are spelled out step by step in the Identity provider setup topics of the interactive guide at https://aperturechat.com/guide.html. The redirect URI to register is the one shown in the Add SSO configuration form. For WorkOS, the WorkOS (AuthKit) path above lists the dashboard steps; the WorkOS card also lists the Initiate login URI to add after creating it.",
      ),
      note(
        "warning",
        "Enforcement blocks password sign-in for the allowed domains. A passing Test connection checks discovery and keys; it does not prove the client-secret exchange, callback, user session, or group mapping. Validate those with a real sign-in before you enforce.",
      ),
    ],
  },
  {
    id: "admin-analytics",
    part: "admin",
    minRole: "admin",
    title: "Analytics",
    summary: "Runtime metadata, feedback, per-user usage, and token budgets for this tenant.",
    blocks: [
      p(
        "The Analytics tab measures how the organization actually uses the platform. Sections start collapsed behind descriptive headers — click a header to expand one — and each section carries its own filter row pairing user checkboxes (defaulting to All admins and users) with a date range and its presets (All, Today, Week, 30 days). Scoping one section never narrows another.",
      ),
      list([
        "Runtime Clock Metadata — organization-scoped execution timestamps captured from admin and user Chat and Draft completion events. The cards total runtime events, chat completions, and draft calls. Its Export includes actor_id and actor_name columns, and when one user is ticked the filename gains that user's name so exports stay unambiguous.",
        "Chat Feedback Analytics — response-level thumbs up and thumbs down signals submitted by tenant admins and users, with totals for overall, positive, and negative feedback.",
        "Model Activity — saved prompt volume by model, date, and person for the selected range, drawn as “Prompts by model”, “Prompt trend”, and “Users by prompt activity”.",
        "User Usage — durable per-user usage for this organization's admins and users across chat, drafts, agents, automations, and the API gateway. Token counts are provider-reported only and stay blank when a provider reported none. Tick people in the section's filter, or click a row under Usage by user, to focus the panel on them.",
        "Workspace Usage Budget — a read-only view of the organization's service-managed ceiling and its current UTC accounting period. This panel shows where usage stands without exposing service-level configuration.",
        "Token Allocations — per-user and per-group token caps beneath the workspace ceiling, with Per day, Per week, or Per month UTC resets. The most restrictive applicable cap wins. Choose a user or group, enter a cap, pick the period, and click Set cap. Until you add one, the table says “No allocations yet. Everyone shares the workspace ceiling.”",
      ]),
      note(
        "info",
        "Every number here comes from saved audit and usage events, and each Export button opens its own small popover for the file type, Excel workbook or CSV file, and the date range, so a file contains exactly the rows you chose. If a panel has nothing to show, it says so plainly instead of showing sample data.",
      ),
      lesson("admin", "admin-analytics"),
    ],
  },
  {
    id: "admin-memory",
    part: "admin",
    minRole: "admin",
    title: "Policies: service availability and memory governance",
    summary: "Apply downstream tenant defaults, configure memory, and govern by count without reading content.",
    blocks: [
      p(
        "The Policies tab is always present. Policy Controls and Personal Data Protection start collapsed. When service policy enables memory, Personalization Memory and Memory by User also appear collapsed. Otherwise, Memory governance explains the restriction; saved organization settings remain intact. Expand the panel you need; administrators can narrow available capabilities, while unavailable settings remain locked. Personal Data Protection has its own section in this guide.",
      ),
      sub("Policy Controls"),
      p(
        "When your service team limits something you cannot change here, a Service policy note at the bottom of Policy Controls says so: administrator accounts created by the service team, administrators required to sign in with SSO, or newly available models starting without access until you grant a group in Model Access. No note means nothing is limited. Whether you can edit SSO is shown on the SSO tab itself.",
      ),
      p(
        "Policy Controls sets defaults for the protected Default Users group: personal API keys, private-agent building, private knowledge-base and tool authoring, adding API sources, Hermes agents, and personalization memory. A switch locks when its capability is unavailable under service policy; the saved group grant is preserved rather than silently erased. Use Groups for exceptions and Model Access for available models. Workspace connectors are managed in Connections.",
      ),
      sub("Personalization Memory settings"),
      list([
        "When service policy permits memory, expand Personalization Memory and turn on Memory for this organization. This makes the account-level Personalization memory row available to eligible users; existing memories stay saved but are not applied while this switch is off.",
        "Choose whether to allow Learn from conversations automatically. When off, only explicit requests such as “remember that …” and direct additions in the memory manager create memories. Every user can still opt out of automatic learning individually.",
        "Set Retention (days), from 1 through 3650. Older memories retire automatically when they pass this policy.",
        "Set Maximum memories per user, from 1 through 2000. The default is 200, which is a practical general-purpose limit; raise or lower it only when your retention, compliance, or workload policy calls for a different capacity. When the cap is passed, the least useful unpinned memories retire first.",
        "Expand Memory by User to review content-free counts. Click Refresh to reload the counts, or purge one person's memories when compliance or account cleanup requires it.",
      ]),
      note(
        "warning",
        "Memory administration never grants reading access. Administrators see policy, counts, and purge controls only; the API and the interface do not return another person's memory content.",
      ),
      lesson("admin", "admin-policies"),
    ],
  },
  {
    id: "admin-personal-data",
    part: "admin",
    minRole: "admin",
    title: "Personal Data Protection",
    summary: "Conceal personal data in chats, records, and exports, and decide whether the model may read it.",
    blocks: [
      p(
        "Personal Data Protection is a panel on the Policies tab. It is off until an administrator turns it on, and it applies to everyone in the organization at once. When it is on, each detected value is replaced with a labeled placeholder, such as SSN or Card number, before a chat or record is saved or shown. People see the placeholder as a locked chip, and the line under their message box ends with Personal data is concealed.",
      ),
      sub("Controls"),
      table(
        ["Control", "What it does"],
        [
          ["Conceal personal data", "Turns concealment on or off for the organization. Off: chats are stored and shown exactly as typed; content filters attached to individual models still apply."],
          ["Hide values from the model too", "On by default. Typed prompts and attached file text reach the model provider as placeholders. Off: the model reads the original value for that turn, and the value is still concealed everywhere it is stored or shown, including the model's reply."],
          ["What to conceal", "Government and personal IDs (Social Security number, ITIN, passport, driver's license, date of birth, vehicle identification number); Contact details (email, phone, street address); Financial accounts (payment card, card security code, bank account, ABA routing number, IBAN); Health identifiers (medical record number, health plan member or subscriber ID, Medicare beneficiary identifier); Secrets and credentials (private keys, API keys and access tokens, disclosed passwords or PINs); Network identifiers (IP addresses). At least one stays selected."],
          ["Try it with sample text", "Preview concealment runs the selected kinds on sample text and reports how many values it concealed. The preview is not saved or logged."],
        ],
      ),
      sub("Where it applies"),
      list([
        "Chat messages, titles, and regenerated answers, before they are saved and every time they are shown.",
        "Model replies, including streamed text, before they reach the browser.",
        "User Prompt Activity, feedback notes, security alert snippets, and retention tags.",
        "Memories, issue reports, search results, the Elastic export, and training datasets.",
        "Chats saved before protection was turned on are concealed whenever they are shown or exported, and stored concealed the next time they are saved.",
      ]),
      note(
        "warning",
        "Concealment is permanent for what it stores. Turning protection off does not bring values back, because the originals were never saved.",
      ),
      note(
        "info",
        "Detection runs inside your deployment and checks formats and check digits: card numbers must pass the Luhn check, Social Security numbers must fall in issued ranges, and routing numbers, IBANs, and vehicle identification numbers must pass their checks. Look-alike characters, such as full-width digits or hidden spaces, cannot hide a value. It does not recognize names or free-text health details. Drafts are documents of record and are not altered; a draft request that contained personal data is recorded as DRAFT_NOT_CONCEALED. Uploaded files are stored as uploaded; only the text extracted for the model is concealed.",
      ),
      sub("Evidence in Audit"),
      list([
        "User Prompt Activity shows concealed prompts with the same chips. Choose Refresh monitor to load new activity.",
        "The Audit Trail records PROMPT_CONCEALED for each concealed message, with the sender, the model, and whether the model saw placeholders, and POLICY_UPDATED for each change to the panel. Search privacy to list them.",
      ]),
      lesson("admin", "admin-personal-data"),
    ],
  },
  {
    id: "admin-training-datasets",
    part: "admin",
    minRole: "admin",
    title: "Training datasets",
    summary: "Capture de-identified ratings and corrections, route them into datasets, review them, and download them for fine-tuning.",
    blocks: [
      p(
        "The Datasets tab keeps a private, de-identified record of how your people rate and correct answers, so you can fine-tune an open-weight model on your own work later. It is off until you turn it on. Your model providers keep running under zero data retention: captured examples are never sent to a provider. They stay in your deployment until an administrator downloads a dataset, and every download is audited.",
      ),
      sub("What is captured"),
      table(
        ["Signal", "Captured when", "Becomes"],
        [
          ["Rated helpful", "A person gives a reply thumbs up, with or without a note.", "An approved answer."],
          ["Rated unhelpful", "A person gives a reply thumbs down, with any note.", "A rejected answer, with the note."],
          ["Corrected", "The person's next message pushes back, such as \u201cThat's wrong, the deadline is 60 days. Please revise.\u201d A regenerated reply counts too.", "The first answer as rejected, and the reply that followed as preferred unless it was rated down or corrected again."],
        ],
      ),
      p(
        "Corrections are recognized by a transparent rule: factual pushback such as \u201cthat's wrong\u201d, \u201cyou missed\u201d, or \u201cshould be\u201d counts more than a style request such as \u201cshorter\u201d or \u201crewrite\u201d, and an opener such as \u201cNo,\u201d or \u201cActually\u201d adds weight. Ordinary follow-up questions are not captured as corrections.",
      ),
      sub("Safeguards"),
      list([
        "Every captured text is de-identified with all kinds of personal data, whatever the Personal Data Protection settings are.",
        "Conceal people and client names (on by default) also replaces the full names of people in your workspace and your configured client and matter names. Other names are not detected.",
        "Skip sensitive or regulated chats (on by default): chats with a sensitive or regulated retention tag, confirmed or suggested, are never captured.",
        "Never capture from these groups: members of a selected group are never captured.",
        "Review before export (on by default): new examples wait for an administrator to approve them, and downloads include approved examples only unless you choose otherwise.",
        "Examples follow their chat: deleting a chat, a retention purge, or deleting the person or organization removes its examples.",
      ]),
      sub("How examples are labeled and routed"),
      list([
        "Practice area: from the chat's subject retention tag when subject tagging is on, otherwise from keywords in the person's own words, for example Legal · Litigation or Financial · Tax.",
        "Kind of work: Drafting, Review & redlining, Research & Q&A, Summarization, Analysis, Extraction, Translation, Coding, or General.",
        "Department: the person's groups, other than Default Users.",
        "A dataset is a set of routing rules (signals, practice areas, kinds of work, departments, and models; an empty rule accepts everything) plus a training format. Membership is computed, so editing a rule re-routes every example, and one example can feed several datasets.",
        "Suggested datasets appear for practice areas and departments with three or more examples and no dataset yet.",
      ]),
      sub("Training formats"),
      table(
        ["Format", "train.jsonl contains", "Uses"],
        [
          ["Supervised fine-tuning", "Chat messages ending in the answer people approved, or the revised answer after a correction.", "Helpful ratings and accepted corrections."],
          ["Preference pairs (DPO)", "prompt, chosen, and rejected.", "Corrections with an accepted revision."],
          ["Binary feedback (KTO)", "prompt, completion, and a true or false label.", "Every judged answer; works with thumbs ratings alone."],
        ],
      ),
      p(
        "A download is a ZIP with a folder named after the dataset, holding train.jsonl in the dataset's format, metadata.jsonl with line-aligned labels and no user identity, and a README.md dataset card. Identical content captured twice, for example from a forked chat, is exported once. The Audit Trail records each capture setting change, scan, dataset change, review, and download; set its category filter to training to list them.",
      ),
      lesson("admin", "admin-training-datasets"),
    ],
  },
  {
    id: "admin-ethical-walls",
    part: "admin",
    minRole: "admin",
    title: "Ethical walls and file properties",
    summary: "Limit a document to a named group for every role, prove it holds, and read the audit trail.",
    blocks: [
      p("An ethical wall limits a document to the members of chosen groups. It applies to every role, including administrators: outside the wall, chat cannot find the document and the viewer refuses to open it. A wall can be set on a document under its details, or read from a wall named in the file's own metadata."),
      note("warning", "Know what a wall does not cover. People who manage the knowledge base still see that the file exists, who may find it, and its properties, so keep sensitive words out of file names and properties. A wall does not rewrite replies already saved, and administrators can still read those replies in User Prompt Activity."),
      lesson("admin", "admin-ethical-walls"),
    ],
  },
  {
    id: "admin-retention",
    part: "admin",
    minRole: "admin",
    title: "Data retention and conversation tags",
    summary: "Find tagged conversations, inspect their contents, and review batch actions.",
    blocks: [
      lesson("admin", "admin-retention"),
      sub("How retention behaves, in detail"),
      list([
        "Open Audit and expand Data Retention, then choose Schedule and rules. Forever is the default: automatic deletion is off until an administrator previews and saves a schedule. Choose 1, 5, 7, or 10 years, or keep Forever. One year means 365 days.",
        "Choose whether age starts at chat creation or the last message change. Renaming or archiving a chat does not restart its clock. Select a review window of at least 7 days. Saving a changed policy restarts that window for eligible chats.",
        "Add a stable client, matter, or regulated-record source and its aliases. A source can have a longer retention rule or Forever. Choose Apply time limits only to labels with a rule to leave all other chats stored indefinitely. The longest applicable duration wins; a matching Forever rule or active legal hold prevents automatic deletion.",
        "Save the source definitions, then use Scan existing chats in Data Retention → Tags and holds. New message saves also look for source mentions. Detected mentions are suggestions only: select the correct chats and source, then Confirm label. Remove / dismiss label rejects a false match. The label records who confirmed it and when.",
        "Optional sensitive-data suggestions check saved message text for email addresses, possible Social Security numbers, and payment cards. They do not detect every form of PII or regulated record, or inspect original uploaded files. Raw matched values are never copied into labels. Review before confirming a category.",
        "Choose Preview effect to see counts across all saved chats, including legal holds and chats without a deadline. Saving the policy recalculates existing and future chats. A shorter duration can make old chats eligible, but they still receive the review window. A longer duration delays deletion; it cannot restore deleted content. Saving Forever stops automatic deletion.",
        "To inspect chats, open Audit, expand Data Retention, and choose Tags and holds. This list includes tagged and untagged conversations available in your administrative scope.",
        "Use Search chats and tags to find titles, people, tags, or client/matter identifiers. Filter by tag type when you need a narrower set.",
        "Click a conversation title to open Tagged conversation and review its saved prompts and outputs. Close the preview to return to the same list.",
        "Select the intended chats. Archive selected keeps them stored and searchable but removes them from the active list. Delete selected opens a permanent-deletion confirmation; it does not delete until you choose Yes, delete.",
        "Under Legal holds, name a hold and choose Hold selected chats. This hold protects the selected records, including against manual deletion. For ongoing preservation of a client, also set that source's rule to Forever. Load active holds to review them; releasing a hold requires a second confirmation.",
        "Read the completed action status. Chats under an active hold are skipped by deletion. A failure or skipped record needs review; do not assume every selected row was deleted. The background scheduler handles automatic cleanup in bounded batches and writes an audit record per deleted chat.",
      ]),
      note("warning", "Permanent deletion removes the selected conversations and their attachments and cannot be undone. Preview contents and check the selected count before confirming. A tagging switch records classification; it is not a scheduled deletion rule or an action that places a hold."),
    ],
  },
  {
    id: "admin-feedback-issues",
    part: "admin",
    minRole: "admin",
    title: "Review feedback and reported issues",
    summary: "Read response ratings and written feedback in Analytics, and work reported problems in Reports.",
    blocks: [
      lesson("admin", "admin-feedback-issues"),
    ],
  },
  {
    id: "admin-reports",
    part: "admin",
    minRole: "admin",
    title: "Reports: work support tickets",
    summary: "Triage, answer, and resolve the problems, ideas, and questions people send from Help.",
    blocks: [
      p("Every report sent from Help → Report a problem becomes a ticket in Admin console → Reports. People choose what they are sending (Problem, Idea, Question, Feedback, or Security) and how much it affects them, and they follow the ticket and your replies in Help → My reports."),
      list([
        "Start with Needs reply: tickets that are new or where the reporter answered last. Open, Closed, and All show the rest; search finds a ticket by its number, subject, or reporter.",
        "Open a ticket to read the message, any screenshot, and technical details if the reporter chose to include them.",
        "Set Status (Received, In review, In progress, On hold, Resolved, or Closed), Priority, Assignee, and Type as you work it. Each change is recorded in the ticket's timeline and in the audit trail under support.*.",
        "Reply to the reporter to send a message they see in My reports; Help shows them a dot when there is news. Internal note keeps a comment visible only to administrators.",
        "When the reporter answers, the ticket returns to Needs reply. A reporter can reopen a resolved ticket with “Still having this problem?”.",
        "Security reports stay private to your deployment and are never shared outside it.",
      ]),
      note("tip", "Alerts → Support-reports template creates a rule that notifies you when new reports, replies, or reopened reports arrive."),
      lesson("admin", "admin-reports"),
    ],
  },
  {
    id: "admin-audit",
    part: "admin",
    minRole: "admin",
    title: "Audit",
    summary: "Grouped signals, Audit Insights trends, prompt monitoring, security alerts, and the tenant trail.",
    blocks: [
      p(
        "The Audit tab is the tenant's governance station. It opens on Admin Audit and Audit Insights, while the sections below start collapsed; click a section header to expand it. User Prompt Activity, Security Alerts, and the Audit Trail each carry their own filter row pairing user checkboxes with a date range, so one section's scope never narrows another. The Export buttons produce Excel or CSV files of exactly the filtered rows, including actor_id and actor_name columns, so every exported row names who acted.",
      ),
      sub("Admin Audit signals"),
      list([
        "The banner at the top reads, for example, “7 of 18 signals need attention”. Expand all and Collapse all open or fold every group. List shows one compact row per signal; Cards shows each signal with its description. The layout you choose is remembered in this browser.",
        "Security signals: audit events, critical events, the prompt watchlist of active DLP or misuse alerts, alert response (the median time to acknowledge an alert), after-hours changes (outside 7 AM–7 PM or on weekends), and failed operations.",
        "Identity & access: active admins, active users, access requests awaiting review, accounts that have never signed in, role changes, and credential changes such as MFA, password, session, and API key events.",
        "Models & workspace: prompt volume, connector issues, ungrouped models, unassigned users (active users in no group), agent approvals waiting for review, and automation failures.",
        "Groups that need attention open automatically and all-clear groups fold to one summary line. Red rows need attention. Select any signal to open an investigation listing every record behind it, with a filter box to narrow the records.",
      ]),
      sub("Audit Insights"),
      list([
        "Audit Insights charts the trends behind the signals for your organization. Choose a 7 days, 14 days, or 30 days range; the summary line counts the audit events and security alerts in range.",
        "Audit events by day stacks info, warning, and critical events. Security alerts by day draws DLP and behavior alerts as two lines, and Alert breakdown ranks alerts By rule or By person with their open and acknowledged counts.",
        "Most active people ranks who is acting, Activity by area groups events into areas such as Chat, Sign-in & identity, and Administration, and Activity by hour shades the hours outside 7 AM–7 PM in your local time.",
        "Select any bar, point, or row to open the same investigation view with the records behind it. If the loaded history reaches its page limit, a note says earlier days may be incomplete.",
      ]),
      sub("Sections below the dashboard"),
      list([
        "Recent Governance Activity: the current tenant snapshot for identity, user, model, and connector posture: how many SSO configurations are enforced, how many users are active, and how many connectors are enabled.",
        "User Prompt Activity: drill into saved prompts from this organization's admins and users and their model responses by person, thread, model, and timestamp, scoped by the section's own user and date filter.",
        "Security Alerts: DLP and malicious-behavior flags raised from admin and user prompts, shown with redacted snippets for review. Click Acknowledge once an alert is handled, or Reopen if it needs another look.",
        "Audit Trail: the tenant's append-only transaction log, newest first. Its toolbar has a severity select, an action-category select, and a search box (Search actions, people, targets…) that narrow the rows together; the trail's Export writes exactly the rows you are looking at. Click Refresh to reload it straight from the admin audit API.",
      ]),
      note(
        "info",
        "Security alerts fire on real prompt content, such as payment card numbers, shared credentials, and prompt-injection attempts, but show only redacted snippets, so reviewing an alert never re-exposes the sensitive value itself.",
      ),
      lesson("admin", "admin-audit"),
    ],
  },
  {
    id: "admin-alerts",
    part: "admin",
    minRole: "admin",
    title: "Alerts",
    summary: "Watch rules over audit activity, and honest delivery statuses for every alert.",
    blocks: [
      p(
        "The Alerts tab turns audit activity into notifications. It has three panels: Email Delivery, Alert Rules, and Alert Deliveries. Every alert is always logged in-app regardless of email — email is a delivery channel, not the record.",
      ),
      sub("Email Delivery"),
      p(
        "For organization administrators this panel is a read-only status: it reports whether email delivery is configured at the service level. If email is not configured, rules still work — their alerts are logged in-app and the delivery log says so honestly.",
      ),
      sub("Alert Rules"),
      list([
        "Click Prompt-injection template to start from a rule that watches prompt-injection, system-prompt extraction, and credential-extraction attempts; Suspicious-activity template for security flags and elevated-severity events; Support-reports template for new reports people send from Help, their replies, and reopened reports; or New rule to build one from scratch. A template only fills in the form; nothing is saved until you click Create Rule.",
        "A rule has: a name; Action patterns — exact audit actions or prefixes such as security.* or admin.user_deleted; a Minimum severity; an optional Watched user; a threshold — how many matches within a time window before it fires; a cooldown between alerts; and email recipients. Leave recipients empty and the alert is in-app only.",
        "Only these detections narrows a rule to prompts flagged by specific detectors: Prompt injection, System-prompt extraction, Credential extraction, API key or token shared, Private key shared, Password shared, US Social Security number, and Payment card number. Leave all unchecked to match every event the action patterns allow. A rule that could never fire is refused with an explanation when you save it.",
        "Alert emails name the rule and the detection but never include the flagged prompt text.",
        "Rules you create here watch this organization's admin and user audit activity.",
      ]),
      sub("Alert Deliveries"),
      p(
        "Every alert trigger is listed with its real delivery status: sent, queued, failed with the actual SMTP error, email not configured, or logged in-app. Export downloads the log as an Excel workbook or a CSV file, archived deliveries included. Click Archive on a delivery to clear it from the default view — its history is kept, and Show archived reveals archived deliveries so you can review or Restore them. Tenant admins can archive their tenant's deliveries only.",
      ),
      lesson("admin", "admin-alerts"),
    ],
  },

  /* ------------------------------------------------------------------ owner */
  {
    id: "owner-overview",
    part: "owner",
    minRole: "owner",
    title: "Opening the Platform owner console",
    summary: "The highest access level, its seven tabs, and the role ceilings.",
    blocks: [
      steps([
        "Select your name at the bottom of the sidebar, then click Platform owner console (building icon) in the account drawer's Workspace section. (Only platform owners see it.)",
        "The console has seven tabs: Org Settings, Models, Providers, Analytics, Reports, Audit, and Alerts. Org Settings holds organization configuration; API keys live on each provider's card under Providers.",
      ]),
      p("Keep the three role ceilings in mind — they explain who can touch what across the entire platform:"),
      table(
        ["Role", "What it controls"],
        [
          ["Platform owner", "Providers, API keys and secrets, the connector ceiling, organization model availability, SSO, branding, policies, usage budgets, platform updates, alert email, sharing reports with the maintainers, and removing admins. The highest level."],
          ["Admin", "Tenant users, groups, connectors, response actions, tenant model access, and support tickets — always inside the boundaries the owner sets."],
          ["User", "Chat, drafts, assigned agents, and whatever models and sources their groups allow."],
        ],
      ),
      note(
        "info",
        "First-run setup: when no active platform owner exists yet, the sign-in screen shows “Create the first platform owner” — enter a display name, email, and a password of at least 12 characters. This screen never appears again once an owner exists.",
      ),
      note(
        "tip",
        "The Documentation button opens owner walkthroughs and this PDF. Its Admin documentation and Chat help links open the other role libraries. Interactive platform guide opens the public digital walkthrough at https://aperturechat.com/guide.html in a new tab for additional platform setup and configuration guidance.",
      ),
    ],
  },
  {
    id: "owner-first-run",
    part: "owner",
    minRole: "owner",
    title: "First-run setup: from owner account to a working team",
    summary: "Create the first owner, connect a model, and verify access before inviting the team.",
    blocks: [
      note("info", "Before inviting a team, verify the intended provider, enabled models, group memberships, and model grants. Test each intended user role; a working owner account does not prove that a standard user has access."),
      p("Use Providers and Models for service configuration, then Admin Console → Model Access and Groups for tenant access. Use Org Settings for SSO, branding, connector availability, policy, and budgets."),
      lesson("owner", "owner-first-workspace"),
    ],
  },
  {
    id: "owner-providers",
    part: "owner",
    minRole: "owner",
    title: "Providers",
    summary: "Register model gateways, read connection health, and sync catalogs.",
    blocks: [
      sub("Kind-driven defaults"),
      list([
        "Picking a kind prefills sensible connection defaults. azure-foundry uses the inference endpoint https://{resource}.services.ai.azure.com/models with api-key authentication; gcp routes through Google's OpenAI-compatibility endpoint for Gemini models.",
        "The Catalog scope row appears only on openrouter providers: choose between the zero-data-retention (ZDR) filtered list and the key-scoped model list.",
      ]),
      note("info", "A provider is not usable until it has an active key in its vault — open API Keys on the card and add the key next."),
      lesson("owner", "provider-setup"),
    ],
  },
  {
    id: "owner-vault",
    part: "owner",
    minRole: "owner",
    title: "API Key Vault",
    summary: "Each provider card vaults its own secrets; reveal, replace, or delete them.",
    blocks: [
      p(
        "Each provider's secrets live in a vault attached to its own card — there is no separate keys tab. Open the Providers tab and click API Keys on a card to expand its API Key Vault panel.",
      ),
      list([
        "Reveal — opens the Vault reveal dialog, which shows the secret with a Copy key button and a Done button to hide it again. Expired keys cannot be revealed.",
        "Replace — swaps in a new provider-generated secret in place.",
        "Delete — removes the key.",
      ]),
      p("Reveals, replacements, and deletes write through the platform API, so the audit trail stays complete."),
      lesson("owner", "api-key-vault"),
    ],
  },
  {
    id: "owner-models",
    part: "owner",
    minRole: "owner",
    title: "Models: organization availability",
    summary: "The organization ceiling — control which synced models tenants can route to.",
    blocks: [
      note(
        "info",
        "Newly synced models arrive disabled with no group access. After a sync, switch the filter to Disabled, review the new arrivals, and enable only the routes the organization has actually approved. If the Default group for enabled models policy is on (see “Policies”), enabling a model automatically attaches the protected Default Users group so users see it without a second step.",
      ),
      lesson("owner", "model-availability"),
    ],
  },
  {
    id: "owner-org-users",
    part: "owner",
    minRole: "owner",
    title: "Org Settings: users and role boundaries",
    summary: "Create accounts at any level, set passwords, and rely on the account floors.",
    blocks: [
      p(
        "The Org Settings tab gathers organization-level controls: roles and accounts, single sign-on, branding, policies and budgets, platform connectors, and search index readiness. Most sections start collapsed behind a descriptive header; click a header (or its chevron) to expand it. Search index starts open. Expand Role Boundary for the account tools.",
      ),
      sub("Setting a password"),
      p(
        "The key button on a row opens the same dialog admins use — “Set a password for” that person. Type a password or click Generate for a strong random one, optionally mark it a Temporary password so they must choose their own at first sign-in, and click Set password. The password is shown only in that dialog — share it over a safe channel.",
      ),
      note(
        "info",
        "Two floors protect the platform. The last active platform owner can never be removed. And at least one active administrator (owner or admin) must always remain — because owners count as administrators, the sole tenant admin is removable while an active owner exists, but the API refuses any removal that would leave no administrator at all.",
      ),
      p(
        "Below the account list, the “Clear separation of duties” callout restates the boundary: platform owners manage provider secrets, owner accounts, admin delegation, SSO baselines, and platform branding.",
      ),
      lesson("owner", "users-roles"),
    ],
  },
  {
    id: "owner-sso",
    part: "owner",
    minRole: "owner",
    title: "Single sign-on: connect any OpenID Connect provider",
    summary: "How sign-in through your identity provider works, and the complete setup loop from app registration to the first signed-in person.",
    blocks: [
      p(
        "Single sign-on sends people to your organization's identity provider to sign in. The provider returns a signed ID token; Aperture Chat verifies its signature, issuer, audience, nonce, and expiry, then opens a session. OpenID Connect (OIDC) is the working sign-in protocol for direct connections. WorkOS AuthKit is an optional alternative that uses your own WorkOS account (see Single sign-on: WorkOS AuthKit). SAML appears in the Protocol list but is deferred and cannot sign anyone in.",
      ),
      table(
        ["Where", "Who", "Use it for"],
        [
          ["Platform owner console › Org Settings › Single Sign-On", "Platform owners", "The organization's main provider: issuer, client, domains, provisioning, the platform authenticator rule, and enforcement."],
          ["Admin console › SSO", "Owners, and admins when Policy Controls allows", "Every provider for the tenant as a card: Test connection, IdP group mapping, enforcement, and extra providers for other domains."],
        ],
      ),
      p(
        "Plan the rollout in this order: register the application and copy its credentials, save and test the connection, sign in a test account, map groups, then enforce SSO only after real sign-ins work. The walkthrough below performs the whole loop with Keycloak; the paths cover Microsoft Entra ID, Okta, and Google Workspace step by step.",
      ),
      lesson("owner", "sso-setup"),
      note(
        "info",
        "The redirect URI is your instance's public address followed by /api/auth/sso/callback. The server builds it from APERTURE_API_BASE_URL, so that setting must be the address people use. If the panel shows a different host, fix the setting before registering the application.",
      ),
    ],
  },
  {
    id: "owner-sso-providers",
    part: "owner",
    minRole: "owner",
    title: "Single sign-on: Microsoft Entra ID, Okta, and Google Workspace",
    summary: "Provider-specific registration, claims, assignment, and the exact issuer to enter for each preset.",
    blocks: [
      p(
        "Each provider names things differently, so each has its own walkthrough. The steps inside the provider's console are shown as instruction cards; the Aperture Chat steps are shown on real screens. Steps that depend on a provider license are marked.",
      ),
      table(
        ["Provider", "Issuer URL to enter", "Groups in the ID token"],
        [
          ["Microsoft Entra ID", "https://login.microsoftonline.com/your-tenant-id/v2.0", "Group object IDs, from Add groups claim (200-group limit)."],
          ["Okta", "https://your-org.okta.com/oauth2/default (or https://your-org.okta.com)", "Group names, from a groups claim on the default custom authorization server."],
          ["Google Workspace", "https://accounts.google.com", "None. Manage workspace groups in the Admin console."],
          ["Keycloak and other OIDC providers", "https://your-host/realms/your-realm (or the provider's issuer)", "Whatever the provider's group mapper sends, such as group names."],
        ],
      ),
      lesson("owner", "sso-entra"),
      lesson("owner", "sso-okta"),
      lesson("owner", "sso-google"),
    ],
  },
  {
    id: "owner-sso-workos",
    part: "owner",
    minRole: "owner",
    title: "Single sign-on: WorkOS AuthKit with your own account",
    summary: "Let WorkOS run the sign-in page and your organizations' SSO connections, using your own WorkOS keys.",
    blocks: [
      p(
        "WorkOS is optional. Choose it when you want WorkOS to run sign-in for you: its hosted AuthKit page, each organization's SAML or OIDC connection, and any other sign-in methods you turn on in the WorkOS dashboard. Aperture Chat has no shared WorkOS account. Every deployment enters its own client ID and API key, so WorkOS bills that deployment, and a deployment that never saves WorkOS keys never contacts WorkOS.",
      ),
      table(
        ["Where", "What you set"],
        [
          ["WorkOS dashboard › API Keys", "The client ID and an API key. Staging and production environments have separate keys."],
          ["WorkOS dashboard › Redirects", "The redirect URI from Single Sign-On, and after saving, the Initiate login URI. Production requires HTTPS."],
          ["WorkOS dashboard › Organizations", "Each organization, its verified domain, and its SSO connection (or an Admin Portal invitation for its IT team)."],
          ["Platform owner console › Org Settings › Single Sign-On", "Protocol WorkOS AuthKit, the client ID, the API key, an optional organization ID, allowed domains, provisioning, and enforcement."],
          ["Admin console › SSO", "The same configuration as a card (Identity provider › WorkOS (AuthKit)), Test connection, and WorkOS role mapping."],
        ],
      ),
      p(
        "At sign-in, Aperture Chat sends the person to WorkOS with a signed state and a PKCE challenge, and passes the email they typed so WorkOS can fill it in. WorkOS returns a one-time code. The server redeems it with your API key, verifies the WorkOS access token against the signing keys WorkOS publishes for your client ID, and then applies the same rules as every provider: allowed domains, verified email, the account's existing identity binding, provisioning, group mapping, the platform authenticator rule, and enforcement.",
      ),
      p(
        "Costs at the time of writing: staging environments are free; in production, AuthKit is free up to 1 million monthly active users, and enterprise SSO connections are billed per connection. Check workos.com/pricing before you plan a rollout.",
      ),
      lesson("owner", "sso-workos"),
      note(
        "info",
        "Group claim switches to roles for WorkOS. WorkOS can assign roles from the identity provider's groups, so map those role slugs to workspace groups in Admin console › SSO. To use one WorkOS account for several workspaces, give each workspace's configuration its own organization ID and allowed domains.",
      ),
      note(
        "warning",
        "Accounts that already signed in through another provider stay bound to that provider's identity. Their first WorkOS sign-in is refused with \"This email now belongs to a different identity at the provider.\" until an administrator resets the account once. Signing out of Aperture Chat does not end the person's WorkOS session.",
      ),
    ],
  },
  {
    id: "owner-sso-security",
    part: "owner",
    minRole: "owner",
    title: "Single sign-on: groups, MFA, enforcement, and recovery",
    summary: "Map identity-provider groups, choose the MFA rule, enforce SSO for your domains, and keep a way back in.",
    blocks: [
      list([
        "Provision new users on first sign-in (JIT) creates an account the first time someone on an allowed domain signs in, with the USER role and the default group. Turn it off to admit only accounts an administrator created first.",
        "Existing accounts on an allowed domain link to the provider the first time that person signs in through SSO. If the provider later presents the same email for a different identity, sign-in stops until an administrator resets the account.",
        "Group mapping makes SSO the owner of membership in each mapped workspace group: the person's membership follows the token's group claim at every sign-in. Groups that are not mapped stay admin-managed.",
        "Require the platform authenticator after SSO: off trusts the identity provider's own MFA; on adds the Aperture Chat authenticator after every SSO sign-in. The Authenticator app, MFA methods, and QR enrollment fields only record information for people; they enforce nothing.",
        "Enforce SSO for these domains refuses local passwords for accounts on the allowed domains. Require SSO for admins under Policy Controls does the same for every tenant admin.",
      ]),
      lesson("owner", "sso-security"),
      sub("Provisioning with SCIM"),
      p(
        "SCIM 2.0 user provisioning is served at https://your-instance.example/scim/v2 (Users, plus a read-only Groups list), and it refuses every request until a bearer token exists. There are two ways to create one, neither in the console yet. For any deployment, a platform owner mints a tenant token with POST /api/platform/tenants/{tenant}/scim-tokens; the response shows the token once, and DELETE on the same path revokes it. A single-tenant deployment may instead set APERTURE_SCIM_BEARER_TOKEN and restart the API. Point the identity provider's SCIM app at the base URL with that bearer token. SCIM creates, updates, and deactivates accounts; people still sign in through OIDC.",
      ),
    ],
  },
  {
    id: "owner-branding",
    part: "owner",
    minRole: "owner",
    title: "Org Settings: platform branding",
    summary: "Rename the product, upload a logo and an icon, and recolor the theme everywhere.",
    blocks: [
      note(
        "info",
        "Branding reaches further than the shell: the same identity feeds the runtime theme colors and the per-tenant install manifest, so the app people add to their phone's home screen carries your name and Icon, not a generic one. Wide sidebars and the sign-in page show the Logo; compact places such as the collapsed sidebar and the browser tab show the Icon. Without uploads, the Aperture Chat wordmark and teal icon are used.",
      ),
      lesson("owner", "branding"),
    ],
  },
  {
    id: "owner-policies",
    part: "owner",
    minRole: "owner",
    title: "Org Settings: policies, budgets, and the connector ceiling",
    summary: "Set the organization ceiling, the workspace usage budget, and which connectors any workspace may use.",
    blocks: [
      sub("Policy Controls"),
      p(
        "Expand Policy Controls in Org Settings when you need it. The first row is not a toggle at all: “Only owners can create platform owners” carries an Always on pill because the platform enforces it unconditionally. Below it are eight real switches:",
      ),
      table(
        ["Policy", "What it allows when on"],
        [
          ["Downstream API access", "Owners and admins can use the platform API downstream; standard users still need the group grant Can use API from their admin."],
          ["Tenant admins can create admins", "Delegates admin creation to tenant admins; off means owner-only."],
          ["Require SSO for admins", "Admin accounts must sign in through SSO, not passwords."],
          ["Tenant admins can manage SSO mappings", "Lets tenant admins edit their tenant's SSO configuration and group mappings."],
          ["Default group for enabled models", "Newly enabled models automatically include the protected Default Users group, so admins do not need a second step per model."],
          ["Users can build their own agents", "The first half of a two-part gate: with this on, admins can grant Can build agents to a group, and those users can build private, self-owned agents. Publishing to the organization stays admin-only. Both halves default off."],
          ["Personalization memory", "Enables the tenant-admin handoff. Admins may then turn memory on for their organization and grant Default Users access. Off locks both downstream controls while preserving saved grants. Admins and owners see counts and purge controls only, never memory content."],
          ["Users can browse the model catalog", "Users can inspect all models enabled for their organization, read availability reasons, and request access where permitted. Off shows only already-usable models and refuses access requests. This does not reveal private prompts or notes."],
        ],
      ),
      note(
        "info",
        "Active policies define the organization ceiling. Tenant admins can only operate inside these boundaries — nothing they configure can exceed them.",
      ),
      sub("Workspace Usage Budget"),
      list([
        "The Workspace Usage Budget panel sets a hard spending ceiling for the whole workspace. Choose the Budget measure — Token allowance (exact provider-reported tokens) or Dollar amount (USD) (exact provider-reported cost) — and the Reset period: Every day, Every week, or Every month, on the UTC calendar (weeks begin Monday).",
        "Enter the limit and click Save budget policy. A limit of 0 means unlimited. The usage card beside the form shows the live count for the current period, split into provider-reported and unreported completions so the number stays honest.",
        "Once the ceiling is spent, further completions are refused until the period resets. Admins can add per-user and per-group allocations beneath this ceiling from their Analytics tab.",
      ]),
      lesson("owner", "policies-connectors"),
      sub("Elastic Analytics"),
      p(
        "The Elastic Analytics panel sends platform activity to your Elastic cluster so it can be searched and monitored in Kibana. Its status line says whether export is connected, paused, or off.",
      ),
      lesson("owner", "elastic-analytics"),
      p(
        "Chat records carry their retention tags and legal holds, and tag, hold, archive, and matter changes follow within about a minute. Deleted chats, users, and documents stay in Elastic flagged as deleted. Operators can instead set APERTURE_ELASTIC_URL or APERTURE_ELASTIC_CLOUD_ID with APERTURE_ELASTIC_API_KEY on the server.",
      ),
    ],
  },
  {
    id: "owner-connectors",
    part: "owner",
    minRole: "owner",
    title: "The connector ceiling",
    summary: "Switch a connector off for every workspace, or allow it again.",
    blocks: [
      p("Connectors are configured per workspace in Admin console → Connections → Connectors, where workspace administrators turn sources on or off, configure and test them, and hide cloud sources from the attach menu (see “Connections: workspace connectors”). As platform owner you open the same panel and also see Off for all on each connector: the deployment-wide ceiling."),
      list([
        "Choose Off for all and confirm “Turn {connector} off for every workspace? Workspace admins can't turn it back on until you allow it again.” The status reads “{connector} is off for every workspace.”",
        "Workspace administrators then see an Off for all workspaces pill and cannot switch it on.",
        "Choose Allow all to lift the ceiling: “{connector} is allowed in every workspace again. Each workspace's own switch decides whether it is on.”",
      ]),
      note("info", "Google, Microsoft, Box, and iManage chat attachments use each signed-in user's delegated source account. Shared knowledge-sync credentials do not replace that sign-in or bypass source permissions. Users keep their Connect action in the attach menu."),
    ],
  },
  {
    id: "owner-search-index",
    part: "owner",
    minRole: "owner",
    title: "Org Settings: search index readiness",
    summary: "Review index coverage and rebuild from live records when search needs maintenance.",
    blocks: [
      note("info", "If indexing is disabled for this deployment, the panel explains that searches scan records on each request and disables Rebuild index. An index entry count is a coverage signal, not a count of items every user may access."),
      lesson("owner", "search-index"),
    ],
  },
  {
    id: "owner-platform-updates",
    part: "owner",
    minRole: "owner",
    title: "Review and install a platform release",
    summary: "Use the owner-only sidebar update notice to review release notes, install when available, and verify the reported result.",
    blocks: [
      p("For platform owners, the sidebar says Release available followed by a version when the updater is unavailable, and Update to followed by a version only when it is ready. It can also show an active update or a recent undismissed result. Tenant administrators and users do not receive this control. The current version comes from the running build; a stale deployment version setting does not establish which build is running."),
      steps([
        "When the update row appears, hover over or focus it to read release highlights and the current version. Click it to open the update dialog.",
        "Review What this update brings, and use Show full release notes or Release page when offered. Check the Release list checked timestamp and any error. Check again requests a fresh release list when no update is running.",
        "Read How the update runs before proceeding. Installation restarts the API and web app, so arrange an appropriate interruption window and follow the deployment's backup procedure.",
        "Choose Install followed by the target version only when ready. The button is available when the updater service is configured and connected. If the dialog shows Manual install on this deployment or an offline-updater message, follow those deployment instructions instead. A fresh VPS can use the release bundle installer to prepare private configuration and a stable project, then pull, start, and health-check the stack. Existing installations need the documented one-time API and updater-sidecar configuration in the same project; do not run a fresh-install workflow over existing data. Forks use their own repository release source by default. See the repository Docker release guide for the exact commands and prerequisites.",
        "Follow the recorded progress through downloading, restarting, and verifying. Show updater log opens available detail. Closing the dialog does not cancel an update that has already started.",
        "After Update installed, choose Reload now to load the new web build, then verify the workspace. If the result is Update failed or Update rolled back, inspect the reported details before using an offered Retry action. Dismiss hides a finished result; it does not install or repair a release.",
      ]),
      note("info", "A release check or accepted install request is not a completed update. During an active run the API may be temporarily unreachable; the dialog continues polling. Wait for the reported outcome and verify the refreshed application before treating the release as complete."),
    ],
  },
  {
    id: "owner-retention",
    part: "owner",
    minRole: "owner",
    title: "Organization retention and tagging",
    summary: "Set the tagging policy and govern conversations within owner access.",
    blocks: [
      p("In Platform owner console, open Audit, expand Data Retention, and choose Schedule and rules. The default is Forever, with automatic deletion off. Use the duration slider, review window, client and matter sources, and Preview effect exactly as described in the administrator retention chapter. Deployment never activates an existing metadata-only policy."),
      note("warning", "A suggested client or sensitive-data label is not a confirmed retention source. Automatic cleanup covers saved chats, linked uploads and image previews, search entries, and chat feedback. Draft documents, learned memories, audit and usage records, generated-media storage, backups, external providers, and exported files have separate lifecycles; this control is not a complete client-erasure or regulatory-compliance guarantee."),
      lesson("owner", "owner-retention"),
    ],
  },
  {
    id: "owner-analytics",
    part: "owner",
    minRole: "owner",
    title: "Analytics: runtime, feedback, activity, and usage",
    summary: "Authoritative execution timestamps, feedback, prompt volume, and per-user usage.",
    blocks: [
      p(
        "The Analytics tab carries four panels, and each panel scopes itself: a filter row at the top of every section pairs user checkboxes with a date range and its presets (All, Today, Week, 30 days), so narrowing one section never hides data in another. The filter's counter reads how many records the scope selected — for example “99 of 99 records”. Three panels carry their own Export button, and each one opens an independent popover for the file type and date range, so a file contains exactly the rows you chose.",
      ),
      list([
        "Runtime Clock Metadata — authoritative execution timestamps captured from chat and draft completion audit events, not client guesses. The scorecards total the runtime events, split between main chat completions and draft generation and revision calls, and each event lists who ran it, which provider served it, how many messages were involved, and the exact client start time.",
        "Chat Feedback Analytics — response-level thumbs up and thumbs down signals submitted from chat actions, totaled by sentiment.",
        "Model Activity — saved prompt volume by model, date, and user for its filter's scope, drawn as “Prompts by model”, “Prompt trend”, and “Users by prompt activity”.",
        "User Usage — durable per-user usage from real completions across chat, drafts, agents, automations, and the API gateway, with provider-reported token counts only. The owner view is the complete one: its user filter reads All owners, admins, and users — unlike the admin console's version, which excludes platform-owner usage. The Usage by user section at the bottom ranks everyone in a contained, scrollable list; tick people in its filter — or click a row to add or remove them — to focus the whole panel on them.",
      ]),
      lesson("owner", "runtime-analytics"),
    ],
  },
  {
    id: "owner-reports-sharing",
    part: "owner",
    minRole: "owner",
    title: "Reports: share tickets with the Aperture Chat maintainers",
    summary: "Work tickets across the platform and send redacted copies to the maintainers' community hub.",
    blocks: [
      p("Platform owner console → Reports has Tickets, Community hub, and Settings. Tickets works like the administrators' Reports tab (see “Reports: work support tickets”), across every workspace, and adds a card for sharing a ticket with the Aperture Chat maintainers so it can be tracked as a GitHub issue — without a GitHub account on this platform."),
      sub("Choose how sharing works"),
      list([
        "In Settings → Sharing with the Aperture Chat maintainers, choose Review each report (recommended: nothing leaves until an owner reviews the redacted text and sends it), Share automatically (every new report except security concerns is redacted and sent), or Off (reports stay on this platform).",
        "Check connection confirms the community hub is accepting reports. Security concerns are never shared, and screenshots never leave this platform; the deployment is identified to the hub only by an anonymous ID.",
        "Support assistant picks a model that can help rewrite reports; Updates for the people who report can email reporters when support replies or changes the status.",
      ]),
      sub("Share one ticket"),
      list([
        "Open the ticket and choose Share with maintainers. Edit the redacted title and text; Rewrite with AI makes an extra privacy pass with the support assistant model.",
        "Expand Preview the GitHub issue to read exactly what will be filed, then choose Send to maintainers. The card then shows the shared copy's status, and the reporter sees it in My reports.",
        "For a security concern the button reads Report privately and offers a private security advisory instead of a public issue.",
      ]),
      note("info", "Community hub and Accept reports from other deployments are for the project's own deployment, which holds the GitHub connection and files the issues. Most platforms leave them off."),
      lesson("owner", "owner-reports-sharing"),
    ],
  },
  {
    id: "owner-automation-readiness",
    part: "owner",
    minRole: "owner",
    title: "Automation readiness and governance",
    summary: "The owner-level controls that make scheduled model chains reliable.",
    blocks: [
      p(
        "Automations depend on the same governance stack as chat: provider health, vaulted keys, enabled models, tenant group grants, connector policy, and the workspace usage budget. Owners do not usually build every tenant's automation, but they set the ceiling that determines whether scheduled runs can work at all.",
      ),
      steps([
        "In Providers, confirm each gateway a schedule depends on shows Connected — not Needs key, and not Adapter needed (a Bedrock provider registers but cannot serve runs until its adapter ships).",
        "Open API Keys on each provider card and replace invalid or expired keys before teams build scheduled workflows around them.",
        "In Models, enable only the routes the organization has reviewed — newly synced models start disabled, and disabled models never flow to tenant admins or user automations.",
        "In Org Settings → Connectors, configure and test the shared sources a schedule needs and keep their enable switches aligned with approved use. Check the Workspace Usage Budget: once the ceiling is spent, completions — scheduled ones included — are refused (the API answers with HTTP 429) until the period resets, and a refused run is recorded as failed rather than retried automatically.",
        "In Analytics and Audit, review automation-related chat/runtime events the same way you review normal completions: who ran it, which provider served it, and whether the run produced the expected output.",
      ]),
      note(
        "tip",
        "For a new deployment, include one automation smoke test: create a weekly one-step run on an approved model, press Run now, confirm the transcript succeeds, then restart the API and verify the automation card and last-run status persist.",
      ),
    ],
  },
  {
    id: "owner-audit",
    part: "owner",
    minRole: "owner",
    title: "Audit: owner governance signals",
    summary: "Grouped signals, Audit Insights trends, prompt monitoring, security alerts, and the platform trail.",
    blocks: [
      p(
        "The Audit tab opens on Owner Audit and Audit Insights; the sections below start collapsed, and clicking a section header expands it. User Prompt Activity, Security Alerts, and the Audit Trail each carry their own filter row pairing user checkboxes with a date range, so one section's scope never narrows another. The Export buttons produce Excel or CSV files of exactly the filtered rows, with actor columns, so every exported row names who acted.",
      ),
      sub("Owner Audit signals"),
      p(
        "The banner reads, for example, “8 of 24 signals need attention”. Expand all, Collapse all, and the List and Cards switch work as described in the Administrator Guide. The owner board has four groups:",
      ),
      table(
        ["Group", "Signals"],
        [
          ["Security signals", "Critical events, warning events, after-hours changes, the prompt watchlist, alert response (median time to acknowledge), and failed operations."],
          ["Identity & access", "Privileged owners, role changes, password-only admins (tenant admins not using SSO), access requests, credential changes, and accounts that never signed in."],
          ["Providers & secrets", "Provider posture, expired keys, keys expiring soon, vault metadata, stale syncs, and providers failing their live validation."],
          ["Models, connectors & automations", "The model ceiling, Connectors, unscoped models, agent approvals awaiting review, connector issues, and automation failures."],
        ],
      ),
      p(
        "Groups with issues open automatically and red rows need attention. Select any signal to open an investigation with every record behind it.",
      ),
      sub("Audit Insights"),
      p(
        "Audit Insights charts platform-wide trends over 7, 14, or 30 days: audit events by day and severity, security alerts by day, an alert breakdown by rule or by person, the most active people, activity by area, and activity by hour with after-hours time shaded. Selecting any bar, point, or row opens the investigation view with the matching records and a filter box.",
      ),
      sub("Sections below the dashboard"),
      list([
        "Recent Governance Activity lists the latest owner-relevant events from the current snapshot — model availability reviews, provider catalog status, vault metadata, Connector availability, and Agent approval activity — so exceptions become follow-ups instead of surprises.",
        "User Prompt Activity drills into saved user prompts by person, thread, model, and timestamp — the owner-scope view of what is actually being asked across the platform, narrowed by its own user and date filter.",
        "Security Alerts lists DLP and malicious-behavior flags raised from actual prompts, with redacted snippets for review and Acknowledge / Reopen actions, scoped by its own filter row.",
        "The Audit Trail is the append-only transaction log of platform and tenant mutations, newest first. On top of its user and date filter, its toolbar has a severity select, an action-category select, and a search box (Search actions, people, targets…) that narrow the rows together.",
      ]),
      note(
        "tip",
        "Start with the groups that open on their own. Anything unexpected, such as an expired key or an unscoped model, has a matching tab in this console where you can fix it, and this guide's matching section tells you how.",
      ),
      lesson("owner", "owner-audit"),
    ],
  },
  {
    id: "owner-alerts",
    part: "owner",
    minRole: "owner",
    title: "Alerts: email delivery and platform-wide rules",
    summary: "Configure SMTP once, watch platform-wide activity, and read honest delivery logs.",
    blocks: [
      p(
        "The owner Alerts tab is the full version of the alerting station: you own the email configuration, your rules watch platform-wide audit activity, and every rule in the organization is listed with its scope. Alerts are always logged in-app regardless of email.",
      ),
      sub("Email Delivery: configuring SMTP"),
      note(
        "info",
        "The relay's TLS certificate is verified, so a relay presenting a self-signed or mismatched certificate is refused rather than trusted. Failed sends are retried with growing delays instead of every scheduler pass.",
      ),
      sub("Alert Rules"),
      list([
        "Rules work exactly as described in the Administrator Guide — Prompt-injection template, Suspicious-activity template, Support-reports template, or New rule, with action patterns, a Minimum severity, an optional Watched user, a threshold within a window, a cooldown, email recipients (empty recipients means in-app only), and Only these detections to narrow a rule to specific prompt detectors.",
        "Owner rules are platform-wide: they watch audit activity across the whole organization, including owner actions. Tenant rules created by admins appear in the same list, each labeled with its scope, so you always see the full alerting picture.",
      ]),
      sub("Alert Deliveries"),
      p(
        "Every alert trigger is listed with its real delivery status — sent, queued, failed with the actual SMTP error, email not configured, or logged in-app — and Export downloads the log as an Excel workbook or a CSV file, archived deliveries included. Click Archive on a delivery to clear it from the default view without deleting its history; Show archived reveals archived deliveries for review or Restore. Owners can archive any delivery, platform-scope ones included.",
      ),
      lesson("owner", "owner-alerts"),
    ],
  },
];

const ROLE_RANK = { user: 0, admin: 1, owner: 2 };

const GUIDES = {
  user: {
    file: "aperture-user-guide",
    docTitle: "User Guide",
    badge: "For every user",
    subtitle:
      "Everything you need to work in Aperture Chat: chat, model access, personalization memory, documents and decks (including Word and PDF files, templates, and the slide editor), account sync, agents, knowledge and tools, automations, search, account security, and reporting a problem. No prior knowledge assumed.",
  },
  admin: {
    file: "aperture-admin-guide",
    docTitle: "Administrator Guide",
    badge: "For workspace administrators",
    subtitle:
      "The complete User Guide, plus the Admin console: accounts, groups, model access requests and diagnostics, workspace connectors, response actions, single sign-on, analytics, token budgets, support tickets, personal data protection, training datasets, the tenant audit trail, and alerts. No prior knowledge assumed.",
  },
  owner: {
    file: "aperture-owner-guide",
    docTitle: "Platform Owner Guide",
    badge: "For platform owners",
    subtitle:
      "The complete User and Administrator Guides, plus first-run guidance, providers, the connector ceiling, the API key vault, organization model availability, SSO and MFA policy, branding, search indexing, budgets, Elastic export, releases, analytics, sharing reports with the maintainers, audit, and alerts. Personal data protection and training datasets are covered in the Administrator part. No prior knowledge assumed.",
  },
};

function sectionsForRole(role) {
  const rank = ROLE_RANK[role];
  return SECTIONS.filter((section) => ROLE_RANK[section.minRole] <= rank);
}

function partsForRole(role) {
  const rank = ROLE_RANK[role];
  return PARTS.filter((part) => ROLE_RANK[part.minRole] <= rank);
}

module.exports = { GUIDES, PARTS, SECTIONS, sectionsForRole, partsForRole };
