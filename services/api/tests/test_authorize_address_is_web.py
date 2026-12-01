"""A saved sign-in address that is not a web address is refused when used.

An administrator saves an OAuth authorization address; when someone chooses
to sign in, the browser opens it from a window that starts on this site. A
``javascript:`` or ``data:`` address would run as whoever pressed the button.
So each place that hands such an address to a browser first checks that it
is an ordinary web address: ``https`` or ``http``, naming a host.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.connector_auth import build_user_authorize_url
from app.core.net_guard import is_web_address
from app.main import app
from app.models.schemas import ToolConfig
from app.repositories.deps import get_store

client = TestClient(app)

SCRIPT = "javascript:alert(document.cookie)"
NOT_WEB_ADDRESSES = [
    SCRIPT,
    "JavaScript:alert(1)",
    " java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/hosts",
    "ftp://files.example.com/authorize",
    "/oauth/authorize",
    "//id.example.com/authorize",
    "id.example.com/authorize",
    "https://",
    "https:///authorize",
    "https://:443/authorize",
    "https://someone@/authorize",
    "https:id.example.com/authorize",
    "https://[half-an-address/authorize",
    "",
    "   ",
]
NOT_WEB_IDS = [
    "script", "script-mixed-case", "script-with-a-tab", "data", "vbscript", "file", "ftp", "relative-path",
    "no-scheme", "bare-host", "no-host", "no-host-with-path", "only-a-port", "only-a-user-name",
    "no-slashes", "broken-host", "empty", "blank",
]
WEB_ADDRESSES = [
    "https://id.example.com/authorize",
    "HTTPS://ID.Example.com/authorize?audience=notes",
    "http://localhost:8080/authorize",
    "http://10.0.0.5/authorize",
    "https://[::1]:8443/authorize",
    "https://someone@id.example.com/authorize",
    "  https://id.example.com/authorize  ",
]


@pytest.fixture(autouse=True)
def reset_store() -> None:
    get_store.cache_clear()
    yield
    get_store.cache_clear()


def headers(user_id: str = "user-admin") -> dict[str, str]:
    return {"x-aperture-user": user_id}


# --- The rule --------------------------------------------------------------------


@pytest.mark.parametrize("address", NOT_WEB_ADDRESSES, ids=NOT_WEB_IDS)
def test_an_address_a_browser_would_not_open_as_a_page_is_not_a_web_address(address: str) -> None:
    assert is_web_address(address) is False


@pytest.mark.parametrize("address", WEB_ADDRESSES)
def test_an_https_or_http_address_with_a_host_is_a_web_address(address: str) -> None:
    assert is_web_address(address) is True


# --- A connection's sign-in ---------------------------------------------------------


def _oauth_tool(authorization_url: str) -> str:
    get_store().tool_configs["tool-oauth-docs"] = ToolConfig(
        id="tool-oauth-docs",
        tenant_id="tenant-example",
        name="Docs OAuth",
        tool_type="mcp",
        endpoint_url="https://mcp.example.com/mcp",
        settings={
            "transport": "http",
            "client_id": "client-docs",
            "oauth_authorization_url": authorization_url,
            "oauth_token_url": "https://auth.example.com/token",
        },
    )
    return "/api/tools/tool-oauth-docs/oauth/authorize-url"


@pytest.mark.parametrize(
    "address",
    [SCRIPT, "data:text/html,<script>alert(1)</script>", "/oauth/authorize", "https://", "https://:443/authorize", "https://someone@/authorize"],
    ids=["script", "data", "relative-path", "no-host", "only-a-port", "only-a-user-name"],
)
def test_a_connection_refuses_a_sign_in_address_that_is_not_a_web_address(address: str) -> None:
    response = client.get(_oauth_tool(address), headers=headers())

    assert response.status_code == 400
    # The whole reply: no address to visit, and the saved address is not repeated.
    assert response.json() == {
        "detail": "This tool's OAuth authorization URL is not an ordinary web address. "
        "Only an address that starts with https:// or http:// is accepted."
    }


@pytest.mark.parametrize("address", ["https://auth.example.com/authorize", "http://localhost:8080/authorize"])
def test_a_connection_still_signs_in_at_a_web_address(address: str) -> None:
    response = client.get(_oauth_tool(address), headers=headers())

    assert response.status_code == 200, response.text
    assert response.json()["authorize_url"].startswith(f"{address}?response_type=code&client_id=client-docs")


def test_a_connection_missing_its_address_keeps_its_own_message() -> None:
    response = client.get(_oauth_tool("   "), headers=headers())

    assert response.status_code == 400
    assert response.json()["detail"] == "This tool is missing its OAuth authorization URL or client ID."


# --- Google Drive ---------------------------------------------------------------------

GOOGLE = "/api/admin/connector-configs/conncfg-google-drive-example/oauth"


def _google_drive(authorization_url: str | None) -> None:
    store = get_store()
    config = store.connector_configs["conncfg-google-drive-example"]
    store.set_configuration_secret("connector", config.id, "google-client-secret")
    if authorization_url is not None:
        config.settings["authorization_url"] = authorization_url


@pytest.mark.parametrize("route", ["authorize", "authorize-url"])
def test_google_drive_refuses_a_sign_in_address_that_is_not_a_web_address(route: str) -> None:
    _google_drive(SCRIPT)

    response = client.get(f"{GOOGLE}/{route}", headers=headers("user-owner"), follow_redirects=False)

    assert response.status_code == 400
    assert "location" not in response.headers
    assert response.json() == {
        "detail": "The Google Drive authorization URL is not an ordinary web address. "
        "Only an address that starts with https:// or http:// is accepted."
    }


def test_google_drive_still_signs_in_at_its_built_in_and_saved_web_addresses() -> None:
    _google_drive(None)
    built_in = client.get(f"{GOOGLE}/authorize", headers=headers("user-owner"), follow_redirects=False)
    assert built_in.status_code == 302
    assert built_in.headers["location"].startswith("https://accounts.google.com/o/oauth2/v2/auth?")

    _google_drive("http://localhost:9000/consent")
    saved = client.get(f"{GOOGLE}/authorize-url", headers=headers("user-owner"))
    assert saved.status_code == 200
    assert saved.json()["url"].startswith("http://localhost:9000/consent?response_type=code")


def test_google_drive_missing_its_client_secret_keeps_its_own_message() -> None:
    get_store().connector_configs["conncfg-google-drive-example"].settings["authorization_url"] = SCRIPT

    response = client.get(f"{GOOGLE}/authorize-url", headers=headers("user-owner"))

    assert response.status_code == 400
    assert "Client secret (secret_value)" in response.json()["detail"]


# --- A person's own cloud connection ----------------------------------------------------


def _box(**settings: str):
    store = get_store()
    config = store.connector_configs["conncfg-box-example"]
    config.enabled = True
    config.settings.update({"auth_mode": "client-credentials", "client_id": "box-client-id", **settings})
    store.set_configuration_secret("connector", config.id, "box-client-secret")
    store.connectors["box"].platform_enabled = True
    store.connectors["box"].tenant_enabled = True
    return config


def _imanage(**settings: str):
    store = get_store()
    config = store.connector_configs["conncfg-imanage-example"]
    config.enabled = True
    config.auth_type = "oauth-client"
    config.settings.update(
        {"auth_mode": "oauth-client", "client_id": "imanage-client-id", "workspace_id": "WS-1042", **settings}
    )
    store.set_configuration_secret("connector", config.id, "imanage-client-secret")
    store.connectors["imanage"].platform_enabled = True
    store.connectors["imanage"].tenant_enabled = True
    return config


BOX_REFUSAL = (
    "The Box authorization address is not an ordinary web address. "
    "Ask an administrator to correct the connector."
)


def test_a_persons_cloud_connection_refuses_a_sign_in_address_that_is_not_a_web_address() -> None:
    config = _box(user_authorization_url=SCRIPT)

    assert build_user_authorize_url(get_store(), config, "user-admin") == (None, BOX_REFUSAL)

    response = client.get(
        "/api/chat/cloud-attachments/box/authorize-url?tenant_id=tenant-example", headers=headers()
    )
    assert response.status_code == 409
    assert response.json() == {"detail": BOX_REFUSAL}


def test_an_address_derived_from_a_saved_base_address_is_checked_too() -> None:
    config = _imanage(base_url="javascript:alert(1)//")

    url, message = build_user_authorize_url(get_store(), config, "user-admin")

    assert url is None
    assert message == (
        "The iManage authorization address is not an ordinary web address. "
        "Ask an administrator to correct the connector."
    )
    assert "javascript" not in message


def test_a_persons_cloud_connection_still_signs_in_at_a_web_address() -> None:
    url, message = build_user_authorize_url(get_store(), _box(), "user-admin")
    assert message is None
    assert url is not None and url.startswith("https://account.box.com/api/oauth2/authorize?")

    derived, message = build_user_authorize_url(
        get_store(), _imanage(base_url="https://imanage.example.test"), "user-admin"
    )
    assert message is None
    assert derived is not None and derived.startswith("https://imanage.example.test/auth/oauth2/authorize?")


def test_a_cloud_connection_missing_its_fields_keeps_its_own_message() -> None:
    config = _box(user_authorization_url=SCRIPT, client_id="")

    url, message = build_user_authorize_url(get_store(), config, "user-admin")

    assert url is None
    assert message is not None and "needs these connector fields" in message


# --- An API knowledge source ------------------------------------------------------------

KNOWLEDGE = "/api/knowledge/knowledge-box-matters/oauth/authorize-url"


def _api_source(authorization_url: str) -> None:
    config = get_store().knowledge_configs["knowledge-box-matters"]
    config.settings = {
        **config.settings,
        "api_source_oauth": {
            "client_id": "matter-client-id",
            "authorization_url": authorization_url,
            "token_url": "https://login.example.test/oauth/token",
        },
    }


def test_an_api_knowledge_source_refuses_a_sign_in_address_that_is_not_a_web_address() -> None:
    _api_source(SCRIPT)

    response = client.get(KNOWLEDGE, headers=headers())

    assert response.status_code == 400
    assert response.json() == {
        "detail": "This API source's OAuth authorization URL is not an ordinary web address. "
        "Only an address that starts with https:// or http:// is accepted."
    }


def test_an_api_knowledge_source_still_signs_in_at_a_web_address() -> None:
    _api_source("https://login.example.test/oauth/authorize")

    response = client.get(KNOWLEDGE, headers=headers())

    assert response.status_code == 200, response.text
    assert response.json()["authorize_url"].startswith(
        "https://login.example.test/oauth/authorize?response_type=code&client_id=matter-client-id"
    )


def test_an_api_knowledge_source_missing_its_address_keeps_its_own_message() -> None:
    _api_source("")

    response = client.get(KNOWLEDGE, headers=headers())

    assert response.status_code == 400
    assert response.json()["detail"] == "This API source is missing its OAuth authorization URL or client ID."
