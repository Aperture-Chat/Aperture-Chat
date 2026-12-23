"""Knowledge search finds the passage that answers an ordinary question.

``test_most_questions_find_their_answer_first`` is the measure: labelled
questions over synthetic files. Before whole-word, rarity-weighted matching the
same 33 questions put the right passage first 22 times and among the first four
23 times; "what", "when", and "say" in a deposition outscored the answer.
"""

from __future__ import annotations

import pytest

from app.core import vector_store as vector_module
from app.core.document_metadata import PROPERTIES_LOCATOR
from app.core.vector_store import NO_MATCH_SCORE, LocalVectorStore, rank_passages
from app.models.schemas import KnowledgeChunk
from tests.knowledge_search_corpus import (
    ANSWERABLE,
    CONFIG_ID,
    UNANSWERABLE,
    actor,
    corpus,
    document_and_passages,
)


@pytest.fixture(scope="module")
def library() -> LocalVectorStore:
    store = LocalVectorStore(":memory:")
    store.upsert_sources(*corpus())
    return store


def _store(*files: tuple[str, str], **options: object) -> LocalVectorStore:
    store = LocalVectorStore(":memory:", **options)  # type: ignore[arg-type]
    for name, text in files:
        document, passages = document_and_passages(name, text)
        store.upsert_sources([document], passages)
    return store


def _search(store: LocalVectorStore, question: str, *, limit: int = 4, **reader: object) -> list[KnowledgeChunk]:
    return store.search(actor(**reader), [CONFIG_ID], question, limit=limit)  # type: ignore[arg-type]


def _finds(store: LocalVectorStore, question: str, **reader: object) -> list[str]:
    """The files that answer, leaving out the filler a search is topped up with."""
    hits = _search(store, question, **reader)
    return [hit.source_name for hit in hits if hit.score > NO_MATCH_SCORE]


def _names(hits: list[KnowledgeChunk]) -> list[str]:
    return [hit.source_name for hit in hits]


def _hit_rates(store: LocalVectorStore) -> tuple[int, int, list[str]]:
    first = among_four = 0
    missed: list[str] = []
    for labelled in ANSWERABLE:
        found = [labelled.answer in hit.text for hit in _search(store, labelled.question)]
        first += found[:1] == [True]
        among_four += any(found)
        if not any(found):
            missed.append(labelled.question)
    return first, among_four, missed


def test_most_questions_find_their_answer_first(library: LocalVectorStore) -> None:
    first, among_four, missed = _hit_rates(library)

    assert len(ANSWERABLE) >= 25
    assert among_four >= 32, missed
    assert first >= 29


def test_every_labelled_answer_is_in_one_passage_only() -> None:
    _documents, passages = corpus()
    for labelled in ANSWERABLE:
        holding = [passage for passage in passages if labelled.answer in passage.text]
        assert 1 <= len(holding) <= 2, labelled  # Two only where passages overlap.


@pytest.mark.parametrize("question", UNANSWERABLE)
def test_a_question_nothing_answers_is_marked_as_no_match(library: LocalVectorStore, question: str) -> None:
    hits = _search(library, question)

    assert hits, "chat still gets something to read"
    assert {hit.score for hit in hits} == {NO_MATCH_SCORE}


@pytest.mark.parametrize("labelled", ANSWERABLE, ids=lambda labelled: labelled.question)
def test_an_answered_question_is_a_match(library: LocalVectorStore, labelled) -> None:
    assert _search(library, labelled.question)[0].score > NO_MATCH_SCORE


@pytest.mark.parametrize(
    ("written", "asked"),
    [
        ("Ms. Peña signed for the delivery.", "What did Pena sign?"),
        ("Ms. Pena signed for the delivery.", "What did Peña sign?"),
        ("Møller & Søn delivered the crates.", "moller crates"),
        ("Łukasz kept the keys.", "Who gave Lukasz the keys?"),
        ("Договор подписан Ивановым.", "договор"),
    ],
)
def test_accents_never_hide_a_name(written: str, asked: str) -> None:
    store = _store(
        ("Other.txt", "What anyone did or did not see that day was never written down by the clerk."),
        ("Answer.txt", written),
    )

    hits = _search(store, asked)

    assert _names(hits)[0] == "Answer.txt"
    assert hits[0].score > NO_MATCH_SCORE


@pytest.mark.parametrize(
    ("asked", "answer"),
    [
        ("What does clause 9.1 say?", "9.1 Early Termination"),
        ("clause 1.1", "1.1 Premises"),
        ("$18,400", "$18,400.00"),
        ("Where does 18400 appear?", "$18,400.00"),
        ("What happened on August 14, 2026?", "14 August 2026"),
        ("4177-00", "Juniper Orchards"),
        ("2:26-cv-00318", "2:26-cv-00318"),
    ],
)
def test_numbers_dates_and_clauses_are_found_as_written(
    library: LocalVectorStore, asked: str, answer: str
) -> None:
    assert answer in _search(library, asked, limit=1)[0].text


def test_a_word_inside_another_word_is_not_a_match() -> None:
    store = _store(("Parents.txt", "The current parents were apparently different."))

    assert _search(store, "rent")[0].score == NO_MATCH_SCORE


@pytest.mark.parametrize(
    ("asked", "written"),
    [
        ("alarms", "The alarm was off."),
        ("alarm", "The alarms were off."),
        ("When did the company terminate him?", "His termination took effect in May."),
        ("notices of renewal", "Tenant may renew by notice."),
        ("Who paid the policies?", "She will pay the policy."),
    ],
)
def test_plurals_and_word_forms_match(asked: str, written: str) -> None:
    store = _store(("A.txt", "Unrelated words about gardening."), ("B.txt", written))

    assert _names(_search(store, asked, limit=1)) == ["B.txt"]


@pytest.mark.parametrize("typed", ["fork", "forkli", "NW-204"])
def test_a_half_typed_word_already_finds_its_passage(typed: str) -> None:
    """The search box asks again on every pause in typing."""
    store = _store(
        ("Report.txt", "The forklifts were parked. Quote NW-20417 when paying."),
        ("Memo.txt", "The staff picnic is on Friday."),
    )

    assert _finds(store, typed) == ["Report.txt"]


def test_a_finished_question_does_not_guess_at_longer_words() -> None:
    store = _store(("Recipe.txt", "Breadcrumbs lead back to the start page."), ("Memo.txt", "The picnic is on Friday."))

    assert _search(store, "Who baked the bread?")[0].score == NO_MATCH_SCORE


def test_a_word_that_is_there_does_not_stand_for_longer_ones() -> None:
    store = _store(
        ("Port.txt", "The ship left port early."),
        ("Portfolio.txt", "The portfolio lost value."),
    )

    assert _finds(store, "port") == ["Port.txt"]


def test_quoted_text_beats_the_same_words_apart() -> None:
    scattered = "Best efforts of every kind. Efforts were best. Reasonable people made commercially good efforts. "
    store = _store(
        ("Scattered.txt", scattered * 3),
        ("Exact.txt", "The seller shall use commercially reasonable\nefforts to close, and " + "so forth " * 60),
    )

    hits = _search(store, 'Where is "commercially reasonable efforts" used?')

    assert _names(hits)[0] == "Exact.txt"


@pytest.mark.parametrize(
    ("found", "other", "question"),
    [
        (
            ("Warranty.txt", "The equipment is sold as is, with no warranty."),
            ("Other.txt", "It is as it was when they left."),
            '"as is"',
        ),
        (
            ("Halvorsen engagement letter.txt", "The fee is payable each quarter."),
            ("Other.txt", "The fee is payable each month."),
            "What is the fee for Halvorsen?",
        ),
    ],
    ids=["quoted small words", "file name"],
)
def test_quoted_small_words_and_file_names_are_found(
    found: tuple[str, str], other: tuple[str, str], question: str
) -> None:
    assert _names(_search(_store(other, found), question))[0] == found[0]


def test_a_long_passage_does_not_win_by_repeating_a_common_word() -> None:
    lease = "The lease says what the lease says about the lease. " * 20
    store = _store(
        ("Long.txt", lease),
        ("Short.txt", "The lease allows a greenhouse on the roof."),
        *((f"Filler {number}.txt", f"Lease page {number}.") for number in range(6)),
    )

    assert _names(_search(store, "Does the lease allow a greenhouse?"))[0] == "Short.txt"


# --------------------------------------------------------------- what is hidden


@pytest.mark.parametrize(
    "hidden",
    [
        {"wall_group_ids": ["group-inside"]},
        {"acl_group_ids": ["group-inside"]},
        {"wall_group_ids": []},
    ],
)
def test_scores_say_nothing_about_passages_the_reader_cannot_see(hidden: dict[str, list[str]]) -> None:
    files = [("Lease.txt", "The zoning permit is in the lease file."), ("Memo.txt", "The memo covers the lease.")]
    alone = _store(*files)
    beside_secrets = _store(*files)
    # Stored before, between, and after the passages the reader may see.
    for place in ("A secret", "Letter, secret", "Zoning, secret"):
        for number in range(3):
            document, passages = document_and_passages(
                f"{place} {number}.txt", f"The zoning permit fight, memo {number}.", **hidden
            )
            beside_secrets.upsert_sources([document], passages)

    for question in ("zoning permit", "memo", "lease", "Who is the arborist?"):
        expected = [(hit.source_name, hit.score) for hit in _search(alone, question)]
        assert [(hit.source_name, hit.score) for hit in _search(beside_secrets, question)] == expected


def test_a_reader_inside_the_wall_finds_what_is_behind_it() -> None:
    store = _store(("Memo.txt", "The memo covers the lease."))
    document, passages = document_and_passages("Secret.txt", "The zoning permit fight.", wall_group_ids=["group-in"])
    store.upsert_sources([document], passages)

    assert _names(_search(store, "zoning permit", group_ids=["group-in"]))[0] == "Secret.txt"
    assert "Secret.txt" not in _names(_search(store, "zoning permit", limit=10))


def test_every_result_is_checked_against_the_access_rule(monkeypatch: pytest.MonkeyPatch) -> None:
    """Passages are ruled in or out by who they are shared with. If the rule ever
    looks at anything else, a passage it refuses must still not come back."""
    store = _store(("Lease.txt", "The lease is signed."), ("Side letter.txt", "The lease has a side letter."))
    allowed = vector_module.knowledge_chunk_visible_to_user
    monkeypatch.setattr(
        vector_module,
        "knowledge_chunk_visible_to_user",
        lambda user, chunk: allowed(user, chunk) and chunk.source_name != "Side letter.txt",
    )

    assert _names(_search(store, "lease")) == ["Lease.txt"]


# ------------------------------------------------------------------ duplicates


def test_copies_of_a_passage_take_one_place() -> None:
    text = "The forklift alarm was disconnected on 12 May."
    store = _store(
        *((f"Email copy {number}.txt", text) for number in range(5)),
        ("Report.txt", "The report mentions a forklift."),
        ("Log.txt", "The alarm log was empty."),
    )

    hits = _search(store, "forklift alarm disconnected")

    assert len(hits) == 3
    assert [hit.text for hit in hits].count(text) == 1
    assert hits[0].text == text


def test_copies_differing_only_in_spacing_take_one_place() -> None:
    store = _store(("A.txt", "The  forklift alarm\nwas off."), ("B.txt", "The forklift alarm was off."))
    # The upload path collapses spaces, so write the second form straight in.
    document, passages = document_and_passages("C.txt", "placeholder")
    store.upsert_sources([document], [passages[0].model_copy(update={"text": "The forklift  alarm\n\nwas off."})])

    assert len(_search(store, "forklift alarm")) == 1


# ------------------------------------------------------- the two kinds of match


class _TopicEmbedder:
    """Unrelated text sits near 0.5 similarity and a real answer near 0.8, as with
    the shipped model."""

    def passage_embed(self, texts: list[str], *, batch_size: int):
        del batch_size
        for text in texts:
            yield [0.8, 0.6] if "rises" in text else [0.5, 0.866]

    def query_embed(self, query: str):
        yield [1.0, 0.0] if "go up" in query else [0.0, 1.0]


def _with_meaning(*files: tuple[str, str]) -> LocalVectorStore:
    return _store(*files, dense_embeddings_enabled=True, dense_embedder=_TopicEmbedder())


_UNRELATED = tuple((f"Note {number}.txt", f"Note {number} about the garden.") for number in range(8))


def test_meaning_finds_a_passage_that_shares_no_word_with_the_question() -> None:
    store = _with_meaning(*_UNRELATED, ("Increase.txt", "Rent rises three percent each January."))

    hits = _search(store, "When does it go up?")

    assert hits[0].source_name == "Increase.txt"
    assert hits[0].score > NO_MATCH_SCORE


def test_meaning_does_not_outvote_a_passage_holding_the_words_asked_about() -> None:
    store = _with_meaning(
        *_UNRELATED,
        ("Increase.txt", "Rent rises three percent each January."),
        ("Parking.txt", "Parking fees at the Wharf Street garage are $90."),
    )

    assert _names(_search(store, "Do the Wharf Street parking fees go up?"))[0] == "Parking.txt"


def test_passages_still_waiting_for_their_meaning_do_not_skew_the_rest() -> None:
    store = _with_meaning(*_UNRELATED, ("Increase.txt", "Rent rises three percent each January."))
    before = _search(store, "When does it go up?")[0].score
    store._dense_embeddings_enabled = False  # noqa: SLF001 - stored without a vector
    for number in range(30):
        document, passages = document_and_passages(f"New {number}.txt", f"Item {number} on the pending list.")
        store.upsert_sources([document], passages)
    store._dense_embeddings_enabled = True  # noqa: SLF001

    assert _search(store, "When does it go up?")[0].score == pytest.approx(before)


def test_meaning_stored_by_another_model_is_left_out() -> None:
    class OtherModel(_TopicEmbedder):
        def query_embed(self, query: str):
            yield [1.0, 0.0, 0.0]

    files = (*_UNRELATED, ("Increase.txt", "Rent rises three percent each January."))
    store = _store(*files, dense_embeddings_enabled=True, dense_embedder=OtherModel())

    assert [(hit.source_name, hit.score) for hit in _search(store, "January rent")] == [
        (hit.source_name, hit.score) for hit in _search(_store(*files), "January rent")
    ]


def test_what_a_file_says_comes_before_what_its_properties_say() -> None:
    store = LocalVectorStore(":memory:")
    properties, listed = document_and_passages("A.txt", "Title: Culvert")
    content, said = document_and_passages("B.txt", "About: Culvert")
    listed = [passage.model_copy(update={"locator": PROPERTIES_LOCATOR}) for passage in listed]
    store.upsert_sources([properties, content], [*listed, *said])

    first, second = _search(store, "culvert")

    assert (first.source_name, second.source_name) == ("B.txt", "A.txt")
    assert first.score > second.score > NO_MATCH_SCORE


# --------------------------------------------------- the same answer everywhere


def test_a_base_too_large_to_cache_gives_the_same_results(
    library: LocalVectorStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    questions = [labelled.question for labelled in ANSWERABLE[:12]] + list(UNANSWERABLE[:2]) + ['"as is"']
    cached = [[(hit.id, hit.score) for hit in _search(library, question)] for question in questions]
    large = LocalVectorStore(":memory:")
    large.upsert_sources(*corpus())
    monkeypatch.setattr(vector_module, "SEARCH_CACHE_MAX_CHUNKS", 1)

    streamed = [[(hit.id, hit.score) for hit in _search(large, question)] for question in questions]

    assert large._search_cache == {}  # noqa: SLF001 - proves the large-base path ran
    assert streamed == cached


def test_a_database_written_by_an_older_version_needs_no_new_upload(tmp_path) -> None:
    path = str(tmp_path / "vectors.sqlite3")
    store = LocalVectorStore(path)
    document, passages = document_and_passages("Statement.txt", "Señora Peña saw the ramp collapse.")
    store.upsert_sources([document], passages)
    # What v1 word vectors held for this passage: accents split and lost names.
    store._connection.execute(  # noqa: SLF001
        "update knowledge_chunks set vector_json = ?", ('{"collapse": 1.0, "ora": 1.0, "ramp": 1.0, "saw": 1.0}',)
    )
    store._connection.commit()  # noqa: SLF001

    reopened = LocalVectorStore(path)

    assert _names(_search(reopened, "What did Senora Pena see?")) == ["Statement.txt"]
    assert _search(reopened, "What did Senora Pena see?")[0].score > NO_MATCH_SCORE


def test_passages_outside_the_index_rank_by_the_same_rule() -> None:
    document, passages = document_and_passages("Deposition.txt", corpus()[1][0].text)
    answer = passages[0].model_copy(
        update={"id": "answer", "ordinal": 99, "text": "Peña was on the ladder by the forklift."}
    )

    ranked = rank_passages([*passages, answer], "What did Pena say about the forklift?")

    assert ranked[0].id == "answer"
    assert ranked[-1].score == NO_MATCH_SCORE


def test_searching_several_bases_weighs_words_across_all_of_them() -> None:
    """Word rarity is judged over everything searched, so the same words score
    the same whichever base holds the passage."""
    store = LocalVectorStore(":memory:")
    for config_id, count in (("base-a", 1), ("base-b", 12)):
        for number in range(count):
            document, passages = document_and_passages(
                f"{config_id} {number:02d}.txt",
                f"The culvert survey, sheet {number:02d} of {config_id}.",
                document_id=f"{config_id}-{number}",
                config_id=config_id,
            )
            store.upsert_sources([document], passages)

    hits = store.search(actor(), ["base-a", "base-b"], "culvert survey", limit=13)

    assert len(hits) == 13
    assert {round(hit.score, 9) for hit in hits} == {round(hits[0].score, 9)}


@pytest.mark.parametrize("question", ["When does it go up?", "note about the garden", "What about note 3?"])
def test_an_install_without_numpy_finds_the_same(question: str, monkeypatch: pytest.MonkeyPatch) -> None:
    files = (*_UNRELATED, ("Increase.txt", "Rent rises three percent each January."))
    expected = _search(_with_meaning(*files), question)
    monkeypatch.setattr(vector_module, "np", None)

    found = _search(_with_meaning(*files), question)

    assert _names(found) == _names(expected)
    assert [hit.score for hit in found] == pytest.approx([hit.score for hit in expected], rel=1e-5)
