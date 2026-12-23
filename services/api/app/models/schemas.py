from __future__ import annotations

import hashlib
import re
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.core import clock
from app.core.knowledge_settings import for_operator
from app.core.provider_credential_expiry import parse_provider_credential_expiry
from app.core.usage_budget import NANODOLLARS_PER_DOLLAR, SIGNED_BIGINT_MAX


# Names in requests are trimmed, required, and kept to a length people can read
# in a list. Stored records carry no limit, so a longer name saved earlier still
# loads and can be changed.
RecordName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
PersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
# A page or API source left without a name is named after its address.
SourceName = Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)]


def now_utc() -> datetime:
    return clock.now()


class Role(StrEnum):
    PLATFORM_OWNER = "PLATFORM_OWNER"
    TENANT_ADMIN = "TENANT_ADMIN"
    TEMP_USER = "TEMP_USER"
    POWER_USER = "POWER_USER"
    AUDITOR = "AUDITOR"
    AGENT_APPROVER = "AGENT_APPROVER"
    USER = "USER"


TENANT_ADMIN_ASSIGNABLE_ROLES = {
    Role.TEMP_USER,
    Role.USER,
    Role.POWER_USER,
    Role.AUDITOR,
    Role.AGENT_APPROVER,
}


TEMP_USER_TOKEN_LIMIT = 30_000


DEFAULT_GROUP_PERMISSIONS = {
    "chat_access": True,
    "knowledge_access": True,
    "agents_access": True,
    "tools_access": True,
    # External API credentials are intentionally opt-in. An admin must grant
    # this permission before a user can create or use a personal key.
    "api_access": False,
    # The Hermes learning companion is opt-in: an admin must grant this
    # permission before Hermes can be enabled on agent profiles or run its
    # learning loop for a user's chats.
    "hermes_companion": False,
    # Authoring agent profiles is opt-in and sits under the
    # users_can_create_models organization ceiling. Granted users build private
    # agents for themselves; publishing to the tenant stays admin-only.
    "agent_authoring": False,
    # User-created knowledge bases and tools are opt-in. Granted users author
    # private, self-owned records; group sharing and tenant-wide management
    # stay admin-only.
    "knowledge_authoring": False,
    "tool_authoring": False,
    # API sources make credentialed outbound requests on the user's behalf,
    # so they need their own grant on top of knowledge_authoring.
    "api_source_authoring": False,
    # Personalization memory is on by group default, but inert until both the
    # platform owner and the tenant admin have switched memory on.
    "memory_access": True,
}


def default_group_permissions() -> dict[str, bool]:
    return DEFAULT_GROUP_PERMISSIONS.copy()


def normalize_group_permissions(
    permissions: dict[str, bool] | None = None,
    *,
    base: dict[str, bool] | None = None,
) -> dict[str, bool]:
    """Return a full permission map with only known keys.

    ``base`` is the map a partial update is applied to. Without it a caller
    that sends one flag gets the defaults for every flag it omitted, which
    silently revokes grants an administrator never touched. Creation paths pass
    no base and so still start from the defaults.
    """
    normalized = default_group_permissions()
    for source in (base, permissions):
        for key, value in (source or {}).items():
            if key in normalized:
                normalized[key] = bool(value)
    return normalized


class Tenant(BaseModel):
    id: str
    name: str
    slug: str
    custom_domain: str | None = None
    primary_color: str = "#087d8b"
    logo_mark: str = "aperture"
    chat_brand_name: str | None = "Aperture Chat"
    logo_url: str | None = None
    icon_url: str | None = None
    gradient_start: str | None = None
    gradient_end: str | None = None
    text_color: str | None = None


class TenantCreate(BaseModel):
    id: str | None = Field(default=None, min_length=1, max_length=96)
    name: str = Field(min_length=1, max_length=160)
    slug: str = Field(min_length=1, max_length=80)
    custom_domain: str | None = Field(default=None, max_length=253)
    primary_color: str = "#087d8b"
    logo_mark: str = "aperture"
    chat_brand_name: str | None = Field(default="Aperture Chat", max_length=60)
    logo_url: str | None = Field(default=None, max_length=400_000)
    icon_url: str | None = Field(default=None, max_length=400_000)
    gradient_start: str | None = None
    gradient_end: str | None = None
    text_color: str | None = None


class TenantUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    slug: str | None = Field(default=None, min_length=1, max_length=80)
    custom_domain: str | None = Field(default=None, max_length=253)
    primary_color: str | None = None
    logo_mark: str | None = None
    chat_brand_name: str | None = Field(default=None, max_length=60)
    logo_url: str | None = Field(default=None, max_length=400_000)
    icon_url: str | None = Field(default=None, max_length=400_000)
    gradient_start: str | None = None
    gradient_end: str | None = None
    text_color: str | None = None


class TenantSummary(Tenant):
    user_count: int = 0
    group_count: int = 0
    scim_token_count: int = 0


class ScimTokenRecord(BaseModel):
    """Durable SCIM credential metadata; only a SHA-256 digest is stored."""

    id: str
    tenant_id: str
    token_hash: str = Field(min_length=64, max_length=64)
    token_prefix: str
    created_at: str
    created_by: str
    revoked_at: str | None = None


class ScimTokenSummary(BaseModel):
    id: str
    tenant_id: str
    token_prefix: str
    created_at: str
    created_by: str
    revoked_at: str | None = None


class ScimTokenCreateResponse(ScimTokenSummary):
    secret_value: str


_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

# Logo/icon values may be inline data URLs; this cap keeps a single tenant's
# branding bounded (~300 KB decoded) so runtime_state.json cannot grow without
# limit through repeated uploads.
BRANDING_IMAGE_URL_MAX_LENGTH = 400_000


class TenantBrandingUpdateRequest(BaseModel):
    chat_brand_name: str | None = Field(default=None, max_length=60)
    logo_url: str | None = Field(default=None, max_length=BRANDING_IMAGE_URL_MAX_LENGTH)
    icon_url: str | None = Field(default=None, max_length=BRANDING_IMAGE_URL_MAX_LENGTH)
    logo_mark: str | None = None
    primary_color: str | None = None
    custom_domain: str | None = Field(default=None, max_length=253)
    gradient_start: str | None = None
    gradient_end: str | None = None
    text_color: str | None = None

    @field_validator("primary_color", "gradient_start", "gradient_end", "text_color")
    @classmethod
    def _validate_hex_color(cls, value: str | None) -> str | None:
        if value is None:
            return None
        candidate = value.strip()
        if not candidate:
            return None
        if not _HEX_COLOR_RE.match(candidate):
            raise ValueError("Colors must be 6-digit hex values like #087d8b.")
        return candidate.lower()

    @field_validator("logo_mark")
    @classmethod
    def _validate_logo_mark(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if value not in {"aperture", "custom"}:
            raise ValueError("logo_mark must be either 'aperture' or 'custom'.")
        return value

    @field_validator("logo_url", "icon_url")
    @classmethod
    def _validate_image_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        candidate = value.strip()
        if not candidate:
            return None
        if not (candidate.startswith("https://") or candidate.startswith("data:image/")):
            raise ValueError("Logo and icon URLs must be https:// or data:image/ values.")
        return candidate


# Data families the Elastic export can mirror, in delivery order. Each maps to
# its own index (``<prefix>-<name>``; chats also writes ``<prefix>-chat-messages``).
ELASTIC_EXPORT_STREAMS: tuple[str, ...] = ("audit", "usage", "chats", "documents", "users")


class ElasticExportSettings(BaseModel):
    """Non-secret Elastic export configuration; the API key lives in the vault.

    ``endpoint`` accepts an Elasticsearch URL or an Elastic Cloud ID. Empty
    values fall back to the operator environment (APERTURE_ELASTIC_*).
    The defaults match what an environment-configured export sent before this
    model existed (audit events only, no message text), so an upgrade never
    widens what leaves the platform; the owner opts into more streams.
    """

    endpoint: str = ""
    index_prefix: str = "aperture"
    enabled: bool = True
    streams: list[str] = Field(default_factory=lambda: ["audit"])
    include_content: bool = False
    api_key_set: bool = False
    masked_api_key: str = ""
    updated_at: str | None = None
    last_test_at: str | None = None
    last_test_status: str | None = None

    @field_validator("streams")
    @classmethod
    def _known_streams(cls, value: list[str]) -> list[str]:
        # Lenient on read: a stored name from a newer build is dropped, never fatal.
        return [stream for stream in ELASTIC_EXPORT_STREAMS if stream in set(value)]


class ElasticExportSettingsUpdateRequest(BaseModel):
    endpoint: str | None = Field(default=None, max_length=2048)
    # Write-only; never echoed. An empty string clears the vaulted key.
    api_key: str | None = Field(default=None, max_length=4096)
    index_prefix: str | None = Field(default=None, max_length=64)
    enabled: bool | None = None
    streams: list[str] | None = Field(default=None, max_length=len(ELASTIC_EXPORT_STREAMS))
    include_content: bool | None = None


class ElasticConnectionTestRequest(BaseModel):
    """Optional unsaved values to test; omitted fields use the saved configuration."""

    endpoint: str | None = Field(default=None, max_length=2048)
    api_key: str | None = Field(default=None, max_length=4096)
    index_prefix: str | None = Field(default=None, max_length=64)


class ElasticSyncRequest(BaseModel):
    # Re-send every chat, document, usage record, and user from the beginning.
    full: bool = False


class PlatformSettings(BaseModel):
    downstream_api_enabled: bool = False
    require_sso_for_admins: bool = False
    users_can_create_models: bool = False
    # Owner-first waterfall: identity configuration belongs to the platform
    # owner unless the owner explicitly delegates it to tenant admins.
    tenant_admins_can_manage_sso: bool = False
    tenant_admins_can_create_admins: bool = False
    default_user_group_enabled: bool = True
    # Zero disables automatic deletion. Positive values are evaluated by the
    # scheduler against UTC timestamps and purged in hard-capped SQL batches.
    audit_retention_days: int = Field(default=0, strict=True, ge=0, le=36_500)
    usage_retention_days: int = Field(default=0, strict=True, ge=0, le=36_500)
    # Top of the memory enablement cascade. Off by default so existing
    # deployments keep byte-identical prompts until an owner opts in.
    memory_enabled: bool = False
    # Owner kill switch for the "Why can't I use this model?" catalog. When off,
    # users see only the models they can already use, exactly as before.
    users_can_browse_model_catalog: bool = True
    # Changed only through /api/platform/elastic/settings, never the generic PATCH.
    elastic_export: ElasticExportSettings = Field(default_factory=ElasticExportSettings)


class PlatformSettingsUpdateRequest(BaseModel):
    downstream_api_enabled: bool | None = None
    require_sso_for_admins: bool | None = None
    users_can_create_models: bool | None = None
    tenant_admins_can_manage_sso: bool | None = None
    tenant_admins_can_create_admins: bool | None = None
    default_user_group_enabled: bool | None = None
    audit_retention_days: int | None = Field(default=None, strict=True, ge=0, le=36_500)
    usage_retention_days: int | None = Field(default=None, strict=True, ge=0, le=36_500)
    memory_enabled: bool | None = None
    users_can_browse_model_catalog: bool | None = None


StarPromptAnswer = Literal["star", "later"]


class StarPromptAsk(BaseModel):
    """One showing of the GitHub star request and how it was answered."""

    asked_at: datetime
    answer: StarPromptAnswer | None = None


class StarPrompt(BaseModel):
    """When this person's star-request clock began and each time they were asked."""

    started_at: datetime
    asks: list[StarPromptAsk] = Field(default_factory=list, max_length=2)


class StarPromptCheck(BaseModel):
    ask: Literal[1, 2] | None = None


class StarPromptAnswerRequest(BaseModel):
    answer: StarPromptAnswer


class User(BaseModel):
    id: str
    tenant_id: str | None = None
    email: str
    display_name: str
    bio: str | None = None
    firm_name: str | None = None
    website_url: str | None = None
    phone: str | None = None
    avatar_url: str | None = None
    role: Role = Role.USER
    entra_object_id: str | None = None
    group_ids: list[str] = Field(default_factory=list)
    active: bool = True
    last_active: str = "Never"
    auth_method: str = "sso"
    first_run_guide_seen_at: str | None = None
    star_prompt: StarPrompt | None = None
    first_name: str | None = None
    last_name: str | None = None
    access_request_status: Literal["pending", "approved"] | None = None
    access_requested_at: str | None = None
    access_reviewed_at: str | None = None


class AccessRequestCreateRequest(BaseModel):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)
    email: str = Field(min_length=3, max_length=320)

    @field_validator("first_name", "last_name")
    @classmethod
    def normalize_access_request_name(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized or any(ord(character) < 32 for character in normalized):
            raise ValueError("Name is invalid.")
        return normalized


class AccessRequestCreateResponse(BaseModel):
    status: Literal["pending"] = "pending"
    message: str = "Your access request is pending review."


class AccessRequestReviewRequest(BaseModel):
    role: Role


class UserCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    email: str
    display_name: PersonName
    role: Role = Role.USER
    entra_object_id: str | None = None
    group_ids: list[str] = Field(default_factory=list)
    active: bool = True
    auth_method: str = "sso"


class UserUpdateRequest(BaseModel):
    tenant_id: str | None = None
    email: str | None = None
    display_name: PersonName | None = None
    role: Role | None = None
    entra_object_id: str | None = None
    group_ids: list[str] | None = None
    active: bool | None = None
    auth_method: str | None = None


class AuthProviderOption(BaseModel):
    id: str
    name: str
    provider: str
    protocol: str
    tenant_id: str
    domains: list[str] = Field(default_factory=list)
    enforced: bool = False
    mfa_methods: list[str] = Field(default_factory=list)
    mfa_enforced: bool = False
    mfa_notes: str | None = None
    start_url: str | None = None


class AuthOptionsResponse(BaseModel):
    local_auth_enabled: bool = True
    bootstrap_required: bool = False
    password_auth_enabled: bool = False
    providers: list[AuthProviderOption] = Field(default_factory=list)
    tenant_branding: Tenant | None = None
    supported_sso_protocols: list[str] = Field(default_factory=lambda: ["OIDC", "WORKOS"])
    deferred_sso_protocols: list[str] = Field(default_factory=lambda: ["SAML"])


class AuthLoginRequest(BaseModel):
    email: str
    display_name: str | None = None
    provider_id: str | None = None
    auth_method: str = "sso"
    password: str | None = None
    group_ids: list[str] = Field(default_factory=list)


class AuthBootstrapOwnerRequest(BaseModel):
    email: str
    display_name: str
    password: str


class AuthProfileUpdateRequest(BaseModel):
    display_name: str | None = None
    bio: str | None = None
    firm_name: str | None = None
    website_url: str | None = None
    phone: str | None = None
    avatar_url: str | None = None


class AuthPasswordUpdateRequest(BaseModel):
    current_password: str
    new_password: str


class UserApiKeyRecord(BaseModel):
    id: str
    user_id: str
    tenant_id: str | None = None
    key_hash: str
    key_prefix: str
    masked_value: str
    created_at: str
    last_used_at: str | None = None


class UserApiKeyStatus(BaseModel):
    enabled: bool
    has_key: bool
    masked_value: str | None = None
    created_at: str | None = None
    last_used_at: str | None = None


class UserApiKeyCreateRequest(BaseModel):
    """``replace`` must be explicit: a create never silently kills a live key."""

    replace: bool = False


class UserApiKeyCreateResponse(UserApiKeyStatus):
    secret_value: str


class AdminPasswordResetRequest(BaseModel):
    password: str
    temporary: bool = True


class AuthSession(BaseModel):
    user_id: str
    auth_method: str
    sso_config_id: str | None = None
    token: str | None = None
    expires_at: int | None = None
    mfa_assured: bool = False
    mfa_factor_generation: int | None = None


class AuthLoginResponse(BaseModel):
    user: User
    session: AuthSession
    bootstrap: dict[str, Any]
    # True when the account signed in with an admin-issued temporary password
    # and must set its own password before continuing.
    must_change_password: bool = False


class AuthMfaPreauthResponse(BaseModel):
    status: Literal["mfa_required"] = "mfa_required"
    challenge_token: str
    purpose: Literal["verify", "enroll"]
    expires_at: datetime
    methods: list[Literal["totp", "recovery_code"]]
    attempts_remaining: int


class AuthMfaChallengeRequest(BaseModel):
    challenge_token: str = Field(min_length=32, max_length=512)


class AuthMfaPreauthStatusResponse(BaseModel):
    status: Literal["mfa_required"] = "mfa_required"
    purpose: Literal["verify", "enroll"]
    expires_at: datetime
    methods: list[Literal["totp", "recovery_code"]]
    attempts_remaining: int


class AuthMfaVerifyRequest(AuthMfaChallengeRequest):
    method: Literal["totp", "recovery_code"]
    code: str = Field(min_length=6, max_length=64)


class AuthMfaStatus(BaseModel):
    enabled: bool
    tenant_required: bool
    confirmed_at: datetime | None = None
    recovery_codes_remaining: int = 0
    can_disable: bool = False


class AuthMfaEnrollRequest(BaseModel):
    challenge_token: str | None = Field(default=None, min_length=32, max_length=512)
    current_password: str | None = Field(default=None, min_length=1, max_length=1024)


class AuthMfaEnrollmentResponse(BaseModel):
    enrollment_token: str
    secret: str
    provisioning_uri: str
    expires_at: datetime


class AuthMfaEnrollmentConfirmRequest(BaseModel):
    enrollment_token: str = Field(min_length=32, max_length=512)
    code: str = Field(min_length=6, max_length=16)


class AuthMfaEnrollmentConfirmResponse(AuthLoginResponse):
    recovery_codes: list[str]


class AuthMfaSensitiveActionRequest(BaseModel):
    method: Literal["totp", "recovery_code"]
    code: str = Field(min_length=6, max_length=64)


class AuthMfaRecoveryCodesResponse(BaseModel):
    recovery_codes: list[str]


class TenantMfaPolicyResponse(BaseModel):
    tenant_id: str
    required: bool
    generation: int


class TenantMfaPolicyUpdateRequest(BaseModel):
    required: bool
    expected_generation: int = Field(ge=0, le=(1 << 31) - 1)


class AdminMfaResetResponse(BaseModel):
    status: Literal["reset"] = "reset"
    factor_existed: bool


class Group(BaseModel):
    id: str
    tenant_id: str
    name: str
    distinguished_name: str
    entra_object_id: str
    synced: bool = True
    user_count: int = 0
    default_group: bool = False
    permissions: dict[str, bool] = Field(default_factory=default_group_permissions)
    # Who made the group in the console. None for seeded, synced, and legacy
    # groups. A tenant admin may add or remove themselves only where this is
    # their own id.
    created_by_user_id: str | None = None

    @model_validator(mode="after")
    def include_default_permissions(self) -> "Group":
        self.permissions = normalize_group_permissions(self.permissions)
        return self


DEFAULT_USER_GROUP_ID = "group-default-users"
DEFAULT_USER_GROUP_NAME = "Default Users"


def default_user_group_for_tenant(tenant_id: str) -> Group:
    group_id = (
        DEFAULT_USER_GROUP_ID
        if tenant_id == "tenant-example"
        else f"{DEFAULT_USER_GROUP_ID}-{hashlib.sha256(tenant_id.encode('utf-8')).hexdigest()[:12]}"
    )
    return Group(
        id=group_id,
        tenant_id=tenant_id,
        name=DEFAULT_USER_GROUP_NAME,
        distinguished_name="Protected default platform group",
        entra_object_id=f"platform-{group_id}",
        synced=True,
        user_count=0,
        default_group=True,
        permissions=default_group_permissions(),
    )


class GroupCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: RecordName
    distinguished_name: str | None = None
    entra_object_id: str | None = None
    synced: bool = True
    user_count: int = 0
    permissions: dict[str, bool] = Field(default_factory=default_group_permissions)
    # The creating tenant admin joins the new group in the same request.
    add_me: bool = False


class GroupSelfMembershipRequest(BaseModel):
    member: bool


class GroupUpdateRequest(BaseModel):
    name: RecordName | None = None
    distinguished_name: str | None = None
    entra_object_id: str | None = None
    synced: bool | None = None
    user_count: int | None = None
    permissions: dict[str, bool] | None = None


class GroupBulkCreateRequest(BaseModel):
    groups: list[GroupCreateRequest]


class GroupBulkDeleteRequest(BaseModel):
    group_ids: list[str]


class Provider(BaseModel):
    id: str
    name: str
    kind: str
    region: str
    base_url: str | None = None
    auth_type: str = "api-key"
    auth_metadata: dict[str, Any] = Field(default_factory=dict)
    connected: bool = True
    model_count: int = 0
    enabled_model_count: int = 0
    last_sync: str = "1 minute ago"
    status_message: str | None = None
    # Machine-readable outcomes of the last runtime validation and catalog
    # sync (ISO-8601 UTC). The display strings above stay for compatibility;
    # the setup wizard reads these to say what really happened and when.
    last_validated_at: str | None = None
    last_validation_status: Literal["passed", "auth_failed", "failed"] | None = None
    last_validation_model_id: str | None = None
    last_synced_at: str | None = None


class ProviderCreateRequest(BaseModel):
    id: str | None = None
    name: RecordName
    kind: str
    region: str
    base_url: str | None = None
    auth_type: str = "api-key"
    auth_metadata: dict[str, Any] = Field(default_factory=dict)
    connected: bool = True
    model_count: int = 0
    enabled_model_count: int = 0
    last_sync: str = "Just now"
    status_message: str | None = None


class ProviderUpdateRequest(BaseModel):
    name: RecordName | None = None
    kind: str | None = None
    region: str | None = None
    base_url: str | None = None
    auth_type: str | None = None
    auth_metadata: dict[str, Any] | None = None
    connected: bool | None = None
    model_count: int | None = None
    enabled_model_count: int | None = None
    last_sync: str | None = None
    status_message: str | None = None


class ModelCapabilities(BaseModel):
    """Provider-reported capability metadata captured at model sync.

    Populated from the provider catalog (e.g. OpenRouter's
    ``supported_parameters`` and ``architecture`` fields) so feature gates can
    key off what a model actually supports instead of hardcoded provider or
    family lists. Empty lists mean "not reported", not "not supported" —
    consumers must fall back to family heuristics when data is absent.
    """

    supported_parameters: list[str] = Field(default_factory=list)
    input_modalities: list[str] = Field(default_factory=list)
    output_modalities: list[str] = Field(default_factory=list)
    # What the catalog charges for a million output tokens, in US dollars.
    # Vendors price their strongest models highest, so this is how a stand-in
    # of similar ability is found (see app.core.model_fallback).
    output_price: float | None = None


class ModelConfig(BaseModel):
    id: str
    tenant_id: str | None = None
    provider_id: str
    provider_name: str
    name: str
    upstream_model_id: str | None = None
    system_prompt: str | None = None
    meta_prompt: str | None = None
    knowledge_config_ids: list[str] = Field(default_factory=list)
    tool_config_ids: list[str] = Field(default_factory=list)
    platform_enabled: bool = True
    tenant_restricted: bool = False
    group_ids: list[str] = Field(default_factory=list)
    notes: str | None = None
    is_custom: bool = False
    created_by: str | None = None
    context_window: int | None = None
    visibility: str = "organization"
    agentic_companion: str | None = None
    prompt_template_ids: list[str] = Field(default_factory=list)
    skill_file_ids: list[str] = Field(default_factory=list)
    admin_delete_locked: bool = False
    content_filter_ids: list[str] = Field(default_factory=list)
    capabilities: ModelCapabilities | None = None
    # Workspaces whose administrators may choose this model's groups even
    # while it has none there; see app.core.model_delegation.
    delegated_tenant_ids: list[str] = Field(default_factory=list)
    # The groups it had where it is now turned off, to give it back to.
    groups_before_off: list[str] = Field(default_factory=list)


class ModelCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    provider_id: str
    name: RecordName
    upstream_model_id: str | None = None
    system_prompt: str | None = None
    meta_prompt: str | None = None
    knowledge_config_ids: list[str] = Field(default_factory=list)
    tool_config_ids: list[str] = Field(default_factory=list)
    platform_enabled: bool = True
    tenant_restricted: bool = False
    group_ids: list[str] = Field(default_factory=list)
    notes: str | None = None
    is_custom: bool = False
    created_by: str | None = None
    context_window: int | None = None
    visibility: str = "organization"
    agentic_companion: str | None = None
    prompt_template_ids: list[str] = Field(default_factory=list)
    skill_file_ids: list[str] = Field(default_factory=list)
    admin_delete_locked: bool = False
    content_filter_ids: list[str] = Field(default_factory=list)


class ModelUpdateRequest(BaseModel):
    tenant_id: str | None = None
    provider_id: str | None = None
    name: RecordName | None = None
    upstream_model_id: str | None = None
    system_prompt: str | None = None
    meta_prompt: str | None = None
    knowledge_config_ids: list[str] | None = None
    tool_config_ids: list[str] | None = None
    platform_enabled: bool | None = None
    tenant_restricted: bool | None = None
    group_ids: list[str] | None = None
    notes: str | None = None
    is_custom: bool | None = None
    created_by: str | None = None
    context_window: int | None = None
    visibility: str | None = None
    agentic_companion: str | None = None
    prompt_template_ids: list[str] | None = None
    skill_file_ids: list[str] | None = None
    admin_delete_locked: bool | None = None
    content_filter_ids: list[str] | None = None


class AdminModelAccessUpdateRequest(BaseModel):
    group_ids: list[str]
    # Turning a model on again: give it back to the groups it had before it was
    # turned off, and use ``group_ids`` only when there are none to give back.
    restore_previous_groups: bool = False


class ModelAccessGateResponse(BaseModel):
    key: str
    passed: bool
    detail: str


class ModelAccessDecisionResponse(BaseModel):
    """Serialized :class:`app.core.policy.ModelAccessDecision`."""

    allowed: bool
    usable: bool
    reason_code: str | None = None
    reason: str
    gates: list[ModelAccessGateResponse] = Field(default_factory=list)
    # Whether "Request access" makes sense for this outcome (false for
    # structural gates such as tenant scope or the temporary-user contract).
    requestable: bool = False


ModelAccessRequestStatus = Literal["pending", "approved", "declined", "withdrawn"]
MAX_MODEL_ACCESS_REQUEST_NOTE = 500


class ModelAccessRequest(BaseModel):
    id: str
    tenant_id: str
    user_id: str
    model_id: str
    status: ModelAccessRequestStatus = "pending"
    note: str | None = None
    created_at: datetime
    updated_at: datetime
    resolved_by_user_id: str | None = None
    resolution_note: str | None = None
    granted_group_id: str | None = None


class ModelAccessRequestCreate(BaseModel):
    model_id: str = Field(min_length=1, max_length=255)
    note: str | None = Field(default=None, max_length=MAX_MODEL_ACCESS_REQUEST_NOTE)

    @field_validator("note")
    @classmethod
    def _strip_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ModelAccessRequestResolve(BaseModel):
    group_id: str | None = Field(default=None, max_length=255)
    note: str | None = Field(default=None, max_length=MAX_MODEL_ACCESS_REQUEST_NOTE)

    @field_validator("note")
    @classmethod
    def _strip_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ModelCatalogModel(BaseModel):
    """Redacted model card for people who are not administrators.

    Prompts and operator notes never leave the server for a user-facing list;
    the decision beside each card is what the person is entitled to know.
    """

    id: str
    name: str
    provider_id: str
    provider_name: str
    upstream_model_id: str | None = None
    platform_enabled: bool = True
    is_custom: bool = False
    visibility: str = "organization"
    context_window: int | None = None


class ModelCatalogEntry(BaseModel):
    model: ModelCatalogModel
    decision: ModelAccessDecisionResponse
    open_request: ModelAccessRequest | None = None


class ModelCatalogResponse(BaseModel):
    entries: list[ModelCatalogEntry] = Field(default_factory=list)
    # False when the owner has switched off catalog browsing for users; the UI
    # then explains that models are hidden by organization policy.
    browsing_enabled: bool = True


class AdminModelAccessRequestView(BaseModel):
    request: ModelAccessRequest
    requester_display_name: str
    requester_email: str
    requester_group_ids: list[str] = Field(default_factory=list)
    model_name: str
    model_provider_name: str
    # Groups in the actor's tenant that already carry the model; approving into
    # one of these never widens the model itself.
    eligible_group_ids: list[str] = Field(default_factory=list)
    # Whether the actor may also grant the model to a new group while approving.
    can_grant_new_group: bool = False
    decision: ModelAccessDecisionResponse


class ModelAccessRequestResolution(BaseModel):
    request: ModelAccessRequest
    decision: ModelAccessDecisionResponse


class UserModelAccessTraceEntry(BaseModel):
    model: ModelCatalogModel
    decision: ModelAccessDecisionResponse


class UserModelAccessTrace(BaseModel):
    user_id: str
    display_name: str
    group_ids: list[str] = Field(default_factory=list)
    entries: list[UserModelAccessTraceEntry] = Field(default_factory=list)


class ContentFilterRule(BaseModel):
    id: str
    label: str
    pattern: str
    action: str = "redact"  # "redact" rewrites matches; "block" refuses the traffic
    applies_to: str = "input"  # "input" | "output" | "both"
    # Optional checksum or range check from app.core.personal_data.VALIDATORS.
    # A match only counts when the check passes (or the named "value" group
    # passes, when the pattern has one), so look-alike numbers are left alone.
    validator: str | None = None


class ContentFilter(BaseModel):
    id: str
    tenant_id: str | None = None
    name: str
    description: str = ""
    builtin: bool = False
    rules: list[ContentFilterRule] = Field(default_factory=list)
    created_by: str | None = None
    updated_at: str = "Just now"


class ContentFilterCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: str
    description: str = ""
    rules: list[ContentFilterRule] = Field(default_factory=list)


class ContentFilterUpdateRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    rules: list[ContentFilterRule] | None = None


class ContentFilterPreviewRequest(BaseModel):
    rules: list[ContentFilterRule] = Field(default_factory=list)
    sample: str = ""


class ContentFilterRuleMatchSummary(BaseModel):
    rule_id: str
    label: str
    action: str
    match_count: int


class ContentFilterPreviewResponse(BaseModel):
    matches: list[ContentFilterRuleMatchSummary] = Field(default_factory=list)
    redacted_sample: str = ""
    would_block: bool = False


class ModelContentFiltersUpdateRequest(BaseModel):
    content_filter_ids: list[str]


class LibraryAudience(BaseModel):
    """Who gets a prompt or a skill: its owner alone, chosen groups, or everyone.

    No groups and not Only me means everyone in the workspace.
    """

    group_ids: list[str] = Field(default_factory=list)
    # Who created the item; None for items saved before this was kept and once
    # that account is deleted. Only this person may make the item Only me.
    owner_user_id: str | None = None
    # "Only me": the item exists for its owner (and platform owners) alone;
    # other tenant admins never see it. With no owner (the owner's account was
    # deleted) it belongs to platform owners alone.
    only_me: bool = False

    @model_validator(mode="after")
    def _only_me_is_unshared(self) -> "LibraryAudience":
        if self.only_me and self.group_ids:
            raise ValueError("An Only me item has no group shares.")
        return self


class PromptTemplate(LibraryAudience):
    id: str
    tenant_id: str
    name: str
    description: str = ""
    content: str
    category: str = "general"
    variables: list[str] = Field(default_factory=list)
    enabled: bool = True
    updated_at: str = "Just now"


class PromptTemplateCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: RecordName
    description: str = ""
    content: str
    category: str = "general"
    variables: list[str] = Field(default_factory=list)
    group_ids: list[str] = Field(default_factory=list)
    only_me: bool = False
    enabled: bool = True


class PromptTemplateUpdateRequest(BaseModel):
    name: RecordName | None = None
    description: str | None = None
    content: str | None = None
    category: str | None = None
    variables: list[str] | None = None
    group_ids: list[str] | None = None
    only_me: bool | None = None
    enabled: bool | None = None


class SkillFile(LibraryAudience):
    id: str
    tenant_id: str
    name: str
    description: str = ""
    content: str
    category: str = "workflow"
    format: str = "markdown"
    version: str = "1.0.0"
    enabled: bool = True
    updated_at: str = "Just now"


class CompanionMemory(BaseModel):
    """A durable note the Hermes companion saved from a real conversation.

    Memories are captured server-side from ```hermes-memory blocks the model
    emits, persisted per agent profile, and injected into that profile's
    future runs — the recursive-learning loop. Never synthesized.
    """

    id: str
    tenant_id: str
    profile_id: str
    content: str
    created_by: str
    created_at: str
    source_thread_id: str | None = None


class SkillFileCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: RecordName
    description: str = ""
    content: str
    category: str = "workflow"
    format: str = "markdown"
    version: str = "1.0.0"
    group_ids: list[str] = Field(default_factory=list)
    only_me: bool = False
    enabled: bool = True


class SkillFileUpdateRequest(BaseModel):
    name: RecordName | None = None
    description: str | None = None
    content: str | None = None
    category: str | None = None
    format: str | None = None
    version: str | None = None
    group_ids: list[str] | None = None
    only_me: bool | None = None
    enabled: bool | None = None


class ProviderModelSyncResponse(BaseModel):
    provider: Provider
    models: list[ModelConfig] = Field(default_factory=list)
    imported_count: int = 0
    updated_count: int = 0
    removed_count: int = 0
    source: str
    message: str


class ProviderValidationResponse(BaseModel):
    """Result of a live runtime test against one provider (no discovery)."""

    provider: Provider
    model_id: str
    model_name: str
    latency_ms: int


SetupStepState = Literal["done", "todo", "attention"]


class PlatformSetupProviderStatus(BaseModel):
    id: str
    name: str
    kind: str
    connected: bool
    has_active_platform_key: bool
    supports_model_sync: bool
    model_count: int
    last_validation_status: Literal["passed", "auth_failed", "failed"] | None = None
    last_validated_at: str | None = None
    last_validation_model_id: str | None = None
    last_synced_at: str | None = None
    # Passed through the audit redaction helper so an upstream error body can
    # never leak a secret into the wizard.
    status_message: str | None = None


class PlatformSetupTenantGrant(BaseModel):
    tenant_id: str
    tenant_name: str
    groups_total: int
    groups_with_any_model: int
    active_users: int
    active_users_with_model: int
    pending_access_requests: int


class PlatformSetupStep(BaseModel):
    key: Literal["provider", "credential", "validate", "catalog", "enable", "grant"]
    state: SetupStepState
    summary: str
    counts: dict[str, int] = Field(default_factory=dict)
    providers: list[PlatformSetupProviderStatus] = Field(default_factory=list)
    per_tenant: list[PlatformSetupTenantGrant] = Field(default_factory=list)


class PlatformSetupStatus(BaseModel):
    steps: list[PlatformSetupStep]
    ready_for_users: bool
    generated_at: str


class ProviderKey(BaseModel):
    id: str
    provider_id: str
    tenant_id: str | None = None
    provider_name: str
    name: str
    environment: str
    status: str = "Active"
    last_rotated: str
    expires: str
    masked_value: str = "••••••••••"

    @field_validator("expires")
    @classmethod
    def validate_expires(cls, value: str) -> str:
        parse_provider_credential_expiry(value)
        return value

    @field_validator("status")
    @classmethod
    def validate_status(cls, value: str) -> str:
        if value not in {"Active", "Inactive", "Expired"}:
            raise ValueError(
                "Provider key status must be Active, Inactive, or Expired."
            )
        return value


class ProviderKeySecret(ProviderKey):
    secret_value: str


class ProviderKeyCreateRequest(BaseModel):
    id: str | None = None
    provider_id: str
    tenant_id: str | None = None
    name: RecordName
    environment: str = "Production"
    status: str = "Active"
    expires: str = "Not set"
    secret_value: str

    @field_validator("expires")
    @classmethod
    def validate_expires(cls, value: str) -> str:
        parse_provider_credential_expiry(value)
        return value

    @field_validator("status")
    @classmethod
    def validate_status(cls, value: str) -> str:
        if value not in {"Active", "Inactive", "Expired"}:
            raise ValueError(
                "Provider key status must be Active, Inactive, or Expired."
            )
        return value


class TenantScopedSecretRecord(BaseModel):
    id: str
    tenant_id: str
    enabled: bool = True
    settings: dict[str, Any] = Field(default_factory=dict)
    secret_set: bool = False
    masked_secret: str | None = None


class Connector(BaseModel):
    id: str
    name: str
    category: str
    platform_enabled: bool = True
    tenant_enabled: bool = True
    configured_by: Role = Role.PLATFORM_OWNER
    scopes: list[str] = Field(default_factory=list)
    secret_visible_to_admin: bool = False


class ConnectorUpdateRequest(BaseModel):
    name: RecordName | None = None
    category: str | None = None
    platform_enabled: bool | None = None
    tenant_enabled: bool | None = None
    configured_by: Role | None = None
    scopes: list[str] | None = None
    secret_visible_to_admin: bool | None = None


class ConnectorConfig(TenantScopedSecretRecord):
    connector_id: str
    auth_type: str = "oauth"
    scopes: list[str] = Field(default_factory=list)
    # Workspace admins hide a cloud file source from the attach menus without
    # turning it off; see app.core.connector_availability.
    hidden: bool = False


class ConnectorConfigCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    connector_id: str
    enabled: bool = True
    hidden: bool = False
    auth_type: str = "oauth"
    scopes: list[str] = Field(default_factory=list)
    settings: dict[str, Any] = Field(default_factory=dict)
    secret_value: str | None = None
    # Service-account password for iManage's resource-owner password grant;
    # stored in the "connector-password" vault namespace and never echoed back.
    service_password: str | None = None


class ConnectorConfigUpdateRequest(BaseModel):
    connector_id: str | None = None
    enabled: bool | None = None
    hidden: bool | None = None
    auth_type: str | None = None
    scopes: list[str] | None = None
    settings: dict[str, Any] | None = None
    secret_value: str | None = None
    service_password: str | None = None
    replace_settings: bool = False
    clear_secret: bool = False
    clear_oauth: bool = False
    clear_service_password: bool = False


class SsoConfig(TenantScopedSecretRecord):
    provider: str
    issuer_url: str
    client_id: str
    scopes: list[str] = Field(default_factory=list)
    mapped_groups: dict[str, str] = Field(default_factory=dict)
    # Whether someone has really signed in through this exact setup; until
    # then it cannot replace passwords. None for setups saved before this was
    # recorded; see app.core.sso_enforcement.
    sign_in_proven: bool | None = False


class SsoConfigCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    provider: str
    issuer_url: str
    client_id: str
    enabled: bool = True
    scopes: list[str] = Field(default_factory=list)
    mapped_groups: dict[str, str] = Field(default_factory=dict)
    settings: dict[str, Any] = Field(default_factory=dict)
    client_secret: str | None = None


class SsoConfigUpdateRequest(BaseModel):
    provider: str | None = None
    issuer_url: str | None = None
    client_id: str | None = None
    enabled: bool | None = None
    scopes: list[str] | None = None
    mapped_groups: dict[str, str] | None = None
    settings: dict[str, Any] | None = None
    client_secret: str | None = None


class KnowledgeConfig(TenantScopedSecretRecord):
    name: str
    source_type: str
    connector_config_id: str | None = None
    acl_group_ids: list[str] = Field(default_factory=list)
    owner_user_id: str | None = None
    # Matter binding is an additional organizational reference assigned only
    # through the membership-gated matters router; it never widens access.
    matter_id: str | None = None


class KnowledgeDocumentWall(BaseModel):
    """An ethical wall on one knowledge document.

    Only members of ``group_ids`` may retrieve the document's passages, on top
    of the knowledge base's own sharing, and that includes administrators. An
    empty ``group_ids`` is a closed wall: the wall named no group this tenant
    has, so the document stays hidden from everyone until that is fixed.
    """

    source: Literal["metadata", "manual"]
    group_ids: list[str] = Field(default_factory=list)
    # Metadata walls keep the field and raw values they were read from, and the
    # values that matched no group, so administrators can see why.
    field: str | None = None
    values: list[str] = Field(default_factory=list)
    unresolved: list[str] = Field(default_factory=list)


class KnowledgeFolderFile(BaseModel):
    """Where a file uploaded with its folder sits on the person's computer.

    ``path`` starts with the folder's own name ("Matter 12/Pleadings/brief.pdf")
    and is the file's identity in its knowledge base, so uploading or syncing the
    folder again updates this document instead of adding a copy. ``size`` (bytes
    received) and ``modified`` (milliseconds since the epoch, as the browser
    reports it) tell an unchanged file from an edited one.
    """

    path: str
    size: int = Field(ge=0)
    modified: int = Field(ge=0)


class KnowledgeDocument(BaseModel):
    id: str
    knowledge_config_id: str
    tenant_id: str
    name: str
    source_uri: str
    source_type: str
    status: str = "indexed"
    chunk_count: int = 0
    acl_group_ids: list[str] = Field(default_factory=list)
    updated_at: str
    citation_required: bool = True
    # File properties preserved from the source: title, author, dates, custom
    # and cloud metadata, sensitivity labels. Bounded when extracted.
    metadata: dict[str, str] = Field(default_factory=dict)
    wall: KnowledgeDocumentWall | None = None
    # Set only for files uploaded as part of a folder.
    folder_file: KnowledgeFolderFile | None = None


class KnowledgeChunk(BaseModel):
    id: str
    knowledge_config_id: str
    document_id: str
    tenant_id: str
    source_name: str
    source_uri: str
    source_type: str
    text: str
    ordinal: int = 0
    score: float = 0
    page_start: int | None = Field(default=None, ge=1)
    page_end: int | None = Field(default=None, ge=1)
    locator: str | None = None
    acl_group_ids: list[str] = Field(default_factory=list)
    updated_at: str
    # Copied from the document's wall. None means no wall; a list, even an
    # empty one, limits retrieval to members of those groups.
    wall_group_ids: list[str] | None = None
    # Compact document properties (author, dates, labels) shown beside the
    # passage so answers can cite who wrote what and when.
    source_details: str | None = None


class KnowledgeDocumentAccessRequest(BaseModel):
    """Set one document's wall: follow its metadata, restrict, or open it."""

    mode: Literal["metadata", "restricted", "open"]
    group_ids: list[str] = Field(default_factory=list)


class KnowledgeSyncRequest(BaseModel):
    force: bool = False


class KnowledgeSearchRequest(BaseModel):
    query: str
    knowledge_config_ids: list[str] = Field(default_factory=list)
    agent_profile_id: str | None = None
    limit: int = 4


class KnowledgeWebSourceCreateRequest(BaseModel):
    name: SourceName
    url: str
    text: str | None = None
    # 0 reads only this page; 1-3 also read same-site pages it links to, that
    # many links deep. Ignored for pasted text.
    crawl_depth: int = Field(default=0, ge=0, le=3)
    max_pages: int = Field(default=25, ge=1, le=100)
    # Look for fresh pages on this site when a question needs them.
    live_lookup: bool = True


class KnowledgeApiSourceCreateRequest(BaseModel):
    """One HTTP request whose response is fetched, indexed, and re-fetched on sync."""

    name: SourceName
    base_url: str
    # Appended to base_url, e.g. "/v1/matters?status=open".
    path: str | None = Field(default=None, validation_alias=AliasChoices("path", "resource_id"))
    method: str = Field(default="GET", validation_alias=AliasChoices("method", "request_method"))
    # "Name: value" lines sent with every request. Credentials belong in secret_value.
    headers: str | None = None
    body: str | None = None
    auth_type: str = "none"
    secret_value: str | None = None
    credential_name: str | None = None
    credential_location: str | None = None
    client_id: str | None = None
    authorization_url: str | None = None
    token_url: str | None = None
    scopes: list[str] = Field(default_factory=list)
    audience: str | None = None


class KnowledgeIndexStatus(BaseModel):
    knowledge_config_id: str
    semantic_search: str
    total_chunks: int
    pending_chunks: int
    pending_by_document: dict[str, int] = Field(default_factory=dict)


class _ManagedKnowledgeResponse(BaseModel):
    """What a person managing a base gets back: the base, never its credentials."""

    config: KnowledgeConfig

    @field_validator("config")
    @classmethod
    def _hide_credentials(cls, config: KnowledgeConfig) -> KnowledgeConfig:
        return for_operator(config)


class KnowledgeSyncResponse(_ManagedKnowledgeResponse):
    documents: list[KnowledgeDocument]
    status: str
    synced_at: str
    provider_status: str = "cached"
    provider_message: str | None = None


class KnowledgeFolderFileResponse(_ManagedKnowledgeResponse):
    """One folder file after a sync: what happened to it and the base it is in."""

    document: KnowledgeDocument
    action: Literal["added", "updated", "unchanged"]
    provider_message: str


class KnowledgeSearchResponse(BaseModel):
    query: str
    knowledge_config_ids: list[str]
    hits: list[KnowledgeChunk]


class KnowledgeConfigCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: RecordName
    source_type: str
    connector_config_id: str | None = None
    enabled: bool = True
    acl_group_ids: list[str] = Field(default_factory=list)
    owner_user_id: str | None = None
    settings: dict[str, Any] = Field(default_factory=dict)
    secret_value: str | None = None


class KnowledgeConfigUpdateRequest(BaseModel):
    name: RecordName | None = None
    source_type: str | None = None
    connector_config_id: str | None = None
    enabled: bool | None = None
    acl_group_ids: list[str] | None = None
    owner_user_id: str | None = None
    settings: dict[str, Any] | None = None
    secret_value: str | None = None


class ToolConfig(TenantScopedSecretRecord):
    name: str
    tool_type: str
    endpoint_url: str | None = None
    approval_required: bool = True
    allowed_group_ids: list[str] = Field(default_factory=list)
    # Set only for user-authored tools. An owner-scoped tool with no group
    # shares stays private to its author; admin-created tools leave this None
    # and keep today's tenant-wide semantics.
    owner_user_id: str | None = None
    # "Only me": an administrator's own connection. Only its owner (and
    # platform owners) can see, manage, or run it; other tenant admins never
    # see it. It is never shared with groups. With no owner (the owner's
    # account was deleted) it belongs to platform owners alone.
    only_me: bool = False
    # Who created the connection; None for tools made before this was kept
    # and once that account is deleted. Only the creator may make it Only me.
    created_by_user_id: str | None = None

    @model_validator(mode="after")
    def _only_me_is_unshared(self) -> "ToolConfig":
        if self.only_me and self.allowed_group_ids:
            raise ValueError("An Only me tool has no group shares.")
        return self


class ToolConfigCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: RecordName
    tool_type: str
    endpoint_url: str | None = None
    enabled: bool = True
    approval_required: bool = True
    allowed_group_ids: list[str] = Field(default_factory=list)
    only_me: bool = False
    settings: dict[str, Any] = Field(default_factory=dict)
    secret_value: str | None = None


class ToolConfigUpdateRequest(BaseModel):
    name: RecordName | None = None
    tool_type: str | None = None
    endpoint_url: str | None = None
    enabled: bool | None = None
    approval_required: bool | None = None
    allowed_group_ids: list[str] | None = None
    only_me: bool | None = None
    settings: dict[str, Any] | None = None
    secret_value: str | None = None


class McpToolSummary(BaseModel):
    name: str
    description: str | None = None
    input_schema: dict[str, Any] | None = None


class McpHealthResponse(BaseModel):
    tool_config_id: str
    name: str
    transport: str
    command: str | None = None
    status: str
    message: str
    tools: list[McpToolSummary] = Field(default_factory=list)
    server_info: dict[str, Any] = Field(default_factory=dict)


class McpToolCallRequest(BaseModel):
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    label: str | None = None


class CustomScriptRunRequest(BaseModel):
    input: str = ""


class CustomScriptArtifact(BaseModel):
    filename: str
    mime_type: str
    size_bytes: int
    download_url: str


class CustomScriptRunResponse(BaseModel):
    tool_config_id: str = ""
    name: str = ""
    status: str  # "ok" | "error" | "timeout"
    output: str = ""
    error: str = ""
    exit_code: int | None = None
    duration_ms: int = 0
    truncated: bool = False
    artifacts: list[CustomScriptArtifact] = Field(default_factory=list)


class CustomScriptPreviewRequest(BaseModel):
    script: str
    input: str = ""
    timeout_seconds: int = 10


class McpToolCallResponse(BaseModel):
    tool_config_id: str
    name: str
    transport: str
    command: str | None = None
    tool_name: str
    label: str | None = None
    status: str
    message: str
    result_text: str | None = None
    structured_content: dict[str, Any] | list[Any] | str | int | float | bool | None = None
    is_error: bool = False


class AuditEvent(BaseModel):
    id: str
    tenant_id: str | None = None
    actor_id: str
    actor_name: str = ""
    actor_role: str = ""
    action: str
    action_type: str = ""
    target: str
    target_type: str = "resource"
    target_name: str = ""
    detail: str = ""
    created_at: datetime = Field(default_factory=now_utc)
    redacted: bool = True
    metadata: dict[str, Any] = Field(default_factory=dict)
    # Derived on read by app.core.audit_severity — never trusted from storage,
    # so persisted events written before the classifier existed load unchanged.
    severity: str = ""
    severity_reason: str = ""


class SecurityAlert(BaseModel):
    """A rule-based DLP/misuse flag raised on a user prompt.

    Snippets are pre-redacted by the scanner; the sensitive value itself is
    never stored on the alert.
    """

    id: str
    tenant_id: str | None = None
    user_id: str
    user_name: str = ""
    rule_id: str
    rule_label: str
    category: str = "dlp"
    severity: str = "medium"
    snippet: str = ""
    model_id: str = ""
    thread_id: str | None = None
    surface: str = "chat"
    created_at: datetime = Field(default_factory=now_utc)
    acknowledged: bool = False
    acknowledged_by: str | None = None
    acknowledged_at: datetime | None = None


class SecurityAlertUpdateRequest(BaseModel):
    acknowledged: bool = True


class AlertNotificationArchiveRequest(BaseModel):
    archived: bool = True


class UsageRecord(BaseModel):
    """One real model completion, recorded durably for usage analytics.

    Token fields are provider-reported only and stay ``None`` when the
    provider reported nothing — usage numbers are never synthesized.
    """

    id: str
    tenant_id: str | None = None
    user_id: str
    user_name: str = ""
    user_role: str = ""
    model_id: str
    provider_name: str = ""
    surface: str = "chat"  # chat | draft | gateway | agent | automation | image
    message_count: int = 1
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None
    thread_id: str | None = None
    source: str = "live"  # live | backfill
    created_at: datetime = Field(default_factory=now_utc)


class TenantUsageBudget(BaseModel):
    """One tenant's token or provider-reported-spend ceiling."""

    tenant_id: str
    budget_unit: Literal["tokens", "usd"] = "tokens"
    budget_period: Literal["day", "week", "month"] = "day"
    daily_token_limit: int = Field(strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    spend_limit_nanos: int = Field(default=0, strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    updated_at: datetime = Field(default_factory=now_utc)
    updated_by: str | None = None


class TenantUsageBudgetUpdateRequest(BaseModel):
    """Granular workspace budget update with legacy daily-token compatibility."""

    budget_unit: Literal["tokens", "usd"] = "tokens"
    budget_period: Literal["day", "week", "month"] = "day"
    limit_value: Decimal | None = Field(default=None, ge=0)
    daily_token_limit: int | None = Field(
        default=None,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )

    @model_validator(mode="after")
    def validate_limit_shape(self) -> TenantUsageBudgetUpdateRequest:
        if self.limit_value is None and self.daily_token_limit is None:
            raise ValueError("limit_value is required")
        if self.limit_value is not None and self.daily_token_limit is not None:
            raise ValueError("send limit_value or daily_token_limit, not both")
        value = self.resolved_limit_value()
        if self.budget_unit == "tokens":
            if value != value.to_integral_value():
                raise ValueError("token budgets require a whole-number limit_value")
            if value > SIGNED_BIGINT_MAX:
                raise ValueError("token budget exceeds the supported maximum")
        else:
            nanos = value * NANODOLLARS_PER_DOLLAR
            if nanos != nanos.to_integral_value():
                raise ValueError("USD budgets support at most nine decimal places")
            if nanos > SIGNED_BIGINT_MAX:
                raise ValueError("USD budget exceeds the supported maximum")
        return self

    def resolved_limit_value(self) -> Decimal:
        if self.limit_value is not None:
            return self.limit_value
        return Decimal(self.daily_token_limit or 0)

    def resolved_token_limit(self) -> int:
        return int(self.resolved_limit_value()) if self.budget_unit == "tokens" else 0

    def resolved_spend_limit_nanos(self) -> int:
        if self.budget_unit != "usd":
            return 0
        return int(self.resolved_limit_value() * NANODOLLARS_PER_DOLLAR)


class TenantDailyUsage(BaseModel):
    """Authoritative enforcement aggregate for one tenant and UTC date."""

    tenant_id: str
    usage_date: date
    reported_tokens: int = Field(default=0, strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    reported_tokens_overflowed: bool = Field(default=False, strict=True)
    reported_cost_nanos: int = Field(default=0, strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    reported_cost_overflowed: bool = Field(default=False, strict=True)
    metered_completions: int = Field(default=0, strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    unmetered_completions: int = Field(
        default=0,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    cost_metered_completions: int = Field(
        default=0,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    cost_unmetered_completions: int = Field(
        default=0,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    updated_at: datetime = Field(default_factory=now_utc)

    @model_validator(mode="after")
    def validate_reported_overflow_shape(self) -> TenantDailyUsage:
        if self.reported_tokens_overflowed and self.reported_tokens != SIGNED_BIGINT_MAX:
            raise ValueError("overflowed daily usage must be saturated at signed BIGINT max")
        if self.reported_cost_overflowed and self.reported_cost_nanos != SIGNED_BIGINT_MAX:
            raise ValueError("overflowed daily cost must be saturated at signed BIGINT max")
        return self


class PrincipalUsageBudget(BaseModel):
    """A per-user or per-group UTC token allocation inside the tenant
    ceiling; zero means no cap for that principal."""

    tenant_id: str
    principal_type: Literal["user", "group"]
    principal_id: str
    budget_period: Literal["day", "week", "month"] = "day"
    daily_token_limit: int = Field(strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    updated_at: datetime = Field(default_factory=now_utc)
    updated_by: str | None = None


class PrincipalUsageBudgetUpdateRequest(BaseModel):
    principal_type: Literal["user", "group"]
    principal_id: str = Field(min_length=1, max_length=255)
    budget_period: Literal["day", "week", "month"] = "day"
    daily_token_limit: int = Field(strict=True, ge=0, le=SIGNED_BIGINT_MAX)


class PrincipalDailyUsage(BaseModel):
    """Authoritative per-principal usage aggregate for one UTC date."""

    tenant_id: str
    principal_type: Literal["user", "group"]
    principal_id: str
    usage_date: date
    reported_tokens: int = Field(default=0, strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    reported_tokens_overflowed: bool = Field(default=False, strict=True)
    metered_completions: int = Field(default=0, strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    unmetered_completions: int = Field(
        default=0,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    updated_at: datetime = Field(default_factory=now_utc)


class PrincipalBudgetAllocation(BaseModel):
    """Admin-facing allocation row with current UTC-period usage."""

    principal_type: Literal["user", "group"]
    principal_id: str
    display_name: str
    budget_period: Literal["day", "week", "month"] = "day"
    daily_token_limit: int = Field(strict=True, ge=0, le=SIGNED_BIGINT_MAX)
    period_start: date
    period_end: date
    reported_tokens: int = Field(default=0, strict=True, ge=0)
    metered_completions: int = Field(default=0, strict=True, ge=0)
    updated_at: datetime = Field(default_factory=now_utc)
    updated_by: str | None = None


class MyUsageBudgetCap(BaseModel):
    """One cap that applies to the requesting user (their own or a group's)."""

    scope: Literal["user", "group"]
    label: str
    budget_period: Literal["day", "week", "month", "lifetime"] = "day"
    daily_token_limit: int = Field(strict=True, ge=0)
    reported_tokens: int = Field(default=0, strict=True, ge=0)
    period_start: date
    period_end: date


class MyUsageBudgetResponse(BaseModel):
    """Honest personal quota view: only finite caps that actually apply."""

    caps: list[MyUsageBudgetCap] = Field(default_factory=list)
    usage_date: date


class MyUsageSummaryResponse(BaseModel):
    """The requesting user's usage for the current UTC calendar month.

    Built from the same bounded usage ledger as the admin consoles, so the
    numbers reconcile. ``total_tokens`` is provider-reported and ``None`` (never
    zero) when no provider reported any.
    """

    period_start: date
    period_end: date
    resets_at: datetime
    requests: int = Field(ge=0)
    chats: int = Field(ge=0)
    total_tokens: int | None = None
    tokens_reported_requests: int = Field(ge=0)


class TenantUsagePermit(BaseModel):
    """Privacy-minimal admission state for one tenant-scoped request."""

    permit_id: str
    request_id_hash: str = Field(min_length=64, max_length=64)
    tenant_id: str
    admission_date: date
    status: Literal["started", "completed", "failed", "abandoned"]
    acquired_at: datetime
    closed_at: datetime | None = None


class TenantUsageCompletionEvent(BaseModel):
    """Exactly-once accounting result for one successful upstream completion."""

    permit_id: str
    completion_id_hash: str = Field(min_length=64, max_length=64)
    usage_record_id: str
    usage_record_binding_hash: str = Field(min_length=64, max_length=64)
    completion_date: date
    completed_at: datetime
    metering_status: Literal["reported", "unmetered"]
    prompt_tokens: int | None = Field(
        default=None,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    completion_tokens: int | None = Field(
        default=None,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    total_tokens: int | None = Field(
        default=None,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )
    reported_cost_nanos: int | None = Field(
        default=None,
        strict=True,
        ge=0,
        le=SIGNED_BIGINT_MAX,
    )

    @model_validator(mode="after")
    def validate_metering_shape(self) -> TenantUsageCompletionEvent:
        if self.metering_status == "reported" and self.total_tokens is None:
            raise ValueError("reported completion events require total_tokens")
        if self.metering_status == "unmetered" and self.total_tokens is not None:
            raise ValueError("unmetered completion events cannot have total_tokens")
        if (
            self.total_tokens is not None
            and self.prompt_tokens is not None
            and self.completion_tokens is not None
            and self.total_tokens != self.prompt_tokens + self.completion_tokens
        ):
            raise ValueError("total_tokens must equal prompt_tokens plus completion_tokens")
        return self


ALERT_SEVERITY_LEVELS = ("info", "warning", "critical")


class AlertRule(BaseModel):
    """A custom watch rule over audit events, evaluated as events are recorded.

    Tenant-scope rules (admin-created) match only events a tenant admin could
    see; platform-scope rules (owner-created) match everything.
    """

    id: str
    scope: str = "platform"  # "platform" | "tenant"
    tenant_id: str | None = None
    name: str
    description: str = ""
    enabled: bool = True
    # Exact action names or prefix globs such as "security.*"; empty = any.
    action_patterns: list[str] = Field(default_factory=list)
    min_severity: str = "info"
    actor_ids: list[str] = Field(default_factory=list)  # empty = any actor
    # Prompt-security detections (app/core/dlp.py rule ids) the rule narrows
    # to; empty = every detection. Non-empty matches only prompt flags.
    detector_ids: list[str] = Field(default_factory=list)
    threshold_count: int = 1  # 1 = fire per matching event
    window_minutes: int = 60
    cooldown_minutes: int = 60
    recipients: list[str] = Field(default_factory=list)  # empty = in-app log only
    created_by: str
    created_by_name: str = ""
    created_at: datetime = Field(default_factory=now_utc)
    updated_at: datetime = Field(default_factory=now_utc)
    last_triggered_at: datetime | None = None


class AlertRuleCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    enabled: bool = True
    action_patterns: list[str] = Field(default_factory=list, max_length=20)
    min_severity: str = "info"
    actor_ids: list[str] = Field(default_factory=list, max_length=50)
    detector_ids: list[str] = Field(default_factory=list, max_length=20)
    threshold_count: int = Field(default=1, ge=1, le=1000)
    window_minutes: int = Field(default=60, ge=1, le=1440)
    cooldown_minutes: int = Field(default=60, ge=0, le=10080)
    recipients: list[str] = Field(default_factory=list, max_length=20)


class AlertRuleUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    enabled: bool | None = None
    action_patterns: list[str] | None = Field(default=None, max_length=20)
    min_severity: str | None = None
    actor_ids: list[str] | None = Field(default=None, max_length=50)
    detector_ids: list[str] | None = Field(default=None, max_length=20)
    threshold_count: int | None = Field(default=None, ge=1, le=1000)
    window_minutes: int | None = Field(default=None, ge=1, le=1440)
    cooldown_minutes: int | None = Field(default=None, ge=0, le=10080)
    recipients: list[str] | None = Field(default=None, max_length=20)


class AlertNotification(BaseModel):
    """One alert-rule trigger and its honest delivery status."""

    id: str
    rule_id: str
    rule_name: str
    scope: str = "platform"
    tenant_id: str | None = None
    event_id: str
    event_action: str
    event_severity: str = "info"
    actor_id: str = ""
    actor_name: str = ""
    # Built from already-redacted audit fields; never carries secrets.
    summary: str = ""
    matched_count: int = 1
    recipients: list[str] = Field(default_factory=list)
    status: str = "queued"  # queued | sent | failed | not_configured | logged
    status_detail: str = ""
    attempts: int = 0
    # View management only: an archived delivery stays in the durable history
    # and exports, it is just hidden from the default console list.
    archived: bool = False
    created_at: datetime = Field(default_factory=now_utc)
    delivered_at: datetime | None = None


class EmailSettings(BaseModel):
    """Non-secret SMTP configuration; the password lives in the encrypted vault."""

    host: str = ""
    port: int = 587
    security: str = "starttls"  # starttls | ssl | none
    username: str = ""
    from_address: str = ""
    password_set: bool = False
    masked_password: str = ""
    last_test_at: str | None = None
    last_test_status: str | None = None
    updated_at: str | None = None


class EmailSettingsUpdateRequest(BaseModel):
    host: str | None = Field(default=None, max_length=253)
    port: int | None = Field(default=None, ge=1, le=65535)
    security: str | None = None
    username: str | None = Field(default=None, max_length=254)
    password: str | None = Field(default=None, max_length=500)  # write-only; never echoed
    from_address: str | None = Field(default=None, max_length=254)


class EmailTestRequest(BaseModel):
    recipient: str = Field(min_length=3, max_length=254)


class UserPromptRecord(BaseModel):
    """One saved prompt and its corresponding real model-output preview."""

    id: str
    user_id: str
    user_name: str = ""
    user_email: str = ""
    user_role: Role = Role.USER
    thread_id: str
    thread_title: str
    model_id: str
    content: str
    created_at: str
    created_at_iso: str | None = None
    response_message_id: str | None = None
    response_content: str | None = None
    response_created_at: str | None = None
    response_created_at_iso: str | None = None
    response_status: str | None = None
    response_truncated: bool = False
    # Freshly signed viewer links for every generated image embedded in the
    # saved output. The tokens inside the persisted markdown expire; these are
    # re-signed at read time so auditors can always see what was generated.
    response_images: list[str] = []
    alert_count: int = 0


class MemoryKind(StrEnum):
    """Why a memory exists, which decides how it is recalled.

    PREFERENCE and DIRECTIVE are standing instructions and are always injected;
    the remaining kinds are contextual and are injected only when relevant.
    """

    PREFERENCE = "preference"
    DIRECTIVE = "directive"
    PROFILE = "profile"
    PROJECT = "project"
    FACT = "fact"


STANDING_MEMORY_KINDS = {MemoryKind.PREFERENCE, MemoryKind.DIRECTIVE}

MEMORY_CONTENT_MAX_CHARS = 400


class UserMemory(BaseModel):
    id: str
    tenant_id: str
    # The isolation key. Every read path filters on this and never bypasses it,
    # including for platform owners.
    owner_user_id: str
    kind: MemoryKind = MemoryKind.FACT
    content: str
    source: str = "inferred"  # "explicit" | "inferred"
    source_thread_id: str | None = None
    confidence: float = 0.5
    pinned: bool = False
    use_count: int = 0
    last_used_at: str | None = None
    expires_at: str | None = None
    active: bool = True
    created_at: str = ""
    updated_at: str = ""


class UserMemoryCreateRequest(BaseModel):
    content: str
    kind: MemoryKind = MemoryKind.PREFERENCE
    pinned: bool = False


class UserMemoryUpdateRequest(BaseModel):
    content: str | None = None
    kind: MemoryKind | None = None
    pinned: bool | None = None


class TenantMemoryPolicy(BaseModel):
    # One policy per tenant; the id mirrors tenant_id so the record can ride
    # the generic identity/config snapshot machinery, which keys rows by id.
    id: str = ""
    tenant_id: str
    enabled: bool = False
    auto_capture_enabled: bool = True
    retention_days: int = 365
    max_memories_per_user: int = 200
    excluded_kinds: list[MemoryKind] = Field(default_factory=list)
    updated_at: str = ""
    updated_by: str | None = None

    @model_validator(mode="after")
    def _default_id(self) -> "TenantMemoryPolicy":
        if not self.id:
            object.__setattr__(self, "id", self.tenant_id)
        return self


class TenantMemoryPolicyUpdateRequest(BaseModel):
    enabled: bool | None = None
    auto_capture_enabled: bool | None = None
    retention_days: int | None = Field(default=None, ge=1, le=3650)
    max_memories_per_user: int | None = Field(default=None, ge=1, le=2000)
    excluded_kinds: list[MemoryKind] | None = None


class RetentionRule(BaseModel):
    """Per-tag retention override; the longest applicable retention wins."""

    id: str
    tag_namespace: str
    # None applies the rule to every tag in the namespace.
    tag_key: str | None = None
    retention_days: int = Field(strict=True, ge=0, le=36_500)
    action: Literal["purge", "archive_then_purge"] = "purge"
    note: str = ""


class RetentionSource(BaseModel):
    """Stable administrator-owned identity; aliases produce suggestions only."""

    id: str = Field(min_length=1, max_length=100, pattern=r"^[a-zA-Z0-9_-]+$")
    kind: Literal["client", "matter", "regulated"] = "client"
    name: str = Field(min_length=2, max_length=160)
    aliases: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("aliases")
    @classmethod
    def _valid_aliases(cls, values: list[str]) -> list[str]:
        cleaned = list(dict.fromkeys(value.strip() for value in values))
        if any(len(value) < 3 or len(value) > 160 for value in cleaned):
            raise ValueError("Aliases must contain between 3 and 160 characters")
        return cleaned


class TenantRetentionPolicy(BaseModel):
    # One policy per tenant; the id mirrors tenant_id so the record can ride
    # the generic identity/config snapshot machinery, which keys rows by id.
    id: str = ""
    tenant_id: str
    enabled: bool = False
    # Separate opt-in: previously stored policy metadata must never start
    # deleting chats merely because enforcement is deployed.
    automation_enabled: bool = False
    sensitive_tagging_enabled: bool = False
    sources: list[RetentionSource] = Field(default_factory=list, max_length=100)
    # Zero keeps the tenant-wide default disabled; per-tag rules may still
    # govern individual threads. A thread matching nothing is never disposed.
    chat_retention_days: int = Field(default=0, strict=True, ge=0, le=36_500)
    retention_basis: Literal["last_activity", "created"] = "last_activity"
    action: Literal["purge", "archive_then_purge"] = "purge"
    grace_days: int = Field(default=0, strict=True, ge=0, le=365)
    notify_admins: bool = False
    mcp_tagging_enabled: bool = False
    # Tags chats whose completions carried uploaded files, so document-bearing
    # conversations stay identifiable even when no MCP connection was used.
    attachment_tagging_enabled: bool = False
    # Classifies each chat once into the curated subject taxonomy using the
    # chat's own model (one small background completion per conversation).
    subject_tagging_enabled: bool = False
    external_tags_enabled: bool = False
    rules: list[RetentionRule] = Field(default_factory=list)
    last_swept_at: str | None = None
    updated_at: str = ""
    updated_by: str | None = None

    @model_validator(mode="after")
    def _default_id(self) -> "TenantRetentionPolicy":
        if not self.id:
            object.__setattr__(self, "id", self.tenant_id)
        return self


class TenantRetentionPolicyUpdateRequest(BaseModel):
    automation_enabled: bool | None = None
    sensitive_tagging_enabled: bool | None = None
    sources: list[RetentionSource] | None = Field(default=None, max_length=100)
    preview_token: str | None = None
    enabled: bool | None = None
    chat_retention_days: int | None = Field(default=None, ge=0, le=36_500)
    retention_basis: Literal["last_activity", "created"] | None = None
    action: Literal["purge", "archive_then_purge"] | None = None
    grace_days: int | None = Field(default=None, ge=0, le=365)
    notify_admins: bool | None = None
    mcp_tagging_enabled: bool | None = None
    attachment_tagging_enabled: bool | None = None
    subject_tagging_enabled: bool | None = None
    external_tags_enabled: bool | None = None
    rules: list[RetentionRule] | None = None


class RetentionTagReviewRequest(BaseModel):
    thread_ids: list[str] = Field(min_length=1, max_length=500)
    namespace: Literal["client", "matter", "regulated", "sensitive"]
    key: str = Field(min_length=1, max_length=100)
    action: Literal["confirm", "remove"] = "confirm"


class RetentionHoldRequest(BaseModel):
    thread_ids: list[str] = Field(min_length=1, max_length=500)
    name: str = Field(min_length=3, max_length=160)
    reason: str = Field(default="", max_length=1000)


class ChatThreadTag(BaseModel):
    """A retention/classification tag on a chat thread.

    Tags live in their own SQL table, never inside the client-authored thread
    payload, so a workspace save can neither create nor clear them.
    """

    id: str
    tenant_id: str
    thread_id: str
    namespace: str
    key: str
    value: str | None = None
    source: Literal["auto", "manual", "external"] = "auto"
    applied_at: datetime
    applied_by: str | None = None


class RetentionHold(BaseModel):
    """A legal hold. Threads under an active hold are never disposed."""

    id: str
    tenant_id: str
    name: str
    reason: str = ""
    created_by: str
    created_at: datetime
    released_at: datetime | None = None
    released_by: str | None = None


class RetentionTaggedThread(BaseModel):
    """Admin drilldown row: a tagged thread's metadata, never its content."""

    thread_id: str
    # None when the thread has since been deleted (or is outside the caller's
    # tenant); its tags remain listed so cleanup stays visible.
    title: str | None = None
    owner_user_id: str | None = None
    archived: bool = False
    # Matter linkage, label only: lets legal teams search by client/matter
    # number without opening the membership-gated matter itself.
    matter_id: str | None = None
    matter_label: str | None = None
    tags: list[ChatThreadTag] = Field(default_factory=list)
    created_at: datetime | None = None
    last_activity_at: datetime | None = None
    eligible_at: datetime | None = None
    pending_since: datetime | None = None
    held: bool = False
    retention_status: str = "Keep"


class ChatFeedbackRecord(BaseModel):
    """A user's sentiment on one assistant response, with an optional note.

    One record per (user, message): a later thumb click updates the rating
    and a later note updates the comment, so the console always reads the
    person's current opinion.
    """

    id: str
    tenant_id: str
    user_id: str
    user_name: str = ""
    thread_id: str
    thread_title: str = ""
    message_id: str
    rating: Literal["positive", "negative"]
    comment: str = ""
    message_preview: str = ""
    model_id: str = ""
    created_at: datetime
    updated_at: datetime


class ChatFeedbackSubmitRequest(BaseModel):
    thread_id: str = Field(min_length=1, max_length=255)
    message_id: str = Field(min_length=1, max_length=255)
    rating: Literal["positive", "negative"]
    # None leaves any existing note unchanged; a value (possibly "") sets it.
    comment: str | None = Field(default=None, max_length=2000)
    # Fallback context, used only when the thread has not been saved
    # server-side yet; the server text wins whenever the message exists.
    message_preview: str = Field(default="", max_length=300)
    thread_title: str = Field(default="", max_length=200)
    model_id: str = Field(default="", max_length=200)


IssueReportKind = Literal["bug", "feature", "feedback", "question", "security"]
IssueReportStatus = Literal["new", "in_review", "in_progress", "on_hold", "resolved", "closed"]
IssueReportPriority = Literal["low", "normal", "high", "urgent"]
IssueReportActorKind = Literal["reporter", "support", "system"]
IssueReportEventKind = Literal[
    "comment", "status", "priority", "assignment", "kind", "upstream", "reopened"
]
IssueReportVisibility = Literal["public", "internal"]
# Instance-side state of one report's trip to the community intake hub.
IssueReportUpstreamState = Literal[
    "queued", "failed", "sent", "published", "declined", "private"
]
SupportUpstreamMode = Literal["off", "review", "automatic"]
SupportHubReportStatus = Literal["pending", "published", "linked", "declined", "spam", "private"]

ISSUE_REPORT_OPEN_STATUSES: frozenset[str] = frozenset(
    {"new", "in_review", "in_progress", "on_hold"}
)


class IssueReportRecord(BaseModel):
    """A user-submitted platform problem, idea, or question tracked as a ticket.

    ``number`` is a per-organization ticket number people can quote. The
    ``last_public_activity_at``/``reporter_seen_at`` pair drives the reporter's
    unread marker; ``last_activity_by`` tells support whether the reporter is
    waiting on them.
    """

    id: str
    tenant_id: str
    user_id: str
    user_name: str = ""
    number: int | None = Field(default=None, ge=1)
    kind: IssueReportKind = "bug"
    priority: IssueReportPriority = "normal"
    status: IssueReportStatus = "new"
    subject: str
    body: str
    screenshot_filename: str | None = None
    screenshot_mime_type: str | None = None
    screenshot_size_bytes: int | None = Field(default=None, ge=0)
    assignee_user_id: str | None = None
    assignee_name: str | None = None
    diagnostics: dict[str, Any] | None = None
    created_at: datetime
    updated_at: datetime | None = None
    resolved_at: datetime | None = None
    last_public_activity_at: datetime | None = None
    last_activity_by: IssueReportActorKind | None = None
    reporter_seen_at: datetime | None = None


class IssueReportEvent(BaseModel):
    """One timeline entry: a reply, an internal note, or a field change."""

    id: str
    report_id: str
    tenant_id: str
    kind: IssueReportEventKind
    visibility: IssueReportVisibility = "public"
    actor_user_id: str | None = None
    actor_name: str = ""
    actor_kind: IssueReportActorKind = "support"
    body: str = ""
    from_value: str | None = None
    to_value: str | None = None
    created_at: datetime


class IssueReportUpstream(BaseModel):
    """Stored link between a local ticket and its community-hub submission.

    ``receipt_token`` is the hub-issued capability used to poll status. It is
    never serialized to a browser; use :class:`IssueReportUpstreamView`.
    ``sent_title``/``sent_body`` keep the exact text that left the deployment.
    """

    report_id: str
    tenant_id: str
    state: IssueReportUpstreamState
    hub_url: str
    hub_report_id: str | None = None
    receipt_token: str | None = None
    issue_number: int | None = None
    issue_url: str | None = None
    issue_state: str | None = None
    issue_state_reason: str | None = None
    maintainer_note: str | None = None
    shared_by_user_id: str | None = None
    shared_by_name: str = ""
    sent_title: str
    sent_body: str
    sent_diagnostics: dict[str, Any] | None = None
    attempts: int = Field(default=0, ge=0)
    last_error: str | None = None
    next_attempt_at: datetime | None = None
    queued_at: datetime
    sent_at: datetime | None = None
    checked_at: datetime | None = None
    updated_at: datetime


class IssueReportUpstreamView(BaseModel):
    state: IssueReportUpstreamState
    hub_url: str
    issue_number: int | None = None
    issue_url: str | None = None
    issue_state: str | None = None
    issue_state_reason: str | None = None
    maintainer_note: str | None = None
    shared_by_name: str = ""
    sent_title: str = ""
    sent_body: str = ""
    sent_diagnostics: dict[str, Any] | None = None
    attempts: int = 0
    last_error: str | None = None
    queued_at: datetime
    sent_at: datetime | None = None
    checked_at: datetime | None = None

    @classmethod
    def from_link(cls, link: IssueReportUpstream) -> IssueReportUpstreamView:
        return cls(
            **link.model_dump(
                exclude={
                    "report_id",
                    "tenant_id",
                    "hub_report_id",
                    "receipt_token",
                    "shared_by_user_id",
                    "next_attempt_at",
                    "updated_at",
                }
            )
        )


class IssueReportListItem(IssueReportRecord):
    """Queue row: the ticket plus context the consoles show beside it."""

    tenant_name: str = ""
    unread: bool = False
    upstream: IssueReportUpstreamView | None = None


class IssueReportDetail(BaseModel):
    report: IssueReportListItem
    events: list[IssueReportEvent] = Field(default_factory=list)


class IssueReportCommentRequest(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    visibility: IssueReportVisibility = "public"


class IssueReportReopenRequest(BaseModel):
    body: str = Field(default="", max_length=5000)


class IssueReportUpdateRequest(BaseModel):
    status: IssueReportStatus | None = None
    priority: IssueReportPriority | None = None
    kind: IssueReportKind | None = None
    # Empty string clears the assignee.
    assignee_user_id: str | None = None
    # Optional public message posted alongside a status change.
    note: str | None = Field(default=None, max_length=5000)


class IssueReportAssignee(BaseModel):
    id: str
    name: str


class SupportModelOption(BaseModel):
    id: str
    name: str


class IssueReportQueue(BaseModel):
    items: list[IssueReportListItem]
    counts: dict[str, int]
    assignees: list[IssueReportAssignee] = Field(default_factory=list)


class IssueReportUpstreamDraft(BaseModel):
    """Redacted text an owner reviews before anything leaves the deployment."""

    title: str
    body: str
    labels: list[str] = Field(default_factory=list)
    diagnostics: dict[str, Any] | None = None
    # The GitHub issue exactly as the hub will post it.
    preview_markdown: str = ""
    redaction_count: int = 0
    ai_drafted: bool = False
    ai_error: str | None = None
    github_new_issue_url: str
    hub_url: str
    hub_available: bool = True
    blocked_reason: str | None = None


class IssueReportUpstreamDraftRequest(BaseModel):
    use_ai: bool = False
    include_diagnostics: bool = True


class IssueReportUpstreamShareRequest(BaseModel):
    title: str = Field(min_length=4, max_length=200)
    body: str = Field(min_length=10, max_length=12000)
    include_diagnostics: bool = True


class SupportSettings(BaseModel):
    """Deployment-wide support settings (owner managed, never in bootstrap)."""

    upstream_mode: SupportUpstreamMode = "review"
    instance_id: str
    ai_model_id: str | None = None
    notify_reporters: bool = True
    hub_enabled: bool = False
    hub_repository: str = ""
    hub_auto_publish: bool = False
    hub_ai_triage: bool = True
    updated_at: datetime


class SupportSettingsView(BaseModel):
    upstream_mode: SupportUpstreamMode
    instance_id: str
    ai_model_id: str | None = None
    ai_model_name: str | None = None
    notify_reporters: bool
    hub_url: str
    hub_is_self: bool = False
    email_configured: bool = False
    hub_enabled: bool
    hub_repository: str
    hub_auto_publish: bool
    hub_ai_triage: bool
    hub_token_set: bool = False
    hub_masked_token: str = ""
    model_options: list[SupportModelOption] = Field(default_factory=list)


class SupportSettingsUpdateRequest(BaseModel):
    upstream_mode: SupportUpstreamMode | None = None
    ai_model_id: str | None = None
    notify_reporters: bool | None = None
    hub_enabled: bool | None = None
    hub_repository: str | None = Field(default=None, max_length=200)
    hub_auto_publish: bool | None = None
    hub_ai_triage: bool | None = None
    # Write-only. Empty string clears the stored token.
    hub_github_token: str | None = Field(default=None, max_length=400)


class SupportHubStatus(BaseModel):
    hub_url: str
    reachable: bool
    accepting: bool = False
    repository: str | None = None
    detail: str | None = None


class SupportHubReport(BaseModel):
    """A report received from any deployment by this community intake hub."""

    id: str
    receipt_hash: str
    instance_id: str
    instance_version: str = ""
    source_hash: str | None = None
    kind: IssueReportKind = "bug"
    priority: IssueReportPriority = "normal"
    title: str
    body: str
    diagnostics: dict[str, Any] | None = None
    status: SupportHubReportStatus = "pending"
    issue_number: int | None = None
    issue_url: str | None = None
    issue_state: str | None = None
    issue_state_reason: str | None = None
    issue_checked_at: datetime | None = None
    triage: dict[str, Any] | None = None
    maintainer_note: str | None = None
    reviewed_by_name: str | None = None
    reviewed_at: datetime | None = None
    received_at: datetime
    updated_at: datetime


class SupportHubReportView(BaseModel):
    id: str
    instance_id: str
    instance_version: str
    kind: IssueReportKind
    priority: IssueReportPriority
    title: str
    body: str
    diagnostics: dict[str, Any] | None = None
    status: SupportHubReportStatus
    issue_number: int | None = None
    issue_url: str | None = None
    issue_state: str | None = None
    issue_state_reason: str | None = None
    triage: dict[str, Any] | None = None
    maintainer_note: str | None = None
    reviewed_by_name: str | None = None
    reviewed_at: datetime | None = None
    received_at: datetime
    updated_at: datetime
    instance_report_count: int = 1

    @classmethod
    def from_report(cls, report: SupportHubReport, *, instance_report_count: int = 1) -> SupportHubReportView:
        return cls(
            **report.model_dump(exclude={"receipt_hash", "source_hash", "issue_checked_at"}),
            instance_report_count=instance_report_count,
        )


class SupportHubQueue(BaseModel):
    items: list[SupportHubReportView]
    counts: dict[str, int]


class SupportHubSubmission(BaseModel):
    """Wire format a deployment sends to the hub. Text is already redacted."""

    instance_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9-]+$")
    instance_version: str = Field(default="", max_length=32)
    kind: IssueReportKind = "bug"
    priority: IssueReportPriority = "normal"
    title: str = Field(min_length=4, max_length=200)
    body: str = Field(min_length=10, max_length=12000)
    diagnostics: dict[str, Any] | None = None


class SupportHubReceipt(BaseModel):
    id: str
    token: str
    status: SupportHubReportStatus


class SupportHubPublicStatus(BaseModel):
    id: str
    status: SupportHubReportStatus
    issue_number: int | None = None
    issue_url: str | None = None
    issue_state: str | None = None
    issue_state_reason: str | None = None
    maintainer_note: str | None = None
    updated_at: datetime


class SupportHubInfo(BaseModel):
    accepting: bool
    repository: str | None = None
    version: str


class SupportHubPublishRequest(BaseModel):
    title: str = Field(min_length=4, max_length=200)
    body: str = Field(min_length=10, max_length=60000)
    labels: list[str] = Field(default_factory=list, max_length=8)


class SupportHubLinkRequest(BaseModel):
    issue_number: int = Field(ge=1)
    comment: str = Field(default="", max_length=20000)


class SupportHubDeclineRequest(BaseModel):
    reason: str = Field(default="", max_length=1000)
    spam: bool = False


class RetentionBatchRequest(BaseModel):
    action: Literal["delete", "archive"]
    thread_ids: list[str] = Field(min_length=1, max_length=500)


class RetentionBatchResult(BaseModel):
    action: str
    requested: int
    disposed: int
    # Active legal holds always win: held threads are reported, never deleted.
    skipped_held: int = 0
    skipped_missing: int = 0


PrivacyCategory = Literal["identity", "contact", "financial", "health", "credentials", "network"]
PRIVACY_CATEGORIES: tuple[str, ...] = ("identity", "contact", "financial", "health", "credentials", "network")


class TenantPrivacyPolicy(BaseModel):
    """Personal-data concealment for one organization.

    When enabled, detected identifiers are replaced with typed tokens such as
    ``⟦SSN⟧`` before chats, titles, feedback, memories, tags, alerts, and
    exports are stored or shown. Off by default so existing deployments keep
    byte-identical behavior until an administrator opts in.
    """

    tenant_id: str
    enabled: bool = False
    categories: list[PrivacyCategory] = Field(default_factory=lambda: list(PRIVACY_CATEGORIES))
    # Also conceal typed prompts and attached file text before they reach the
    # model provider. Off only for teams whose work needs the model to read
    # the value itself (it is still concealed everywhere it is stored).
    conceal_from_model: bool = True
    updated_at: str | None = None
    updated_by: str | None = None


class TenantPrivacyPolicyUpdateRequest(BaseModel):
    enabled: bool | None = None
    categories: list[PrivacyCategory] | None = None
    conceal_from_model: bool | None = None


class PrivacyPreviewRequest(BaseModel):
    sample: str = Field(default="", max_length=20_000)
    categories: list[PrivacyCategory] | None = None


class PrivacyDetectionSummary(BaseModel):
    id: str
    label: str
    count: int


class PrivacyPreviewResponse(BaseModel):
    concealed_sample: str
    detections: list[PrivacyDetectionSummary] = Field(default_factory=list)


TrainingSignal = Literal["positive", "negative", "correction"]
TrainingFormat = Literal["sft", "preference", "kto"]
TrainingExampleStatus = Literal["pending", "approved", "excluded"]


class TrainingCapturePolicy(BaseModel):
    """What an organization captures for possible future fine-tuning.

    Captured examples are de-identified copies held inside the deployment;
    nothing is sent to a model provider. Off by default.
    """

    tenant_id: str
    enabled: bool = False
    capture_positive: bool = True
    capture_negative: bool = True
    capture_corrections: bool = True
    # New examples wait for an administrator's approval before they can be
    # exported. Turning this off approves every new example on capture.
    require_review: bool = True
    # Skip chats carrying sensitive or regulated retention tags (confirmed or
    # suggested) so flagged conversations never become training data.
    exclude_sensitive_chats: bool = True
    # Replace workspace people's names and configured client/matter names.
    conceal_names: bool = True
    excluded_group_ids: list[str] = Field(default_factory=list, max_length=200)
    context_messages: int = Field(default=6, ge=1, le=20)
    updated_at: str | None = None
    updated_by: str | None = None


class TrainingCapturePolicyUpdateRequest(BaseModel):
    enabled: bool | None = None
    capture_positive: bool | None = None
    capture_negative: bool | None = None
    capture_corrections: bool | None = None
    require_review: bool | None = None
    exclude_sensitive_chats: bool | None = None
    conceal_names: bool | None = None
    excluded_group_ids: list[str] | None = Field(default=None, max_length=200)
    context_messages: int | None = Field(default=None, ge=1, le=20)


class TrainingDatasetRules(BaseModel):
    """Routing rules: an empty list means "any"."""

    signals: list[TrainingSignal] = Field(default_factory=list)
    practice_areas: list[str] = Field(default_factory=list, max_length=50)
    task_types: list[str] = Field(default_factory=list, max_length=20)
    group_ids: list[str] = Field(default_factory=list, max_length=200)
    model_ids: list[str] = Field(default_factory=list, max_length=200)


class TrainingDataset(BaseModel):
    id: str
    tenant_id: str
    name: str
    description: str = ""
    format: TrainingFormat = "sft"
    rules: TrainingDatasetRules = Field(default_factory=TrainingDatasetRules)
    # Prepended to every exported example; empty exports none.
    system_prompt: str = ""
    archived: bool = False
    created_by: str | None = None
    created_at: datetime
    updated_at: datetime
    # Derived on read from the current examples and rules.
    example_count: int = 0
    approved_count: int = 0
    pending_count: int = 0


class TrainingDatasetWriteRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=1000)
    format: TrainingFormat = "sft"
    rules: TrainingDatasetRules = Field(default_factory=TrainingDatasetRules)
    system_prompt: str = Field(default="", max_length=4000)
    archived: bool = False


class TrainingMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str


class TrainingExample(BaseModel):
    """One de-identified learning signal taken from a saved chat."""

    id: str
    tenant_id: str
    thread_id: str
    # The assistant message the signal is about.
    message_id: str
    signal: TrainingSignal
    status: TrainingExampleStatus = "pending"
    user_id: str
    model_id: str = ""
    practice_area: str = ""
    # "subject_tag" (the chat's retention subject), "keywords", or "".
    practice_source: str = ""
    task_type: str = ""
    group_ids: list[str] = Field(default_factory=list)
    prompt: list[TrainingMessage] = Field(default_factory=list)
    # The response the signal judged (for corrections, the rejected one).
    completion: str = ""
    # Corrections only: what the person said, and the reply that followed.
    correction: str = ""
    revision: str = ""
    # The revision was not itself corrected or rated down, so it can serve
    # as the preferred answer.
    revision_accepted: bool = False
    correction_kind: str = ""  # "follow_up" | "regenerate"
    comment: str = ""
    redaction_count: int = 0
    captured_at: datetime
    updated_at: datetime
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    # Derived on read.
    user_name: str = ""
    dataset_ids: list[str] = Field(default_factory=list)


class TrainingExampleReviewRequest(BaseModel):
    example_ids: list[str] = Field(min_length=1, max_length=1000)
    status: TrainingExampleStatus


class TrainingScanResult(BaseModel):
    scanned: int
    captured: int
    next_after: str | None = None


class UserMemorySettings(BaseModel):
    # One settings row per user; the id mirrors user_id for the same generic
    # snapshot-keying reason as TenantMemoryPolicy.
    id: str = ""
    user_id: str
    enabled: bool = True
    auto_capture_enabled: bool = True

    @model_validator(mode="after")
    def _default_id(self) -> "UserMemorySettings":
        if not self.id:
            object.__setattr__(self, "id", self.user_id)
        return self


class UserMemorySettingsUpdateRequest(BaseModel):
    enabled: bool | None = None
    auto_capture_enabled: bool | None = None


class MemoryStateResponse(BaseModel):
    """Effective memory availability for the calling user, tier by tier.

    Surfaced so the UI can explain *why* memory is off instead of guessing.
    """

    enabled: bool = False
    capture_enabled: bool = False
    platform_enabled: bool = False
    tenant_enabled: bool = False
    group_allowed: bool = False
    user_enabled: bool = True
    reason: str | None = None


class MemoryCollectionResponse(BaseModel):
    state: MemoryStateResponse
    settings: UserMemorySettings
    memories: list[UserMemory] = Field(default_factory=list)


class MemoryUserStat(BaseModel):
    """Content-free memory reporting for admins."""

    user_id: str
    display_name: str
    email: str
    count: int
    last_updated: str | None = None


class MemorySavedNotice(BaseModel):
    id: str
    kind: MemoryKind
    content: str


class DirectiveResult(BaseModel):
    id: str
    label: str
    satisfied: bool


class ChatSession(BaseModel):
    id: str
    tenant_id: str
    owner_user_id: str
    title: str
    model_id: str
    group_id: str
    pinned: bool = False
    archived: bool = False
    folder_id: str | None = None
    matter_id: str | None = None
    used_agent: bool = False
    # The agent the person chose for this chat (a model id); None for no agent.
    agent_id: str | None = None
    updated_at: str


class ChatFolder(BaseModel):
    id: str
    tenant_id: str
    owner_user_id: str
    name: str
    matter_id: str | None = None
    # The folder this one sits inside; None at the top.
    parent_id: str | None = None
    created_at: str
    # Standing notes and knowledge bases every chat in it uses. A folder
    # inside another uses the outer one's too (see app.core.chat_folders).
    instructions: str = ""
    knowledge_config_ids: list[str] = Field(default_factory=list)


class ChatFolderUpsertRequest(BaseModel):
    """A folder as a page saves it.

    A page that does not name a field does not know of it yet, so that field
    is left as it is (``model_fields_set``).
    """

    id: str = Field(min_length=1, max_length=200)
    tenant_id: str | None = None
    name: str = Field(min_length=1, max_length=160)
    parent_id: str | None = Field(default=None, max_length=200)
    created_at: str | None = None
    instructions: str = Field(default="", max_length=8000)
    knowledge_config_ids: list[Annotated[str, Field(max_length=255)]] = Field(
        default_factory=list, max_length=50
    )


class ChatAttachment(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    owner_user_id: str | None = None
    name: str
    size: str
    kind: str
    mime_type: str | None = None
    size_bytes: int | None = None
    source_type: str = "upload"
    source_uri: str | None = None
    status: str = "uploaded"
    uploaded_at: str | None = None
    text_preview: str | None = None


class CloudAttachmentItem(BaseModel):
    id: str
    name: str
    kind: str = "File"
    item_type: str = "file"
    mime_type: str | None = None
    size: str = "0 B"
    size_bytes: int | None = None
    source_type: str
    source_uri: str
    modified_at: str | None = None


class KnowledgeAttachmentRequest(BaseModel):
    """One document, or with no ``document_id`` the whole base."""

    knowledge_config_id: str = Field(min_length=1)
    document_id: str | None = Field(default=None, min_length=1)


class CloudAttachmentImportRequest(BaseModel):
    item_ids: list[str] = Field(default_factory=list, max_length=10)
    tenant_id: str | None = None


class ChatCitation(BaseModel):
    id: str
    source_name: str
    source_type: str
    source_uri: str
    snippet: str
    page_start: int | None = Field(default=None, ge=1)
    page_end: int | None = Field(default=None, ge=1)
    locator: str | None = None
    chunk_id: str | None = None
    k_index: int | None = Field(default=None, ge=1)
    # The prompt labels of the other numbered sources: [W#] platform web
    # results and [U#] URLs fetched for the turn.
    w_index: int | None = Field(default=None, ge=1)
    u_index: int | None = Field(default=None, ge=1)
    # Where a knowledge chunk lives, so the source can be opened. Identifies the
    # location only: never authorize from these, because the thread PUT stores
    # citations as the client sent them.
    document_id: str | None = None
    knowledge_config_id: str | None = None
    # The attached file this came from, for the same purpose and with the same
    # caveat: the server authorizes every open against the attachment's owner.
    attachment_id: str | None = None
    # The sentences of the chunk that best match the reply sentences citing it,
    # verbatim, so the viewer can find them. None when nothing matched well or
    # when concealment changed them.
    passage: str | None = None
    # True: the reply references this source. False: consulted, not referenced
    # (web sources only). None: no marker exists for it (attachments, MCP) or
    # the record predates this field.
    cited: bool | None = None


class ChatActivityTraceStep(BaseModel):
    id: str
    label: str
    detail: str | None = None


class ChatMemoryNote(BaseModel):
    """A memory saved from the message that produced a reply, as kept with the chat.

    ``kind`` is plain text, not :class:`MemoryKind`: stored messages are
    validated in strict mode, which refuses text where an enumeration is
    declared, so :class:`MemorySavedNotice` cannot be the stored type.
    """

    id: str
    kind: str
    content: str


class ChatMessage(BaseModel):
    id: str
    role: str
    content: str
    createdAt: str
    createdAtIso: str | None = None
    executedAt: str | None = None
    completedAt: str | None = None
    durationMs: int | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    status: str = "ok"
    attachments: list[ChatAttachment] | None = None
    citations: list[ChatCitation] = Field(default_factory=list)
    activityTrace: list[ChatActivityTraceStep] = Field(default_factory=list)
    startedAtMs: int | None = None
    # Provider-reported token usage for assistant replies; absent when the
    # provider did not report usage. Never synthesized.
    usage: dict[str, int] | None = None
    # Memory notes for an assistant reply, so they outlive a reload: how many
    # of the person's memories personalised it (None when the run did not
    # report it) and the memories saved from the message that produced it.
    memoryUsed: int | None = Field(default=None, ge=0)
    memorySaved: list[ChatMemoryNote] = Field(default_factory=list)


class ChatThread(ChatSession):
    messages: list[ChatMessage] = Field(default_factory=list)
    # The owner's read position: the id of the newest message they have seen.
    # A thread is unread while its last message is an assistant reply with a
    # different id. Stored on the server so every browser agrees; it only
    # ever moves forward (see ``app.core.chat_read.later_read_marker``).
    last_read_message_id: str | None = None


# What a page did to one message since the server last confirmed the chat to it.
ChatMessageChange = Literal["added", "changed", "removed"]
# The parts of a chat that are not its messages and that its owner can change.
ChatThreadDetail = Literal["title", "model_id", "pinned", "archived", "folder_id", "used_agent", "agent_id"]


class ChatThreadChanges(BaseModel):
    """What a save changed, so the server never has to guess it from what is missing.

    A message left out of a save is not a removal: the page may never have
    seen it. Only a message named here as removed is taken out.
    """

    messages: dict[str, ChatMessageChange] = Field(default_factory=dict)
    details: list[ChatThreadDetail] = Field(default_factory=list)


class ChatThreadUpsertRequest(BaseModel):
    # None from a page opened before saves said what they changed.
    changes: ChatThreadChanges | None = None
    tenant_id: str | None = None
    owner_user_id: str | None = None
    title: str = "New chat"
    model_id: str
    group_id: str = ""
    pinned: bool = False
    archived: bool = False
    folder_id: str | None = None
    used_agent: bool = False
    agent_id: str | None = Field(default=None, max_length=255)
    updated_at: str = "Just now"
    messages: list[ChatMessage] = Field(default_factory=list)
    # Lets a save carry a read that raced ahead of it; merged forward-only.
    last_read_message_id: str | None = Field(default=None, max_length=255)


class ChatThreadDetailsRequest(BaseModel):
    """A change to a chat that leaves its messages alone. Only the fields sent change."""

    model_id: str = Field(default="", min_length=1, max_length=255)
    pinned: bool = False
    archived: bool = False
    folder_id: str | None = Field(default=None, max_length=255)
    agent_id: str | None = Field(default=None, max_length=255)


class SavedChatThread(ChatThread):
    """A chat as its save left it."""

    # The save tried to remove or change what a legal hold protects, so that
    # part of it was not made.
    kept_for_hold: bool = False


class ChatThreadReadRequest(BaseModel):
    message_id: str = Field(min_length=1, max_length=255)


class ChatThreadReadState(BaseModel):
    thread_id: str
    last_read_message_id: str | None


class ChatThreadTitleUpdateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=160)


# The shape of a chat reply's run id, wherever one arrives: in a request body
# or in the address of a run route.
CHAT_RUN_ID_PATTERN = r"^[A-Za-z0-9_-]+$"
CHAT_RUN_ID_MAX_LENGTH = 128


class ChatCompletionRequest(BaseModel):
    # Agentic clients commonly send additional OpenAI-compatible options. We
    # explicitly model and forward the safe generation/tool fields below while
    # ignoring unrelated vendor extensions.
    model_config = ConfigDict(extra="ignore")

    model: str
    messages: list[dict[str, Any]]
    stream: bool = False
    surface: str = "chat"
    thread_id: str | None = None
    # Chat only: the folder a chat that is not saved yet is started in. A saved
    # chat's own folder counts instead. See app.core.chat_folders.
    folder_id: str | None = None
    # Chat replies with a run id are generated by a server-owned run that
    # outlives this request: the page only follows it (app.core.chat_runs).
    run_id: str | None = Field(
        default=None, min_length=1, max_length=CHAT_RUN_ID_MAX_LENGTH, pattern=CHAT_RUN_ID_PATTERN
    )
    draft_title: str | None = None
    client_started_at: str | None = None
    max_completion_tokens: int | None = Field(default=None, ge=256, le=64000)
    max_tokens: int | None = Field(default=None, ge=1, le=64000)
    temperature: float | None = Field(default=None, ge=0, le=2)
    top_p: float | None = Field(default=None, ge=0, le=1)
    # Reasoning depth for reasoning-capable models: "minimal" favors the
    # fastest useful answer (and routes to throughput-priority providers),
    # "high" makes the model think longer before responding. The gateway
    # translates per provider dialect and drops this for models without
    # reasoning control, so it never reaches providers that would reject it.
    reasoning_effort: Literal["minimal", "low", "medium", "high"] | None = None
    # Chat only: whether the model may pause to ask clarifying questions
    # ("ask"), must choose for the user ("decide"), or has the user's answers
    # and should finish ("answered"). See app.core.clarifying_questions.
    clarify_mode: Literal["ask", "decide", "answered"] | None = None
    # Chat only: the model may ask the platform to run more searches, read a
    # page, or work out a figure before it answers. See app.core.work_steps.
    work_steps: bool = False
    stop: str | list[str] | None = None
    seed: int | None = None
    response_format: dict[str, Any] | None = None
    tools: list[dict[str, Any]] = Field(default_factory=list)
    tool_choice: str | dict[str, Any] | None = None
    parallel_tool_calls: bool | None = None
    agent_profile_id: str | None = None
    knowledge_config_ids: list[str] = Field(default_factory=list)
    tool_config_ids: list[str] = Field(default_factory=list)
    # Legacy: kept on the wire for compatibility but no longer trusted for
    # authorization. Approval is proven by signed approval_tokens instead.
    approved_tool_config_ids: list[str] = Field(default_factory=list)
    approval_tokens: list[str] = Field(default_factory=list)
    web_enabled: bool = False
    fetch_urls: list[str] = Field(default_factory=list, max_length=3)
    agent_enabled: bool = False
    citations_enabled: bool = True
    attachment_ids: list[str] = Field(default_factory=list)
    attachment_names: list[str] = Field(default_factory=list)
    # Attachments from earlier turns in the thread, re-supplied so image
    # content stays visible to the model on follow-up questions. Resolved
    # leniently: ids whose uploads no longer exist are skipped, never fatal.
    context_attachment_ids: list[str] = Field(default_factory=list)


class ChatCompletionChoice(BaseModel):
    index: int = 0
    message: dict[str, Any]
    finish_reason: str = "stop"


class ChatCompletionResponse(BaseModel):
    id: str
    object: str = "chat.completion"
    model: str
    choices: list[ChatCompletionChoice]
    usage: dict[str, int]
    citations: list[ChatCitation] = Field(default_factory=list)
    # How many of the caller's own memories shaped this turn, surfaced so the
    # user can always see when personalization was applied.
    memory_used: int = 0
    # Explicit "remember this" captures from this turn. Only ever the caller's
    # own text, so echoing it back leaks nothing.
    memory_saved: list[MemorySavedNotice] = Field(default_factory=list)
    directives: list[DirectiveResult] = Field(default_factory=list)
    # The research steps a reply took before it was written, as work-trace
    # facts, for a reply that arrives whole. A streamed reply reports them as
    # they happen instead.
    activity: list[dict[str, Any]] = Field(default_factory=list)
    # Personal-data protection: the person's latest prompt as stored and sent,
    # with detected values replaced by tokens, so the client shows the same
    # concealed text. Absent when nothing was concealed.
    concealed_prompt: str | None = None


class AgentStep(BaseModel):
    id: str
    label: str
    status: str
    detail: str
    timestamp: str | None = None


class Artifact(BaseModel):
    id: str
    name: str
    kind: str
    size: str
    created_at: str


class Approval(BaseModel):
    id: str
    title: str
    requested_by: str
    requested_at: str
    status: str = "Pending"


class AgentRun(BaseModel):
    id: str
    tenant_id: str
    name: str
    status: str
    started_by: str
    started_at: str
    sources: list[str]
    steps: list[AgentStep]
    artifacts: list[Artifact]
    approvals: list[Approval]
    logs: list[dict[str, str]]
    is_sample: bool = False


class ScimName(BaseModel):
    givenName: str | None = None
    familyName: str | None = None


class ScimUserCreate(BaseModel):
    userName: str
    active: bool = True
    name: ScimName | None = None
    externalId: str | None = None
    groups: list[dict[str, str]] = Field(default_factory=list)


class ScimListResponse(BaseModel):
    schemas: list[str] = ["urn:ietf:params:scim:api:messages:2.0:ListResponse"]
    totalResults: int
    Resources: list[dict[str, Any]]
    startIndex: int = 1
    itemsPerPage: int


class AutomationStep(BaseModel):
    """One model invocation in an automation chain. The step's output feeds the
    next step's input, enabling multi-step (model-chaining) automations."""

    model_id: str
    instruction: str = ""


class AutomationRunRecord(BaseModel):
    """One entry in an automation's bounded run history."""

    at: str
    status: str  # "succeeded" | "failed" | "skipped"
    trigger: str = "manual"  # "manual" | "scheduled" | "chat"
    detail: str = ""
    duration_ms: int | None = None
    steps: int = 0
    # Where the run's output was delivered, when it was delivered anywhere.
    thread_id: str | None = None
    draft_id: str | None = None
    # Who ran it, whose own chats or drafts hold the result: the creator on
    # schedule, or whoever pressed Run now. None for runs recorded before this.
    run_by: str | None = None


class Automation(BaseModel):
    id: str
    tenant_id: str
    name: str
    # Where results are delivered: a new chat thread, or a new draft document.
    surface: str = "chat"  # "chat" | "draft"
    # Schedule shape. Enabled schedules are fired by the in-process scheduler
    # (app/core/scheduler.py); "Run now" executes the chain on demand through
    # the same runner. Times are wall-clock times in `timezone`; without one
    # they are UTC (the historical behavior).
    trigger_type: str = "weekly"  # "once" | "daily" | "weekly" | "cron"
    run_at: str | None = None  # ISO datetime for a one-time run
    weekly_day: str | None = None  # e.g. "monday"
    time_of_day: str | None = None  # "HH:MM", used by daily and weekly triggers
    cron_expression: str | None = None
    timezone: str | None = None  # IANA zone such as "America/Chicago"
    # The initial input handed to the first step of the chain.
    prompt: str = ""
    steps: list[AutomationStep] = Field(default_factory=list)
    enabled: bool = False
    created_by: str | None = None
    created_at: str = "Just now"
    updated_at: str = "Just now"
    # Honest run bookkeeping; None until a real run has occurred.
    last_run_at: str | None = None
    last_run_status: str | None = None
    # Stamped by the scheduler when it fires a trigger, before execution, so
    # scheduler passes and restarts never double-fire the same occurrence.
    last_scheduled_fire_at: str | None = None
    # The most recent runs, newest first (bounded; see automation_runner).
    run_history: list[AutomationRunRecord] = Field(default_factory=list)
    # Scheduled failures in a row; the scheduler pauses the automation once
    # this reaches its limit so a broken chain stops spending on every fire.
    consecutive_failures: int = 0
    # Computed on read from the schedule; never stored as authoritative.
    next_run_at: str | None = None


class AutomationCreateRequest(BaseModel):
    id: str | None = None
    tenant_id: str | None = None
    name: RecordName
    surface: str = "chat"
    trigger_type: str = "weekly"
    run_at: str | None = None
    weekly_day: str | None = None
    time_of_day: str | None = None
    cron_expression: str | None = None
    timezone: str | None = None
    prompt: str = ""
    steps: list[AutomationStep] = Field(default_factory=list)
    enabled: bool = False


class AutomationUpdateRequest(BaseModel):
    name: RecordName | None = None
    surface: str | None = None
    trigger_type: str | None = None
    run_at: str | None = None
    weekly_day: str | None = None
    time_of_day: str | None = None
    cron_expression: str | None = None
    timezone: str | None = None
    prompt: str | None = None
    steps: list[AutomationStep] | None = None
    enabled: bool | None = None


class AutomationRunRequest(BaseModel):
    # Optional caller-provided input that replaces the stored prompt as the
    # chain's first-step input for this run only. The chat ">" shortcut sends
    # the user's typed message here; scheduled fires never set it.
    input: str | None = None
    # Deliver the output to a new chat thread or draft (per the automation's
    # surface) and link it from run history. The console's "Run now" sets
    # this; the chat shortcut renders the result in the open chat instead.
    deliver: bool = False


class AutomationSchedulePreviewRequest(BaseModel):
    trigger_type: str
    run_at: str | None = None
    weekly_day: str | None = None
    time_of_day: str | None = None
    cron_expression: str | None = None
    timezone: str | None = None


# --- Platform updates (platform owner only) ----------------------------------


class PlatformReleaseInfo(BaseModel):
    """One published GitHub release newer than the running build."""

    version: str
    name: str
    url: str
    published_at: str | None = None
    # Markdown of the release's "Highlights" section; the full body when the
    # release has no such section.
    highlights: str = ""
    notes: str = ""


class PlatformUpdaterRun(BaseModel):
    """The most recent (or in-flight) upgrade the sidecar reported."""

    id: str | None = None
    # idle | requested | accepted | pulling | applying | verifying |
    # succeeded | failed | rolled_back
    phase: str = "idle"
    target_version: str | None = None
    previous_version: str | None = None
    requested_by: str | None = None
    message: str = ""
    started_at: str | None = None
    updated_at: str | None = None
    finished_at: str | None = None


class PlatformUpdaterStatus(BaseModel):
    # A state directory is configured (the sidecar volume is mounted).
    configured: bool = False
    # The sidecar wrote a fresh heartbeat and reports it can drive Compose.
    connected: bool = False
    last_heartbeat_at: str | None = None
    project: str | None = None
    problem: str | None = None
    run: PlatformUpdaterRun = Field(default_factory=PlatformUpdaterRun)
    log_tail: str = ""


class PlatformUpdateStatus(BaseModel):
    current_version: str
    latest_version: str | None = None
    update_available: bool = False
    # Releases newer than the running build, newest first.
    releases: list[PlatformReleaseInfo] = Field(default_factory=list)
    checked_at: str | None = None
    check_error: str | None = None
    check_enabled: bool = True
    repository: str
    releases_page_url: str
    updater: PlatformUpdaterStatus = Field(default_factory=PlatformUpdaterStatus)


class PlatformUpdateApplyRequest(BaseModel):
    target_version: str = Field(min_length=1, max_length=32)


KnowledgeDocumentViewMode = Literal["pdf", "image", "text"]
KnowledgeDocumentViewNotice = Literal[
    "original_missing", "conversion_unavailable", "conversion_failed", "privacy_restricted"
]


class KnowledgeDocumentViewTarget(BaseModel):
    """Where a cited passage is. ``exact`` is False when the page is a best guess."""

    page: int | None = None
    page_end: int | None = None
    locator: str | None = None
    excerpt: str
    chunk_id: str
    exact: bool


class KnowledgeDocumentViewSegment(BaseModel):
    id: str
    page: int | None = None
    locator: str | None = None
    text: str


class KnowledgeDocumentProperty(BaseModel):
    label: str
    value: str


class KnowledgeDocumentView(BaseModel):
    """How to present one document. ``segments`` is set only for text. A chat
    attachment answers in this shape with ``attachment_id`` set, and its
    ``knowledge_config_id`` empty."""

    document_id: str
    knowledge_config_id: str
    name: str
    content_type: str
    mode: KnowledgeDocumentViewMode
    file_url: str | None = None
    original_available: bool
    page_count: int | None = None
    target: KnowledgeDocumentViewTarget | None = None
    segments: list[KnowledgeDocumentViewSegment] | None = None
    notice: KnowledgeDocumentViewNotice | None = None
    attachment_id: str | None = None
    properties: list[KnowledgeDocumentProperty] = Field(default_factory=list)
    passage_count: int | None = None


class KnowledgeChunkLocation(BaseModel):
    knowledge_config_id: str
    document_id: str
