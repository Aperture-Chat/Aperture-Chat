"""When a workspace may insist on single sign-on instead of passwords.

A mistake in an SSO setup used to lock everyone out the moment passwords were
switched off. A provider can replace passwords only once someone has really
signed in through that exact setup, and a platform owner's password always
works.
"""

from __future__ import annotations

from app.core import workos
from app.core.last_active import has_signed_in
from app.models.schemas import Role, SsoConfig, User
from app.repositories.seed import SeedStore
from app.repositories.sign_in_records import sso_sign_in_was_audited

SSO_ENFORCED = (
    "SSO is enforced for this email domain; local sign-in is disabled. "
    "Use the configured identity provider."
)
ADMINS_NEED_SSO = "Organization policy requires admin accounts to sign in through SSO."
ENFORCED_TOO_EARLY = (
    "Nobody has signed in through this provider with these settings yet. Save it with Enforce SSO "
    "off, sign in once through it, then turn Enforce SSO on. Otherwise a mistake here could lock "
    "everyone out."
)
ADMINS_TOO_EARLY = (
    "Nobody has signed in through SSO yet. Sign in once through your provider, then turn this on. "
    "Otherwise a mistake in the setup could lock every administrator out."
)


def sso_protocol(config: SsoConfig) -> str:
    configured = config.settings.get("protocol")
    if configured:
        return str(configured).upper()
    provider = config.provider.lower()
    if provider == "workos":
        return "WORKOS"
    return "SAML" if "saml" in provider else "OIDC"


def sso_domains(config: SsoConfig) -> list[str]:
    raw_domains = config.settings.get("domains", [])
    if not isinstance(raw_domains, list):
        return []
    return [str(domain).strip().lower() for domain in raw_domains if str(domain).strip()]


def ready_for_sign_in(config: SsoConfig) -> bool:
    if not config.enabled or not sso_domains(config):
        return False

    # Only OIDC and WorkOS can complete a real, verified login today. SAML
    # configurations are stored for future support but must not appear as
    # working sign-in options.
    protocol = sso_protocol(config)
    if protocol == "WORKOS":
        # WorkOS has one fixed API host, so a client ID and API key suffice.
        return bool(config.client_id.strip() and config.secret_set)
    if protocol != "OIDC":
        return False
    return bool(config.issuer_url.strip() and config.client_id.strip() and config.secret_set)


def forget_proof_if_changed(before: SsoConfig, after: SsoConfig) -> None:
    """A sign-in proves one provider, client, and set of domains, and no other."""
    if _setup(before) != _setup(after):
        after.sign_in_proven = False


def turned_on_too_early(store: SeedStore, before: SsoConfig | None, after: SsoConfig) -> bool:
    was_enforced = before is not None and _enforced(before)
    return _enforced(after) and not was_enforced and not _proven(store, after)


def working_configs(store: SeedStore, tenant_id: str | None) -> list[SsoConfig]:
    """The workspace's providers that someone has really signed in through."""
    return [
        config
        for config in store.sso_configs.values()
        if config.tenant_id == tenant_id and ready_for_sign_in(config) and _proven(store, config)
    ]


def refuses_passwords(store: SeedStore, config: SsoConfig) -> bool:
    """Whether the people this provider covers must use it instead of a password."""
    return ready_for_sign_in(config) and _enforced(config) and _proven(store, config)


def can_sign_in_through_sso(store: SeedStore, user: User) -> bool:
    return any(_covers(config, user) for config in working_configs(store, user.tenant_id))


def password_refusal(store: SeedStore, user: User) -> str | None:
    """Why this person must use SSO instead of their password, or None."""
    if user.role == Role.PLATFORM_OWNER:
        return None
    working = working_configs(store, user.tenant_id)
    if any(_enforced(config) and _covers(config, user) for config in working):
        return SSO_ENFORCED
    if working and user.role == Role.TENANT_ADMIN and store.platform_settings.require_sso_for_admins:
        return ADMINS_NEED_SSO
    return None


def _setup(config: SsoConfig) -> tuple[object, ...]:
    return (
        sso_protocol(config),
        config.issuer_url.strip(),
        config.client_id.strip(),
        workos.organization_id(config.settings),
        frozenset(sso_domains(config)),
    )


def _enforced(config: SsoConfig) -> bool:
    return bool(config.settings.get("enforced", False))


def _covers(config: SsoConfig, user: User) -> bool:
    return user.email.rsplit("@", 1)[-1].lower() in sso_domains(config)


def _proven(store: SeedStore, config: SsoConfig) -> bool:
    if config.sign_in_proven is not None:
        return config.sign_in_proven
    # Saved before sign-ins were recorded here. Signing in through SSO has
    # always left these two traces, so a setup in use keeps being enforced.
    return any(
        user.tenant_id == config.tenant_id
        and user.auth_method == "sso"
        and has_signed_in(user)
        and _covers(config, user)
        for user in store.users.values()
    ) or sso_sign_in_was_audited(store.application_state_repository, config.id)
