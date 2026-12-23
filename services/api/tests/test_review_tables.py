"""What a person can rely on when they keep a review table over time."""

from __future__ import annotations

from io import BytesIO

import pytest
from openpyxl import load_workbook

from app.core.model_gateway import ModelGatewayAuthError, ModelGatewayError
from app.core.review_access import readable_review_documents
from app.core.review_runner import ReviewRunner, failure_reason
from app.core.review_store import ReviewStore
from app.models.review import (
    MAX_REVIEW_ANSWER_CHARS,
    MAX_REVIEW_CELLS,
    MAX_REVIEW_COLUMNS,
    ReviewColumn,
    ReviewMatrixCreateRequest,
    plain_answer,
)
from app.models.schemas import ContentFilter, KnowledgeChunk, KnowledgeDocumentWall, TenantPrivacyPolicy
from test_review import (
    SAFETY_WAIT_SECONDS,
    ControlledGateway,
    _matrix_payload,
    headers,
    review_api,  # noqa: F401 - shared fixture
)

DOCS = ["doc-box-complaint-outline", "doc-box-discovery-plan", "doc-box-client-update"]


def _payload(*, documents: int = 2, columns: int = 2) -> dict:
    payload = _matrix_payload()
    payload["document_ids"] = DOCS[:documents]
    payload["columns"] = payload["columns"][:columns]
    return payload


def _create(api, payload: dict, user: str = "user-jane") -> str:
    created = api.post("/api/review/matrices", json=payload, headers=headers(user))
    assert created.status_code == 201, created.text
    return created.json()["id"]


def _run(api, runner, matrix_id: str, scope: str | None = None, user: str = "user-jane") -> dict:
    body = {"scope": scope} if scope else None
    accepted = api.post(f"/api/review/matrices/{matrix_id}/run", json=body, headers=headers(user))
    assert accepted.status_code == 202, accepted.text
    assert runner.wait_for_idle(timeout=SAFETY_WAIT_SECONDS)
    return accepted.json()


def _detail(api, matrix_id: str, user: str = "user-jane") -> dict:
    response = api.get(f"/api/review/matrices/{matrix_id}", headers=headers(user))
    assert response.status_code == 200, response.text
    return response.json()


def _document(seed_store, document_id: str):
    return next(
        document
        for document in seed_store.knowledge_documents_for("knowledge-box-matters")
        if document.id == document_id
    )


def _put_behind_wall(seed_store, document_id: str, groups: list[str]) -> None:
    document = _document(seed_store, document_id)
    seed_store.vector_store.upsert_sources(
        [document.model_copy(update={"wall": KnowledgeDocumentWall(source="manual", group_ids=groups)})],
        [],
    )


@pytest.mark.parametrize(
    "answer",
    ["Not determinable.", "**Not determinable** — the excerpts do not mention a deadline.", "not determinable"],
)
def test_an_answer_the_document_does_not_hold_is_an_answer_not_an_error(review_api, answer: str) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = answer
    matrix_id = _create(api, _payload(documents=1, columns=1))

    _run(api, runner, matrix_id)

    cell = _detail(api, matrix_id)["cells"][0]
    assert cell["status"] == "complete"
    assert cell["answer"] == answer
    assert cell["citations"] == []
    assert cell["error"] is None


def test_an_uncited_claim_after_not_determinable_words_is_still_refused(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "The deadline is May 1, though the reason is not determinable."
    matrix_id = _create(api, _payload(documents=1, columns=1))

    _run(api, runner, matrix_id)

    assert _detail(api, matrix_id)["cells"][0]["status"] == "failed"


def test_a_walled_document_hides_only_its_own_row_from_the_table_and_the_export(review_api) -> None:  # noqa: F811
    api, seed_store, _reviews, runner, gateway = review_api
    gateway.release.set()
    matrix_id = _create(api, _payload())
    _run(api, runner, matrix_id)
    walled_name = _document(seed_store, DOCS[0]).name

    _put_behind_wall(seed_store, DOCS[0], ["group-corporate"])

    detail = _detail(api, matrix_id)
    assert {cell["document_id"] for cell in detail["cells"]} == {DOCS[1]}
    assert [(row["id"], row["available"]) for row in detail["documents"]] == [(DOCS[0], False), (DOCS[1], True)]
    assert walled_name not in str(detail)
    exported = api.get(f"/api/review/matrices/{matrix_id}/export.csv", headers=headers()).text
    assert walled_name not in exported
    assert _document(seed_store, DOCS[1]).name in exported


def test_a_walled_document_cannot_be_added_to_a_table(review_api) -> None:  # noqa: F811
    api, seed_store, *_rest = review_api
    _put_behind_wall(seed_store, DOCS[0], ["group-corporate"])

    response = api.post("/api/review/matrices", json=_payload(documents=1), headers=headers())

    # A walled document answers like a missing one: its existence is not revealed.
    assert response.status_code == 404


def test_deleting_one_document_keeps_the_rest_of_the_table(review_api) -> None:  # noqa: F811
    api, seed_store, _reviews, runner, gateway = review_api
    gateway.release.set()
    matrix_id = _create(api, _payload())
    _run(api, runner, matrix_id)

    seed_store.vector_store.delete_document("knowledge-box-matters", DOCS[0])

    detail = _detail(api, matrix_id)
    assert {cell["document_id"] for cell in detail["cells"]} == {DOCS[1]}
    renamed = api.patch(f"/api/review/matrices/{matrix_id}", json={"name": "Renamed"}, headers=headers())
    assert renamed.status_code == 200
    accepted = _run(api, runner, matrix_id, "all")
    assert accepted["cell_count"] == 2


def test_a_tenant_admin_may_review_a_document_they_can_already_read(review_api) -> None:  # noqa: F811
    api, seed_store, _reviews, runner, gateway = review_api
    gateway.release.set()
    document = _document(seed_store, DOCS[0])
    seed_store.vector_store.upsert_sources(
        [document.model_copy(update={"acl_group_ids": ["group-corporate"]})], []
    )
    matrix_id = _create(api, _payload(documents=1, columns=1), user="user-admin")

    _run(api, runner, matrix_id, user="user-admin")

    assert _detail(api, matrix_id, "user-admin")["cells"][0]["status"] == "complete"


def test_adding_a_question_keeps_the_answers_already_given(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    payload = _payload(columns=1)
    matrix_id = _create(api, payload)
    _run(api, runner, matrix_id)
    asked = gateway.calls

    changed = api.patch(
        f"/api/review/matrices/{matrix_id}", json={"columns": _payload()["columns"]}, headers=headers()
    )

    assert changed.status_code == 200
    detail = _detail(api, matrix_id)
    assert {cell["column_id"] for cell in detail["cells"]} == {"deadline"}
    assert detail["progress"] == {"total": 4, "answered": 2, "not_found": 0, "failed": 0, "waiting": 2}

    accepted = _run(api, runner, matrix_id, "missing")
    assert accepted["cell_count"] == 2
    assert gateway.calls == asked + 2
    assert _detail(api, matrix_id)["progress"]["answered"] == 4


def test_changing_a_question_clears_only_that_column_and_a_new_label_clears_nothing(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    payload = _payload()
    matrix_id = _create(api, payload)
    _run(api, runner, matrix_id)
    first, second = payload["columns"]

    api.patch(
        f"/api/review/matrices/{matrix_id}",
        json={"columns": [{**first, "label": "When is it due?"}, {**second, "question": "reviewneedle new question"}]},
        headers=headers(),
    )

    assert {cell["column_id"] for cell in _detail(api, matrix_id)["cells"]} == {"deadline"}


def test_running_what_is_missing_asks_again_only_where_an_answer_failed(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    matrix_id = _create(api, _payload(documents=1, columns=3))
    _run(api, runner, matrix_id)
    assert _detail(api, matrix_id)["progress"]["failed"] == 1

    accepted = _run(api, runner, matrix_id, "missing")

    assert accepted["cell_count"] == 1
    failed = next(cell for cell in _detail(api, matrix_id)["cells"] if cell["status"] == "failed")
    assert failed["attempt"] == 2


def test_running_what_is_missing_when_nothing_is_says_so(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    matrix_id = _create(api, _payload(documents=1, columns=1))
    _run(api, runner, matrix_id)

    response = api.post(
        f"/api/review/matrices/{matrix_id}/run", json={"scope": "missing"}, headers=headers()
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "Every question already has an answer."


def test_stopping_a_run_keeps_what_was_answered_and_frees_the_table(review_api) -> None:  # noqa: F811
    api, _store, review_store, runner, gateway = review_api
    matrix_id = _create(api, _payload(documents=3, columns=2))
    accepted = api.post(f"/api/review/matrices/{matrix_id}/run", headers=headers())
    assert accepted.status_code == 202
    assert gateway.three_active.wait(timeout=SAFETY_WAIT_SECONDS)

    stopped = api.post(f"/api/review/matrices/{matrix_id}/stop", headers=headers())

    assert stopped.status_code == 200
    assert stopped.json()["status"] == "interrupted"
    gateway.release.set()
    assert runner.wait_for_idle(timeout=SAFETY_WAIT_SECONDS)
    # Three questions were in flight; the three still queued were never asked.
    assert gateway.calls == 3
    cells = review_store.cells_for_matrix(matrix_id)
    assert {cell.status for cell in cells} == {"interrupted"}
    assert {cell.error for cell in cells} == {"You stopped the run before this was answered."}
    assert _run(api, runner, matrix_id, "missing")["cell_count"] == 6
    assert _detail(api, matrix_id)["progress"]["answered"] == 6


def test_stopping_a_table_that_is_not_running_changes_nothing(review_api) -> None:  # noqa: F811
    api, *_rest = review_api
    matrix_id = _create(api, _payload(documents=1, columns=1))

    stopped = api.post(f"/api/review/matrices/{matrix_id}/stop", headers=headers())

    assert stopped.status_code == 200
    assert stopped.json()["status"] == "draft"


def test_only_the_owner_may_stop_a_run(review_api) -> None:  # noqa: F811
    api, *_rest = review_api
    matrix_id = _create(api, _payload(documents=1, columns=1))

    assert api.post(f"/api/review/matrices/{matrix_id}/stop", headers=headers("user-casey")).status_code == 404


def test_personal_data_stays_from_the_model_and_from_the_saved_answer(review_api) -> None:  # noqa: F811
    api, seed_store, review_store, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "The claimant's number is 536-22-8145 [K1]."
    seed_store.vector_store.upsert_sources(
        [],
        [
            KnowledgeChunk(
                id="review-ssn",
                knowledge_config_id="knowledge-box-matters",
                document_id=DOCS[0],
                tenant_id="tenant-example",
                source_name="complaint.pdf",
                source_uri="box://complaint",
                source_type="box",
                text="reviewneedle response deadline. Social Security number 536-22-8145.",
                acl_group_ids=["group-litigation"],
                updated_at="2026-07-20T12:00:00Z",
            )
        ],
    )
    seed_store.data_protection_repository.save_privacy_policy(
        TenantPrivacyPolicy(tenant_id="tenant-example", enabled=True, conceal_from_model=True),
    )
    matrix_id = _create(api, _payload(documents=1, columns=1))

    _run(api, runner, matrix_id)

    assert "536-22-8145" not in str(gateway.messages)
    assert "536-22-8145" not in str(review_store.cells_for_matrix(matrix_id)[0].answer)


def test_answers_saved_before_protection_was_turned_on_are_masked_when_read(review_api) -> None:  # noqa: F811
    api, seed_store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "The claimant's number is 536-22-8145 [K1]."
    matrix_id = _create(api, _payload(documents=1, columns=1))
    _run(api, runner, matrix_id)
    assert "536-22-8145" in _detail(api, matrix_id)["cells"][0]["answer"]

    seed_store.data_protection_repository.save_privacy_policy(
        TenantPrivacyPolicy(tenant_id="tenant-example", enabled=True)
    )

    assert "536-22-8145" not in str(_detail(api, matrix_id))
    exported = api.get(f"/api/review/matrices/{matrix_id}/export.csv", headers=headers()).text
    assert "536-22-8145" not in exported


def test_a_short_document_is_read_whole_and_a_long_one_says_it_was_not(review_api) -> None:  # noqa: F811
    api, seed_store, _reviews, runner, gateway = review_api
    gateway.release.set()

    def passages(document_id: str, count: int) -> list[KnowledgeChunk]:
        return [
            KnowledgeChunk(
                id=f"{document_id}-part-{index}",
                knowledge_config_id="knowledge-box-matters",
                document_id=document_id,
                tenant_id="tenant-example",
                source_name=f"{document_id}.pdf",
                source_uri=f"box://{document_id}",
                source_type="box",
                text=f"Clause number {index}. " + "Terms and conditions apply. " * 40,
                ordinal=index + 10,
                acl_group_ids=["group-litigation"],
                updated_at="2026-07-20T12:00:00Z",
            )
            for index in range(count)
        ]

    seed_store.vector_store.upsert_sources([], passages(DOCS[0], 8) + passages(DOCS[1], 120))
    matrix_id = _create(api, _payload(documents=2, columns=1))

    _run(api, runner, matrix_id)

    coverage = {cell["document_id"]: cell["coverage"] for cell in _detail(api, matrix_id)["cells"]}
    assert coverage == {DOCS[0]: "whole", DOCS[1]: "passages"}
    whole = next(str(messages) for messages in gateway.messages if "Clause number 7." in str(messages) and "whole document" in str(messages))
    # The passages arrive in reading order.
    assert whole.index("Clause number 0.") < whole.index("Clause number 5.") < whole.index("Clause number 7.")


def test_a_table_remembers_which_model_gave_each_answer(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    matrix_id = _create(api, _payload(documents=1, columns=1))
    _run(api, runner, matrix_id)

    assert _detail(api, matrix_id)["cells"][0]["model_id"] == "gpt-4o-mini"


def test_the_list_shows_how_far_each_table_has_come(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    matrix_id = _create(api, _payload(documents=1, columns=3))
    _run(api, runner, matrix_id)

    listed = api.get("/api/review/matrices", headers=headers()).json()

    assert listed[0]["id"] == matrix_id
    assert listed[0]["progress"] == {"total": 3, "answered": 2, "not_found": 0, "failed": 1, "waiting": 0}


def test_a_dropped_connection_is_tried_once_more_before_the_cell_fails(review_api) -> None:  # noqa: F811
    from app.core.model_gateway import ModelGatewayError

    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    answer = gateway.complete
    dropped: list[int] = []

    def drop_first(**kwargs):
        if not dropped:
            dropped.append(1)
            raise ModelGatewayError("connection dropped")
        return answer(**kwargs)

    gateway.complete = drop_first
    matrix_id = _create(api, _payload(documents=1, columns=1))

    _run(api, runner, matrix_id)

    assert _detail(api, matrix_id)["cells"][0]["status"] == "complete"


def test_an_exported_workbook_reads_like_a_table_and_never_runs_a_formula(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "-$5,000 credit [K1]"
    payload = _payload(documents=1, columns=1)
    payload["columns"][0]["label"] = "=WEBSERVICE(bad)"
    matrix_id = _create(api, payload)
    _run(api, runner, matrix_id)

    response = api.get(f"/api/review/matrices/{matrix_id}/export.xlsx", headers=headers())

    sheet = load_workbook(BytesIO(response.content))["Review"]
    assert (sheet["B1"].value, sheet["B1"].data_type) == ("=WEBSERVICE(bad)", "s")
    # A negative amount keeps its own first character: no stray apostrophe.
    assert (sheet["B2"].value, sheet["B2"].data_type) == ("-$5,000 credit [K1]", "s")
    assert sheet.freeze_panes == "B2"
    assert sheet["B2"].alignment.wrap_text


def test_two_edits_at_once_do_not_lose_cells_for_a_store_opened_directly() -> None:
    """The keep-or-clear rule lives in the store, so every caller gets it."""
    from test_review import _direct_matrix
    from app.models.review import ReviewColumn

    store = ReviewStore(":memory:")
    matrix = _direct_matrix()
    store.create_matrix(matrix)
    _running, (cell,) = store.begin_run(matrix.id)
    store.mark_cell_running(matrix.id, cell.id, expected_attempt=1, run_token=cell.run_token)
    store.complete_cell(
        matrix.id, cell.id, answer="Not determinable.", citations=[], expected_attempt=1, run_token=cell.run_token
    )
    store.finish_matrix_if_terminal(matrix.id)
    current = store.get_matrix(matrix.id)

    store.update_matrix(
        current.model_copy(
            update={"columns": [*current.columns, ReviewColumn(id="extra", label="Extra", question="Extra?")]}
        )
    )

    assert [kept.column_id for kept in store.cells_for_matrix(matrix.id)] == ["deadline"]
    assert store.get_matrix(matrix.id).status == "draft"
    store.close()


__all__ = ["ControlledGateway", "ReviewRunner"]


@pytest.mark.parametrize(
    ("answer", "shown"),
    [
        ("Not determinable.", "Not in this document."),
        ("**Not determinable** — no deadline is given.", "Not in this document — no deadline is given."),
        ("March 1, 2027 [K1]", "March 1, 2027 [K1]"),
    ],
)
def test_a_missing_answer_is_exported_in_the_words_the_screen_uses(answer: str, shown: str) -> None:
    assert plain_answer(answer) == shown


@pytest.mark.parametrize(
    ("failure", "reason"),
    [
        (
            ModelGatewayAuthError("Acme AI", 401),
            "Acme AI did not accept the key this workspace uses. "
            "The platform owner can check it in the Platform console, under Providers.",
        ),
        (ModelGatewayError("HTTP 429", status_code=429), "Acme AI is busy right now. Try again in a few minutes."),
        (ModelGatewayError("HTTP 503", status_code=503), "Acme AI could not be reached. Try again in a few minutes."),
        (ModelGatewayError("connection reset"), "Acme AI could not be reached. Try again in a few minutes."),
        (ModelGatewayError("context too long", status_code=400), "Acme AI could not answer this: context too long"),
    ],
)
def test_a_failed_answer_says_what_happened_and_what_to_do(failure: ModelGatewayError, reason: str) -> None:
    assert failure_reason("Acme AI", failure) == reason


def test_a_table_may_be_filled_to_its_limit_and_not_past_it() -> None:
    def table(documents: int, columns: int) -> ReviewMatrixCreateRequest:
        return ReviewMatrixCreateRequest(
            name="Leases",
            knowledge_config_ids=["base"],
            document_ids=[f"document-{number}" for number in range(documents)],
            columns=[ReviewColumn(id=f"c{number}", label="Ends", question="When?") for number in range(columns)],
            model_id="model",
        )

    columns = MAX_REVIEW_COLUMNS
    full = MAX_REVIEW_CELLS // columns
    assert full * columns == MAX_REVIEW_CELLS
    assert len(table(full, columns).document_ids) == full
    with pytest.raises(ValueError, match=f"limited to {MAX_REVIEW_CELLS} cells"):
        table(full + 1, columns)


def test_an_answer_the_document_does_not_hold_is_counted_apart(review_api) -> None:  # noqa: F811
    api, _seed_store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "Not determinable."
    matrix_id = _create(api, _payload(documents=1, columns=1))
    _run(api, runner, matrix_id)

    progress = _detail(api, matrix_id)["progress"]

    assert (progress["answered"], progress["not_found"], progress["waiting"]) == (0, 1, 0)


def test_only_open_bases_of_the_tables_own_organization_are_read(review_api) -> None:  # noqa: F811
    _api, store, *_rest = review_api
    base = store.knowledge_configs["knowledge-box-matters"]

    def readable(tenant_id: str = base.tenant_id) -> list[str]:
        found = readable_review_documents(
            store.users["user-jane"], store, tenant_id=tenant_id, config_ids=[base.id, "gone"], document_ids=DOCS[:1]
        )
        return list(found)

    assert readable() == DOCS[:1]
    assert readable("tenant-other") == []
    store.knowledge_configs[base.id] = base.model_copy(update={"enabled": False})
    assert readable() == []


def _filter(store, *rules: dict) -> None:
    store.content_filters["filter-review"] = ContentFilter(id="filter-review", name="House rules", rules=list(rules))
    store.models["gpt-4o-mini"].content_filter_ids = ["filter-review"]


@pytest.mark.parametrize(
    ("scope", "expected"),
    [
        ("input", "Review input was blocked by content filter 'House rules': Project name detected."),
        ("output", "Review output was blocked by content filter 'House rules': Project name detected."),
    ],
)
def test_a_blocked_word_fails_the_answer_and_names_the_rule(review_api, scope: str, expected: str) -> None:  # noqa: F811
    api, store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "Falcon ends in May [K1]."
    word = "reviewneedle" if scope == "input" else "Falcon"
    _filter(store, {"id": "r1", "label": "Project name", "kind": "keyword", "pattern": word, "action": "block", "applies_to": scope})
    matrix_id = _create(api, _payload(documents=1, columns=1))

    _run(api, runner, matrix_id)

    cell = _detail(api, matrix_id)["cells"][0]
    assert (cell["status"], cell["error"]) == ("failed", expected)
    assert bool(gateway.messages) is (scope == "output")


def test_an_answer_may_reach_the_limit_and_not_pass_it(review_api) -> None:  # noqa: F811
    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    gateway.answer = "[K1]" + "x" * (MAX_REVIEW_ANSWER_CHARS - 4)
    matrix_id = _create(api, _payload(documents=1, columns=1))
    _run(api, runner, matrix_id)
    assert _detail(api, matrix_id)["cells"][0]["status"] == "complete"

    gateway.answer += "x"
    _run(api, runner, matrix_id)
    assert "exceeded" in _detail(api, matrix_id)["cells"][0]["error"]


def test_the_model_reads_the_text_as_it_is_while_protection_is_off(review_api) -> None:  # noqa: F811
    api, store, _reviews, runner, gateway = review_api
    gateway.release.set()
    store.data_protection_repository.save_privacy_policy(
        TenantPrivacyPolicy(tenant_id="tenant-example", enabled=False, conceal_from_model=True),
    )
    payload = _payload(documents=1, columns=1)
    payload["columns"][0]["question"] = "Is 536-22-8145 named? reviewneedle"
    matrix_id = _create(api, payload)

    _run(api, runner, matrix_id)

    assert "536-22-8145" in str(gateway.messages)


def test_a_model_kept_for_another_organization_cannot_answer(review_api) -> None:  # noqa: F811
    api, store, *_rest = review_api
    matrix_id = _create(api, _payload(documents=1, columns=1))
    store.models["gpt-4o-mini"].tenant_id = "tenant-other"

    refused = api.post(f"/api/review/matrices/{matrix_id}/run", headers=headers())

    assert refused.status_code == 403, refused.text
    assert _detail(api, matrix_id)["cells"] == []


def test_a_run_keeps_the_filters_it_was_started_with(review_api) -> None:  # noqa: F811
    api, store, _reviews, runner, gateway = review_api
    gateway.release.clear()
    gateway.answer = "Falcon ends in May [K1]."
    _filter(store, {"id": "r1", "label": "Project name", "pattern": "Falcon", "action": "redact", "applies_to": "output"})
    matrix_id = _create(api, _payload(documents=1, columns=1))
    assert api.post(f"/api/review/matrices/{matrix_id}/run", headers=headers()).status_code == 202
    assert gateway.started.wait(timeout=SAFETY_WAIT_SECONDS)

    store.content_filters["filter-review"].rules.clear()
    gateway.release.set()

    assert runner.wait_for_idle(timeout=SAFETY_WAIT_SECONDS)
    assert "Falcon" not in _detail(api, matrix_id)["cells"][0]["answer"]


def test_a_content_filter_refusal_is_not_retried_in_a_review_run(review_api) -> None:  # noqa: F811
    from app.core.model_gateway import ModelContentFiltered

    api, _store, _reviews, runner, gateway = review_api
    gateway.release.set()
    calls: list[int] = []

    def refuse(**_kwargs):
        calls.append(1)
        raise ModelContentFiltered("The content filter 'House rules' stopped this request.")

    gateway.complete = refuse
    matrix_id = _create(api, _payload(documents=1, columns=1))

    _run(api, runner, matrix_id)

    assert len(calls) == 1
    assert _detail(api, matrix_id)["cells"][0]["status"] == "failed"
