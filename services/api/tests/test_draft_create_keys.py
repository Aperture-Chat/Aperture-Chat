"""A new draft is made once per key: the browser gives each draft it starts a
random key and sends it with every first save, so a lost answer, a reload, a
Retry, or two tabs never make a second account draft, and nothing is ever
matched by title or content. A key reaches only its sender's own drafts."""

from __future__ import annotations

import json
import threading
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import DraftDocumentRow, DraftRevisionRow, create_application_engine, upgrade_database
from app.db.orm import SearchIndexEntryRow
from app.db.engine import create_session_factory
from app.models.schemas import Role, Tenant, User
from app.repositories.deps import get_store
from app.repositories.draft_collaboration import DraftCollaborationRepository

from app.routes.dependencies import current_user
from app.routes.matters import get_matter_draft_repository, router

KEY = "0f8e6c1a-4b2d-4e9f-9a3c-5d7e8f901234"


def _user(user_id: str, tenant_id: str = "tenant-a") -> User:
    return User(id=user_id, tenant_id=tenant_id, email=f"{user_id}@example.test", display_name=user_id, role=Role.USER)


class _Directory:
    tenants = {
        tenant_id: Tenant(id=tenant_id, name=tenant_id, slug=tenant_id) for tenant_id in ("tenant-a", "tenant-b")
    }

    def tenant_by_slug(self, slug: str) -> Tenant | None:
        return self.tenants.get(slug)

    def record_audit(self, *args, **kwargs) -> None:
        pass


@pytest.fixture
def drafts(tmp_path: Path):
    engine = create_application_engine(f"sqlite:///{tmp_path / 'create-keys.sqlite3'}")
    upgrade_database(engine)
    repository = DraftCollaborationRepository(engine)
    actor = {"value": _user("user-one")}
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[current_user] = lambda: actor["value"]
    app.dependency_overrides[get_store] = lambda: _Directory()
    app.dependency_overrides[get_matter_draft_repository] = lambda: repository
    client = TestClient(app)
    try:
        yield client, actor, repository, engine
    finally:
        client.close()
        engine.dispose()


def _create(client: TestClient, title: str, content: str, key: str | None = KEY, kind: str = "document"):
    body = {"title": title, "content": content, "kind": kind}
    if key is not None:
        body["create_key"] = key
    return client.post("/api/drafts", json=body)


def _count(engine, model) -> int:
    session = create_session_factory(engine)()
    try:
        return session.execute(select(func.count()).select_from(model)).scalar_one()
    finally:
        session.close()


def test_a_first_save_sent_again_with_its_key_answers_with_the_draft_it_made(drafts) -> None:
    client, _actor, _repository, engine = drafts
    first = _create(client, "Harbor memo", "<p>Harbor memo body.</p>")
    again = _create(client, "Harbor memo", "<p>Harbor memo body.</p>")

    assert first.status_code == 201 and first.json()["created"] is True
    assert again.status_code == 200 and again.json()["created"] is False
    assert again.json()["document"]["id"] == first.json()["document"]["id"]
    assert again.json()["revision"] == first.json()["revision"]
    assert len(client.get("/api/drafts").json()) == 1
    # One create is recorded once: one draft, one revision, one search entry.
    assert (_count(engine, DraftDocumentRow), _count(engine, DraftRevisionRow), _count(engine, SearchIndexEntryRow)) == (1, 1, 1)


def test_the_same_key_with_other_content_never_overwrites_the_draft_it_made(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    first = _create(client, "Harbor memo", "<p>Harbor memo body.</p>").json()
    again = _create(client, "Renamed memo", "<p>Edited since.</p>")

    assert again.status_code == 200 and again.json()["created"] is False
    assert again.json()["document"] == first["document"]
    assert again.json()["revision"]["content"] == "<p>Harbor memo body.</p>"
    stored = client.get(f"/api/drafts/{first['document']['id']}").json()
    assert (stored["document"]["title"], stored["revision"]["content"], stored["document"]["current_revision"]) == (
        "Harbor memo",
        "<p>Harbor memo body.</p>",
        1,
    )


def test_the_same_key_with_another_kind_answers_with_the_draft_it_made_unchanged(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    first = _create(client, "Harbor memo", "<p>Harbor memo body.</p>").json()
    deck = json.dumps({"schema": "aperture-deck-v1", "title": "Harbor memo", "theme": {}, "slides": [{"id": "s1", "layout": "title", "title": "Harbor memo"}]})
    again = _create(client, "Harbor memo", deck, kind="deck")

    assert again.status_code == 200 and again.json()["document"] == first["document"]
    assert again.json()["document"]["kind"] == "document"


def test_a_key_answers_with_the_draft_as_it_is_now_once_it_moved_on(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    first = _create(client, "Harbor memo", "<p>Harbor memo body.</p>").json()
    draft_id = first["document"]["id"]
    client.put(f"/api/drafts/{draft_id}", json={"expected_revision": 1, "content": "<p>Saved from another tab.</p>"})
    again = _create(client, "Harbor memo", "<p>Harbor memo body.</p>").json()

    assert again["created"] is False
    assert (again["document"]["id"], again["document"]["current_revision"]) == (draft_id, 2)
    assert again["revision"]["content"] == "<p>Saved from another tab.</p>"


def test_a_key_reaches_only_its_senders_own_drafts(drafts) -> None:
    client, actor, _repository, _engine = drafts
    mine = _create(client, "Private memo", "<p>Only mine.</p>").json()

    actor["value"] = _user("user-two")
    theirs = _create(client, "Their memo", "<p>Theirs.</p>")
    actor["value"] = _user("tenant-b-user", tenant_id="tenant-b")
    elsewhere = _create(client, "Other workspace", "<p>Elsewhere.</p>")

    for answer, title in ((theirs, "Their memo"), (elsewhere, "Other workspace")):
        assert answer.status_code == 201 and answer.json()["created"] is True
        assert answer.json()["document"]["id"] != mine["document"]["id"]
        assert answer.json()["document"]["title"] == title
        assert "Only mine" not in answer.text
    actor["value"] = _user("user-one")
    unchanged = client.get(f"/api/drafts/{mine['document']['id']}").json()
    assert unchanged["revision"]["content"] == "<p>Only mine.</p>"
    assert len(client.get("/api/drafts").json()) == 1


def test_a_key_whose_draft_was_deleted_makes_a_new_draft(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    first = _create(client, "Harbor memo", "<p>Harbor memo body.</p>").json()
    assert client.delete(f"/api/drafts/{first['document']['id']}?expected_revision=1").status_code == 200
    again = _create(client, "Harbor memo", "<p>Harbor memo body, still on this device.</p>")

    assert again.status_code == 201 and again.json()["created"] is True
    assert again.json()["document"]["id"] != first["document"]["id"]
    assert again.json()["revision"]["content"] == "<p>Harbor memo body, still on this device.</p>"


@pytest.mark.parametrize(
    "key",
    ["", "not-a-key", KEY.upper(), KEY + "0", "0f8e6c1a4b2d4e9f9a3c5d7e8f901234", f"{KEY[:-1]}%", None],
)
def test_a_key_that_is_not_one_the_browser_makes_is_refused(drafts, key) -> None:
    client, _actor, _repository, engine = drafts
    answer = client.post("/api/drafts", json={"title": "Memo", "content": "<p>Hi</p>", "create_key": key})
    if key is None:
        assert answer.status_code == 201
        return
    assert answer.status_code == 422
    assert _count(engine, DraftDocumentRow) == 0


def test_saves_with_no_key_work_as_before_and_each_makes_a_draft(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    answers = [_create(client, "Memo", "<p>Hi</p>", key=None) for _ in range(2)]

    assert [answer.status_code for answer in answers] == [201, 201]
    # The answer such a client always got: no new field.
    assert all(set(answer.json()) == {"document", "revision"} for answer in answers)
    assert len({answer.json()["document"]["id"] for answer in answers}) == 2


def test_two_first_saves_that_cross_in_flight_make_one_draft(drafts) -> None:
    """Another process can store the key between this one's look-up and its
    insert; the database's unique index then answers with that draft."""

    _client, _actor, repository, engine = drafts

    class LateLookup(DraftCollaborationRepository):
        missed = False
        recovered = 0

        def _draft_id_for_create_key(self, session, **scope):
            if not LateLookup.missed:
                LateLookup.missed = True
                return None
            return super()._draft_id_for_create_key(session, **scope)

        def _draft_made_for_key(self, new, error):
            LateLookup.recovered += 1
            return super()._draft_made_for_key(new, error)

    made, created = repository.create_draft_for_key(
        tenant_id="tenant-a", owner_user_id="user-one", create_key=KEY, title="Harbor memo", content="<p>A</p>"
    )
    crossed, crossed_created = LateLookup(engine).create_draft_for_key(
        tenant_id="tenant-a", owner_user_id="user-one", create_key=KEY, title="Harbor memo", content="<p>B</p>"
    )

    assert (created, crossed_created) == (True, False)
    assert crossed.document.id == made.document.id
    assert crossed.revision.content == "<p>A</p>"
    assert _count(engine, DraftDocumentRow) == 1
    assert LateLookup.recovered == 1  # the unique index really answered


def test_first_saves_from_separate_connections_that_both_miss_the_key_make_one_draft(tmp_path: Path) -> None:
    """Two senders with their own engines (nothing in this process orders
    them) both look the key up before either inserts. The database itself
    must refuse the second insert, and that sender must answer with the
    first one's draft. tmp/export-fixes/opus-storefix5/stored/race.py runs
    the same with separate processes on SQLite and PostgreSQL."""

    url = f"sqlite:///{tmp_path / 'crossing.sqlite3'}"
    upgrade_database(create_application_engine(url))
    both_looked = threading.Barrier(2)
    paths: list[str] = []

    class Sender(DraftCollaborationRepository):
        def __init__(self, engine) -> None:
            super().__init__(engine)
            self.lookups = 0

        def _draft_id_for_create_key(self, session, **scope):
            found = super()._draft_id_for_create_key(session, **scope)
            self.lookups += 1
            if self.lookups == 1:
                both_looked.wait(timeout=30)
            return found

        def _draft_made_for_key(self, new, error):
            paths.append("unique index")
            return super()._draft_made_for_key(new, error)

    senders = [Sender(create_application_engine(url)) for _ in range(2)]
    answers: list[tuple[str, bool, str]] = []

    def send(sender: Sender, content: str) -> None:
        made, created = sender.create_draft_for_key(
            tenant_id="tenant-a", owner_user_id="user-one", create_key=KEY, title="Harbor memo", content=content
        )
        answers.append((made.document.id, created, made.revision.content))

    threads = [threading.Thread(target=send, args=(s, f"<p>{n}</p>")) for n, s in enumerate(senders)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert len(answers) == 2 and len({draft_id for draft_id, _, _ in answers}) == 1
    assert sorted(created for _, created, _ in answers) == [False, True]
    winner = next(content for _, created, content in answers if created)
    assert all(content == winner for _, _, content in answers)
    # The loser got its answer from a refusal by the database: the unique
    # index, or (SQLite) a stale write run again whose second look-up found
    # the draft. Neither means the look-ups were ordered after all.
    lookups = sorted(sender.lookups for sender in senders)
    assert (paths, lookups) in ((["unique index"], [1, 2]), ([], [1, 2]))
    assert _count(senders[0].engine, DraftDocumentRow) == 1
    for sender in senders:
        sender.engine.dispose()


def test_the_key_is_never_shown_in_any_answer(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    made = _create(client, "Harbor memo", "<p>Harbor memo body.</p>")
    draft_id = made.json()["document"]["id"]

    for answer in (made, client.get("/api/drafts"), client.get(f"/api/drafts/{draft_id}")):
        assert KEY not in answer.text


# What a repeated key's answer says about this request ------------------------
# The page never predicts what the account stores. When a key's draft already
# existed, the account itself says whether this request is exactly what it
# stored as revision 1 (each cleaned by its own rules), so the page can bind
# its copy without sending anything, or else leave the choice to the person.

PNG = (
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
PICTURE_ADDRESS = "/api/chat/generated-images/" + "a" * 32 + ".jpg?token=v1.abc"
MEMO = (
    '<h1>Harbor memo</h1><p class="lead" style="text-align: center">Terms agreed.</p>'
    '<figure class="document-media-block document-diagram-figure" data-diagram-source="flowchart%20TD%0A%20%20A--%3EB">'
    "<pre>flowchart TD</pre></figure>"
    f'<p><img src="{PNG}" alt="Exhibit"></p>'
)
DRAWN = MEMO.replace("<pre>flowchart TD</pre>", f'<img src="{PNG}" alt="Diagram">').replace(
    "data-diagram-source", 'data-diagram-rendered="true" data-diagram-source'
)
PAGED = f'<section class="document-page" data-page-number="1"><span class="document-page-label">Page 1</span>{MEMO}</section>'
BY_ADDRESS = MEMO.replace(PNG, PICTURE_ADDRESS)

# (form the first save stored, form sent again, the same?)
FORMS = {
    "written the same": (MEMO, MEMO, True),
    "attributes in another order": (MEMO, MEMO.replace('class="lead" style="text-align: center"', 'style="text-align:center" class="lead"'), True),
    "marks only the editor adds": (MEMO, MEMO.replace('<p class="lead"', '<p contenteditable="true" data-ai-edit-id="e1" class="lead"'), True),
    "spaces inside a tag": (MEMO, MEMO.replace('<p class="lead" style="text-align: center">', '<p class="lead"  style="text-align: center" >'), True),
    "a trailing space in the text": (MEMO, MEMO.replace("Terms agreed.", "Terms agreed. "), False),
    "pages both times": (PAGED, PAGED, True),
    "pages only now": (MEMO, PAGED, False),
    "a diagram drawn both times": (DRAWN, DRAWN, True),
    "a diagram drawn only now": (MEMO, DRAWN, False),
    "a picture by an address the account drops, both times": (BY_ADDRESS, BY_ADDRESS, True),
    "a picture as data now, by address before": (BY_ADDRESS, MEMO, False),
    "other words": (MEMO, MEMO.replace("Terms agreed.", "Terms rejected."), False),
}


def _stored_by_a_save(client: TestClient, title: str, content: str) -> tuple[str, str]:
    """What a fresh save of this stores (the oracle): its title and content."""

    revision = _create(client, title, content, key=None).json()["revision"]
    return revision["title"], revision["content"]


@pytest.mark.parametrize("form", list(FORMS))
def test_a_repeated_key_says_whether_this_request_is_what_revision_one_stored(drafts, form) -> None:
    client, _actor, _repository, _engine = drafts
    first_form, sent_form, expected = FORMS[form]
    first = _create(client, "Harbor memo", first_form).json()
    again = _create(client, "Harbor memo", sent_form)

    assert first["same_as_first_revision"] is True
    assert again.status_code == 200 and again.json()["created"] is False
    oracle = _stored_by_a_save(client, "Harbor memo", sent_form) == _stored_by_a_save(client, "Harbor memo", first_form)
    assert again.json()["same_as_first_revision"] is oracle is expected


@pytest.mark.parametrize(
    ("title", "same"),
    [("Harbor memo", True), ("  Harbor   memo ", True), ("Harbor memo, renamed", False)],
)
def test_a_repeated_key_compares_the_title_by_the_accounts_rule(drafts, title, same) -> None:
    client, _actor, _repository, _engine = drafts
    _create(client, "Harbor memo", MEMO)

    assert _create(client, title, MEMO).json()["same_as_first_revision"] is same


def test_a_repeated_key_with_another_kind_is_never_the_same(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    deck = json.dumps({"schema": "aperture-deck-v1", "title": "Harbor memo", "theme": {}, "slides": [{"id": "s1", "layout": "title", "title": "Harbor memo"}]})
    _create(client, "Harbor memo", "<p>Harbor memo body.</p>")
    again = _create(client, "Harbor memo", deck, kind="deck")

    assert again.status_code == 200 and again.json()["same_as_first_revision"] is False


def test_a_repeated_key_is_not_the_same_once_the_draft_moved_past_revision_one(drafts) -> None:
    client, _actor, _repository, _engine = drafts
    draft_id = _create(client, "Harbor memo", MEMO).json()["document"]["id"]
    client.put(f"/api/drafts/{draft_id}", json={"expected_revision": 1, "content": "<p>Saved from another tab.</p>"})
    client.put(f"/api/drafts/{draft_id}", json={"expected_revision": 2, "content": MEMO})

    again = _create(client, "Harbor memo", MEMO).json()
    assert (again["document"]["current_revision"], again["same_as_first_revision"]) == (3, False)


def test_a_repeated_key_from_another_person_or_workspace_makes_their_own_draft(drafts) -> None:
    client, actor, _repository, _engine = drafts
    mine = _create(client, "Harbor memo", MEMO).json()

    for person in (_user("user-two"), _user("tenant-b-user", tenant_id="tenant-b")):
        actor["value"] = person
        theirs = _create(client, "Harbor memo", "<p>Other work.</p>")
        assert theirs.status_code == 201
        assert (theirs.json()["created"], theirs.json()["same_as_first_revision"]) == (True, True)
        assert theirs.json()["document"]["id"] != mine["document"]["id"]
        assert "Terms agreed" not in theirs.text


def test_a_repeated_key_with_too_much_content_is_refused_as_a_save_is(drafts) -> None:
    client, _actor, _repository, engine = drafts
    _create(client, "Harbor memo", MEMO)
    huge = "<p>" + "x" * (8 * 1024 * 1024) + "</p>"

    assert _create(client, "Harbor memo", huge).status_code == 413
    assert _count(engine, DraftDocumentRow) == 1
