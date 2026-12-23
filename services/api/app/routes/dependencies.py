import logging
from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, status

from app.core.config import get_settings
from app.core.policy import api_access_allowed
from app.core.sessions import SessionClaims, verify_session_token
from app.models.schemas import User
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore


logger = logging.getLogger("aperture.auth")


@dataclass(frozen=True, slots=True)
class AuthenticatedSession:
    user: User
    claims: SessionClaims


def password_change_required(user: User, store: SeedStore) -> bool:
    """Whether the person is signed in with a password someone else chose.

    Only while a password is how they sign in: single sign-on never uses it,
    and an SSO account could not change it.
    """
    return user.auth_method == "local" and store.password_is_temporary(user.id)


def _refuse_temporary_password(user: User, store: SeedStore) -> None:
    if not password_change_required(user, store):
        return
    # 403, not 401: the session is good, and the page must not end it. The
    # code tells the page to show the change-password screen.
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={
            "code": "password_change_required",
            "message": "Choose your own password to continue. You are signed in with a temporary one.",
        },
    )


def current_signed_session(
    x_aperture_session: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> AuthenticatedSession:
    """Require a current signed browser session; dev headers are not sessions."""

    authenticated = session_before_password_change(x_aperture_session, store)
    _refuse_temporary_password(authenticated.user, store)
    return authenticated


def session_before_password_change(
    x_aperture_session: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> AuthenticatedSession:
    """A signed session that may still be on a temporary password.

    Only for resuming the change-password screen and for signing out.
    """

    if not x_aperture_session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A signed session is required.",
        )
    return _authenticated_signed_session(x_aperture_session, store)


def optional_signed_session(
    x_aperture_session: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> AuthenticatedSession | None:
    if not x_aperture_session:
        return None
    return current_signed_session(x_aperture_session, store)


def optional_session_before_password_change(
    x_aperture_session: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> AuthenticatedSession | None:
    """The session that is changing its temporary password. Only for that request."""
    if not x_aperture_session:
        return None
    return _authenticated_signed_session(x_aperture_session, store)


def user_before_password_change(
    x_aperture_session: str | None = Header(default=None),
    x_aperture_user: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> User:
    """The signed-in person, even on a temporary password. Only for changing it."""
    return _signed_in_user(x_aperture_session, x_aperture_user, store)


def current_user(
    x_aperture_session: str | None = Header(default=None),
    x_aperture_user: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> User:
    return _current_session_user(x_aperture_session, x_aperture_user, store)


def current_user_or_api_key(
    authorization: str | None = Header(default=None),
    x_aperture_session: str | None = Header(default=None),
    x_aperture_user: str | None = Header(default=None),
    store: SeedStore = Depends(get_store),
) -> User:
    """Authenticate OpenAI-compatible routes with a personal bearer key.

    Signed browser sessions remain accepted for compatibility and interactive
    API testing. A presented bearer token never falls back to another auth
    mechanism when invalid.
    """
    if authorization:
        scheme, separator, credentials = authorization.partition(" ")
        if scheme.casefold() != "bearer" or not separator or not credentials.strip():
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Use Authorization: Bearer <API key>.",
            )
        user = store.user_for_api_key(credentials.strip())
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="API key is invalid or has been revoked.",
            )
        if not api_access_allowed(user, store.groups, store.platform_settings):
            detail = (
                "Downstream API access is unavailable under the current service policy."
                if not store.platform_settings.downstream_api_enabled
                else "API access is disabled for your platform groups by tenant policy."
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=detail,
            )
        return user
    return _current_session_user(x_aperture_session, x_aperture_user, store)


def _current_session_user(
    x_aperture_session: str | None,
    x_aperture_user: str | None,
    store: SeedStore,
) -> User:
    user = _signed_in_user(x_aperture_session, x_aperture_user, store)
    _refuse_temporary_password(user, store)
    return user


def _signed_in_user(
    x_aperture_session: str | None,
    x_aperture_user: str | None,
    store: SeedStore,
) -> User:
    settings = get_settings()
    user_id: str | None = None

    if x_aperture_session:
        return _authenticated_signed_session(x_aperture_session, store).user
    elif x_aperture_user and settings.dev_header_auth_allowed:
        # The unsigned x-aperture-user header is a genuinely-local convenience
        # only. Every deployed environment — including one named "dev" — ignores
        # it and requires a signed session, so it can never be used to enter
        # another person's account.
        user_id = x_aperture_user

    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    user = store.users.get(user_id)
    if not user or not user.active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown or inactive user")
    return user


def _authenticated_signed_session(
    token: str,
    store: SeedStore,
) -> AuthenticatedSession:
    claims = verify_session_token(token, get_settings().secret_key)
    if claims is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session is invalid or expired. Sign in again.",
        )
    try:
        user = store.user_for_session_claims(claims)
    except Exception as exc:  # noqa: BLE001 - never fail open on a revocation-store error
        logger.exception("Session revocation validation failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Session validation is temporarily unavailable.",
        ) from exc
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session is invalid or expired. Sign in again.",
        )
    return AuthenticatedSession(user=user, claims=claims)
