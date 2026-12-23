"""Adding the same file or web page again never makes a silent second copy."""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from tempfile import SpooledTemporaryFile
from threading import Barrier

import pytest
from fastapi.testclient import TestClient

from app.core.knowledge_duplicates import file_digest
from app.core.knowledge_originals import DocumentRef, KnowledgeOriginalStore
from app.main import app
from app.models.schemas import KnowledgeConfig
from app.repositories.deps import get_store
from app.repositories.seed import SeedStore
from app.routes import knowledge as knowledge_route
from tests.test_knowledge_web_crawl import Site, html_page, serve

client = TestClient(app)

TENANT_ID = "tenant-example"
BASE = "knowledge-duplicates"
OTHER_BASE = "knowledge-duplicates-other"
ADMIN = {"x-aperture-user": "user-admin"}
PAGE = "https://www.registry.test/filing"
_LEASE = b"The lease runs for five years and renews once."


@pytest.fixture(autouse=True)
def store(tmp_path: Path) -> Iterator[SeedStore]:
    get_store.cache_clear()
    seeded = get_store()
    seeded.knowledge_originals = KnowledgeOriginalStore(tmp_path / "originals")
    for base in (BASE, OTHER_BASE):
        seeded.knowledge_configs[base] = KnowledgeConfig(
            id=base, tenant_id=TENANT_ID, name="Leases", source_type="upload", enabled=True
        )
    yield seeded
    get_store.cache_clear()


def _add(*files: tuple[str, bytes], base: str = BASE) -> dict[str, object]:
    response = client.post(
        f"/api/knowledge/{base}/documents",
        headers=ADMIN,
        files=[("files", (name, BytesIO(content), "text/plain")) for name, content in files],
    )
    assert response.status_code == 200, response.text
    return response.json()


def _names(store: SeedStore, base: str = BASE) -> list[str]:
    return [document.name for document in store.knowledge_documents_for(base)]


def _passages(store: SeedStore) -> list[str]:
    return [chunk.text for chunk in store.knowledge_chunks_for(BASE)]


# ------------------------------------------------------------------ files


def test_a_file_is_compared_from_its_first_byte_and_left_ready_to_read() -> None:
    def upload(content: bytes) -> SpooledTemporaryFile[bytes]:
        file = SpooledTemporaryFile()
        file.write(content)
        return file

    with upload(_LEASE) as lease, upload(_LEASE) as copy, upload(b"X" + _LEASE[1:]) as other:
        assert file_digest(lease) == file_digest(copy)
        assert file_digest(lease) != file_digest(other)
        assert lease.read() == _LEASE


def test_the_same_file_again_is_not_added_and_the_person_is_told(store: SeedStore) -> None:
    _add(("lease.txt", _LEASE))
    before = store.knowledge_configs[BASE].settings

    result = _add(("lease.txt", _LEASE))

    assert _names(store) == ["lease.txt"]
    assert [document["name"] for document in result["documents"]] == ["lease.txt"]
    assert result["provider_status"] == "unchanged"
    assert (result["status"], result["synced_at"]) == (before["status"], before["last_sync"])
    assert result["provider_message"] == (
        "lease.txt is already in this knowledge base, so it was not added again."
    )
    assert store.knowledge_configs[BASE].settings == before


def test_the_same_file_under_another_name_says_which_file_it_is(store: SeedStore) -> None:
    _add(("lease.txt", _LEASE))

    result = _add(("lease (1).txt", _LEASE), ("rider.txt", b"The rider allows one dog."))

    assert _names(store) == ["lease.txt", "rider.txt"]
    message = str(result["provider_message"])
    assert message.startswith("Indexed 1 of 1 uploaded file (")
    assert "lease (1).txt is the same file as lease.txt" in message


def test_two_copies_in_one_upload_become_one_document(store: SeedStore) -> None:
    result = _add(("a.txt", _LEASE), ("b.txt", _LEASE))

    assert _names(store) == ["a.txt"]
    assert "b.txt is the same file as a.txt" in str(result["provider_message"])


def test_two_copies_sent_at_the_same_moment_become_one_document(
    store: SeedStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both are read before either is stored, as when a person drops two copies at once."""
    both_read = Barrier(2, timeout=20)
    read = knowledge_route._document_from_segments  # noqa: SLF001

    def read_together(*args: object, **kwargs: object):
        result = read(*args, **kwargs)
        both_read.wait()
        return result

    monkeypatch.setattr(knowledge_route, "_document_from_segments", read_together)

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(_add, [("a.txt", _LEASE), ("b.txt", _LEASE)]))

    assert len(_names(store)) == 1
    assert sorted(str(result["provider_status"]) for result in results) == ["live", "unchanged"]


def test_a_new_version_under_the_same_name_is_kept_beside_the_old_one(store: SeedStore) -> None:
    _add(("lease.txt", _LEASE))

    result = _add(("lease.txt", b"The lease runs for seven years."))

    assert _names(store) == ["lease.txt", "lease.txt"]
    assert "already had a file named lease.txt" in str(result["provider_message"])
    assert "Both are kept" in str(result["provider_message"])


def test_a_different_file_of_the_same_size_is_added(store: SeedStore) -> None:
    _add(("a.txt", b"Rent is 100 dollars."))
    result = _add(("b.txt", b"Rent is 200 dollars."))

    assert _names(store) == ["a.txt", "b.txt"]
    assert str(result["provider_message"]) == "Indexed 1 of 1 uploaded file (1 passage)."


def test_the_same_file_may_be_in_two_knowledge_bases(store: SeedStore) -> None:
    _add(("lease.txt", _LEASE))
    _add(("lease.txt", _LEASE), base=OTHER_BASE)

    assert _names(store, OTHER_BASE) == ["lease.txt"]


def test_a_file_added_before_originals_were_kept_is_still_recognised(store: SeedStore) -> None:
    [document] = _add(("lease.txt", _LEASE))["documents"]
    store.knowledge_originals.delete_document(DocumentRef(TENANT_ID, BASE, document["id"]))

    result = _add(("lease.txt", _LEASE))

    assert _names(store) == ["lease.txt"]
    assert result["provider_status"] == "unchanged"


def test_a_new_version_of_a_file_whose_original_was_not_kept_is_added(store: SeedStore) -> None:
    [document] = _add(("lease.txt", _LEASE))["documents"]
    store.knowledge_originals.delete_document(DocumentRef(TENANT_ID, BASE, document["id"]))

    result = _add(("lease.txt", b"The lease was cut to two years."))

    assert _names(store) == ["lease.txt", "lease.txt"]
    assert "Both are kept" in str(result["provider_message"])


def test_a_file_that_reads_the_same_but_is_not_the_same_file_is_added(store: SeedStore) -> None:
    _add(("lease.txt", _LEASE))

    _add(("lease.txt", _LEASE + b"\n\n"))

    assert _names(store) == ["lease.txt", "lease.txt"]


def test_a_copy_of_a_file_nothing_could_be_read_from_says_how_to_try_again(
    store: SeedStore,
) -> None:
    _add(("scan.txt", b" \n "))

    result = _add(("scan.txt", b" \n "))

    assert _names(store) == ["scan.txt"]
    assert "remove it first" in str(result["provider_message"])


def test_a_copy_is_recognised_before_anything_is_spent_reading_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _add(("lease.txt", _LEASE))

    def never(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("A copy must not be read again.")

    monkeypatch.setattr(knowledge_route, "_extract_upload_document", never)

    assert _add(("lease.txt", _LEASE))["provider_status"] == "unchanged"


def test_a_removed_file_can_be_added_again(store: SeedStore) -> None:
    [document] = _add(("lease.txt", _LEASE))["documents"]
    client.delete(f"/api/knowledge/{BASE}/documents/{document['id']}", headers=ADMIN)

    _add(("lease.txt", _LEASE))

    assert _names(store) == ["lease.txt"]


def test_the_audit_record_counts_the_copies_left_out(store: SeedStore) -> None:
    _add(("lease.txt", _LEASE))
    _add(("lease.txt", _LEASE))

    latest = [
        entry for entry in store.audit_events if entry.action == "knowledge.documents_uploaded"
    ][-2:]
    assert sorted(
        (entry.metadata["document_count"], entry.metadata["already_present"]) for entry in latest
    ) == [(0, 1), (1, 0)]


# --------------------------------------------------------------- web pages


@pytest.fixture
def site(monkeypatch: pytest.MonkeyPatch) -> Site:
    served = Site({"/filing": html_page("Filing rules", "Filings are due on Monday.", ("/fees", "Fees"))})
    served.routes["/fees"] = html_page("Fees", "The filing fee is $402.")
    serve(monkeypatch, served)
    return served


def _add_page(url: str = PAGE, *, expect: int = 200, **fields: object) -> dict[str, object]:
    response = client.post(
        f"/api/knowledge/{BASE}/web-sources", headers=ADMIN, json={"name": "", "url": url, **fields}
    )
    assert response.status_code == expect, response.text
    return response.json()


def _recipes(store: SeedStore) -> list[dict[str, object]]:
    return store.knowledge_configs[BASE].settings["linked_sources"]


def test_the_same_page_again_is_read_again_in_place(store: SeedStore, site: Site) -> None:
    [first] = _add_page()["documents"]
    site.routes["/filing"] = html_page("Filing rules", "Filings are due on Tuesday.")

    result = _add_page()

    [document] = result["documents"]
    assert document["id"] == first["id"]
    assert [recipe["document_id"] for recipe in _recipes(store)] == [first["id"]]
    assert "Tuesday" in " ".join(_passages(store))
    assert "Monday" not in " ".join(_passages(store))
    assert str(result["provider_message"]).startswith(
        f"{PAGE} was already in this knowledge base, so it was read again instead of added twice."
    )


@pytest.mark.parametrize(
    "typed",
    [
        "https://WWW.Registry.test/filing",
        "https://www.registry.test/filing/",
        "https://www.registry.test/filing#deadlines",
        "http://www.registry.test/filing",
    ],
)
def test_the_same_page_typed_another_way_is_the_same_page(
    store: SeedStore, site: Site, typed: str
) -> None:
    site.routes["/filing/"] = site.routes["/filing"]
    _add_page()
    _add_page(typed)

    assert len(_names(store)) == 1


@pytest.mark.parametrize(
    "other", ["https://www.registry.test/fees", "https://www.registry.test/filing?year=2026"]
)
def test_another_page_is_added(store: SeedStore, site: Site, other: str) -> None:
    _add_page()
    result = _add_page(other)

    assert len(_names(store)) == 2
    assert "already" not in str(result["provider_message"])


def test_adding_a_page_again_can_widen_it_to_its_site(store: SeedStore, site: Site) -> None:
    _add_page()
    _add_page(crawl_depth=1)

    assert len(_names(store)) == 1
    assert "The filing fee is $402." in " ".join(_passages(store))
    assert [recipe["crawl_depth"] for recipe in _recipes(store)] == [1]


def test_a_page_that_cannot_be_read_again_keeps_what_it_had(store: SeedStore, site: Site) -> None:
    _add_page()
    site.routes["/filing"] = (500, "boom")

    _add_page(expect=502)

    assert "Monday" in " ".join(_passages(store))
    assert len(_recipes(store)) == 1


def test_a_page_read_again_keeps_its_name_unless_a_new_one_is_typed(
    store: SeedStore, site: Site
) -> None:
    _add_page(name="Clerk's rules")
    _add_page()
    assert _names(store) == ["Clerk's rules"]

    _add_page(name="Court rules")
    assert _names(store) == ["Court rules"]


def test_a_page_read_again_stays_behind_its_wall(store: SeedStore, site: Site) -> None:
    [document] = _add_page()["documents"]
    response = client.put(
        f"/api/knowledge/{BASE}/documents/{document['id']}/access",
        headers=ADMIN,
        json={"mode": "restricted", "group_ids": ["group-litigation"]},
    )
    assert response.status_code == 200, response.text

    _add_page()

    assert {tuple(chunk.wall_group_ids or ()) for chunk in store.knowledge_chunks_for(BASE)} == {
        ("group-litigation",)
    }


def test_the_same_pasted_text_again_is_not_added(store: SeedStore) -> None:
    _add_page(text="Pasted notes on filing.", name="My filing notes")

    result = _add_page(text="Pasted notes on filing.")

    assert _names(store) == ["My filing notes"]
    assert len(_recipes(store)) == 1
    assert result["provider_status"] == "unchanged"
    assert "not added again" in str(result["provider_message"])


def test_other_pasted_text_for_the_same_address_is_kept_beside_it(store: SeedStore) -> None:
    _add_page(text="Part one of the page.")

    result = _add_page(text="Part two of the page.")

    assert sorted(_passages(store)) == ["Part one of the page.", "Part two of the page."]
    assert "Both are kept" in str(result["provider_message"])


def test_reading_a_page_never_replaces_text_pasted_for_it(store: SeedStore, site: Site) -> None:
    _add_page(text="Notes the person pasted.")

    result = _add_page()

    assert len(_names(store)) == 2
    assert "Notes the person pasted." in _passages(store)
    assert "Both are kept" in str(result["provider_message"])
