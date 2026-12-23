import { Folder } from "lucide-react";
import { isBlankNewChat } from "../lib/chatStore";
import { folderPath, folderUseText, useFoldersOnPage } from "../lib/folderSettings";
import type { ChatThread, KnowledgeBase } from "../lib/types";
import "./chat-folders.css";

/** Beside the message box: what this chat goes by because of the folder it is
 * in. Pressing it opens the settings of that folder. */
export function FolderUseLine({ thread, knowledgeBases }: { thread: ChatThread | null | undefined; knowledgeBases: KnowledgeBase[] }) {
  const { folders, openSettings } = useFoldersOnPage();
  const path = folderPath(folders, thread?.folder_id);
  const folder = path.at(-1);
  const words = thread ? folderUseText(path, knowledgeBases, isBlankNewChat(thread)) : "";
  if (!folder || !words) return null;
  return (
    <button
      type="button"
      className="link-button folder-use-line"
      onClick={() => openSettings(folder.id)}
    >
      <Folder size={16} aria-hidden="true" />
      <span>{words}</span>
      <span className="folder-use-change">Change</span>
    </button>
  );
}
