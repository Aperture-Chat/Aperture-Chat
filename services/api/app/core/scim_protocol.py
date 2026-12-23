"""Reading what an identity provider sends over SCIM (RFC 7643 and 7644).

Everything asked for is either understood or refused. An attribute of the
standard that this service does not keep, such as a phone number, is passed
over and named, so that it never stands in the way of turning somebody off.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException, status

from app.models.schemas import ScimListResponse, ScimUserCreate

ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error"
USER_PREFIX = "urn:ietf:params:scim:schemas:core:2.0:user:"
GROUP_PREFIX = "urn:ietf:params:scim:schemas:core:2.0:group:"
ENTERPRISE_PREFIX = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:user"

# SCIM name in lower case -> the field of an account it sets.
KEPT = {
    "username": "email",
    "displayname": "display_name",
    "active": "active",
    "externalid": "entra_object_id",
}
NOT_KEPT = frozenset(
    "name nickname profileurl title usertype preferredlanguage locale timezone "
    "emails phonenumbers ims photos addresses enterprise".split()
)
# These decide what a person may open or how they get in, so passing over a
# change to one would report an access change that did not happen.
SET_ELSEWHERE = frozenset("groups roles entitlements password x509certificates".split())
FIXED = frozenset("id meta schemas".split())

_EQUALS = re.compile(r'\s*([\w:.\-]+)\s+eq\s+("(?:[^"\\]|\\.)*")\s*', re.IGNORECASE)


class ScimError(HTTPException):
    def __init__(self, status_code: int, detail: str, scim_type: str | None = None) -> None:
        super().__init__(status_code=status_code, detail=detail)
        self.scim_type = scim_type


def bad_request(scim_type: str, detail: str) -> ScimError:
    return ScimError(status.HTTP_400_BAD_REQUEST, detail, scim_type)


def error_body(status_code: int, detail: str, scim_type: str | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {
        "schemas": [ERROR_SCHEMA],
        "status": str(status_code),
        "detail": detail,
    }
    if scim_type:
        body["scimType"] = scim_type
    return body


class ScimUserPayload(ScimUserCreate):
    """A whole person. What the sender leaves out is not the same as empty."""

    displayName: str | None = None
    groups: list[dict[str, Any]] | None = None  # type: ignore[assignment]


@dataclass
class UserPatch:
    updates: dict[str, Any] = field(default_factory=dict)
    turned_off: bool = False
    not_kept: list[str] = field(default_factory=list)


def read_user_patch(body: dict[str, Any]) -> UserPatch:
    """Every change in a PATCH, or a refusal of the whole request."""
    operations = body.get("Operations")
    if not isinstance(operations, list) or not operations:
        raise bad_request("invalidSyntax", "A SCIM PATCH needs a list of Operations.")
    patch = UserPatch()
    for operation in operations:
        for path, value, removing in _changes(operation):
            _apply(patch, path, value, removing)
    return patch


def _changes(operation: Any) -> Iterator[tuple[str, Any, bool]]:
    if not isinstance(operation, dict):
        raise bad_request("invalidSyntax", "Each SCIM operation must be an object.")
    name = str(operation.get("op", "")).lower()
    if name not in {"add", "replace", "remove"}:
        raise bad_request("invalidSyntax", "The SCIM op must be add, replace, or remove.")
    path, value = operation.get("path"), operation.get("value")
    if path is not None:
        if not isinstance(path, str):
            raise bad_request("invalidPath", "The SCIM path must be text.")
        yield path, value, name == "remove"
    elif name == "remove":
        raise bad_request("noTarget", "A SCIM remove needs a path.")
    elif not isinstance(value, dict) or not value:
        raise bad_request(
            "invalidSyntax", "A SCIM operation without a path needs an object of attributes."
        )
    else:
        for attribute, attribute_value in value.items():
            yield attribute, attribute_value, False


def _apply(patch: UserPatch, path: str, value: Any, removing: bool) -> None:
    attribute = _without_prefix(path, USER_PREFIX)
    if attribute.lower().startswith(ENTERPRISE_PREFIX):
        attribute = "enterprise"
    # emails[type eq "work"].value and name.givenName belong to emails and name.
    base = re.split(r"[.\[]", attribute)[0]
    key = base.lower()
    if attribute.lower() in KEPT:
        _set(patch, KEPT[key], base, value, removing)
    elif key in NOT_KEPT:
        patch.not_kept.append(base)
    elif key in SET_ELSEWHERE:
        raise bad_request("mutability", f"SCIM {base} of a person cannot be changed here.")
    elif key not in FIXED:
        raise bad_request("invalidPath", f"SCIM attribute {base[:80]!r} is not supported.")


def _set(patch: UserPatch, target: str, name: str, value: Any, removing: bool) -> None:
    if removing:
        raise bad_request("invalidValue", f"SCIM {name} cannot be removed.")
    if target == "active":
        patch.updates["active"] = read_active(value)
        patch.turned_off = patch.turned_off or not patch.updates["active"]
        return
    if not isinstance(value, str) or not value.strip():
        raise bad_request("invalidValue", f"SCIM {name} must be text and cannot be empty.")
    patch.updates[target] = value.strip().lower() if target == "email" else value.strip()


def read_active(value: Any) -> bool:
    """Entra sends "True" and "False" as text."""
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().lower() in {"true", "false"}:
        return value.strip().lower() == "true"
    raise bad_request(
        "invalidValue", "SCIM active must be a boolean or the string 'true' or 'false'."
    )


def filtered(
    resources: list[dict[str, Any]], text: str | None, searchable: tuple[str, ...]
) -> list[dict[str, Any]]:
    """The resources a filter such as ``userName eq "jane@example.com"`` asks for."""
    if text is None:
        return resources
    match = _EQUALS.fullmatch(text)
    names = {name.lower(): name for name in searchable}
    attribute = "" if match is None else _without_prefix(match[1], USER_PREFIX, GROUP_PREFIX).lower()
    if match is None or attribute not in names:
        raise bad_request(
            "invalidFilter", f'This filter is not supported. Use {searchable[0]} eq "value".'
        )
    try:
        wanted = json.loads(match[2]).casefold()
    except ValueError as exc:
        raise bad_request("invalidFilter", "The value in this filter could not be read.") from exc
    name = names[attribute]
    return [item for item in resources if wanted and (item[name] or "").casefold() == wanted]


def page_of(
    resources: list[dict[str, Any]], start_index: int, count: int | None
) -> ScimListResponse:
    """One page. SCIM counts from 1, and reads anything lower as the start."""
    start = max(start_index, 1)
    page = resources[start - 1 :]
    if count is not None:
        page = page[: max(count, 0)]
    return ScimListResponse(
        totalResults=len(resources), Resources=page, startIndex=start, itemsPerPage=len(page)
    )


def _without_prefix(name: str, *prefixes: str) -> str:
    name = name.strip()
    for prefix in prefixes:
        if name.lower().startswith(prefix):
            return name[len(prefix) :]
    return name
