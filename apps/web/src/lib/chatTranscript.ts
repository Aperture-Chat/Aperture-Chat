import { splitAssistantThinking } from "./assistantThinking";
import { citationLocationLabel, citationWebHost } from "./citationTargets";
import { triggerBlobDownload } from "./clipboard";
import { plainDraftCitations } from "./draftCitations";
import { messageWithActiveResponseVersion } from "./responseVersions";
import { formatTimestamp } from "./serverClock";
import type { ChatCitation, ChatMessage, ChatThread } from "./types";

export type TranscriptFormat = "docx" | "md";

type TranscriptOptions = {
  /** Who the chat belongs to, as their turns are headed. */
  person: string;
  assistant: string;
  now?: Date;
  /** Word holds pictures inside the file; a text file can only name them. */
  holdsPictures?: boolean;
};

const PICTURE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const NAME_BYTES = 150;

const escaped = (text: string) => text.replace(/[\\[\]*_`<]/g, "\\$&");

function sourceLine(citation: ChatCitation): string {
  const name = escaped(citation.source_name || citation.source_uri || "Source");
  if (citation.source_uri && citationWebHost(citation.source_uri)) return `[${name}](${citation.source_uri})`;
  const where = citationLocationLabel(citation);
  return where ? `${name}, ${where.replace(/^[A-Z]/, (letter) => letter.toLowerCase())}` : name;
}

function sourcesSection(citations: readonly ChatCitation[]): string {
  // A source the reply only looked at is not one it relied on.
  const lines = [...new Set(citations.filter((citation) => citation.cited !== false).map(sourceLine))];
  return lines.length ? `**Sources**\n\n${lines.map((line, index) => `${index + 1}. ${line}`).join("\n")}` : "";
}

function namedPictures(text: string): string {
  return text.replace(PICTURE, (picture, name: string, address: string) =>
    /^https?:/i.test(address) ? picture : `*[Picture: ${name.trim() || "no description"}]*`,
  );
}

/** What was said, with the assistant's working left out and its markers named. */
function wordsSaid(message: ChatMessage): string {
  if (message.role === "user") return message.content.trim();
  return plainDraftCitations(splitAssistantThinking(message.content).visibleContent, message.citations ?? []).trim();
}

/** What stands under the words of a turn: a reply cut short, files, sources. */
function turnNotes(message: ChatMessage, files: readonly string[]): string[] {
  const reply = message.role === "assistant";
  return [
    reply && message.status === "error" ? "*This reply stopped before it was finished.*" : "",
    files.length ? `*Attached: ${files.join(", ")}*` : "",
    reply ? sourcesSection(message.citations ?? []) : "",
  ];
}

function turnTime(message: ChatMessage): string {
  const time = message.completedAt || message.createdAtIso || message.executedAt;
  return time ? formatTimestamp(time) : message.createdAt;
}

/** One turn as it reads on screen, or null when it holds nothing to read. */
function turnText(message: ChatMessage, { person, assistant, holdsPictures }: TranscriptOptions): string | null {
  if (message.role !== "user" && message.role !== "assistant") return null;
  const shown = messageWithActiveResponseVersion(message);
  const said = wordsSaid(shown);
  const files = (shown.attachments ?? []).map((file) => escaped(file.name)).filter(Boolean);
  if (!said && !files.length) return null;
  const speaker = escaped(shown.role === "user" ? person : assistant);
  return [`**${speaker}** · ${turnTime(shown)}`, holdsPictures ? said : namedPictures(said), ...turnNotes(shown, files)]
    .filter(Boolean)
    .join("\n\n");
}

/** A chat to keep or hand to someone without an account: who said what and
 * when, with its sources written out, and none of the assistant's working. */
export function chatTranscriptMarkdown(thread: ChatThread, options: TranscriptOptions): string {
  const turns = thread.messages.map((message) => turnText(message, options)).filter((turn) => turn !== null);
  const saved = formatTimestamp((options.now ?? new Date()).toISOString());
  const count = `${turns.length.toLocaleString()} ${turns.length === 1 ? "message" : "messages"}`;
  return [`# ${escaped(thread.title)}`, `Downloaded ${saved} · ${count}`, ...turns.flatMap((turn) => ["---", turn])].join("\n\n") + "\n";
}

/** A title made safe for every computer: no path, no reserved marks, not too long. */
export function transcriptFileName(title: string, format: TranscriptFormat): string {
  let name = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  while (new TextEncoder().encode(name).length > NAME_BYTES) name = [...name].slice(0, -1).join("");
  return `${name.trim() || "Chat"}.${format}`;
}

/** Saves the chat as a file. Returns what had to be left out, in plain words. */
export async function downloadChatTranscript(
  thread: ChatThread,
  format: TranscriptFormat,
  options: TranscriptOptions & { userId: string },
): Promise<string[]> {
  const name = transcriptFileName(thread.title, format);
  if (format === "md") {
    triggerBlobDownload(new Blob([chatTranscriptMarkdown(thread, options)], { type: "text/markdown;charset=utf-8" }), name);
    return [];
  }
  // Word files are built by a large module that most chats never need.
  const [{ buildDocxExportDocument, DOCX_MIME_TYPE }, { markdownToDocumentHtml }, { fetchExportImageDataUrl }, diagrams] =
    await Promise.all([import("./docxExport"), import("./markdown"), import("./api/assets"), import("./documentDiagrams")]);
  // A draft reads "---" as a new page; between messages it is only a line.
  const html = markdownToDocumentHtml(chatTranscriptMarkdown(thread, { ...options, holdsPictures: true })).replaceAll(
    '<hr class="document-page-break">',
    "<hr>",
  );
  const drawn = await diagrams.drawDiagramsForFile(html);
  const page = diagrams.withoutUndrawnDiagrams(drawn.html);
  const { bytes, warnings } = await buildDocxExportDocument(thread.title, page, (src) =>
    fetchExportImageDataUrl(options.userId, src),
  );
  triggerBlobDownload(new Blob([bytes.slice().buffer], { type: DOCX_MIME_TYPE }), name);
  return [...warnings, ...diagrams.diagramsLeftOutWarning(drawn.leftOut, "Word file")];
}
