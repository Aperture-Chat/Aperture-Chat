<div align="center">

<img src="apps/web/public/favicon.svg" width="72" height="72" alt="Aperture Chat logo">

# Aperture Chat

**The self-hosted AI workspace for your organization.**<br>
Chat, documents, slide decks, spreadsheets, agents, automations, and knowledge, on infrastructure you control.

[![Latest release](https://img.shields.io/github/v/release/Aperture-Chat/Aperture-Chat?style=flat-square&color=0f766e&label=release)](https://github.com/Aperture-Chat/Aperture-Chat/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569?style=flat-square)](LICENSE.md)
![Deploy: Docker Compose](https://img.shields.io/badge/deploy-Docker%20Compose-0ea5e9?style=flat-square)
![Frontend: React 19](https://img.shields.io/badge/frontend-React%2019%20%2B%20TypeScript-6366f1?style=flat-square)
![Backend: FastAPI](https://img.shields.io/badge/backend-FastAPI%20%2B%20Python-0284c7?style=flat-square)

[Features](#features) · [Get started](#get-started) · [Updates](#updates-and-images) · [Architecture](#architecture) · [Development](#development) · [Documentation](#documentation) · [License](#license)

<br>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/product-tour-light.png">
  <img src="docs/images/product-tour-light.gif" alt="Tour of the current Aperture Chat interface: a cited agent answer in chat, a structure diagram, a colored code block, Agents, Automations, a knowledge base showing a file's properties and ethical wall, a folder kept in sync under a client-matter number, the document editor, sharing a draft with two colleagues, the slide editor, a spreadsheet with a table, formulas, and a chart, and the Admin Console" width="100%">
</picture>

<sub>The current interface in a synthetic organization, answered by an open model (Qwen 3.5 9B) running locally.
Watch the narrated walkthrough at <a href="https://aperturechat.com/#demoPanel">ApertureChat.com</a>.</sub>

</div>

## Why Aperture Chat

<table>
<tr>
<td width="33%" valign="top">

**Your infrastructure**<br>
Run the whole workspace with Docker Compose. Application data and encrypted
provider credentials stay in your deployment.

</td>
<td width="33%" valign="top">

**Any approved model**<br>
Connect OpenAI, Anthropic, Azure OpenAI, Azure AI Foundry (Claude included),
Google Gemini, OpenRouter, Ollama, and other OpenAI-compatible providers, then
decide who may use each model.

</td>
<td width="33%" valign="top">

**Built-in governance**<br>
Role-aware consoles, SSO and SCIM, group policies, audit trails, retention,
and analytics for the people responsible for AI use.

</td>
</tr>
</table>

Platform owners configure providers and organization-wide controls; tenant
administrators manage their people, groups, and sources; users work with the
models, knowledge, and tools assigned to them.

Requests to configured model providers, cloud connectors, and web search leave
your deployment when those features are used. Choose providers and access
policies appropriate for your organization's data.

> **Current release [v0.5.36](https://github.com/Aperture-Chat/Aperture-Chat/releases/tag/v0.5.36)**
> Adds Review tables, workspace-wide Search, folders with standing notes and
> knowledge, live MCP tool steps, Drafts local pictures and persisted versions,
> gateway content filters across every route, plain-language copy polish across
> the interface, Help Center, and guides, and auth, SSO, SCIM, and legal-hold
> hardening.
> v0.5.35 refreshed all three training libraries and guides and aligned
> automation scheduling with personal data protection.
> See the [release notes](docs/DOCKER_RELEASE.md#new-since-v0535) and
> [all releases](https://github.com/Aperture-Chat/Aperture-Chat/releases).

## Features

### Chat

| Light | Dark |
| --- | --- |
| ![Chat with the Policy Assistant agent: a cited answer drawn from the uploaded travel policy](docs/images/chat-light.png) | ![Dark mode: a colored Python code block with Copy, Download, Preview, and Edit](docs/images/chat-dark.png) |
| ![A structure diagram of the vendor approval workflow with its Copy, PNG, SVG, Code, Style, and Edit toolbar](docs/images/chat-diagram-light.png) | ![The same structure diagram in dark mode](docs/images/chat-diagram-dark.png) |

| Research steps | Clarifying questions |
| --- | --- |
| ![A reply's work trace listing its research steps: two more knowledge searches and a worked-out figure, then the cited answer](docs/images/chat-steps-light.png) | ![A reply paused on a question card: question 1 of 3 with a suggested choice, Next, Decide for me, and Always decide for me](docs/images/chat-questions-light.png) |

<sub>The two pictures above use a scripted stand-in model (shown as <code>qa-stub</code>), so the answer text is scripted; the question card, the steps, and the trace are the application's own. See <a href="docs/images/README.md">how the pictures were made</a>.</sub>

<p align="center">
  <img src="docs/images/chat-fallback-light.png" alt="A reply's work trace: a safety filter at Azure withheld the reply twice, then qa-stub answered instead, followed by the answer" width="760">
</p>

<sub>Also scripted: a stand-in model (<code>qa-filtered</code>) answered every try with the filter's refusal and named Azure as its server, and a second stand-in (<code>qa-stub</code>) wrote the answer. The retries, the switch, and the trace are the application's own.</sub>

<p align="center">
  <img src="docs/images/chat-handover-light.png" alt="A reply's work trace: routed to qa-drops, wrote the reply, then qa-stub finished the reply because qa-drops ran into an error part-way through, followed by the whole answer" width="760">
</p>

<sub>Scripted as well: one stand-in model (<code>qa-drops</code>) sent the first two sentences and then broke its connection, and a second stand-in (<code>qa-stub</code>) wrote the rest. The switch, the joined answer, and the trace are the application's own. No real model failed for this picture.</sub>

<p align="center">
  <img src="docs/images/chat-python-light.png" alt="The artifact canvas after Preview ran a Python code block: Python output, Finished in 0.01 seconds, and a printed table of six monthly figures with their total and average" width="760">
</p>

<sub>The Python code in this picture was written by a scripted stand-in model. It ran in the browser, and the printed table and the run time are the application's own.</sub>

- **Approved models and agents.** Pick a model or agent for each conversation. Access follows provider, platform, tenant, group, user, and deny policies.
- **Reasoning levels.** Under **Reasoning** in **Send options**, choose **Fast**, **Balanced**, or **Smart**. They ask the model for low, medium, and high reasoning, the same on every model that supports it. **Fast** also keeps the answer short and skips research steps. Check **Auto** and Aperture picks the level for each message from its words and attachments, without asking a model. The rail then shows the level it picked.
- **Grounded answers.** Use attachments, knowledge bases, connected documents, and web search, then open the citations behind an answer. Attached files are kept and open in the document viewer, and typing `#` brings a knowledge file or a whole base into the message as a block you can check before you send.
- **When a web search fails.** With **Web** on, a search that fails no longer ends the reply with an error. The reply is written without web results, the work trace shows **Could not search the web** with the search engine and a short reason, and the failure is recorded in the audit log. Drafts does the same and says the draft was written without web results.
- **Research steps.** Before it answers, a reply can search your knowledge again, search the web, read a linked page, or work out a figure exactly, up to three rounds of four steps. Each step shows in the work trace with what it looked for. Steps use only the knowledge and web access already allowed for that message, a page step reads only an address from the search results, your own messages, or your knowledge sources, and Fast replies skip them.
- **Clarifying questions.** When a request is unclear, a reply pauses to ask up to three multiple-choice questions, one at a time, with a suggested choice. **Decide for me** lets the assistant choose and say what it assumed, and the **Ask me when unclear** switch in Send options turns questions off.
- **Replies that keep running.** A reply runs on the server, so it keeps going when you reload, close the browser, or switch to another chat, and it is there when you come back. **Stop** ends it. If the connection drops, the reply picks up where it stopped, and an empty answer to "continue" is asked again instead of ending the reply.
- **When a model fails.** If the model you chose runs into an error, loses its connection, or returns an empty reply, another model you are allowed to use takes over at once. Aperture picks the one nearest in ability: a full-size model stands in for a full-size model, and a model from another company comes first. If the first model had already written part of the reply, those words stay and the other model finishes it. The work trace names the model that took over and says why. Drafts does the same for documents, decks, and spreadsheets, and its closing line names the model that wrote the work. A rejected provider key is still reported as it is, and a custom agent's reply is not handed to another model. Each switch is recorded in the audit log.
- **When a provider's filter refuses.** Some providers run their own safety filter (Azure does for the OpenAI models it hosts) and send "I'm sorry, but I cannot assist with that request." in place of the answer. Aperture asks again twice. If the filter keeps refusing, another model you are allowed to use answers instead, and the work trace names it. A reply the filter cuts off partway goes on from where it stopped. Each switch is recorded in the audit log.
- **When a provider cannot serve a model.** A router such as OpenRouter passes each model to the company that hosts it, and that host can decline to serve a request. The reply used to come back empty. Now another model you are allowed to use answers instead, and the work trace says which model was not available and where. If no other model may answer, the message names the host and gives its reason. Each switch is recorded in the audit log.
- **Pictures in replies.** Ask for pictures, photos, or images and the reply places them where they belong. With **Web** on, each one is a freely licensed photo from Wikimedia Commons (public domain, CC0, CC BY, or CC BY-SA) with its credit and a link to its source. Otherwise, or when no photo fits, an image model you may use draws an illustration that is labelled as one. When neither is possible, the reply says so in that place. The OpenRouter model sync also brings in models that only make pictures, such as MAI-Image.
- **Code and diagrams.** Code blocks are colored, editable in place, and offer **AI edit** on a highlighted selection; **Download** names the file from its contents, and HTML, SVG, and CSS previews open in a canvas. A code block that is still being written keeps its newest lines in view until you scroll up in it. Ask for a diagram and get a structure chart you can restyle with eight themes, rearrange by dragging, and export as PNG or SVG. Arrow labels keep clear of each other and of the cards, and two arrows between the same two cards are drawn apart. **Edit** opens any diagram (a flowchart, a timeline, a mind map, a pie chart, and the rest) as a list of its parts: rename one, move it up or down, add one, or remove one, with the source one click away.
- **Run Python.** **Preview** on a Python code block runs the code in your own browser and shows what it prints. Nothing is sent to the server, and the code cannot read the page, your files, or the internet. It has Python's built-in library only. A run is stopped after 20 seconds or 200,000 characters of output, and **Stop** ends it sooner. Code in a language with nothing to show, such as Java or shell, has no **Preview** button; its source still opens from the pull tab at the right edge of the chat.
- **Client-matter numbers.** File a chat under a client-matter number from the **Matter** row in **Send options**. Numbers you type are saved for reuse, and the same numbers tag knowledge bases, so records staff can find a matter's chats in retention and its knowledge bases in Library search.
- **Dictation.** Speak into the composer's microphone. Transcription uses a Gemini Flash model or a speech model such as Whisper or gpt-4o-transcribe (on Groq, OpenAI, Azure OpenAI, or Azure AI Foundry), and a busy or unreachable model hands the recording to the next one.
- **Work traces.** Review the steps, sources, and provider-reported usage behind each reply, live while it streams. The finished step reads **Started writing after** the time you waited for the first words. Provider-reported usage depends on the provider.
- **Response actions.** Copy, regenerate, rate, or branch from an answer, and transfer it to Drafts. A rating belongs to the version of the reply it was given on, so **Regenerate** starts unrated, and the notes about memories a reply used or saved stay with it on every device.
- **Organized history.** Keep conversations tidy with folders, pins, and archives. Read state follows your account across browsers.
- **Folders with notes and knowledge.** Choose **Folder settings** in a folder's menu to write notes the assistant should always follow and tick the knowledge bases it should search. Every chat in that folder, and in the folders inside it, uses them from its next message, and a line above the message box says so. **New chat in this folder** starts one there.
- **Search everything.** **Search** (⌘K or Ctrl K) looks through your chats, documents, drafts, reviews, agents, and automations for the words you type, in any order and with or without accents. Names come before mentions. Choosing a result opens that very item: a document opens in the viewer at the page that matched.
- **Download or delete a chat.** From a chat's menu, **Download** saves the conversation as a Word document or a Markdown text file: who said what and when, tables and diagrams included, with each source written out by name and page. **Delete** asks once and then removes the chat for good, unless it is on hold.
- **Answer alerts.** When an answer or a review finishes while you are looking at something else, the browser tab shows how many are ready. Turn on **Answer alerts** in Account and the computer tells you as well. The alert never names the chat, because it can show on a locked screen.
- **Quick in long conversations.** Drafts, the consoles, and the Word, Excel, and PowerPoint tools load the first time you open them, so the workspace has less to download when it opens. A long chat stays smooth while a reply is written, because earlier messages are no longer redrawn with every word, and a diagram is drawn once its block is complete.
- **Who is speaking.** Your own messages sit a little to the right in a shallow well, and replies lie open on the page. A thin line runs down the side under the avatars: gray beside your messages, the accent color beside the replies, with a curve where the speaker changes. While a reply is being written, the accent color runs down your line toward it, unless the device is set to reduce motion. On a phone the indent is half as deep and the line is a short stitch between messages. An account with no photo shows its initials on a five-blade shutter, turned by an amount worked out from the person's name, so people with the same initials usually look different.

| Two speakers | Dark mode |
| --- | --- |
| ![A chat with two questions and two replies: each question sits to the right in a shallow well beside a PS initials avatar, and a thin line curves between the avatars, gray beside the questions and teal beside the replies](docs/images/chat-speakers-light.png) | ![The same chat in dark mode](docs/images/chat-speakers-dark.png) |

<sub>The replies in these two pictures were written by a scripted stand-in model (shown as <code>stand-in</code>), not a real one, and the lease in them is invented. The wells, the line, and the avatars are the application's own. See <a href="docs/images/README.md">how the pictures were made</a>.</sub>

<details>
<summary><b>Mobile layout</b></summary>
<br>
<img src="docs/images/chat-mobile.png" alt="A cited Policy Assistant answer on a phone-sized screen with the compact composer" width="320">
</details>

### Documents, slide decks, and spreadsheets

| Document editor | Slide editor |
| --- | --- |
| ![Document editor with a project brief, compact formatting toolbar, save status, and drafting assistant](docs/images/drafts-light.png) | ![Slide editor in dark mode: the project brief rebuilt as a deck in the Editorial design, with a big-number slide, theme choices, and the slide panel](docs/images/deck-dark.png) |

| Spreadsheet | Pivot table |
| --- | --- |
| ![Spreadsheet editor with a synthetic budget workbook: a department table, a SUM formula in the formula bar, and a stacked column chart](docs/images/spreadsheet-light.png) | ![Spreadsheet editor in dark mode: a pivot table of spending by office and category, a formula reading its totals, and a bar chart](docs/images/spreadsheet-dark.png) |

- **One workspace, three formats.** Switch between **Document**, **Deck**, and **Spreadsheet** in Drafts. Manual editing, import, saving, and export work even before AI drafting is configured.
- **Spreadsheets.** Build multi-sheet workbooks with Excel-style formulas, tables, pivot tables, and charts, open and export `.xlsx` and `.csv` files, and ask the **Spreadsheet Assistant** to edit a selection or build whole tables.
- **Drafting context.** Choose templates, upload a Word template, attach files, select knowledge, and control web search from the assistant rail. **Open in editor** opens a Word or PDF file with its page setup, headers, footers, and tables intact, a Markdown or text file as the document, or a PowerPoint file as the deck. Ask for page layout in plain words and it is applied without rewriting a word.
- **Drafting model and reasoning.** The **Model:** menu lists only models that write text. An image model you may use still draws slide pictures and illustrations in the background. **Assistant settings** offers the same **Fast**, **Balanced**, and **Smart** levels and **Auto** box as chat, for documents, decks, and spreadsheets, and remembers your choice for both. When the assistant takes another pass to finish or fix its answer, that pass uses the same level.

<p align="center">
  <img src="docs/images/drafts-reasoning-light.png" alt="Drafts Assistant settings with the drafting agent, Reasoning set to Smart with the help line Takes longer and thinks it through, and the citation and question switches" width="760">
</p>

<sub>The drafting model shown (<code>Foundry GPT-5.5 stand-in</code>) is a scripted stand-in registered as an Azure AI Foundry deployment; the settings panel is the application's own. See <a href="docs/images/README.md">how the pictures were made</a>.</sub>

- **Keeps writing when you leave.** Go to chat or anywhere else while the assistant is writing a draft, and it finishes. Open **Drafts** again to find the finished draft. Reloading or closing the browser still stops it.
- **Start from chat.** Ask for a document, a deck, or a spreadsheet in chat and choose **Write in Drafts** or **Build in deck editor** on the card that appears; the request and its context carry over with no retyping. The card also appears when a request states its length (a page count, or 500 words or more) and for many more kinds of document, such as an affidavit, a term sheet, board minutes, or a closing checklist. A request for an email, a post, or a web page stays in chat.
- **Asks before it writes.** When a drafting request leaves something open, the assistant asks one to three multiple-choice questions under your request, for documents, decks, and spreadsheets, then writes with your answers. **Decide for me** skips them, and **Ask me when unclear** in the assistant's settings turns them off; chat shares the same switch.
- **Research while it writes.** A writing request can search your knowledge, search the web, read a linked page, or work out a figure before it writes, and the steps it took are listed in the draft chat.
- **Check.** The **Check** key in the document status bar reads the page and lists blanks and placeholders still to fill in, defined terms that are never used or never defined, references to a numbered section the document does not have, references to an exhibit or schedule that is missing from the ones attached, and numbering that skips or repeats. Choose an item to jump to it. The checks run in the browser without a model.
- **Edit with AI.** Select text and choose **Ask AI**, or rework a whole slide with **Edit slide with AI**. Every suggestion is reviewed before it replaces anything, and word-level edits keep the original formatting. A **Legal & business** group adds actions such as **Tighten this clause**, **Break into numbered sub-clauses**, **Lead with the conclusion**, and **Make figures consistent**; decks add **Write a takeaway title**, and spreadsheets add **Add variance columns** and **Check that the totals add up**.
- **Pictures in papers.** Ask for a paper with pictures, or choose **Add a picture**, and the editor finds a freely licensed photo (with **Web** on) or draws a labelled illustration, with the credit and source under each photo. Pictures are stored inside the document, so they stay when it saves; a document can hold up to 8 MB. When a save is refused, the status says why, and **Retry** tries again.
- **Your own pictures.** In a document, **Insert**, then **Picture from a file**, places a picture from your device where you are writing. You can also paste one or drop it on the page. It is stored inside the draft.
- **Picture searches use your words only.** **Insert**, then **Web image**, asks what the picture should show and searches only for those words. A draft's title and a slide's text are never sent, because they can name a client or a matter. Slide picture searches go through the server with **Web** on, return only freely licensed photos from Wikimedia Commons, are recorded in the audit log, and put each photo's credit in the slide's notes. Slide backgrounds come from an image model or an upload, never from a web search.
- **Editor tools.** A `/` command menu, Markdown shortcuts, find and replace, a heading outline, zoom, and table and picture tools. For decks, a slide panel adds slides, changes layouts (including statement, big-number, and picture-with-bullets), and places pictures with alt text; a floating text toolbar formats text, overflowing text shrinks to fit as in PowerPoint, and seven theme designs, a slide sorter, snapping guides, and presenter view round it out.
- **Delete and add slide blocks.** Select any block on a slide, such as the title, a list, or the picture, and delete it with its delete button or the Delete key. Undo brings it back with its words. **Put back deleted blocks** returns the blocks the slide's layout came with, empty. To add something, choose the plus in the slide's largest empty area, or right-click an empty spot. The menu offers **Ask AI**, **Text box**, **Bullet list**, and **Picture**, and a slide holds up to 12 added blocks. Added blocks appear in the slide thumbnails and the PowerPoint export.
- **When AI pictures are off.** If no image model is available to you, **Generate AI picture** in the slide picture panel is greyed out and says what is missing and who can fix it.

<p align="center">
  <img src="docs/images/deck-add-block-light.png" alt="Slide editor with the add menu open in a slide's empty space, offering Ask AI, Text box, Bullet list, and Picture" width="760">
</p>

<sub>The model named in this picture (<code>qa-stub</code>) is a scripted stand-in that was not asked for anything; the slide text was typed by hand and the menu is the application's own. See <a href="docs/images/README.md">how the pictures were made</a>.</sub>

- **Share and edit together.** Every draft starts private. **Share** offers **Only me**, **My group**, or **Specific people**; group shares follow current group membership. A shared draft saves itself into one live copy, two people can edit at once, and their changes merge (documents by paragraph and word, decks by slide, spreadsheets by cell) while colored initials show who else is in it. Only the owner changes sharing, archives, or deletes it. If your access to a shared draft is removed, the editor says so on screen and stops saving, so nothing more is sent.
- **Pictures in saved versions.** When a picture finishes loading into the document, you can choose **Save version** right away. The saved version includes the embedded picture.
- **Versions you can trust.** Save versions, compare any two, and return to an earlier one, also after a reload or on another computer. Preview history and archive drafts. On a shared draft every saved version records who saved it and **Bring back** restores it for everyone. Entries marked **Local only** stay in the browser, so export a copy before switching devices. After its first save, a new draft has its own address, so a reload or a bookmark opens it again.
- **Academic formatting.** MLA-aware layout with double spacing, first-line indents, and reference formatting.
- **Export.** Download Word (`.docx`), Markdown (`.md`), PowerPoint (`.pptx`), or Excel (`.xlsx`), build an archival PDF/A file, or print. Pictures, charts, and diagrams go into the Word, PDF, and PowerPoint files; when one cannot be included, the export says so and names what was left out.

| Asks before it writes | Check |
| --- | --- |
| ![The Document Assistant paused under a request with question 1 of 2, Who is this memo for?, and a suggested choice](docs/images/drafts-questions-light.png) | ![The Check panel beside a consulting agreement: three blanks to fill in and two defined-term findings](docs/images/drafts-check-light.png) |

<sub>The question card on the left came from the same scripted stand-in model. The Check panel uses no model.</sub>

<p align="center">
  <img src="docs/images/drafts-share-light.png" alt="The Share dialog on the project brief with Specific people chosen: Priya Shah and Marcus Lee added, and the rest of the organization listed to add" width="760">
</p>

<details>
<summary><b>Document in dark mode, deck in light mode</b></summary>
<br>

| Document, dark | Deck, light |
| --- | --- |
| ![Document editor in dark mode](docs/images/drafts-dark.png) | ![Slide editor in light mode with the deck in the Midnight design](docs/images/deck-light.png) |

</details>

### Review

Ask the same questions of many documents at once and read the answers as a table: one row for each document, one column for each question.

- **Set up.** Choose documents from your knowledge bases, or add files on the spot, then write your questions or start from a ready-made set. A review holds up to 40 documents, 20 questions, and 200 answers. Each question can ask for text, yes or no, a date, or an amount.
- **Answers you can check.** Every answer names the pages it came from. Open one to read it in full, and choose a source to see that page with the passage marked. When a document does not hold the answer, the table says **Not in this document** instead of guessing, and an answer the model could not support with a source is not shown.
- **Whole documents where they fit.** The model is given the whole document when it fits. For a longer one it is given the opening and the passages closest to the question, and the answer says so.
- **Keep working on it.** A review runs on the server, so you can close the page. Stop it, ask one question again, or change a question and answer only what changed.
- **Take it with you.** Download the table for Excel or as a CSV file, with the sources beside the answers.
- **The same rules as everywhere else.** A review is private to the person who made it. It uses only the models and documents that person may use, checked again each time the table is opened: if a document is deleted or closed to them, its answers disappear too. Content filters, personal data rules, usage limits, and the audit log all apply.

### Agents and automations

| Agents | Automations |
| --- | --- |
| ![Agents page with three agents, their models, audiences, knowledge, and readiness](docs/images/agents-light.png) | ![Automations page with weekly, weekday, and one-time automations and their next runs](docs/images/automations-light.png) |

- **Agents** bundle instructions, a model, knowledge, tools, prompts, and skills into a reusable assistant. Choose who can use each one, check its readiness, and start from a template or duplicate an existing agent. Templates fold away under **Start from a template** and include **Contract Reviewer**, **Deposition Summarizer**, **Financial Analyst**, and **Client Memo Writer**.
- **Who can use an agent.** Share the agent with the people who need it. For regular users, an administrator must also turn on **Can use agents** in at least one of their groups. This applies in chat, search and automations. People who lose access can still pause a saved automation.
- **Models that write.** The **AI model** list on an agent's profile leaves out models that only make pictures, because an agent needs a model that writes. Its answers can still include pictures. An agent saved on a picture model says so and asks you to choose another model before saving.
- **Long prompts and skills.** An agent receives each attached prompt or skill up to 65,000 characters, in chat and in automations. The Library editor counts the characters against that limit.
- **Automations** run a prompt through one or more models or agents, once, weekly, or on a cron schedule in the time zone you choose. A live preview lists the next runs, and invalid schedules are rejected before they are saved. Recipes such as **Weekly matter status**, **Month-end variance commentary**, and **Regulatory watch** fill in a starting prompt and schedule.
- **Run at** shows the time in the time zone you chose. Renaming a one-time automation keeps the original time, even when the clocks go back. To schedule a completed job again, choose a new time.
- **Personal data in automations.** When protection is on, run history masks protected values in instructions, answers and cited source names. Later steps receive the masked answer. Turn on **Hide values from the model too** to screen the prompt, instructions and context before they reach the model. The saved instructions remain editable in their original form.
- **Delivered where you work.** Each run arrives as a new chat or a new draft, and the last 10 runs, including **Run now**, are kept in the run history. Scheduled automations pause after three failures in a row.

### Library: knowledge and tools

| Knowledge | Tools |
| --- | --- |
| ![Company Policies knowledge base: a Word file's own properties, its sensitivity label, and the ethical wall that limits it to Finance](docs/images/knowledge-dark.png) | ![Tools library showing reusable prompt templates](docs/images/tools-dark.png) |

| Folder kept in sync | Filed under a matter |
| --- | --- |
| ![The Hartwell Acquisition knowledge base, filed under client-matter number 100482-0007, with its folder of five files kept in sync and each file listed under its subfolder](docs/images/knowledge-folders-light.png) | ![Send options in a chat with the Matter row open, offering the saved client-matter number 100482-0007](docs/images/chat-matter-light.png) |

- **Knowledge bases** combine uploaded files, web pages, and API sources. Uploads are keyword-searchable as soon as their text is extracted, and semantic vectors are added in the background. Extraction keeps what plain text extraction drops: Word headers, footers, footnotes and comments, slide speaker notes, PDF reviewer comments and filled form fields, and email attachments. Each file's own properties (title, author, dates, custom fields, Microsoft Purview sensitivity labels, Box metadata, SharePoint columns, Google Drive properties) are kept, searchable, and shown beside every cited passage. Handwriting, stamps, and pictures are read by the workspace's image-capable model (for example Gemini Flash on OpenRouter or GPT-4.1 on Azure AI Foundry), with local OCR as the fallback; each knowledge base can keep pages on the server instead. Web pages can bring in the linked pages of the same site (robots.txt and sign-in pages respected, up to 100 pages), cite each exact page, and, when a question needs a page that was not read up front, look it up on that site live (its links, its own search box) and cite it. An **ethical wall** in a file's metadata (an "Ethical wall" or "Information barrier" field naming a group) limits that file to the group's members, administrators included. Embeddings run locally; audio and video are transcribed by a configured model.
- **Folders.** Drag in whole folders, several at once, or choose one. Each file keeps its subfolder, and uploading the same folder again adds new files, updates changed ones in place, and skips the rest; files you delete in Aperture stay out. Turn on **Keep in sync** to add new and changed files every few minutes while Aperture is open in that browser (Chrome and Edge; other browsers ask you to choose the folder again with **Sync now**). Files deleted on the computer are never deleted in Aperture.
- **Client-matter numbers.** Give a knowledge base an optional client-matter number when you create it or in its settings. The number shows on the card and in the header, and searching for it lists every base filed under it.
- **Sync** re-fetches web pages and API sources and never touches uploaded files. API requests pass the outbound guards and refuse redirects.
- **Hide a connection** to remove it from attachment menus while keeping linked knowledge up to date. If the platform owner disables the connector, refreshes stop and the existing index stays in place.
- **Cloud sources.** Connect Google Drive, Box, SharePoint, OneDrive, or iManage with the provider's credentials and permissions. A successful connection does not grant every user access to every document. A source the workspace has switched off is left out of the attach menus in chat and in Drafts. A sign-in address must be an ordinary web address (`https://` or `http://`); anything else is refused.
- **Tools** hold MCP connections, prompt templates, and skills. Connections are tested before they are saved, and tool use remains subject to workspace policy: access is checked when a tool is approved and again at the moment it runs. When you turn on a connection for a chat message, the assistant can use its tools while it writes the reply, and the work trace names each one it used; a tool its server does not mark as only reading runs only if you approved the connection for that message.
- **Only me.** An administrator sets who can use an MCP connection under **Who can use it**: **Only me**, **Everyone**, or **Specific groups**. With **Only me**, other workspace administrators cannot see it, open it, or read its audit events. Platform owners still see every connection. Only the person who created the connection, or a platform owner, can choose **Only me**. When that person stops being an administrator, the connection returns to the administrators' view and the sign-in saved on it is removed. The same happens when someone else takes it out of **Only me**.

<p align="center">
  <img src="docs/images/tools-only-me-light.png" alt="A connection in the Library's Tools with Who can use it set to Only me, beside Everyone and Specific groups, and the line Only you can use this connection" width="760">
</p>

- **Prompts with blanks.** Write `{{client_name}}` in a prompt for the part that changes each time. When someone picks that prompt in chat, a short form asks for each blank and puts the finished words in the message. A blank left empty stays in brackets, such as `[client name]`.
- **Who gets a prompt or skill.** Administrators create prompts and skills, and whoever creates one sets **Who can use it** in its editor: **Only me**, **Everyone**, or **Specific groups**. A new one starts as **Everyone**. With **Specific groups**, people outside the ticked groups no longer find it in the **/** and **$** menus in chat. Administrators still see it, and can open and edit it in the Library. With **Only me**, other workspace administrators cannot see it, open it, attach it to an agent, or read its audit events. Platform owners still see every prompt and skill. Only the person who created one, or a platform owner, can choose **Only me**. An agent that carries an **Only me** prompt or skill warns that it will refuse chats from anyone else.

<p align="center">
  <img src="docs/images/prompt-audience-light.png" alt="A new prompt in the Library's Tools with Who can use it set to Specific groups, the Legal group ticked, and the line Only people in the groups you tick can use this prompt" width="760">
</p>

### Administration and identity

| Admin Console | Platform Owner Console |
| --- | --- |
| ![Admin Console user list with names and email addresses, roles, groups, and status](docs/images/admin-light.png) | ![Platform Owner Console model availability for a local model provider and three agents](docs/images/platform-dark.png) |

| Role | Responsibilities |
| --- | --- |
| **Platform Owner** | Providers and credentials, organization-wide model availability, the deployment-wide connector ceiling, organizations, branding, platform audit, alert email, Elastic export, and release updates. |
| **Tenant Admin** | Users, groups, access requests, SSO, model restrictions, connectors, knowledge, tools, policies, personal data protection, training datasets, retention, and tenant analytics. |
| **User** | Granted chat, drafting, agent, knowledge, and tool workflows. |

- **Sign-in.** OIDC with Entra ID, Google Workspace, Okta, or a custom provider; optional [WorkOS AuthKit](docs/WORKOS_SSO.md) with your own WorkOS account; SCIM 2.0 provisioning with its bearer token; local accounts with temporary-password rotation, authenticator setup, and recovery.
- **Account changes.** If someone changes your administrative role while you are updating an account or creating a group, Aperture checks your access again before saving.
- **Groups you created.** A workspace administrator can join or leave a group they created. Turn on **Add me to this group** when creating it, or use your own switch in the group's **Member** column later. Adding other administrators to a group stays with the platform owner.
- **Secrets.** Provider and connector secrets are encrypted at rest and masked in the UI and API. Managing or revealing provider secrets requires platform-owner authorization; workspace admins can replace their own connectors' credentials but never read them back.
- **Personal data.** Optionally conceal Social Security, card, and account numbers, contact details, health identifiers, and secrets wherever chats are stored, shown, or exported, and keep them from the model. Detection runs inside your deployment.
- **Content filters.** Attach rules to a model that hide or refuse what you choose. They hold for everything that model is asked, wherever the request comes from: chat, the document passages and web pages it reads, Drafts, Review, automations, and saved memories. What a model writes back is checked too.
- **Training datasets.** Optionally capture de-identified ratings and corrections, route them by practice area and department, review them, and download fine-tuning datasets for an open-weight model.
- **Oversight.** Administrative actions and chat activity feed audit and analytics views that fit the window you have. Filter each section to one person or several, export what you see as an Excel workbook or a CSV file, and open the conversation behind a runtime record. Audit dashboards group signals by what needs attention and chart trends, and every number opens its records. The row for a reply another model finished names both models, the reason, and the provider's HTTP status, and a web search that failed has its own row; both are rated as warnings. Alert rules can email on matching activity, including chosen prompt detections such as prompt injection. Owners can send audit, usage, chats, documents, and users to Elastic for Kibana. Tenant administrators see prompt activity only for the users they administer.
- **Support tickets.** Problem reports become tickets that admins work in a Reports tab and reporters follow in **Help › My reports**. Owners can share a redacted copy with the maintainers, who track it as a GitHub issue. See [support tickets](docs/SUPPORT_TICKETS.md).
- **Learn your way around.** Choose **Watch the access walkthrough** before signing in. Open **Help** › **Learn** for 32 more lessons. Administrators and platform owners can open **Documentation** in their consoles for 18 and 20 lessons respectively.
- **Follow along.** Each step highlights the control to use or shows a short checklist. Captions sit above the playback controls. Expand the video, open **Transcript** or use **Step by step** alongside it. All three downloadable guides now show how to follow a chat exchange and check an agent’s citations.

<p align="center">
  <img src="docs/images/access-walkthrough-light.png" alt="The sign-in walkthrough highlights Request access, with step 3 of 15 above the playback controls and written instructions alongside" width="760">
</p>

<sub>The walkthrough uses a sample workspace. No model was called. See <a href="docs/images/README.md">how the picture was made</a>.</sub>

## Get started

### Run a published release locally

Requires Docker Engine with Compose v2. Download and extract the Docker bundle
from a [reviewed release](https://github.com/Aperture-Chat/Aperture-Chat/releases),
then open a terminal in the extracted directory:

```bash
cp .env.example .env
# Edit .env before continuing:
#   APERTURE_IMAGE_TAG=v0.5.36
#   APERTURE_SECRET_KEY=<a unique, high-entropy secret of at least 32 characters>
docker compose -f docker-compose.release.yml --profile local pull
docker compose -f docker-compose.release.yml --profile local up -d
docker compose -f docker-compose.release.yml --profile local ps
```

Use the tag that matches your bundle, then open `http://localhost:5173`. A fresh
data volume has no seeded owner, demo users, or provider catalog: create the
first platform owner, then configure the installation.

Both the source and release Compose stacks enforce production authentication
and secret requirements, including with the `local` profile. The local profile
binds the API and web ports to loopback and does not enable development auth.

### Install on a VPS with HTTPS

With Docker Compose, Python 3, a DNS hostname, and ports 80/443 available, run
the installer from a reviewed release bundle:

```bash
python3 scripts/install-release.py --directory ./deployment --domain chat.example.com --tag v0.5.36 --start
```

Replace the domain and version. The installer writes private configuration, a
strong secret, and a stable Compose project identity, and it refuses to
overwrite an existing installation. Omit `--start` to review the configuration
before Docker starts, and complete first-owner setup immediately afterwards.
See [Docker deployment](docs/DOCKER_RELEASE.md) for manual HTTPS setup, forks,
private registries, and upgrades.

### First steps

1. Create the first owner account and store its credentials securely.
2. In the Platform Owner Console, add a provider and validate the connection.
3. Sync its model catalog and enable the models your organization should use.
4. Set up users and groups, grant models, and review access requests.
5. Add knowledge, connectors, agents, and tools deliberately, then check access as an ordinary user.
6. Send a real test message and check the response, sources, and audit records.

New users can request access from the sign-in screen, which also offers a
pre-login walkthrough. Users who receive a temporary password choose their own
when prompted.

<p align="center">
  <img src="docs/images/sign-in.png" alt="Sign-in screen with email sign-in, access requests, and the pre-login walkthrough" width="760">
</p>

## Updates and images

Every release publishes multi-architecture (`linux/amd64`, `linux/arm64`) images
to `ghcr.io/aperture-chat/aperture-chat-api` and
`ghcr.io/aperture-chat/aperture-chat-web`.

| Tag | Use |
| --- | --- |
| `v0.5.36` | Reviewed stable release. Prefer a specific version for deployments. |
| `latest` | Moving alias for the newest stable release. |
| `dev`, `test`, `main` | Moving image pairs for each release branch. |
| `v0.5.36-dev`, `v0.5.36-test`, `v0.5.36-main` | Moving branch aliases for commits carrying that version. |
| `<branch>-<full-commit-sha>` | Commit-addressed builds. Record manifest digests for exact reproducibility. |

Changes are promoted **dev → test → main**. Both test images must be inspectable
before main is promoted, and a stable release reuses those inspected manifests
without rebuilding. Verify both the API and web digests, not just the tags.

The release stack includes an owner-controlled updater sidecar that pulls the
new image pair, recreates the API and web services, verifies health and version,
and attempts a rollback on failure. It has Docker-socket access and therefore
host-level control. Existing and source-built deployments need the manual setup
described in the deployment guide; a version notice alone does not install it.

Back up persistent data and private configuration before upgrading, and keep
the Compose project name, volume names, and signing secret unchanged. Never use
`docker compose down -v` for an upgrade. See the
[upgrade procedure](docs/DOCKER_RELEASE.md#upgrade) for migrations, recovery,
and manual updates.

## Architecture

| Path | Purpose |
| --- | --- |
| `apps/web` | React 19, TypeScript, Vite, and Vitest: the product UI and training media. |
| `services/api` | FastAPI: model routing, identity, policy, persistence, retrieval, and automation. |
| `services/api/app/db` | SQLAlchemy models, Alembic integration, and explicit import/transfer utilities. |
| `infra/caddy` | Reverse proxy and HTTPS configuration. |
| `infra/updater` | Release updater sidecar. |
| `docs` | Deployment, architecture, product images, and role guides. |

Application data spans SQL-backed state (SQLite by default), remaining JSON
state, and dedicated local stores such as the knowledge vector index. An
optional PostgreSQL Compose profile requires an explicit, verified migration and
`APERTURE_DATABASE_URL`; enabling the profile alone does not switch storage.
Back up the full data set and the secret, not just `runtime_state.json`.

The scheduler and some stores are process-local, so PostgreSQL alone does not
make multiple API replicas safe. Outbound protections block metadata and
link-local destinations and restrict private networks; allow required internal
hosts explicitly rather than disabling the protections. See
[architecture](docs/architecture.md) for details.

## Development

Requirements: Node.js 24+ (see `.nvmrc`), npm, and Python 3.12+.

```bash
cp .env.example .env
npm ci
python3 -m venv services/api/.venv
services/api/.venv/bin/python -m pip install -e './services/api[dev]'
```

Run the web app and the API in separate terminals:

```bash
npm run dev:web
```

```bash
cd services/api
.venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The API loads the root `.env`, and the Vite server proxies API requests to port
8000. A clean local instance can create its first owner without a provider key;
add and enable a model before testing generation. Local development can
generate a persisted signing secret when none is configured, while deployed
Compose stacks require an explicit strong secret.

To run source-built containers, configure `.env` (including the secret) and run:

```bash
docker compose --profile local up -d --build
```

Checks to run before submitting changes (see
[CONTRIBUTING.md](CONTRIBUTING.md#run-the-checks) for checks by area):

```bash
git diff --check
npm --workspace apps/web run typecheck
npm run test:web
npm run build:web
cd services/api && .venv/bin/ruff check . && .venv/bin/python -m pytest -q
```

## Contributing

Bug reports, ideas, documentation fixes, and code are all welcome. Read
[CONTRIBUTING.md](CONTRIBUTING.md) to get started. In short: fork the
repository, branch from `dev`, and open a focused pull request back to `dev`.
Maintainers review it and promote merged work through `test` to `main`. Issues
labeled [`good first issue`](https://github.com/Aperture-Chat/Aperture-Chat/labels/good%20first%20issue)
are a good place to start.

Never commit populated environment files, credentials, runtime databases,
production logs, or private deployment details. Screenshots and examples must
use synthetic data. Report vulnerabilities through [SECURITY.md](SECURITY.md).
Participation follows the [Code of Conduct](CODE_OF_CONDUCT.md), which is also
published at [aperturechat.com](https://aperturechat.com/code-of-conduct.html).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Documentation index](docs/INDEX.md) | Reader paths and repository map. |
| [Docker deployment and release notes](docs/DOCKER_RELEASE.md) | Installation, image tags, updates, health checks, and recovery. |
| [Architecture](docs/architecture.md) | Services, access boundaries, persistence, and integrations. |
| [Personal data and training datasets](docs/PRIVACY_AND_TRAINING_DATA.md) | Concealment coverage, detectors, capture, routing, and dataset export. |
| [User guide (PDF)](docs/aperture-user-guide.pdf) | Chat, sources, drafts, and account help. |
| [Administrator guide (PDF)](docs/aperture-admin-guide.pdf) | Access, groups, policies, retention, and issue review. |
| [Platform owner guide (PDF)](docs/aperture-owner-guide.pdf) | Providers, organization controls, and operations. |
| [Training publication](docs/TRAINING.md) | Lesson sources and media regeneration. |
| [README image maintenance](docs/images/README.md) | How these screenshots and the tour are captured. |

## License

Aperture Chat is open source under the [MIT License](LICENSE.md). Anyone may
use, copy, modify, merge, publish, distribute, sublicense, and sell the
software, including commercially, provided the copyright and license notice
are included in all copies or substantial portions of it. The software is
provided as-is, without warranty.
