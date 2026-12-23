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
        "Aperture Chat is your organization's AI workspace. Use it to chat with approved models, draft documents, slide decks, and spreadsheets, search your organization's files, and schedule recurring tasks. Whenever an answer draws on your files, the web, or connected tools, you can inspect its sources and step-by-step work trace.",
      ),
      p(
        "This guide explains where to look and what to choose. Words in bold — like Save version — match the labels on screen. If a step says “hover”, rest your pointer on the item without clicking; controls that offer extra help show it nearby.",
      ),
      sub("How walkthroughs work"),
      p(
        "Select Help above your name in the sidebar, then scroll below My reports and pick a topic under Learn. Use Fullscreen video whenever you want a closer look at smaller controls — each step starts with the full screen and zooms in on the area being highlighted. Before you sign in, you can also open the sign-in walkthrough from Watch the access walkthrough on the sign-in page.",
      ),
      table(
        ["In each walkthrough box", "What it gives you"],
        [
          ["Before you begin", "The permissions, earlier setup, or outside account details you need before starting."],
          ["Step by step", "Every step in order, using the exact button and menu names on screen. When there is more than one way to complete a task — such as choosing a sign-in service or device — each option has its own list."],
          ["Check that it worked", "What you should see on screen once everything is set up."],
          ["Troubleshooting", "Error messages you might see — quoted exactly as they appear — and how to resolve each one."],
        ],
      ),
      p(
        "Screenshots and examples use sample accounts, so names, numbers, permissions, and layouts may look slightly different in your workspace — just match the labels on screen. When you are testing whether access is restricted, seeing a blocked or denied message is the expected result. After saving any new connection or integration, always run the verification check to make sure it actually works.",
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
        "If something isn't set up yet — such as an unconfigured connection or a model that hasn't been enabled — the screen will tell you clearly. Reach out to your administrator if you need access to an account, model, or connected source (administrators configure workspace sources in Admin console → Connections).",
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
        "If your organization uses single sign-on (SSO), entering your email reveals Continue with SSO. Click it to sign in through your organization's usual sign-in page (such as Microsoft, Google, or WorkOS), and you'll be brought straight back into Aperture Chat.",
        "When both methods are offered, choose Organization SSO or Email & password. The password field appears in Email & password mode; enter your password and click Sign in. Pressing Enter submits the method you selected.",
      ]),
      note(
        "info",
        "If both SSO and a password are available, either works. If your organization requires SSO for your email domain, password sign-in is turned off — use the SSO button instead.",
      ),
      note(
        "info",
        "If you see an unexpected error message — for example, that your email domain isn't set up for SSO — copy the message and share it with your administrator so they can help.",
      ),
      lesson("user", "access-and-sign-in"),
    ],
  },
  {
    id: "request-access",
    part: "basics",
    minRole: "user",
    title: "Request access and finish your first sign-in",
    summary: "Ask for access, see what happens next, and sign in for the first time.",
    blocks: [
      steps([
        "On the sign-in screen, choose Request access. Enter your first name, last name, and work email, then submit the form.",
        "The Request received screen confirms your request was submitted. If your email is new to the workspace, an administrator will review it. Note that submitting this form does not automatically send you an email or create a password.",
        "Check in with your administrator for an update. Once they approve your account, they'll share the workspace link and let you know whether to sign in with SSO or a temporary password.",
        "Choose Back to sign in — your email will still be filled in — and sign in using the method your administrator gave you.",
        "If you received a temporary password, sign in with it and you'll be prompted to Set a new password. Enter a new password of at least 12 characters twice to confirm. Once saved, you'll stay signed in here and any older sessions on other devices will be signed out for security.",
        "If prompted, complete two-step verification with your authenticator app. Once you're in the workspace, pick an available model and send a quick first message. If no models appear, ask your administrator to check your account and group permissions.",
      ]),
      note("info", "Submitting a second access request won't approve your account or reset an existing password. Click Trouble signing in for help: reach out to your administrator to reset a workspace password, or use your company's sign-in portal if you sign in with SSO. If the sign-in screen can't connect, click Retry connection."),
    ],
  },
  {
    id: "two-step-verification",
    part: "basics",
    minRole: "user",
    title: "Two-step verification and recovery codes",
    summary: "Set up an authenticator app, verify your sign-ins, and keep recovery codes safe.",
    blocks: [
      p("If you sign in with a workspace password and want to turn on two-step verification, click your name at the bottom left to open your account menu, find Security, choose Manage security, and select Set up authenticator. Confirm your current password, scan the QR code (or enter the setup key) in your authenticator app, check the box confirming you added it, and click Verify authenticator with the current six-digit code. Finally, copy your one-time recovery codes to a safe place — such as a password manager — confirm you've saved them, and click Done. Be sure to paste and save those codes before closing the panel, since copying only puts them on your clipboard."),
      list([
        "If you're asked to set up two-step verification while signing in, click Begin authenticator setup, then scan the QR code or enter the setup key in your authenticator app.",
        "Check the confirmation box, enter the current six-digit Authenticator code from your app, and choose Verify and turn on before the setup window times out.",
        "Click Copy recovery codes and store them somewhere private, like a password manager — they aren't downloaded automatically. Each code works once if you don't have your authenticator handy. Keep them private and never include them in screenshots or support requests.",
        "Next time you sign in, enter the six-digit code from your authenticator app. If you don't have your device, choose Use a recovery code instead to sign in with one of your saved codes.",
        "If you cancel setup or the verification code times out, you won't be signed in — just head back to the sign-in screen and try again.",
      ]),
      p("Once two-step verification is on, your Security settings show how many recovery codes you have left. To generate a fresh batch, choose Replace recovery codes and confirm with a current authenticator code or an unused recovery code. Your old codes stop working right away, so be sure to save the new ones before closing the window."),
      p("If your organization allows optional verification, you'll see Turn off verification. Confirm with an authenticator or recovery code to disable it — you'll be signed out automatically afterward. If your organization requires two-step verification, this option won't appear."),
      p("If you lose access to both your authenticator app and all unused recovery codes, reach out to your administrator to verify your identity and regain access — resetting your password alone won't turn off two-step verification. If your verification comes from your company's SSO service (like Microsoft or Google), use that service's account recovery instead."),
      note("tip", "Enter the code currently showing for this workspace in your authenticator app — if it refreshes while you're typing, use the new one. If you hit a temporary wait period after several tries, let the timer finish before trying again. If the Security panel doesn't load, choose Try again. Never paste setup keys or recovery codes into shared documents, recordings, or support tickets."),
      note("info", "If you sign in with SSO, you manage your own authenticator through your company's sign-in provider (such as Microsoft or Google), which may also prompt you for verification when you sign in. The steps above apply specifically to Aperture Chat's built-in authenticator."),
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
      p("On your first visit, the Getting started card shows what's ready for your account and what to do next. Choose Open quick-start guide to browse user help (administrators also see Open admin guide and Manage access). If no AI models are available yet, follow the suggested setup step — or ask your administrator to grant you model access before starting your first chat."),
      p("This card stays visible until you choose I'll explore on my own (or Dismiss welcome), so you can take your time reviewing it. You can always reopen these guides later from Help or console Documentation."),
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
      p("You can navigate with your keyboard using Tab and Shift+Tab to move between controls, and Enter or Space to select them. When a pop-up window opens, your keyboard stays inside it until you choose Close, Cancel, or press Escape. Whenever an action is permanent, you'll see a confirmation warning first."),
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
      p("Your browser's address bar updates as you move between views and tabs, so Back and Forward work just as you'd expect. You can bookmark a chat or draft to return to it quickly, and links stay private — sending someone a link never shares your content or gives them access they don't already have."),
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
        "A dot beside a chat means there's a new reply you haven't read yet. Your read status syncs across browsers and devices.",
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
        "Results are grouped by type, with chats listed first, matching words highlighted, and archived chats clearly labeled. Saved documents and decks open directly in their editor.",
        "Hover over or move your keyboard selection to a chat or draft result to see a quick preview. From a chat result, you can also file it in a folder, pin it, or archive and restore it right away.",
        "Click a result to open it, or use Up and Down followed by Enter. A document opens at the page that matched, and a draft, review, agent, or automation opens on its own screen. Escape closes search. Recently opened results are available when the query is empty.",
        "Type words in any order, with or without accents. Names that match are listed before items that only mention the words.",
      ]),
      sub("Commands and saved work"),
      p("Commands appear in their own section below search results. Type > at the start of the search box to see quick actions available to your account, then keep typing to filter them. (Inside a chat message, typing > does something different — it lets you run an automation with that message.)"),
      note(
        "info",
        "Search only shows work your account has permission to see. If you see Indexing your workspace, some recent items may still be loading — give it a moment and try again. If something doesn't turn up right away, it hasn't necessarily been deleted: changes saved only on your current device won't appear in search until they're saved to your account.",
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
      p("You can browse models with your arrow keys (or Home and End), or start typing a model's name and press Enter to select it. Click the star next to any model to make it your default for new chats — a filled star shows your current default. Clicking a model without clicking its star switches the model for this chat only. Drafts keeps its own separate default model, which you can star in the Drafts model picker."),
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
    summary: "See why a model isn't available, request access when allowed, and track your request.",
    blocks: [
      list([
        "Open the model picker at the top of chat and choose Why isn't a model listed? (If no models are available yet, click No models available to open the same list.)",
        "Models in your organization groups models into Usable now and Not available to you. Check the note next to any unavailable model: Locked means your account doesn't have permission to use it yet, while Provider offline means you do have access, but the model service is currently down.",
        "Where Request access is available, click it to ask an administrator for permission. Your administrator will review the request before the model becomes available.",
        "While your request is waiting for review, you'll see the date you sent it and a Withdraw request option. Once your administrator approves it, click Refresh model access and choose the model from the chat picker.",
      ]),
      note("info", "Depending on your organization's settings, you may only see models you already have access to. If a model is unavailable and can't be requested, check the reason shown or ask your administrator. If a model says Provider offline, a platform owner needs to restore the service — no new access request is needed."),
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
        "While the assistant prepares a reply, a live status appears above the answer showing a timer, each step as it runs, and what's happening next.",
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
        "When a reply includes a diagram (such as a flowchart or sequence diagram), it appears as a visual figure rather than raw code. The toolbar offers Copy for the diagram source, PNG and SVG to download it as an image, and Code to switch between the drawing and its source text.",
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
        "You'll see a small token count under a reply only when the model provider reports the exact figure — Aperture Chat never displays guesswork in place of real numbers.",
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
      p("On the Resources tab, search by name or pick a category: Knowledge bases, Knowledge files, Connections, Prompts, Agents, Skill files, Automations, or All resources. Click Back to return to the category list — any category with active selections shows a count. Selected connections and automations display a checkmark; click one again to deselect it. If a list appears empty or fails to load, check the message shown before trying again. Click Typing shortcuts at the bottom of the tab for a quick cheat sheet of all five symbols."),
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
        "If a source you expect isn't listed or isn't set up yet, ask your administrator — they manage workspace sources in Admin console → Connections. When you click Connect in the attach menu, you're only connecting your own personal account to that service.",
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
      p("On the Reply settings tab, Stream replies lets you choose whether answers appear word by word as they're written or all at once when finished. The Resources tab opens the searchable resource picker. Keep in mind that these options control how your next reply runs — they won't unlock a model or source your account doesn't already have access to."),
      lesson("user", "send-options"),
    ],
  },
  {
    id: "session-details",
    part: "chat",
    minRole: "user",
    title: "Session details and sources",
    summary: "Token usage, active tools, cited sources, and symbol shortcuts for the current chat.",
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
      p("The Context window meter shows how much of the model's conversation memory this chat has used. For older chats without provider figures, it shows an approximate estimate (≈) based on message length, while Tokens used always reflects exact provider reports. Once the context window gets full, start a new chat and carry over any key details you need."),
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
      note("info", "Older files uploaded before document previews were added open as extracted text instead of original pages, and don't include a Download original button. You can still read the cited passage; if you'd like full page previews, ask whoever manages the knowledge base to re-upload the file and remove the older copy."),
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
          ["A note in the rating box about a de-identified copy", "Your organization saves rated answers to help improve future models. Personal details are removed before saving, and the copy is never sent to a model provider."],
        ],
      ),
      note(
        "info",
        "Automatic concealment detects structured data by its format (such as SSNs, card numbers, and phone numbers). It doesn't catch people's names or written descriptions of personal details, and it doesn't modify drafts or uploaded files — follow your organization's guidelines when handling those.",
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
      note("info", "If the model picker says No models connected, AI features (like drafting, renaming, and inline edits) won't be available, though you can still edit manually, import files, save versions, and export. Ask your administrator for model access, or follow your setup guide if you manage the workspace."),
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
      p("Tell the assistant what to change — for example, shorten a section, adjust the tone, or apply a template. By default, revisions build on your current document; if you'd like to start fresh, ask it to start over or replace the draft. Your instructions stay in the assistant pane rather than appearing inside your document, and you can always use Undo or restore a saved version if a change isn't what you wanted."),
      p("Ask for page layout in plain words, such as “Times New Roman 12, double spaced, 1-inch margins”, and the editor applies it to the page setup directly, with no model call. The rail says Applied … Nothing was rewritten., and the change is one step you can undo. “Templates and page layout” covers templates and layout requests together."),
      p("For an existing paper, Assistant settings → Apply MLA layout sets up double-spaced 12-point Times New Roman, a student heading, a centered title, proper indents, and a separate Works Cited page — all without rewriting your words, and reversible with Undo. Just remember to fill in your own heading details and double-check your quotes and citations, since layout formatting doesn't verify sources."),
      p("The page navigator shows your current page and total page count beside the document, and those labels are never included in exported files. Older drafts paginate automatically when you open them, and your edits reflow across pages as you work."),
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
        "Compare versions opens a read-only visual redline of two saved versions so you can see every change. It becomes available once you have at least two different saved versions.",
        "Open Document history to browse saved documents, decks, and spreadsheets. Hover or keyboard-focus an entry for a preview. Archive moves finished work into Archived, where Unarchive restores it; Delete requires confirmation and permanently removes the saved item and revisions.",
        "Check the save status to be sure your work is backed up to your account, so you can reopen it on any device. If a save is still pending or fails, a working copy stays safe in this browser. When you see Local only, click Retry beside it; if you see Draft changed elsewhere, click Reload server copy to review the newer version before saving again.",
      ]),
      sub("Leaving with unsaved changes"),
      p("If you navigate away from an edited draft or choose Sign out before saving, a prompt lets you Keep editing, Save copy and continue (saving a working copy in this browser), or Discard and continue. If your browser can't save the copy, you'll stay in the draft so you don't lose your work. Still, it's good practice to save important changes regularly in case your session times out."),
      sub("Exporting"),
      list([
        "Click Export to open the export panel. In document mode it offers a Word document (an editable Word file with preview page breaks and embedded images), Markdown (best for plain text or web publishing), PDF document (an archival PDF/A file built on the server, with searchable text, embedded fonts, and bookmarks from your headings), and Print, which opens your browser's print dialog with the saved version.",
        "Choose PDF document when the file will be filed, sent, or kept. Long documents show progress and can be canceled.",
        "Exports always run from a saved version. If you have unsaved edits, the panel says Save your edits first and offers a one-click Save version and export (or Save version and print) button.",
        "In supported browsers, pick Choose a location to save to a specific folder, or Browser downloads to use your default downloads folder (if the chosen folder isn't available, the file saves to your downloads folder instead). Word and print exports keep your layout and styling, while Markdown exports plain text without typography. Keep in mind that exporting a file saves a copy to your computer — it doesn't sync unsaved edits to your account.",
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
        "Generate AI slide image drafts an image prompt from your slide's content. Click Generate image to turn the result into that slide's background. (This requires an image-generation model in your workspace; if none is enabled, the button will let you know.)",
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
        "Save version saves your deck and its revision history to your account, just like documents. Check the save status to make sure it finished syncing — any pending or local copy stays only in this browser until it syncs, and you can always find unfinished saves under Only on this device in the sidebar.",
        "Decks appear in Document history alongside your documents, with the same preview, reopen, archive, and delete options. If the deck was edited on another device or tab at the same time, you'll see a conflict message before saving or deleting so you don't overwrite newer work.",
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
    summary: "Find and save chats, documents, or decks that haven't synced to your account yet.",
    blocks: [
      p("The Only on this device notice in the sidebar appears whenever you have changes saved in this browser that haven't synced to your account yet — such as a chat whose save didn't finish, an unsynced document or deck, or older drafts from before account sync."),
      list([
        "Click the notice to see the list of items. For chats that didn't finish saving, choose Retry all and check that they save cleanly.",
        "For documents and decks, choose Open Drafts, open the item, and save it to your account. If an error appears — such as a connection issue, storage limit, or editing conflict — resolve it before closing your browser.",
        "Older browser-only drafts stay separate until you import them from Drafts → Document history using Import to my account. Double-check that each item belongs in your current account before importing it.",
        "You can archive finished drafts to clear your active list. Archived account drafts stay recoverable anytime, but archiving a browser-only item doesn't upload it to your account — save or import it first if you want it synced.",
      ]),
      note("info", "Clear list hides the current list without deleting or uploading your work, and new unsynced edits will still show up later. Hide this reminder turns off the sidebar notice in this browser, though you can always check save status inside Drafts and individual chats. Note that exporting a file downloads a copy to your computer without syncing pending edits to your account."),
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
        "Edit changes the documents, the questions, or the model. Save and run asks only what changed.",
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
        "An agent profile combines a chosen AI model, custom instructions, knowledge bases, and tools into a reusable assistant. To run in chat, an agent needs an enabled model backed by an active provider — if a saved profile is marked not connected, its model isn't ready yet and the agent won't be able to answer until that's resolved.",
      ),
      sub("Creating an agent"),
      list([
        "If your account has permission to build agents, click Agents in the sidebar, then New Agent.",
        "Give it a name and a short description of what it is for.",
        "Work through the editor tabs: Profile (name, model, and description), Knowledge (assign knowledge bases), Tools (select MCP tools), Prompts & Skills (attach system prompts and skill files), Access (who can use it), and Hermes (the optional learning companion).",
        "Click save when you're ready. Standard users create private agents for their own use, while administrators can share them with groups or publish them across the organization. Make sure the agent's model is connected and accessible before trying it in chat.",
      ]),
      sub("Using an agent in chat"),
      list([
        "Type @ in the message box and pick an agent to use its model, instructions, knowledge, and tools.",
        "Turning on the Agent switch in Send options automatically picks the first available profile if none is selected — check Agent profile to make sure the right one is chosen before you send.",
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
        "Knowledge lives in the Library: click Library in the sidebar, then open the Knowledge tab. The Knowledge Bases panel lists each collection along with its status, access level, and whether it is enabled.",
      ),
      list([
        "Click New knowledge base and name the collection.",
        "Choose where its content comes from: Upload files (PDFs, Office files, emails, images, audio, or video), Add web pages (public pages that update whenever you sync), or Connect an API (live JSON or text data using an API key or sign-in).",
        "Connect an API needs its own permission. Without it the choice is locked and says Connecting APIs needs approval. Ask your administrator to turn on Can add API sources for one of your groups.",
        "Once you create the knowledge base, check its row in the table to see its status, access level, and whether it is turned on.",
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
      note("info", "The # menu shows Loading files… while it fetches your files. If you see Some files could not be loaded, click Retry — any files that did load can still be used right away. If a source is missing or won't load, ask your administrator to check its permissions or setup."),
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
        "Every tool row shows its current status — draft, approval required, or enabled — so you can tell at a glance whether a connection is ready to use.",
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
    summary: "Schedule recurring chat or drafting tasks, from a single prompt to a multi-step workflow.",
    blocks: [
      p(
        "Automations are saved workflows that run a chat or drafting task on a schedule — great for recurring digests, weekly status updates, report refreshes, or policy checks. Enabled schedules run automatically in the background (using UTC times) and deliver each result as a new chat in your sidebar.",
      ),
      sub("Creating an automation"),
      list([
        "Click Agents in the sidebar, then the Automations tab, then New automation.",
        "Name it — for example “Monday client digest”.",
        "Choose what it runs against: chat or draft.",
        "Pick a trigger: Daily (a time each day), Weekly (a day and time), Once (a specific date and time), or Cron expression (such as 0 9 * * 1 for 9:00 every Monday, in UTC).",
        "Write the initial input — what the first step should work on.",
        "Build your steps: choose a model and write an instruction for each step, where the output of one step flows into the next. Click Add step to add another step, or × to remove one.",
        "Click Save automation.",
      ]),
      sub("What to check before saving"),
      list([
        "Models — every step must use a model you can actually access. If a model is missing, your admin may need to approve it for your group.",
        "Context — write the initial input as if the automation will run without you watching. Include the matter, audience, date range, source expectations, and desired output format.",
        "Schedule — use Once for a single run, Daily or Weekly for regular intervals, or a Cron expression for custom timing. All times are in UTC, so convert from your local time zone before saving.",
        "Ownership — name the automation so another person can tell what it does later.",
      ]),
      sub("Running and managing"),
      list([
        "Each automation card shows its schedule, steps, and last run status — whether it succeeded or failed, and why.",
        "Run now runs every step right away and shows a full transcript of the output.",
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
        "Security — choose Manage to set up an authenticator app (for password accounts), check how many recovery codes you have left, or generate a new set. If your organization allows turning verification off, doing so will sign you out. Accounts that sign in with SSO manage verification through their company's sign-in provider.",
        "Password — if you sign in with a password, choose Change, enter your current password, and enter a new password of at least 12 characters twice. Once saved, you stay signed in here while any older sessions on other devices are signed out for security. If you sign in with SSO, change your password through your company's sign-in provider.",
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
        "Personalization memory stays with your account across conversations. When enabled by your organization, you can build your own private set of preferences and details — anything you save takes effect right away in new chats and stays with you every time you sign back in.",
      ),
      sub("Save a memory in ordinary English"),
      list([
        "In any chat, just tell the assistant what you want it to remember in plain English — for example: “Remember that I prefer a short summary before the detail,” “Please remember that I work in commercial litigation,” or “Remember my project codename is Silver Horizon.”",
        "Send the message. The assistant confirms the memory after it is saved; you do not need a slash command or special syntax.",
        "Start a new chat — or come back after signing out and in again — and ask something like “What do you remember about me?”, “What are my writing preferences?”, or “What is my project codename?” Your saved memory carries over automatically.",
      ]),
      note(
        "info",
        "Memory is separate from the context window shown in Session details. The context window only tracks how much of your current conversation the model can keep in mind at once, while personalization memory follows your account across every chat.",
      ),
      sub("Open and control the memory manager"),
      list([
        "Click your account card — your name and role at the bottom-left of the sidebar.",
        "Click Personalization memory. The dialog titled “What the assistant remembers about you” opens.",
        "Use memory in my chats decides whether the assistant uses your saved items when answering. Learn from my conversations lets the assistant pick up lasting preferences automatically. Turning either switch off keeps your existing memories private and intact.",
        "To add something directly, type it under Add something you want remembered, choose Standing instructions, Preferences, About you, Your work, or Other details, and click Add.",
        "Review the list below. Click a memory's wording to correct it; pin an important item; use Forget to remove one item; or choose Forget everything to clear the list.",
      ]),
      note(
        "info",
        "Only you can read your memory content. Administrators can see counts and purge memories for compliance, but the platform never shows them what an individual memory says.",
      ),
      note(
        "tip",
        "If you don't see Personalization memory in your account menu, the feature isn't currently turned on for your organization or group — ask your administrator if you'd like access.",
      ),
      note(
        "warning",
        "Don't use memory to store passwords, keys, or other secrets — sensitive credentials are blocked automatically for your protection.",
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
        "Click Help at the bottom of the sidebar for video walkthroughs (with captions and transcripts) and this PDF guide, which also includes extra tips and details.",
        "For console lessons, choose your name, then the console under Workspace. Choose Documentation at the top right for the role-specific videos and PDF.",
        "Choose Report a problem in Help to tell your administrators what went wrong, which screen you were on, and what you expected to happen. Leave out passwords, keys, recovery codes, or anything sensitive.",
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
    summary: "Where to find the Admin console and what each of its eleven tabs manages.",
    blocks: [
      steps([
        "Select your name at the bottom of the sidebar, then click Admin console in the account drawer's Workspace section. (Only workspace administrators and platform owners see it.)",
        "Across the top, you'll see eleven tabs: Users, Groups, Model Access, Connections, SSO, Analytics, Reports, Policies, Datasets, Audit, and Alerts (they may wrap onto a second line on smaller screens). Which controls are active depends on your platform owner's settings.",
      ]),
      p(
        "Whenever you change a setting with a Save or Apply button, click it and wait for the confirmation message before moving on. If an update fails, check the error message shown before trying again.",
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
    summary: "Create accounts, manage passwords, and offboard departing team members safely.",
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
        "Access — opens the read-only Model access trace for this person, showing their groups, every model's availability, and why each model is allowed or blocked. See “Resolve model requests and trace access” for details.",
        "Password — opens the password dialog for that person: type a password or click Generate for a strong random one, optionally mark it a Temporary password (they must choose their own at first sign-in), and click Set password. The password is shown only here — share it over a safe channel.",
        "Deactivate / Activate — ends or restores sign-in access immediately, keeping the account's audit history intact. You can also select several accounts with their checkboxes and use the Deactivate button at the top.",
        "Delete (trash icon) — permanently deletes an eligible account along with its chat history (hover over the icon to confirm the person's name). If platform policy restricts changing an administrator account, those controls stay disabled with a note explaining why.",
      ]),
      note("info", "Resetting a password doesn't reset two-step verification, and the Users screen doesn't include a button to clear an authenticator. If someone loses both their authenticator app and recovery codes, verify their identity and follow your organization's recovery procedure. For SSO accounts, authenticator recovery is handled through your SSO provider."),
      note(
        "info",
        "To make sure your workspace is never left without an administrator, the platform blocks any account change that would remove the last active admin and explains why.",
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
        "Everything in Aperture Chat flows through groups: model access, knowledge permissions, and feature toggles are all assigned to groups rather than individuals. Anyone not in a group has no group-based access. If a group is linked to SSO group mapping, its membership updates automatically from your identity provider each time someone signs in.",
      ),
      sub("Workspace access and authoring permissions"),
      table(
        ["Toggle", "What it grants"],
        [
          ["Can use chat", "Start conversations and use assigned models."],
          ["Can use knowledge", "Query approved knowledge bases."],
          ["Can use agents", "Run approved agent workspaces."],
          ["Can use tools", "Run enabled tools and connected MCP actions."],
          ["Can use API", "Issue personal API keys for approved models when organization policy allows it."],
          ["Can use Hermes companion", "Build and run agent profiles with the Hermes learning companion. Off until approved."],
          ["Can build agents", "Build private agents when organization policy allows it. Publishing agents across the organization stays admin-only."],
          ["Can build knowledge bases", "Create private knowledge bases. Group sharing and organization management stay admin-only."],
          ["Can add API sources", "Connect external APIs (using a key or sign-in) to their own knowledge bases. Off by default; requires Can build knowledge bases."],
          ["Can build tools", "Add their own private MCP connections. Off by default. Sharing with groups and running local command-line tools stay admin-only."],
          ["Can use memory", "Allow personal preferences to be learned and reused within the workspace memory policy."],
        ],
      ),
      note("warning", "Deleting a group immediately removes any models, knowledge, and permissions its members received through it. Review what the group grants before you delete it."),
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
        "Click Sync models to refresh the list whenever new models become available.",
        "The All, Enabled, and Disabled counters at the top show live model totals alongside how many groups you can assign them to.",
        "Use the search box or column filter icons to narrow the list by provider, model lab, or model route, and click Clear filter to reset. The table has seven columns: Model, Provider, User Access, Groups, Filters, Knowledge, and Tools. Every model starts hidden from users until you turn it on.",
        "Flip the User Access toggle on a row to make that model visible, and use Choose groups to narrow it to specific teams.",
        "Use the Filters column to attach content filters to a model, and the Knowledge and Tools columns to choose what that model can search and use.",
      ]),
      note(
        "info",
        "Because model access works through groups, if your organization doesn't have any groups yet you'll see a prompt — “Create a group before enabling models.” — and model toggles stay disabled until you create one.",
      ),
      note(
        "info",
        "Newly synced models start disabled until a platform owner makes them available. If a model you expect isn't listed, ask your platform owner to enable it for your organization.",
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
      note("warning", "Approving a request adds the person to the group you choose — and if that group doesn't already have the model, turning it on grants access to everyone else in that group too. Double-check the group's members and purpose before approving."),
      note("info", "The access trace is read-only and shows only users you manage — it's purely a diagnostic view for checking why a model is available or blocked, and never changes anyone's permissions."),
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
        "Each person still connects their own Google, Microsoft, Box, or iManage account from the attach menu, so they can only see files they already have permission to open. The settings here enable sign-in and background knowledge sync — they never expose anyone else's private files.",
      ),
      sub("Configure and test a source"),
      list([
        "Choose Configure on the source row. Select Authentication method and fill in the fields shown for that method. Read the source's setup notes for its required permissions and redirect URI.",
        "Click Save configuration and wait for the confirmation before testing. If a secret is already saved, leave its field blank to keep it, or enter a new value to replace it.",
        "For Google OAuth, save the client ID and secret first, then choose Connect Google Drive to authorize the workspace account used for knowledge sync. Complete the consent flow before checking the connection.",
        "Click Test connection and review each check in the result. If any check fails or doesn't finish, fix the reported issue before turning the source on for your team.",
        "Turn on the source's switch and confirm its status updates. Remember that users who attach files in chat will still connect their own accounts from the attach menu.",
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
      p("Clear configuration erases the source's saved settings, stored secrets, OAuth credentials, and service-account password, and disables the configuration — only use it when you want to wipe the setup completely. Leaving a secret field blank keeps the existing secret, whereas clearing every visible field and saving wipes the configuration too."),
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
        "Chat output actions, also on the Connections tab, lets you add custom buttons beneath assistant replies for exporting, formatting, or handing off work. Click New response action to create one, or use Edit, Delete, and the enable switch on existing rows. (These buttons customize chat replies only — workspace sources are configured separately under Connectors.)",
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
    summary: "What to check before your team relies on scheduled automations.",
    blocks: [
      p(
        "People create and run automations under Agents → Automations, and enabled schedules run in the background, delivering each result as a new chat or draft. As an administrator, you control the groups, models, and workspace Connections those runs depend on — if a run fails, its error details will point to what needs attention.",
      ),
      sub("Admin readiness checklist"),
      steps([
        "Open Model Access and confirm the automation's model is visible to the user's group.",
        "Open Groups and confirm the user belongs to the group that receives the model grant.",
        "Open Connections and make sure any connector the automation uses is turned on, configured, and passes Test connection. (If the workflow uses a personal cloud drive, the user still needs to connect their own account.)",
        "If the automation searches a knowledge base, make sure that knowledge base is enabled and shared with the user's group.",
        "Ask the user to press Run now after saving the automation; the transcript and last-run status will show whether the setup is complete.",
      ]),
      note(
        "info",
        "You don't need to unlock every model for automations to work — start by granting only the approved models the workflow needs, and expand later if necessary.",
      ),
    ],
  },
  {
    id: "admin-sso",
    part: "admin",
    minRole: "admin",
    title: "SSO: single sign-on for your organization",
    summary: "Connect an identity provider, create accounts on first sign-in, and sync groups.",
    blocks: [
      p(
        "The SSO tab displays each identity provider configured for your organization as a card. When Policy Controls allows admins to manage SSO, you can add providers for your email domains, test connections, map identity-provider groups to workspace groups, and enforce SSO. Otherwise, this tab is view-only.",
      ),
      lesson("admin", "admin-sso"),
      note(
        "info",
        "The steps inside each identity provider's console (Microsoft Entra ID, Okta, Google Workspace, Keycloak) are spelled out step by step in the Identity provider setup topics of the interactive guide at https://aperturechat.com/guide.html. The redirect URI to register is the one shown in the Add SSO configuration form. For WorkOS, the WorkOS (AuthKit) path above lists the dashboard steps; the WorkOS card also lists the Initiate login URI to add after creating it.",
      ),
      note(
        "warning",
        "Enforcing SSO turns off password sign-in for those email domains. A passing Test connection verifies the provider's discovery settings and signing keys, but not the full login flow or group mapping — always complete a real test sign-in before turning on enforcement.",
      ),
    ],
  },
  {
    id: "admin-analytics",
    part: "admin",
    minRole: "admin",
    title: "Analytics",
    summary: "Activity timing, response feedback, per-user usage, and token limits for your organization.",
    blocks: [
      p(
        "The Analytics tab shows how your organization uses Aperture Chat. Each section starts collapsed — click any header to open it — and has its own independent user and date filters (defaulting to All admins and users, with quick presets for All, Today, Week, and 30 days), so filtering one section never affects another.",
      ),
      list([
        "Runtime Clock Metadata — exact timestamps showing when your team's chat and draft requests ran, with totals for overall activity, chats, and drafts. Its Export includes actor_id and actor_name columns, and filtering to a single person adds their name to the filename so reports are easy to tell apart.",
        "Chat Feedback Analytics — thumbs-up and thumbs-down ratings from your team, with totals for overall, positive, and negative feedback.",
        "Model Activity — saved prompt volume by model, date, and person for the selected range, drawn as “Prompts by model”, “Prompt trend”, and “Users by prompt activity”.",
        "User Usage — per-user activity across chat, drafts, agents, automations, and the API. Token counts come strictly from provider reports (and stay blank if a provider didn't report them). Select people in the filter — or click a row under Usage by user — to focus on them.",
        "Workspace Usage Budget — a read-only view of your organization's overall usage limit and current UTC billing period, so you can track spend without changing platform-level settings.",
        "Token Allocations — per-user and per-group token caps beneath the workspace ceiling, with Per day, Per week, or Per month UTC resets. When multiple caps apply to someone, the tightest limit takes effect. Choose a user or group, enter a cap, pick the period, and click Set cap. Until you add one, the table says “No allocations yet. Everyone shares the workspace ceiling.”",
      ]),
      note(
        "info",
        "Every figure here reflects real saved usage, and each Export button lets you choose an Excel workbook or CSV file plus your date range so your download matches what you selected. When there's no activity yet for a section, the panel lets you know instead of filling in placeholder numbers.",
      ),
      lesson("admin", "admin-analytics"),
    ],
  },
  {
    id: "admin-memory",
    part: "admin",
    minRole: "admin",
    title: "Policies: default permissions and personalization memory",
    summary: "Set default permissions for new users, configure personalization memory, and review memory counts privately.",
    blocks: [
      p(
        "The Policies tab opens with Policy Controls and Personal Data Protection collapsed — click any panel to expand it. When your platform owner enables personalization memory, Personalization Memory and Memory by User appear here as well (if it's turned off at the platform level, the panel explains why while keeping your saved settings intact). As an administrator, you can narrow what's available to your team, while platform-locked settings stay disabled. Personal Data Protection is covered in its own section next.",
      ),
      sub("Policy Controls"),
      p(
        "If your platform owner has locked any settings — such as restricting who can create admin accounts, requiring SSO for admins, or keeping newly added models hidden until you assign them in Model Access — a Service policy note at the bottom of Policy Controls explains those limits. (Whether you can edit SSO is shown on the SSO tab itself.)",
      ),
      p(
        "Policy Controls sets the default permissions for the Default Users group, including personal API keys, building private agents, knowledge bases, or tools, connecting API sources, Hermes agents, and personalization memory. If a feature is turned off at the platform level, its switch appears locked — your saved group setting stays intact until it's allowed again. Use Groups for team exceptions, Model Access for models, and Connections for workspace sources.",
      ),
      sub("Personalization Memory settings"),
      list([
        "When memory is enabled at the platform level, expand Personalization Memory and turn on Memory for this organization. Eligible users will then see Personalization memory in their account menu. Turning this off pauses memory without deleting what people have already saved.",
        "Choose whether to allow Learn from conversations automatically. When off, only explicit requests such as “remember that …” and direct additions in the memory manager create memories. Every user can still opt out of automatic learning individually.",
        "Set Retention (days), from 1 through 3650. Older memories retire automatically when they pass this policy.",
        "Set Maximum memories per user, from 1 through 2000. The default is 200, which is a practical general-purpose limit; raise or lower it only when your retention, compliance, or workload policy calls for a different capacity. When the cap is passed, the least useful unpinned memories retire first.",
        "Expand Memory by User to see how many memories each person has saved — without viewing what they say. Click Refresh to update the list, or clear someone's memories when compliance or offboarding requires it.",
      ]),
      note(
        "warning",
        "Personal memories always stay private. Administrators can manage policies, view counts, and clear memories, but neither the console nor the API ever displays what another person's memories say.",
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
        "Detection runs inside your deployment and checks formats and check digits: card numbers must pass the Luhn check, Social Security numbers must fall in issued ranges, and routing numbers, IBANs, and vehicle identification numbers must pass their checks. Even disguised formatting — like full-width digits or hidden spaces — is still caught. It does not recognize names or free-text health details. Drafts are documents of record and are not altered; a draft request that contained personal data is recorded as DRAFT_NOT_CONCEALED. Uploaded files are stored as uploaded; only the text extracted for the model is concealed.",
      ),
      sub("Evidence in Audit"),
      list([
        "User Prompt Activity shows concealed prompts with the same chips. Choose Refresh to load new activity.",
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
        "A dataset combines routing rules (by signal, practice area, kind of work, department, and model — leaving a rule blank accepts all) with a training format. Each dataset updates automatically whenever you edit a rule, and a single example can belong to multiple datasets.",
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
        "Optional sensitive-data suggestions scan saved messages for email addresses, possible Social Security numbers, and payment cards. They don't catch every kind of personal data or regulated record, and they don't scan uploaded files. Matched values are never copied into labels — always review suggestions before confirming them.",
        "Choose Preview effect to see counts across all saved chats, including legal holds and chats without a deadline. Saving the policy recalculates existing and future chats. A shorter duration can make old chats eligible, but they still receive the review window. A longer duration delays deletion; it cannot restore deleted content. Saving Forever stops automatic deletion.",
        "To inspect chats, open Audit, expand Data Retention, and choose Tags and holds. This list includes all tagged and untagged conversations you have permission to review.",
        "Use Search chats and tags to find titles, people, tags, or client/matter identifiers. Filter by tag type when you need a narrower set.",
        "Click a conversation title to open Tagged conversation and review its saved prompts and outputs. Close the preview to return to the same list.",
        "Select the chats you want to act on. Archive selected keeps them stored and searchable while clearing them from the active list. Delete selected asks you to confirm before permanently removing anything — nothing is deleted until you click Yes, delete.",
        "Under Legal holds, name a hold and choose Hold selected chats. This hold protects the selected records, including against manual deletion. For ongoing preservation of a client, also set that source's rule to Forever. Load active holds to review them; releasing a hold requires a second confirmation.",
        "Check the status message after any bulk action finishes. Any chat under an active legal hold is always skipped during deletion, so review any skipped or failed items rather than assuming everything was removed. Automatic cleanup runs gradually in the background and writes an audit entry for every deleted chat.",
      ]),
      note("warning", "Permanent deletion removes the selected chats and their attachments for good, so preview the contents and double-check your selection before confirming. Keep in mind that turning on tagging only classifies conversations — it doesn't schedule deletions or place legal holds on its own."),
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
    summary: "Security signals, Audit Insights trends, prompt monitoring, alerts, and your organization's audit log.",
    blocks: [
      p(
        "The Audit tab is your organization's oversight hub. It opens to Admin Audit and Audit Insights, with detailed sections collapsed below — click any header to expand it. User Prompt Activity, Security Alerts, and the Audit Trail each have their own independent user and date filters, so filtering one never affects another. Every Export button downloads an Excel or CSV file of the exact rows you filtered, including actor_id and actor_name columns so every entry clearly identifies who took the action.",
      ),
      sub("Admin Audit signals"),
      list([
        "The banner at the top reads, for example, “7 of 18 signals need attention”. Expand all and Collapse all open or fold every group. List shows one compact row per signal; Cards shows each signal with its description. The layout you choose is remembered in this browser.",
        "Security signals: audit events, critical events, the prompt watchlist of active data-loss (DLP) or misuse alerts, alert response time (median time to acknowledge an alert), after-hours changes (outside 7 AM–7 PM or on weekends), and failed operations.",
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
        "Recent Governance Activity: a live snapshot of your organization's setup — how many SSO configurations are enforced, how many users are active, and how many connectors are turned on.",
        "User Prompt Activity: drill into saved prompts from this organization's admins and users and their model responses by person, thread, model, and timestamp, scoped by the section's own user and date filter.",
        "Security Alerts: data-loss (DLP) and misuse flags raised from prompts, shown with sensitive details redacted so you can review them safely. Click Acknowledge once an alert is handled, or Reopen if it needs another look.",
        "Audit Trail: your organization's tamper-evident activity log, newest first. Filter rows by severity, category, or keyword (Search actions, people, targets…), and use Export to download the exact rows currently shown. Click Refresh anytime to load the latest events.",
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
    summary: "Set up notification rules for audit activity and track every alert delivery.",
    blocks: [
      p(
        "The Alerts tab turns audit activity into notifications. It has three panels: Email Delivery, Alert Rules, and Alert Deliveries. Every alert is always logged in-app regardless of email — email is a delivery channel, not the record.",
      ),
      sub("Email Delivery"),
      p(
        "For organization administrators, this panel is read-only and shows whether your platform owner has set up email delivery. Even if email isn't configured, your rules still run — alerts are logged right inside the app, and the delivery log reflects that clearly.",
      ),
      sub("Alert Rules"),
      list([
        "Click Prompt-injection template to start from a rule that watches prompt-injection, system-prompt extraction, and credential-extraction attempts; Suspicious-activity template for security flags and elevated-severity events; Support-reports template for new reports people send from Help, their replies, and reopened reports; or New rule to build one from scratch. A template only fills in the form; nothing is saved until you click Create Rule.",
        "A rule has: a name; Action patterns — exact audit actions or prefixes such as security.* or admin.user_deleted; a Minimum severity; an optional Watched user; a threshold — how many matches within a time window before it fires; a cooldown between alerts; and email recipients. Leave recipients empty and the alert is in-app only.",
        "Only these detections narrows a rule to prompts flagged by specific detectors: Prompt injection, System-prompt extraction, Credential extraction, API key or token shared, Private key shared, Password shared, US Social Security number, and Payment card number. Leave all unchecked to match every event the action patterns allow. If a rule's settings could never match any event, you'll see an explanation when you try to save it.",
        "Alert emails name the rule and the detection but never include the flagged prompt text.",
        "Rules you create here watch this organization's admin and user audit activity.",
      ]),
      sub("Alert Deliveries"),
      p(
        "Every triggered alert appears with its delivery status — sent, queued, failed (with the exact email error), email not configured, or logged in-app. Export downloads the full log as an Excel workbook or CSV file, including archived entries. Click Archive to tidy up the default list without losing history, and turn on Show archived whenever you want to review or Restore past entries. Workspace admins can archive deliveries for their own organization only.",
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
    summary: "The highest level of platform access, its seven tabs, and what each role controls.",
    blocks: [
      steps([
        "Select your name at the bottom of the sidebar, then click Platform owner console (building icon) in the account drawer's Workspace section. (Only platform owners see it.)",
        "The console has seven tabs: Org Settings, Models, Providers, Analytics, Reports, Audit, and Alerts. Org Settings holds organization configuration; API keys live on each provider's card under Providers.",
      ]),
      p("Keep these three role boundaries in mind — they define what each level of access can manage across the platform:"),
      table(
        ["Role", "What it controls"],
        [
          ["Platform owner", "Providers, API keys and secrets, the connector ceiling, organization model availability, SSO, branding, policies, usage budgets, platform updates, alert email, sharing reports with the maintainers, and removing admins. The highest level."],
          ["Admin", "Organization users, groups, workspace connectors, response actions, model access, and support tickets — always within the boundaries set by the platform owner."],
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
      note("info", "Before inviting your team, verify your model provider, enabled models, groups, and group model access. Try signing in with a standard user account too — just because a model works for a platform owner doesn't guarantee standard users have access yet."),
      p("Start in Providers and Models to connect your AI providers and choose available models, then use Admin console → Model Access and Groups to grant access to your team. Use Org Settings for SSO, branding, connector limits, policies, and budgets."),
      lesson("owner", "owner-first-workspace"),
    ],
  },
  {
    id: "owner-providers",
    part: "owner",
    minRole: "owner",
    title: "Providers",
    summary: "Connect AI model providers, check connection health, and sync available models.",
    blocks: [
      sub("Automatic defaults by provider"),
      list([
        "Choosing a provider type fills in the standard connection settings automatically. For example, azure-foundry prefills https://{resource}.services.ai.azure.com/models with API-key authentication, and gcp connects through Google's OpenAI-compatible endpoint for Gemini models.",
        "For OpenRouter providers, an extra Catalog scope option lets you choose between the zero-data-retention (ZDR) model list and all models available to your API key.",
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
    summary: "Manage each provider's API keys securely right from its card.",
    blocks: [
      p(
        "Each provider's secrets live in a vault attached to its own card — there is no separate keys tab. Open the Providers tab and click API Keys on a card to expand its API Key Vault panel.",
      ),
      list([
        "Reveal — opens the Vault reveal dialog, which shows the secret with a Copy key button and a Done button to hide it again. Expired keys cannot be revealed.",
        "Replace — updates the stored key with a new one from your provider.",
        "Delete — removes the key.",
      ]),
      p("Every time a key is revealed, replaced, or deleted, the action is logged in your audit trail."),
      lesson("owner", "api-key-vault"),
    ],
  },
  {
    id: "owner-models",
    part: "owner",
    minRole: "owner",
    title: "Models: organization availability",
    summary: "Control which synced AI models are available across your organization.",
    blocks: [
      note(
        "info",
        "Newly synced models start disabled with no group access. After syncing, filter by Disabled to review new models and turn on only the ones your organization has approved. If Default group for enabled models is turned on under Policy Controls, enabling a model automatically makes it available to Default Users without an extra step.",
      ),
      lesson("owner", "model-availability"),
    ],
  },
  {
    id: "owner-org-users",
    part: "owner",
    minRole: "owner",
    title: "Org Settings: users and role boundaries",
    summary: "Create accounts at any role, manage passwords, and understand built-in admin safeguards.",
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
        "Two built-in safeguards prevent lockouts: the last active platform owner can never be removed, and at least one active administrator (owner or admin) must always remain. Because platform owners count as administrators, you can remove the last workspace admin as long as an active owner remains, but the platform blocks any change that would leave no administrators at all.",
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
    summary: "Connect your identity provider — from registering the app to completing your first test sign-in.",
    blocks: [
      p(
        "Single sign-on sends people to your organization's identity provider to sign in. When they return, Aperture Chat verifies the signed ID token (its signature, issuer, audience, nonce, and expiration) and starts their session. Direct connections use OpenID Connect (OIDC), or you can use WorkOS AuthKit with your own WorkOS account (see “Single sign-on: WorkOS AuthKit”). SAML appears in the Protocol menu as a placeholder, but isn't supported yet.",
      ),
      table(
        ["Where", "Who", "Use it for"],
        [
          ["Platform owner console › Org Settings › Single Sign-On", "Platform owners", "The organization's main provider: issuer, client, domains, provisioning, the platform authenticator rule, and enforcement."],
          ["Admin console › SSO", "Owners, and admins when Policy Controls allows", "Every provider for the organization as a card: Test connection, group mapping, enforcement, and additional providers for other domains."],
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
        "Require the platform authenticator after SSO: leave this off to rely on your identity provider's own two-step verification, or turn it on to require Aperture Chat's authenticator after every SSO sign-in. Note that the Authenticator app, MFA methods, and QR enrollment fields are informational notes for your team — they don't enforce verification on their own.",
        "Enforce SSO for these domains turns off password sign-in for accounts on those domains. Require SSO for admins under Policy Controls does the same for every workspace admin.",
      ]),
      lesson("owner", "sso-security"),
      sub("Provisioning with SCIM"),
      p(
        "SCIM 2.0 user provisioning runs at https://your-instance.example/scim/v2 (supporting Users and a read-only Groups list) and requires a bearer token for every request. Tokens aren't created in the console yet — you can set one up in either of two ways: call POST /api/platform/tenants/{tenant}/scim-tokens as a platform owner (the token is shown once, and DELETE on the same path revokes it), or, on a single-organization deployment, set APERTURE_SCIM_BEARER_TOKEN and restart the API. Then configure your identity provider's SCIM app with that base URL and token. SCIM handles creating, updating, and deactivating accounts, while people continue signing in through OIDC.",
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
        "Your branding applies everywhere — including your color theme and mobile install settings — so when people add the app to their phone's home screen, it uses your organization's name and icon. Wide sidebars and the sign-in page display your Logo, while compact spaces like the collapsed sidebar and browser tab show your Icon. If you haven't uploaded custom artwork, Aperture Chat uses its default wordmark and teal icon.",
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
        "Expand Policy Controls in Org Settings to manage organization-wide permissions. The first row — “Only owners can create platform owners” — is marked Always on and cannot be turned off. Below it are eight configurable switches:",
      ),
      table(
        ["Policy", "What it allows when on"],
        [
          ["Downstream API access", "Lets owners and admins use the platform API; standard users still need Can use API enabled on one of their groups."],
          ["Tenant admins can create admins", "Lets workspace admins create other admins. When off, only platform owners can create admin accounts."],
          ["Require SSO for admins", "Admin accounts must sign in through SSO, not passwords."],
          ["Tenant admins can manage SSO mappings", "Lets workspace admins edit their organization's SSO configuration and group mappings."],
          ["Default group for enabled models", "Newly enabled models automatically include the protected Default Users group, so admins do not need a second step per model."],
          ["Users can build their own agents", "Enables agent building for your organization. Once turned on here, admins can grant Can build agents to specific groups so members can create private agents. Publishing agents organization-wide remains admin-only. Both settings start off."],
          ["Personalization memory", "Allows workspace admins to turn on personalization memory for their organization and enable it for Default Users. Turning this off locks those settings while keeping saved permissions intact. Admins and owners can only see counts and clear memories — never read them."],
          ["Users can browse the model catalog", "Lets people see all models enabled for your organization, check why a model isn't available yet, and request access where allowed. When off, people only see models they can already use and cannot submit access requests."],
        ],
      ),
      note(
        "info",
        "These policies set the upper limits for your organization — workspace admins can narrow permissions further, but can never turn on anything disabled here.",
      ),
      sub("Workspace Usage Budget"),
      list([
        "The Workspace Usage Budget panel sets a hard spending ceiling for the whole workspace. Choose the Budget measure — Token allowance (exact provider-reported tokens) or Dollar amount (USD) (exact provider-reported cost) — and the Reset period: Every day, Every week, or Every month, on the UTC calendar (weeks begin Monday).",
        "Enter a limit and click Save budget policy (enter 0 for unlimited). The usage card beside the form tracks current-period totals, separating completions with provider-reported figures from those without so your numbers stay transparent.",
        "Once the limit is reached, new requests pause until the period resets. Workspace admins can also set smaller per-user or per-group limits under Analytics.",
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
      note("info", "When attaching files from Google, Microsoft, Box, or iManage in chat, each person connects their own account so their existing file permissions always apply. Shared workspace credentials used for background knowledge sync never replace personal sign-in or grant extra access."),
    ],
  },
  {
    id: "owner-search-index",
    part: "owner",
    minRole: "owner",
    title: "Org Settings: search index readiness",
    summary: "Review index coverage and rebuild from live records when search needs maintenance.",
    blocks: [
      note("info", "If search indexing is turned off for your deployment, searches scan records directly on each query and Rebuild index stays disabled. Note that the indexed item count reflects everything stored across the platform — individual users still only see items their own account has permission to access."),
      lesson("owner", "search-index"),
    ],
  },
  {
    id: "owner-platform-updates",
    part: "owner",
    minRole: "owner",
    title: "Review and install a platform release",
    summary: "Review release notes, install available updates from the sidebar, and verify that the new version is running.",
    blocks: [
      p("Only platform owners see update notices in the sidebar. You'll see Update to [version] when the updater is ready to install a release, or Release available [version] when a new version is out for manual installation — along with progress or recent update results. The current version shown always reflects the live running build."),
      steps([
        "When the update row appears, hover over or focus it to read release highlights and the current version. Click it to open the update dialog.",
        "Review What this update brings, and use Show full release notes or Release page when offered. Check the Release list checked timestamp and any error. Check again requests a fresh release list when no update is running.",
        "Read How the update runs before starting. Installing an update briefly restarts the platform, so plan a short maintenance window and back up your deployment first.",
        "Click Install [version] when you're ready — this button is active whenever the updater service is connected. If you see Manual install on this deployment or an offline-updater message, follow the manual steps in the repository's Docker release guide instead. (New servers can use the release bundle installer; existing servers should add the one-time updater setup to their existing project rather than running a fresh install over live data. Forked repositories pull releases from their own repo by default.)",
        "Follow the recorded progress through downloading, restarting, and verifying. Show updater log opens available detail. Closing the dialog does not cancel an update that has already started.",
        "Once you see Update installed, click Reload now to load the updated app and check that everything is working. If an update fails or rolls back, review the error details before clicking Retry. Clicking Dismiss simply clears the finished notice from view.",
      ]),
      note("info", "During an update, the server may go offline briefly while restarting — the dialog keeps checking automatically. Wait until you see the final confirmation and reload the app to be sure the update finished cleanly."),
    ],
  },
  {
    id: "owner-retention",
    part: "owner",
    minRole: "owner",
    title: "Organization retention and tagging",
    summary: "Set your organization's conversation retention and tagging policy.",
    blocks: [
      p("In Platform owner console → Audit, expand Data Retention and choose Schedule and rules. By default, chats are kept Forever with automatic deletion turned off — upgrading or deploying never turns deletion on automatically. Use the retention schedule, review window, client and matter sources, and Preview effect just as described in “Data retention and conversation tags”."),
      note("warning", "Unconfirmed label suggestions don't trigger retention rules until an administrator confirms them. Automatic cleanup removes saved chats, their linked uploads and image previews, search index entries, and chat ratings. Saved drafts, personalization memories, audit and usage logs, generated media, backups, external provider logs, and exported files are managed separately — so retention schedules alone aren't a full client-erasure or regulatory-compliance solution."),
      lesson("owner", "owner-retention"),
    ],
  },
  {
    id: "owner-analytics",
    part: "owner",
    minRole: "owner",
    title: "Analytics: runtime, feedback, activity, and usage",
    summary: "Activity timing, response feedback, prompt volume, and per-user usage across every role.",
    blocks: [
      p(
        "The Analytics tab includes four panels, each with its own independent user and date filters (with presets for All, Today, Week, and 30 days), so filtering one never hides data in another. A counter shows how many records match your selection (such as “99 of 99 records”), and each panel's Export button lets you pick an Excel or CSV file and date range so your download matches your selection.",
      ),
      list([
        "Runtime Clock Metadata — server-recorded timestamps for every chat and draft request. Summary cards break down total activity between chats and drafts, and each row shows who ran the request, which provider handled it, how many messages were included, and when it started.",
        "Chat Feedback Analytics — thumbs-up and thumbs-down ratings from chat, grouped by positive and negative totals.",
        "Model Activity — saved prompt volume by model, date, and user for its filter's scope, drawn as “Prompts by model”, “Prompt trend”, and “Users by prompt activity”.",
        "User Usage — complete per-user activity across chat, drafts, agents, automations, and the API, using provider-reported token counts only. Unlike the Admin console view (which excludes owners), the owner view includes All owners, admins, and users. Use the checkboxes — or click anyone's row under Usage by user — to focus the panel on specific people.",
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
    summary: "Platform-level checks that keep scheduled automations running reliably.",
    blocks: [
      p(
        "Scheduled automations rely on the same foundation as regular chat: healthy providers, active API keys, enabled models, group permissions, connector access, and your workspace budget. Even when teams build their own automations, your platform settings determine whether those scheduled runs can succeed.",
      ),
      steps([
        "In Providers, make sure every provider a schedule depends on shows Connected — not Needs key or Adapter needed (for example, Bedrock can be registered, but can't run schedules until its adapter is available).",
        "Open API Keys on each provider card and replace invalid or expired keys before teams build scheduled workflows around them.",
        "In Models, turn on only the models your organization has approved — newly synced models start disabled and aren't available to admins or automations until enabled.",
        "In Org Settings → Connectors, make sure any shared sources a schedule needs are enabled and passing tests. Also check your Workspace Usage Budget: once the limit is reached, all requests — including scheduled runs — pause until the period resets (returning HTTP 429), and any blocked run is marked as failed rather than retried automatically.",
        "Use Analytics and Audit to monitor scheduled runs just like regular chats — seeing who created them, which provider handled them, and whether they succeeded.",
      ]),
      note(
        "tip",
        "When setting up a new deployment, run a quick end-to-end test: create a simple one-step weekly automation using an approved model, click Run now to confirm it succeeds, then restart the API and make sure the automation and its last-run status stay intact.",
      ),
    ],
  },
  {
    id: "owner-audit",
    part: "owner",
    minRole: "owner",
    title: "Audit: owner governance signals",
    summary: "Platform-wide security signals, Audit Insights trends, prompt monitoring, alerts, and the full audit log.",
    blocks: [
      p(
        "The Audit tab opens to Owner Audit and Audit Insights, with detailed sections collapsed below — click any header to expand it. User Prompt Activity, Security Alerts, and the Audit Trail each have their own independent user and date filters, so filtering one never narrows another. Every Export button downloads an Excel or CSV file of the exact rows you filtered, including columns naming who took each action.",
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
          ["Providers & secrets", "Provider health, expired or expiring keys, vault status, outdated model syncs, and providers failing connection checks."],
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
        "Recent Governance Activity highlights the latest platform-level activity — model availability changes, provider catalog status, key vault updates, Connector availability, and Agent approval activity — so issues are easy to spot and follow up on.",
        "User Prompt Activity lets you inspect saved prompts across the entire platform by person, conversation, model, and timestamp, using its own user and date filter.",
        "Security Alerts shows data-loss (DLP) and misuse flags raised from prompts across the platform, with sensitive values redacted for safe review and Acknowledge / Reopen actions.",
        "The Audit Trail is your platform's tamper-evident log of every platform and organization change, newest first. Alongside its user and date filter, you can narrow results by severity, category, or keyword (Search actions, people, targets…).",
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
    summary: "Set up alert email delivery, watch platform-wide activity, and track every notification.",
    blocks: [
      p(
        "The owner Alerts tab gives you full control over alerting: you configure email delivery, create rules that monitor activity across the entire platform, and see every organization rule along with its scope. Alerts are always logged in-app even if email isn't set up.",
      ),
      sub("Email Delivery: configuring SMTP"),
      note(
        "info",
        "Aperture Chat verifies your mail server's TLS certificate and refuses self-signed or mismatched certificates for security. If an email fails to send, the platform retries automatically with increasing wait times between attempts.",
      ),
      sub("Alert Rules"),
      list([
        "Rules work exactly as described in the Administrator Guide — Prompt-injection template, Suspicious-activity template, Support-reports template, or New rule, with action patterns, a Minimum severity, an optional Watched user, a threshold within a window, a cooldown, email recipients (empty recipients means in-app only), and Only these detections to narrow a rule to specific prompt detectors.",
        "Owner rules monitor audit activity across the entire platform, including owner actions. Organization rules created by workspace admins appear in the same list, clearly labeled by scope so you always have the full picture.",
      ]),
      sub("Alert Deliveries"),
      p(
        "Every triggered alert appears with its delivery status — sent, queued, failed (with the exact email error), email not configured, or logged in-app — and Export downloads the full log as an Excel workbook or CSV file, including archived entries. Click Archive to clear an entry from the default view without losing its history, and use Show archived whenever you want to review or Restore past entries. Platform owners can archive any delivery, including platform-wide ones.",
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
      "Everything you need for everyday work in Aperture Chat — chatting with approved models, drafting documents, slide decks, and spreadsheets, searching your organization's knowledge, using agents and automations, and managing your account and security. No technical background required.",
  },
  admin: {
    file: "aperture-admin-guide",
    docTitle: "Administrator Guide",
    badge: "For workspace administrators",
    subtitle:
      "Everything in the User Guide, plus the full Admin console: managing users and groups, model access, workspace connectors, single sign-on, analytics and token limits, support tickets, personal data protection, training datasets, audit logs, and alerts. No technical background required.",
  },
  owner: {
    file: "aperture-owner-guide",
    docTitle: "Platform Owner Guide",
    badge: "For platform owners",
    subtitle:
      "Everything in the User and Administrator Guides, plus platform-wide setup and governance: model providers and API keys, organization model and connector limits, SSO and security policies, branding, usage budgets, Elastic export, platform updates, maintainer report sharing, audit logs, and alerts. No technical background required.",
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
