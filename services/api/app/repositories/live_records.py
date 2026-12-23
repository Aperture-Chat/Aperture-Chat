"""Put saved contents back into the record objects that are already in use.

Requests hold records from the store across a save and check that they still
hold the current one by identity. Undoing a failed save must therefore restore
what a record says without swapping the record itself.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import TypeVar

from pydantic import BaseModel

Record = TypeVar("Record", bound=BaseModel)


def with_saved_contents(live: Record | None, saved: Record) -> Record:
    """``live`` with every field as ``saved`` has it, or ``saved`` if there is none."""
    if type(live) is not type(saved):
        return saved
    for field in type(saved).model_fields:
        setattr(live, field, getattr(saved, field))
    return live


def keep_live_objects(live: Mapping[str, Record], saved: Mapping[str, Record]) -> dict[str, Record]:
    """The ``saved`` records, each in the object ``live`` already has for it."""
    return {key: with_saved_contents(live.get(key), record) for key, record in saved.items()}
