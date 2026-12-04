"""Drafts stored under the older, looser address rule keep working.

The draft sanitizer stopped keeping a revision's stand-in address
(`/api/drafts/preserved-assets/...`) and `#` as a picture. Rows the earlier
code stored with them are read back under today's rule instead of failing
validation (which the API answers with 503 and which took down every list and
search that touched one). The strings below are exactly what the earlier code
(origin/dev before this change) stored; tmp/export-fixes/opus-wordfix2/stored/
run.sh proves the same with the earlier code writing the database itself.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError
from sqlalchemy import update

from app.db.orm import DraftLiveStateRow, DraftRevisionRow
from app.models.draft_digest import draft_content_digest
from app.models.matters import (
    DRAFT_SANITIZER_VERSION,
    DraftRevision,
    sanitize_draft_html,
)
from tests.test_draft_collaboration_routes import _share, api  # noqa: F401 - pytest fixture

STAND_IN = "/api/drafts/preserved-assets/"
# Byte for byte what the earlier code stored (NUL inside an address was removed
# and the stand-in kept).
EARLIER_RULE_REVISIONS = (
    '<p>Memo one.</p><p><img alt="Harbor" src="/api/drafts/preserved-assets/image-1"></p>',
    '<p>Memo two. See <a href="/api/drafts/preserved-assets/link-1">the harbor plan</a>.</p>'
    '<p><img alt="Harbor" src="/api/drafts/preserved-assets/image-1"></p>',
    '<p>Memo three.</p><figure class="document-image-figure"><img alt="Map" src="#figure-1">'
    "<figcaption>Figure 1: Map</figcaption></figure>"
    '<p><img alt="Hidden" src="/api/drafts/preserved-assets/image-2"> and <img src="#"></p>'
    '<p><a href="#section-2">Section 2</a> and <a href="mailto:counsel@firm.example">counsel</a>'
    ' and <a href="https://example.test/ok">the web</a>.</p>'
    '<p><img alt="Kept" src="data:image/png;base64,iVBORw0KGgo="></p>'
    '<p class="document-chart-bars">Borrowed chart look.</p>',
)
EARLIER_RULE_LIVE = (
    '<p>Live edit by a co-editor.</p><p><a href="/api/drafts/preserved-assets/link-9">'
    '<img alt="Linked" src="/api/drafts/preserved-assets/image-9"></a></p>'
)


def _digest(content: str) -> str:
    return draft_content_digest(DRAFT_SANITIZER_VERSION, content)


def _under_todays_rule(content: str) -> bool:
    return STAND_IN not in content and 'src="#' not in content


def _store_as_earlier_code(repository, draft_id: str, revision: int, content: str) -> None:
    with repository._sessions() as session, session.begin():
        session.execute(
            update(DraftRevisionRow)
            .where(DraftRevisionRow.draft_id == draft_id, DraftRevisionRow.revision == revision)
            .values(content=content, content_sha256=_digest(content))
        )


def _draft_with_earlier_history(as_user, repository) -> str:
    client = as_user("ana")
    created = client.post("/api/drafts", json={"title": "Memo", "content": "<p>Memo.</p>"})
    draft_id = created.json()["document"]["id"]
    for revision in (1, 2):
        saved = client.put(
            f"/api/drafts/{draft_id}", json={"expected_revision": revision, "content": f"<p>{revision}</p>"}
        )
        assert saved.status_code == 200
    for revision, content in enumerate(EARLIER_RULE_REVISIONS, start=1):
        _store_as_earlier_code(repository, draft_id, revision, content)
    return draft_id


def test_a_draft_stored_under_the_earlier_rule_opens_lists_and_searches(api) -> None:  # noqa: F811
    as_user, _directory, repository = api
    draft_id = _draft_with_earlier_history(as_user, repository)
    clean_id = as_user("ana").post("/api/drafts", json={"title": "Memo clean", "content": "<p>Fine.</p>"})
    client = as_user("ana")

    opened = client.get(f"/api/drafts/{draft_id}")
    assert opened.status_code == 200, opened.text
    content = opened.json()["revision"]["content"]
    assert content == sanitize_draft_html(EARLIER_RULE_REVISIONS[-1])
    assert _under_todays_rule(content)
    # Everything the earlier rule kept that today's rule keeps too is still there.
    for kept in ('href="#section-2"', 'href="mailto:counsel@firm.example"', "data:image/png", "Figure 1: Map"):
        assert kept in content
    assert opened.json()["revision"]["content_sha256"] == _digest(content)
    # Reading again gives the same answer: nothing depends on a write-back.
    assert client.get(f"/api/drafts/{draft_id}").json() == opened.json()

    for version in (1, 2, 3):
        old = client.get(f"/api/drafts/{draft_id}/versions/{version}")
        assert old.status_code == 200, old.text
        assert _under_todays_rule(old.json()["revision"]["content"])
    assert [item["revision"] for item in client.get(f"/api/drafts/{draft_id}/versions").json()] == [3, 2, 1]

    found = repository.search_drafts("Memo", tenant_id="tenant-a", owner_user_id="ana")
    assert {snapshot.document.id for snapshot in found} == {draft_id, clean_id.json()["document"]["id"]}


def test_saving_a_draft_stored_under_the_earlier_rule_stores_it_clean(api) -> None:  # noqa: F811
    as_user, _directory, repository = api
    draft_id = _draft_with_earlier_history(as_user, repository)
    client = as_user("ana")
    snapshot = client.get(f"/api/drafts/{draft_id}").json()

    saved = client.put(
        f"/api/drafts/{draft_id}",
        json={"expected_revision": 3, "content": EARLIER_RULE_REVISIONS[0] + "<p>More.</p>"},
    )

    assert saved.status_code == 200, saved.text
    assert _under_todays_rule(saved.json()["revision"]["content"])
    with repository._sessions() as session:
        stored = session.get(DraftRevisionRow, {"draft_id": draft_id, "revision": 4})
        assert stored is not None and _under_todays_rule(stored.content)
    assert snapshot["document"]["current_revision"] == 3


def test_a_co_editor_opens_and_edits_a_live_copy_stored_under_the_earlier_rule(api) -> None:  # noqa: F811
    as_user, _directory, repository = api
    draft_id = _draft_with_earlier_history(as_user, repository)
    _share(as_user("ana"), draft_id, people=["ben"])
    started = as_user("ben").put(
        f"/api/drafts/{draft_id}/live",
        json={"expected_seq": 0, "client_id": "client-ben-1", "content": "<p>Ben.</p>"},
    )
    assert started.status_code == 200
    with repository._sessions() as session, session.begin():
        session.execute(
            update(DraftLiveStateRow)
            .where(DraftLiveStateRow.draft_id == draft_id)
            .values(content=EARLIER_RULE_LIVE, content_sha256=_digest(EARLIER_RULE_LIVE))
        )

    assert as_user("ben").get(f"/api/drafts/{draft_id}").status_code == 200
    live = as_user("ben").get(f"/api/drafts/{draft_id}/live")
    assert live.status_code == 200, live.text
    assert live.json()["live"]["content"] == sanitize_draft_html(EARLIER_RULE_LIVE)
    assert _under_todays_rule(live.json()["live"]["content"])

    edited = as_user("ben").put(
        f"/api/drafts/{draft_id}/live",
        json={"expected_seq": 1, "client_id": "client-ben-1", "content": EARLIER_RULE_LIVE + "<p>Again.</p>"},
    )
    assert edited.status_code == 200, edited.text
    version = as_user("ana").post(f"/api/drafts/{draft_id}/live/version", json={"client_id": "client-ana-1"})
    assert version.status_code == 200, version.text
    assert _under_todays_rule(version.json()["revision"]["content"])


def test_a_damaged_stored_draft_still_fails_its_check(api) -> None:  # noqa: F811
    as_user, _directory, repository = api
    draft_id = _draft_with_earlier_history(as_user, repository)
    with repository._sessions() as session, session.begin():
        session.execute(
            update(DraftRevisionRow)
            .where(DraftRevisionRow.draft_id == draft_id, DraftRevisionRow.revision == 3)
            .values(content_sha256="0" * 64)
        )

    assert as_user("ana").get(f"/api/drafts/{draft_id}").status_code == 503


def _fields(content: str) -> dict[str, object]:
    from datetime import UTC, datetime

    return {
        "draft_id": "draft-a",
        "tenant_id": "tenant-a",
        "owner_user_id": "user-a",
        "revision": 1,
        "title": "Draft A",
        "content": content,
        "content_sha256": _digest(content),
        "sanitizer_version": DRAFT_SANITIZER_VERSION,
        "created_at": datetime(2026, 12, 1, tzinfo=UTC),
    }


@pytest.mark.parametrize("content", EARLIER_RULE_REVISIONS + (EARLIER_RULE_LIVE,))
def test_only_stored_content_is_brought_under_todays_rule(content: str) -> None:
    stored = DraftRevision.from_stored(**_fields(content))
    assert stored.content == sanitize_draft_html(content)
    assert stored.content_sha256 == _digest(stored.content)
    assert DraftRevision.from_stored(**_fields(stored.content)) == stored

    # New content is never cleaned silently: it must already be canonical.
    with pytest.raises(ValidationError, match="canonical sanitized HTML"):
        DraftRevision.model_validate(_fields(content))
