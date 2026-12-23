from __future__ import annotations

import hmac
import re
from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from app.core.config import get_settings
from app.core.scim_protocol import (
    ScimError,
    ScimUserPayload,
    bad_request,
    error_body,
    filtered,
    page_of,
    read_user_patch,
)
from app.models.schemas import Group, Role, ScimListResponse, User
from app.repositories.deps import get_store
from app.repositories.seed import (
    LastActiveAdministrativeAccountError,
    SeedStore,
    UserIdentityConflictError,
)



class ScimResponse(JSONResponse):
    media_type = "application/scim+json"


class ScimRoute(APIRoute):
    """Answers every refusal with the error body SCIM clients read."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handle = super().get_route_handler()

        async def handle_scim(request: Request) -> Response:
            try:
                return await handle(request)
            except RequestValidationError as exc:
                refusal = _unreadable_request(exc)
            except HTTPException as exc:
                refusal = exc
            return ScimResponse(
                status_code=refusal.status_code,
                content=error_body(
                    refusal.status_code,
                    str(refusal.detail),
                    getattr(refusal, "scim_type", None),
                ),
                headers=refusal.headers,
            )

        return handle_scim


def _unreadable_request(exc: RequestValidationError) -> ScimError:
    """Names the attribute and never repeats what was sent."""
    error = exc.errors()[0]
    if error["type"] == "json_invalid":
        return bad_request("invalidSyntax", "The request is not valid JSON.")
    where = ".".join(str(part) for part in error["loc"][1:]) or "The request"
    return bad_request("invalidValue", f"SCIM {where} is missing or has the wrong form.")


router = APIRouter(
    prefix="/scim/v2", tags=["scim"], route_class=ScimRoute, default_response_class=ScimResponse
)


def scim_actor(
    authorization: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> User:
    """Authenticate SCIM requests with the configured bearer token.

    SCIM is an IdP-to-service protocol, so it never trusts the spoofable
    x-aperture-user header. Without a configured token the endpoints refuse to
    pretend provisioning works.
    """
    configured_token = (get_settings().scim_bearer_token or "").strip()
    has_active_persisted_token = any(
        record.revoked_at is None for record in store.scim_tokens.values()
    )
    if not configured_token and not has_active_persisted_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "SCIM provisioning is not configured. Mint a tenant SCIM token or set "
                "APERTURE_SCIM_BEARER_TOKEN for a single-tenant deployment."
            ),
        )

    provided = (authorization or "").strip()
    scheme, separator, secret_value = provided.partition(" ")
    if scheme.casefold() != "bearer" or not separator or not secret_value.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid SCIM bearer token."
        )

    secret_value = secret_value.strip()
    tenant = store.tenant_for_scim_token(secret_value)
    if (
        tenant is None
        and configured_token
        and len(store.tenants) == 1
        and hmac.compare_digest(secret_value, configured_token)
    ):
        tenant = next(iter(store.tenants.values()))
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid SCIM bearer token."
        )
    return User(
        id=f"scim-provisioner-{tenant.id}",
        tenant_id=tenant.id,
        email=f"scim-provisioner+{tenant.slug}@aperture.local",
        display_name="SCIM Provisioner",
        role=Role.TENANT_ADMIN,
        auth_method="scim",
    )


@router.get("/Users")
def list_users(
    filter_text: str | None = Query(default=None, alias="filter"),
    start_index: int = Query(default=1, alias="startIndex"),
    count: int | None = Query(default=None),
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> ScimListResponse:
    resources = [
        to_scim_user(user)
        for user in sorted(store.users.values(), key=lambda user: user.id)
        if user.tenant_id == actor.tenant_id and user.role != Role.PLATFORM_OWNER
    ]
    found = filtered(resources, filter_text, ("userName", "externalId", "id"))
    return page_of(found, start_index, count)


@router.get("/Users/{user_id}")
def read_user(
    user_id: str,
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> dict[str, Any]:
    return to_scim_user(_get_scim_manageable_user(user_id, actor, store))


@router.post("/Users", status_code=201)
def create_user(
    payload: ScimUserPayload,
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> dict[str, Any]:
    email = _user_name(payload)
    with store._store_lock:
        _assert_scim_actor_scope(actor, store)
        _assert_scim_unique_identity(
            store,
            email=email,
            entra_object_id=payload.externalId,
        )
        user = User(
            id=_next_user_id(email, store),
            tenant_id=actor.tenant_id,
            email=email,
            display_name=_display_name(payload) or _name_from_email(email),
            role=Role.USER,
            entra_object_id=payload.externalId,
            group_ids=_tenant_group_ids(payload, actor, store),
            active=payload.active,
            last_active="Provisioned via SCIM",
            auth_method="scim",
        )
        store.users[user.id] = user
        store.record_audit(
            actor,
            "scim.user_created",
            user.id,
            {"email": user.email, "group_ids": user.group_ids},
        )
        store.save_runtime_state()
        return to_scim_user(user)


@router.put("/Users/{user_id}")
def replace_user(
    user_id: str,
    payload: ScimUserPayload,
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> dict[str, Any]:
    user = _get_scim_manageable_user(user_id, actor, store)
    expected_role = user.role
    expected_tenant_id = user.tenant_id
    expected_group_ids = tuple(user.group_ids)
    expected_active = user.active
    updates: dict[str, Any] = {
        "email": _user_name(payload),
        "display_name": _display_name(payload) or user.display_name,
        # Leaving something out is not asking for it to change: groups stay,
        # and somebody turned off is never turned back on by silence.
        "active": payload.active if "active" in payload.model_fields_set else user.active,
    }
    if payload.groups is not None:
        updates["group_ids"] = _tenant_group_ids(payload, actor, store)
    if payload.externalId:
        updates["entra_object_id"] = payload.externalId
    stays_the_same_person = all(
        updates.get(name, getattr(user, name)) == getattr(user, name)
        for name in ("email", "entra_object_id")
    )
    _apply_scim_user_mutation_or_503(
        store,
        user,
        actor,
        expected_role=expected_role,
        expected_tenant_id=expected_tenant_id,
        expected_group_ids=expected_group_ids,
        expected_active=expected_active,
        updates=updates,
        revoke_sessions=not (user.active and updates["active"] and stays_the_same_person),
    )
    store.record_audit(
        actor, "scim.user_replaced", user.id, {"email": user.email, "active": user.active}
    )
    store.save_runtime_state()
    return to_scim_user(user)


@router.patch("/Users/{user_id}")
def patch_user(
    user_id: str,
    payload: dict[str, Any] = Body(),
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> dict[str, Any]:
    user = _get_scim_manageable_user(user_id, actor, store)
    expected_role = user.role
    expected_tenant_id = user.tenant_id
    expected_group_ids = tuple(user.group_ids)
    expected_active = user.active
    patch = read_user_patch(payload)
    if patch.updates:
        _apply_scim_user_mutation_or_503(
            store,
            user,
            actor,
            expected_role=expected_role,
            expected_tenant_id=expected_tenant_id,
            expected_group_ids=expected_group_ids,
            expected_active=expected_active,
            updates=patch.updates,
            revoke_sessions=patch.turned_off
            or not patch.updates.keys().isdisjoint({"email", "entra_object_id"}),
        )
    store.record_audit(
        actor,
        "scim.user_patched",
        user.id,
        {"changed": list(patch.updates), "active": user.active, "not_kept": patch.not_kept},
    )
    store.save_runtime_state()
    return to_scim_user(user)


@router.delete("/Users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: str,
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> None:
    user = _get_scim_manageable_user(user_id, actor, store)
    expected_role = user.role
    expected_tenant_id = user.tenant_id
    expected_group_ids = tuple(user.group_ids)
    expected_active = user.active
    _apply_scim_user_mutation_or_503(
        store,
        user,
        actor,
        expected_role=expected_role,
        expected_tenant_id=expected_tenant_id,
        expected_group_ids=expected_group_ids,
        expected_active=expected_active,
        updates={"active": False},
        revoke_sessions=True,
    )
    store.record_audit(actor, "scim.user_deactivated", user.id, {"active": False})
    store.save_runtime_state()
    return None


@router.get("/Groups")
def list_groups(
    filter_text: str | None = Query(default=None, alias="filter"),
    start_index: int = Query(default=1, alias="startIndex"),
    count: int | None = Query(default=None),
    actor: User = Depends(scim_actor),
    store: SeedStore = Depends(get_store),
) -> ScimListResponse:
    groups = [
        {
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Group"],
            "id": group.id,
            "displayName": group.name,
            "externalId": group.entra_object_id,
        }
        for group in sorted(store.groups.values(), key=lambda group: group.id)
        if group.tenant_id == actor.tenant_id
    ]
    found = filtered(groups, filter_text, ("displayName", "externalId", "id"))
    return page_of(found, start_index, count)


def _get_scim_manageable_user(user_id: str, actor: User, store: SeedStore) -> User:
    user = store.users.get(user_id)
    if user is None or user.tenant_id != actor.tenant_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown SCIM user.")
    if user.role == Role.PLATFORM_OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Service-managed accounts cannot be managed through SCIM.",
        )
    return user


def _apply_scim_user_mutation_or_503(
    store: SeedStore,
    target: User,
    actor: User,
    *,
    expected_role: Role,
    expected_tenant_id: str | None,
    expected_group_ids: tuple[str, ...],
    expected_active: bool,
    updates: dict[str, Any],
    revoke_sessions: bool,
) -> int | None:
    try:
        return store.apply_scim_user_mutation(
            target,
            actor=actor,
            expected_role=expected_role,
            expected_tenant_id=expected_tenant_id,
            expected_group_ids=expected_group_ids,
            expected_active=expected_active,
            updates=updates,
            revoke_sessions=revoke_sessions,
            reason="scim-user-deactivated",
            updated_by=actor.id,
        )
    except UserIdentityConflictError as exc:
        raise ScimError(status.HTTP_409_CONFLICT, str(exc), "uniqueness") from exc
    except LastActiveAdministrativeAccountError as exc:
        detail = (
            "This service-managed account cannot be changed."
            if exc.role == Role.PLATFORM_OWNER
            else "This action is blocked by administrative continuity policy."
        )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail) from exc
    except Exception as exc:  # noqa: BLE001 - security mutation must fail closed
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Session revocation is temporarily unavailable.",
        ) from exc


def _assert_scim_actor_scope(actor: User, store: SeedStore) -> None:
    if (
        actor.auth_method != "scim"
        or actor.role != Role.TENANT_ADMIN
        or actor.tenant_id is None
        or actor.id != f"scim-provisioner-{actor.tenant_id}"
        or actor.tenant_id not in store.tenants
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SCIM tenant authorization changed. Retry the request.",
        )


def _assert_scim_unique_identity(
    store: SeedStore,
    *,
    email: str | None,
    entra_object_id: str | None,
) -> None:
    normalized_email = (email or "").strip().lower()
    normalized_entra_id = (entra_object_id or "").strip().lower()
    for user in store.users.values():
        if normalized_email and user.email.strip().lower() == normalized_email:
            raise ScimError(status.HTTP_409_CONFLICT, "User email already exists.", "uniqueness")
        if (
            normalized_entra_id
            and (user.entra_object_id or "").strip().lower() == normalized_entra_id
        ):
            raise ScimError(
                status.HTTP_409_CONFLICT, "User Entra object ID already exists.", "uniqueness"
            )


def _user_name(payload: ScimUserPayload) -> str:
    email = payload.userName.strip().lower()
    if not email:
        raise bad_request("invalidValue", "SCIM userName (email) is required.")
    return email


def _display_name(payload: ScimUserPayload) -> str:
    """The name the directory shows, else first and last name, else nothing."""
    if payload.displayName and payload.displayName.strip():
        return payload.displayName.strip()
    if payload.name is None:
        return ""
    parts = [payload.name.givenName or "", payload.name.familyName or ""]
    return " ".join(part.strip() for part in parts if part.strip())


def _name_from_email(email: str) -> str:
    local = email.split("@", 1)[0]
    return " ".join(part.capitalize() for part in re.split(r"[._-]+", local) if part) or email


def _tenant_group_ids(payload: ScimUserPayload, actor: User, store: SeedStore) -> list[str]:
    group_ids: list[str] = []
    for entry in payload.groups or []:
        raw = str(entry.get("value") or "").strip()
        group = _tenant_group(raw, actor.tenant_id, store) if raw else None
        if group is not None and group.id not in group_ids:
            group_ids.append(group.id)
    return group_ids


def _tenant_group(raw: str, tenant_id: str | None, store: SeedStore) -> Group | None:
    """The group with this id, else with this directory id or name."""
    group = store.groups.get(raw)
    if group is not None:
        return group if group.tenant_id == tenant_id else None
    return next(
        (
            item
            for item in store.groups.values()
            if item.tenant_id == tenant_id and raw in (item.entra_object_id, item.name)
        ),
        None,
    )


def _next_user_id(email: str, store: SeedStore) -> str:
    base = f"user-{re.sub(r'[^a-z0-9]+', '-', email.split('@', 1)[0].lower()).strip('-') or 'scim'}"
    candidate = base
    suffix = 2
    while candidate in store.users:
        candidate = f"{base}-{suffix}"
        suffix += 1
    return candidate


def to_scim_user(user: User) -> dict[str, Any]:
    return {
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
        "id": user.id,
        "externalId": user.entra_object_id,
        "userName": user.email,
        "displayName": user.display_name,
        "active": user.active,
        "groups": [{"value": group_id} for group_id in user.group_ids],
    }
