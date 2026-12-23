"""Which of a knowledge base's settings a person may change, and which they may see.

Glossary:
- server-owned setting: one Aperture writes itself while connecting, syncing,
  walling, or removing sources. A client never sets it. Most matter for safety:
  a linked source names a stored credential and the address it is sent to.
- operator: someone who manages the base's content: an administrator, or its
  author. They see its settings, never a credential.
- reader: anyone else who can open the base.

This module holds no records and imports none, so the schemas can use it.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Mapping
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from app.models.schemas import KnowledgeConfig

SERVER_OWNED_SETTINGS = frozenset(
    {
        "linked_sources",
        "api_source_oauth",
        "oauth_token_status",
        "oauth_token_type",
        "oauth_scope",
        "folder_removed_paths",
        "document_walls",
        "status",
        "document_count",
        "last_sync",
        "provider_status",
        "provider_message",
    }
)
# What the server-owned settings of a base with nothing in it say.
EMPTY_BASE_SETTINGS: Mapping[str, Any] = {"status": "draft", "document_count": 0, "last_sync": "Not synced"}
HIDDEN_VALUE = "••••••••"

# Everything a reader gets. A setting added later stays with the operators
# until it is named here.
_READER_SETTINGS = ("description", "source", "source_label", "status", "last_sync")
_READER_SOURCE_FIELDS = (
    "document_id",
    "kind",
    "name",
    "method",
    "auth_type",
    "refresh",
    "awaiting_authorization",
    "crawl_depth",
    "page_count",
    "live_lookup",
)

_ADDRESS_SIGN_IN = re.compile(r"//[^/?#]*@")


def changed_settings(requested: Mapping[str, Any], stored: Mapping[str, Any]) -> dict[str, Any]:
    """The settings in a request that differ from what the base already holds.

    An edit screen may send back everything it was shown. A value that matches
    the stored one, or the stored one as operators see it with its credentials
    hidden, is not a change, so what is stored stays.
    """
    shown = operator_settings(stored)
    return {
        name: value
        for name, value in requested.items()
        if value != stored.get(name) and value != shown.get(name)
    }


def operator_settings(settings: Mapping[str, Any]) -> dict[str, Any]:
    """A base's settings for the people who manage it, without any credential."""
    if "linked_sources" not in settings:
        return dict(settings)
    sources = [_without_credentials(source) for source in _linked_sources(settings)]
    return {**settings, "linked_sources": sources}


def reader_settings(settings: Mapping[str, Any], walled_off: Collection[str]) -> dict[str, Any]:
    """What a reader is told about a base, as if the ``walled_off`` documents were not there."""
    count = settings.get("document_count")
    return {
        **_only(settings, _READER_SETTINGS),
        "document_count": max(0, count - len(walled_off)) if isinstance(count, int) else 0,
        "linked_sources": [
            _only(source, _READER_SOURCE_FIELDS)
            for source in _linked_sources(settings)
            if source.get("document_id") not in walled_off
        ],
    }


def for_operator(config: KnowledgeConfig) -> KnowledgeConfig:
    """A copy of the base that is safe to send to the people who manage it."""
    return config.model_copy(update={"settings": operator_settings(config.settings)})


def _linked_sources(settings: Mapping[str, Any]) -> list[dict[str, Any]]:
    sources = settings.get("linked_sources")
    return [source for source in sources if isinstance(source, dict)] if isinstance(sources, list) else []


def _only(values: Mapping[str, Any], names: Iterable[str]) -> dict[str, Any]:
    return {name: values[name] for name in names if name in values}


def _without_credentials(source: Mapping[str, Any]) -> dict[str, Any]:
    # A header, a request body, or an address may each carry a key of any name,
    # so all of them are hidden rather than guessing which ones are secret.
    shown = {name: value for name, value in source.items() if name != "secret_ref"}
    if isinstance(shown.get("headers"), dict):
        shown["headers"] = dict.fromkeys(shown["headers"], HIDDEN_VALUE)
    if shown.get("body"):
        shown["body"] = HIDDEN_VALUE
    if isinstance(shown.get("base_url"), str):
        shown["base_url"] = _ADDRESS_SIGN_IN.sub(f"//{HIDDEN_VALUE}@", shown["base_url"])
    return shown
