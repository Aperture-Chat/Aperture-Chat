"""What a chat's folder adds to its replies: standing notes and knowledge.

A folder belongs to one person. Its notes are that person's own words, kept
once instead of retyped in every chat, and its knowledge bases are ones they
picked. Both are read here, from the stored folder, each time a reply is
written: a page only ever says which folder a chat that is not saved yet was
started in, and that counts only for a folder of the person's own.

A folder opens nothing. Its bases pass the same checks as bases picked by
hand; one the person can no longer use is left out of the reply and counted,
and named only when it is merely turned off.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from app.core.policy import (
    group_permission_allowed,
    knowledge_access_allowed,
    knowledge_config_visible_to_user,
)
from app.models.schemas import ChatCompletionRequest, ChatFolder, User

if TYPE_CHECKING:
    from app.repositories.seed import SeedStore

# Where a turn's runtime context keeps the folder.
CHAT_FOLDER = "chat_folder"

_NOTES_HEADING = (
    "Standing notes for this chat, written by the person you are helping and kept with the folder the chat is in. "
    "Follow them in every reply, below the instructions above. Where two notes disagree, the later one is the more "
    "specific and counts. What the person asks in their message comes first where it differs. The notes grant no "
    "access and change no rule of the workspace."
)


@dataclass(frozen=True)
class FolderKnowledge:
    """A folder's knowledge bases, sorted by what this person may do with them."""

    usable: tuple[str, ...] = ()
    # The names of bases they may know of that an administrator turned off.
    turned_off: tuple[str, ...] = ()
    # How many others they can no longer use. Never named.
    unavailable: int = 0


@dataclass(frozen=True)
class FolderContext:
    """What one turn takes from the folder its chat is in."""

    folder_id: str
    name: str
    # Outermost folder first.
    notes: tuple[str, ...]
    knowledge: FolderKnowledge

    def for_runtime(self) -> dict[str, Any]:
        return {
            "id": self.folder_id,
            "name": self.name,
            "notes": [{"text": text} for text in self.notes],
            "knowledge_config_ids": list(self.knowledge.usable),
            "turned_off": list(self.knowledge.turned_off),
            "unavailable": self.knowledge.unavailable,
        }


def folder_path(folders: Iterable[ChatFolder], folder_id: str | None) -> list[ChatFolder]:
    """The folder and the ones it is inside, outermost first.

    A parent that is gone, or in another organization, ends the path, and
    folders stored inside each other are passed once.
    """
    by_id = {folder.id: folder for folder in folders}
    path: list[ChatFolder] = []
    folder = by_id.get(folder_id or "")
    while folder is not None and folder not in path and folder.tenant_id == (path or [folder])[0].tenant_id:
        path.insert(0, folder)
        folder = by_id.get(folder.parent_id or "")
    return path


def folder_for_turn(store: SeedStore, actor: User, request: ChatCompletionRequest) -> FolderContext | None:
    """The folder this chat message is answered in, or None when it adds nothing."""
    if request.surface != "chat":
        return None
    path = _folders_of_chat(store, actor, request)
    if not path:
        return None
    context = FolderContext(
        folder_id=path[-1].id,
        name=path[-1].name,
        notes=tuple(folder.instructions for folder in path if folder.instructions),
        knowledge=_knowledge_for(store, actor, (id_ for folder in path for id_ in folder.knowledge_config_ids)),
    )
    return context if context.notes or context.knowledge != FolderKnowledge() else None


def with_folder_knowledge(request: ChatCompletionRequest, folder: FolderContext | None) -> ChatCompletionRequest:
    """The request as if the person had also picked the folder's knowledge bases."""
    if folder is None:
        return request
    picked = [*request.knowledge_config_ids, *folder.knowledge.usable]
    return request.model_copy(update={"knowledge_config_ids": picked})


def _folders_of_chat(store: SeedStore, actor: User, request: ChatCompletionRequest) -> list[ChatFolder]:
    filing = store.application_state_repository.chat_filing(request.thread_id) if request.thread_id else None
    if filing is None:
        # The chat's first message can arrive before the chat itself is saved.
        return folder_path(store.chat_folders_for(actor), request.folder_id)
    if filing.owner_user_id != actor.id:
        return []
    same_organization = [folder for folder in store.chat_folders_for(actor) if folder.tenant_id == filing.tenant_id]
    return folder_path(same_organization, filing.folder_id)


def _knowledge_for(store: SeedStore, actor: User, config_ids: Iterable[str]) -> FolderKnowledge:
    wanted = list(dict.fromkeys(config_ids))
    if not group_permission_allowed(actor, store.groups, "knowledge_access"):
        return FolderKnowledge(unavailable=len(wanted))
    usable: list[str] = []
    turned_off: list[str] = []
    for config_id in wanted:
        config = store.knowledge_configs.get(config_id)
        if config is None:
            continue
        if knowledge_access_allowed(actor, config):
            usable.append(config_id)
        elif knowledge_config_visible_to_user(actor, config):
            turned_off.append(config.name)
    return FolderKnowledge(tuple(usable), tuple(turned_off), len(wanted) - len(usable) - len(turned_off))


def folder_notes(runtime_context: Mapping[str, object]) -> list[dict[str, Any]]:
    """The notes this turn sends to the model, each as ``{"text": ...}``."""
    folder = runtime_context.get(CHAT_FOLDER)
    return folder["notes"] if isinstance(folder, dict) else []


def folder_prompt_block(runtime_context: Mapping[str, object]) -> str:
    """The notes as the model reads them, or "" when there are none."""
    notes = [str(note["text"]) for note in folder_notes(runtime_context)]
    return "\n\n".join([_NOTES_HEADING, *notes]) if notes else ""


def folder_audit(runtime_context: Mapping[str, object]) -> dict[str, Any] | None:
    """The folder as the audit trail keeps it: how much was noted, never what."""
    folder = runtime_context.get(CHAT_FOLDER)
    if not isinstance(folder, dict):
        return None
    return {**folder, "notes": sum(len(note["text"]) for note in folder["notes"])}
