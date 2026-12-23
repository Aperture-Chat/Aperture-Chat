import { createContext, useContext } from "react";
import type { ChatFolder } from "./api";
import type { KnowledgeBase } from "./types";

/** What a chat folder gives the chats in it: standing notes for the assistant,
 * and knowledge bases to look in. The server puts them into each reply; this
 * is how the pages name them, and how changes to them are read. */

/** The most the server keeps for one folder. */
export const MAX_FOLDER_NOTES = 8000;
export const MAX_FOLDER_KNOWLEDGE = 50;

export type FolderSettingsValues = Required<Pick<ChatFolder, "name" | "instructions" | "knowledge_config_ids">>;
export type FolderChanges = Partial<FolderSettingsValues>;

/** The folder and the ones it is inside, outermost first. */
export function folderPath(folders: ChatFolder[], folderId: string | null | undefined): ChatFolder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const path: ChatFolder[] = [];
  let folder = byId.get(folderId ?? "");
  while (folder && !path.includes(folder)) {
    path.unshift(folder);
    folder = byId.get(folder.parent_id ?? "");
  }
  return path;
}

export function knowledgeBaseCount(count: number): string {
  return `${count.toLocaleString()} knowledge ${count === 1 ? "base" : "bases"}`;
}

export function hasNotes(folder: ChatFolder): boolean {
  return Boolean(folder.instructions?.trim());
}

type KnowledgeState = Pick<KnowledgeBase, "id" | "enabled">;

/** The knowledge bases a chat in these folders looks in: how many are named,
 * and how many of them the person can use. */
function folderKnowledge(path: ChatFolder[], knowledgeBases: KnowledgeState[]) {
  const ids = new Set(path.flatMap((folder) => folder.knowledge_config_ids ?? []));
  return { named: ids.size, usable: knowledgeBases.filter((base) => base.enabled && ids.has(base.id)).length };
}

/** What a chat goes by because of its folder, for the line beside the message
 * box. Empty when the folder adds nothing; a new chat is told where it goes. */
export function folderUseText(path: ChatFolder[], knowledgeBases: KnowledgeState[], isNew = false): string {
  if (path.length === 0) return "";
  const { name } = path[path.length - 1];
  const { named, usable } = folderKnowledge(path, knowledgeBases);
  const used = [path.some(hasNotes) && "the notes", usable > 0 && knowledgeBaseCount(usable)].filter(Boolean);
  if (used.length) return `Uses ${used.join(" and ")} of ${name}`;
  if (named) return `The ${named === 1 ? "knowledge base" : knowledgeBaseCount(named)} of ${name} cannot be used now`;
  return isNew ? `This chat will be kept in ${name}` : "";
}

/** Asked before a folder and the folders inside it are deleted. */
export function deleteFolderQuestion(folder: ChatFolder, inside: ChatFolder[]): string {
  const all = [folder, ...inside];
  const their = inside.length ? "Their" : "Its";
  return [
    inside.length
      ? `Delete "${folder.name}" and its ${inside.length} ${inside.length === 1 ? "subfolder" : "subfolders"}?`
      : `Delete "${folder.name}"?`,
    all.some(hasNotes) && `${their} notes are deleted too and cannot be brought back.`,
    all.some((item) => item.knowledge_config_ids?.length) && `${their} knowledge bases stay in the Library.`,
    `Chats in ${inside.length ? "them" : "this folder"} will stay in Recent.`,
  ].filter(Boolean).join(" ");
}

export function settingsOf(folder: ChatFolder): FolderSettingsValues {
  return { name: folder.name, instructions: folder.instructions ?? "", knowledge_config_ids: folder.knowledge_config_ids ?? [] };
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** The parts of the form that are not what the folder holds. */
export function changedSettings(folder: ChatFolder, values: FolderSettingsValues): FolderChanges {
  const held = settingsOf(folder);
  const name = values.name.trim();
  const instructions = values.instructions.trim();
  return {
    ...(name !== held.name ? { name } : {}),
    ...(instructions !== held.instructions.trim() ? { instructions } : {}),
    ...(sameIds(values.knowledge_config_ids, held.knowledge_config_ids) ? {} : { knowledge_config_ids: values.knowledge_config_ids }),
  };
}

/** Why the form cannot be saved as it is, and what to do about it. */
export function settingsProblem(values: FolderSettingsValues): string | null {
  if (!values.name.trim()) return "Write a name for the folder, then save again.";
  const over = values.instructions.trim().length - MAX_FOLDER_NOTES;
  if (over > 0) return `The notes are ${over.toLocaleString()} ${over === 1 ? "character" : "characters"} too long. Shorten them, then save again.`;
  if (values.knowledge_config_ids.length > MAX_FOLDER_KNOWLEDGE) {
    return `A folder can use up to ${MAX_FOLDER_KNOWLEDGE} knowledge bases. Take some out, then save again.`;
  }
  return null;
}

export type ChatFoldersOnPage = {
  folders: ChatFolder[];
  /** Opens the settings of one folder. */
  openSettings: (folderId: string) => void;
};

/** The person's folders, for a screen inside the app shell, which keeps them. */
export const ChatFoldersContext = createContext<ChatFoldersOnPage>({ folders: [], openSettings: () => undefined });

export const useFoldersOnPage = () => useContext(ChatFoldersContext);
