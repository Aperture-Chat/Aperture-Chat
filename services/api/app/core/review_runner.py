"""Bounded asynchronous execution for Review Grid cells.

Each cell retrieves only chunks from its selected document, calls exactly the
matrix's selected model, and commits an honest terminal state.  Review usage
and audit events deliberately go through the repository surface; live
acceptance remains blocked until A4 routes those two high-volume records to
transactional SQL rather than ``runtime_state.json``.
"""

from __future__ import annotations

from collections.abc import Mapping
from concurrent.futures import Future, ThreadPoolExecutor, wait
from dataclasses import dataclass, replace
from threading import RLock
from typing import Any, Callable

from app.core.citation_use import marker_spans
from app.core.content_filters import (
    ContentRuleMatch,
    evaluate_content_filters,
    resolve_model_content_filters,
    validate_content_filter_rules,
)
from app.core.draft_citations import page_range
from app.core.model_gateway import (
    ModelGatewayAuthError,
    ModelGatewayClient,
    ModelContentFiltered,
    ModelGatewayConfigurationError,
    ModelGatewayError,
    ModelGatewayRoute,
    get_model_gateway_client,
    resolve_model_route,
)
from app.core.personal_data import conceal
from app.core.policy import assert_model_access, knowledge_chunk_visible_to_user
from app.core.privacy import privacy_policy_for
from app.core.review_store import UNKNOWN_REVIEW, ReviewConflict, ReviewNotFound, ReviewStore
from app.core.usage_budget import UsageBudgetError, UsageMeteringInvalid, new_accounting_id
from app.core.usage_budget_runtime import (
    ProviderUsageAttribution,
    TenantUsageBudgetOrchestrator,
    UsageBudgetRequestContext,
    UsageProviderExecutionRefused,
    UsageTenantScopeError,
    map_usage_budget_error,
)
from app.models.review import (
    MAX_REVIEW_ANSWER_CHARS,
    NOT_DETERMINABLE,
    ReviewCell,
    ReviewCitation,
    ReviewColumn,
    ReviewCoverage,
    ReviewMatrix,
    ReviewRunAccepted,
    ReviewRunScope,
    says_not_determinable,
)
from app.models.schemas import (
    ContentFilter,
    KnowledgeChunk,
    ModelConfig,
    Role,
    TenantPrivacyPolicy,
    User,
)
from app.repositories.seed import SeedStore


# A document this long or shorter (about 16 pages) is given to the model whole.
# From a longer one it gets the opening passage, which names the parties and
# dates, and the passages closest to the question.
REVIEW_READING_CHARS = 48_000
REVIEW_MIN_READING_CHARS = 6_000
REVIEW_CONTEXT_CHUNKS = 16
REVIEW_MAX_OUTPUT_TOKENS = 2_048
# Rough size of the instructions, the question, and the answer, in tokens.
REVIEW_RESERVED_TOKENS = 4_096
REVIEW_CHARS_PER_TOKEN = 3
MAX_REVIEW_CONCURRENCY = 8


class ReviewRunConfigurationError(RuntimeError):
    """The selected model or its enforcement policy cannot run safely."""


class ReviewCellExecutionError(RuntimeError):
    """A cell cannot produce a deliverable answer."""


STOPPED_BY_PERSON = "You stopped the run before this was answered."


@dataclass(slots=True)
class _UsageContextSlot:
    """A future-visible reference populated when a queued cell is admitted."""

    context: UsageBudgetRequestContext | None = None


@dataclass(frozen=True, slots=True)
class _RunContract:
    """What a run was accepted with. Queued cells keep to it even if an
    administrator changes the model, its filters, or privacy meanwhile."""

    model: ModelConfig
    route: ModelGatewayRoute
    filters: list[ContentFilter]
    privacy: TenantPrivacyPolicy
    client: ModelGatewayClient


class ReviewRunner:
    def __init__(
        self,
        review_store: ReviewStore,
        seed_store: SeedStore,
        *,
        max_concurrency: int = 3,
        gateway_factory: Callable[[], ModelGatewayClient] = get_model_gateway_client,
        activity_writes_sql_only: bool = False,
        usage_budget_orchestrator: TenantUsageBudgetOrchestrator | None = None,
    ) -> None:
        self.review_store = review_store
        self.seed_store = seed_store
        self.max_concurrency = max(1, min(max_concurrency, MAX_REVIEW_CONCURRENCY))
        self._gateway_factory = gateway_factory
        # Matrix/cell state already lives in review SQLite. Audit, usage, and
        # the Elastic outbox must also be SQL-backed before a run is accepted;
        # an environment flag alone is not sufficient proof of that capability.
        self._activity_writes_sql_only = activity_writes_sql_only
        self._usage_budget_orchestrator = (
            usage_budget_orchestrator
            or TenantUsageBudgetOrchestrator(seed_store.usage_budget_repository)
        )
        self._executor = ThreadPoolExecutor(
            max_workers=self.max_concurrency,
            thread_name_prefix="aperture-review",
        )
        self._futures: set[Future[None]] = set()
        self._future_matrix_ids: dict[Future[None], str] = {}
        self._future_usage_slots: dict[Future[None], _UsageContextSlot] = {}
        self._futures_lock = RLock()
        self._transition_lock = RLock()
        self._cancelled_matrix_ids: set[str] = set()
        self._closed = False
        self._aborting = False

    def start_matrix(
        self,
        matrix_id: str,
        actor: User,
        *,
        scope: ReviewRunScope = "all",
        document_ids: list[str] | None = None,
    ) -> ReviewRunAccepted:
        """Ask every question, or with ``scope="missing"`` only the ones that
        have no answer yet. ``document_ids`` are the documents the actor may
        read now; None means all of the table's."""
        matrix = self.review_store.get_matrix(matrix_id)
        if matrix is None:
            raise ReviewRunConfigurationError(UNKNOWN_REVIEW)
        tenant_actor = _tenant_attributed_actor(actor, matrix)
        contract = self._resolve_run_contract(matrix, tenant_actor)
        with self._transition_lock:
            self._assert_accepting(matrix.id)
            try:
                running, cells = self.review_store.begin_run(
                    matrix.id,
                    expected_updated_at=matrix.updated_at,
                    document_ids=document_ids,
                    only_missing=scope == "missing",
                )
            except ReviewNotFound as exc:
                raise ReviewRunConfigurationError(
                    "The review matrix was deleted before its run could be accepted."
                ) from exc
            try:
                first_usage_context = self._acquire_usage_context(
                    running,
                    cells[0],
                    tenant_actor,
                )
            except (UsageBudgetError, UsageProviderExecutionRefused, UsageTenantScopeError):
                self._fail_undispatched_cells(
                    running,
                    cells,
                    "Review usage-budget admission failed; no work was dispatched.",
                )
                raise
            try:
                self.seed_store.record_audit(
                    tenant_actor,
                    "review.run",
                    matrix.id,
                    {
                        "mode": "matrix" if scope == "all" else "matrix_missing",
                        "tenant_id": matrix.tenant_id,
                        "knowledge_config_ids": matrix.knowledge_config_ids,
                        "document_count": len(matrix.document_ids),
                        "column_count": len(matrix.columns),
                        "cell_count": len(cells),
                        "model_id": contract.model.id,
                        **contract.route.audit_metadata(),
                    },
                    runtime_state_changed=False,
                )
            except Exception as exc:
                cleanup_error = _abandon_usage_context(first_usage_context)
                self._fail_undispatched_cells(
                    running,
                    cells,
                    "Review audit recording failed; no work was dispatched.",
                )
                if cleanup_error is not None:
                    raise cleanup_error from exc
                raise ReviewRunConfigurationError(
                    "Review audit recording failed; no work was dispatched."
                ) from exc
            for index, cell in enumerate(cells):
                self._submit_cell(
                    running,
                    cell,
                    tenant_actor.model_copy(deep=True),
                    contract,
                    _UsageContextSlot(first_usage_context if index == 0 else None),
                )
            return ReviewRunAccepted(
                matrix_id=matrix.id,
                status="running",
                cell_count=len(cells),
            )

    def rerun_cell(self, matrix_id: str, cell_id: str, actor: User) -> ReviewRunAccepted:
        matrix = self.review_store.get_matrix(matrix_id)
        if matrix is None:
            raise ReviewRunConfigurationError(UNKNOWN_REVIEW)
        tenant_actor = _tenant_attributed_actor(actor, matrix)
        contract = self._resolve_run_contract(matrix, tenant_actor)
        with self._transition_lock:
            self._assert_accepting(matrix.id)
            try:
                running, cell = self.review_store.begin_cell_rerun(
                    matrix.id,
                    cell_id,
                    expected_updated_at=matrix.updated_at,
                )
            except ReviewNotFound as exc:
                raise ReviewRunConfigurationError(
                    "The review matrix or cell was deleted before its rerun could be accepted."
                ) from exc
            try:
                usage_context = self._acquire_usage_context(
                    running,
                    cell,
                    tenant_actor,
                )
            except (UsageBudgetError, UsageProviderExecutionRefused, UsageTenantScopeError):
                self._fail_undispatched_cells(
                    running,
                    [cell],
                    "Review usage-budget admission failed; no work was dispatched.",
                )
                raise
            try:
                self.seed_store.record_audit(
                    tenant_actor,
                    "review.run",
                    matrix.id,
                    {
                        "mode": "cell_rerun",
                        "cell_id": cell.id,
                        "tenant_id": matrix.tenant_id,
                        "knowledge_config_ids": matrix.knowledge_config_ids,
                        "model_id": contract.model.id,
                        **contract.route.audit_metadata(),
                    },
                    runtime_state_changed=False,
                )
            except Exception as exc:
                cleanup_error = _abandon_usage_context(usage_context)
                self._fail_undispatched_cells(
                    running,
                    [cell],
                    "Review audit recording failed; no work was dispatched.",
                )
                if cleanup_error is not None:
                    raise cleanup_error from exc
                raise ReviewRunConfigurationError(
                    "Review audit recording failed; no work was dispatched."
                ) from exc
            self._submit_cell(
                running,
                cell,
                tenant_actor.model_copy(deep=True),
                contract,
                _UsageContextSlot(usage_context),
            )
            return ReviewRunAccepted(matrix_id=matrix.id, status="running", cell_count=1)

    def stop_matrix(self, matrix_id: str, actor: User) -> ReviewMatrix:
        """End the table's run. Questions already with the provider cannot be
        called back; their replies are paid for and discarded."""
        matrix = self.review_store.get_matrix(matrix_id)
        if matrix is None:
            raise ReviewNotFound(UNKNOWN_REVIEW)
        with self._transition_lock:
            stopped = self.review_store.stop_run(matrix_id, error=STOPPED_BY_PERSON)
        self._cancel_queued({matrix_id})
        if matrix.status == "running":
            self.seed_store.record_audit(
                _tenant_attributed_actor(actor, matrix),
                "review.stop",
                matrix.id,
                {"tenant_id": matrix.tenant_id},
                runtime_state_changed=False,
            )
        return stopped

    def _cancel_queued(self, matrix_ids: set[str]) -> None:
        with self._futures_lock:
            futures = [
                future
                for future, matrix_id in self._future_matrix_ids.items()
                if matrix_id in matrix_ids
            ]
        for future in futures:
            future.cancel()

    def wait_for_idle(self, *, timeout: float = 10.0) -> bool:
        """Wait for currently submitted work; intended for shutdown and tests."""
        with self._futures_lock:
            futures = set(self._futures)
        if not futures:
            return True
        _done, pending = wait(futures, timeout=timeout)
        return not pending

    def purge_tenant(self, tenant_id: str) -> int:
        """Cancel and purge every matrix/cell owned by one tenant."""
        return self._purge_scope(lambda: self.review_store.purge_tenant(tenant_id))

    def purge_owner(self, owner_user_id: str) -> int:
        """Cancel and purge every matrix/cell owned by one user."""
        return self._purge_scope(lambda: self.review_store.purge_owner(owner_user_id))

    def _purge_scope(self, purge: Callable[[], list[str]]) -> int:
        with self._transition_lock:
            matrix_ids = purge()
            if not matrix_ids:
                return 0
            self._cancelled_matrix_ids.update(matrix_ids)
            self._cancel_queued(set(matrix_ids))
            return len(matrix_ids)

    def _assert_accepting(self, matrix_id: str) -> None:
        if self._closed or self._aborting:
            raise ReviewRunConfigurationError("Review processing is shutting down.")
        if matrix_id in self._cancelled_matrix_ids:
            raise ReviewRunConfigurationError("This review matrix has been purged.")

    def _new_gateway_client(self) -> ModelGatewayClient:
        try:
            return self._gateway_factory()
        except Exception as exc:  # noqa: BLE001 - fail before reserving durable work
            raise ReviewRunConfigurationError(
                "The review model gateway could not be initialized; no work was accepted."
            ) from exc

    def _acquire_usage_context(
        self,
        matrix: ReviewMatrix,
        cell: ReviewCell,
        actor: User,
    ) -> UsageBudgetRequestContext:
        return self._usage_budget_orchestrator.begin_request(
            actor=actor,
            request_id=cell.run_token,
            resource_tenant_id=matrix.tenant_id,
            known_tenant_ids=self.seed_store.tenants.keys(),
        )

    def close(self, *, timeout: float = 5.0) -> None:
        with self._futures_lock:
            if self._closed:
                return
            self._closed = True
            futures = set(self._futures)
        _done, pending = wait(futures, timeout=max(0.0, timeout)) if futures else (set(), set())
        if pending:
            # Provider calls are synchronous and cannot be force-cancelled.
            # Stop accepting their results, durably interrupt every unfinished
            # cell, and return control to the container within the bound.
            with self._transition_lock:
                self._aborting = True
                self.review_store.interrupt_unfinished_runs()
            for future in pending:
                future.cancel()
            self._executor.shutdown(wait=False, cancel_futures=True)
            return
        self._executor.shutdown(wait=True, cancel_futures=False)

    def _resolve_run_contract(
        self,
        matrix: ReviewMatrix,
        actor: User,
    ) -> _RunContract:
        if not self._activity_writes_sql_only:
            raise ReviewRunConfigurationError(
                "Review runs are unavailable until the SQL audit, usage, and export-outbox sink is active."
            )
        model = self.seed_store.models.get(matrix.model_id)
        if model is None:
            raise ReviewRunConfigurationError(f"Unknown model '{matrix.model_id}'.")
        assert_model_access(actor, model, groups=self.seed_store.groups)
        if model.tenant_id is not None and model.tenant_id != matrix.tenant_id:
            raise ReviewRunConfigurationError(
                "The selected model is not available in the review matrix tenant."
            )
        try:
            route = resolve_model_route(
                self.seed_store,
                model,
                tenant_id=matrix.tenant_id,
            )
        except ModelGatewayConfigurationError as exc:
            raise ReviewRunConfigurationError(str(exc)) from exc
        if not route.configured:
            raise ReviewRunConfigurationError(
                f"{route.provider_name} is not configured for live review completions: {route.status_message}"
            )
        filters = _resolve_filters_fail_closed(self.seed_store, model)
        return _RunContract(
            model=model,
            route=replace(route, content_filters=tuple(filters), screens_answers=False),
            filters=filters,
            privacy=privacy_policy_for(self.seed_store, matrix.tenant_id),
            client=self._new_gateway_client(),
        )

    def _submit_cell(
        self,
        matrix: ReviewMatrix,
        cell: ReviewCell,
        actor: User,
        contract: _RunContract,
        usage_slot: _UsageContextSlot,
    ) -> None:
        future: Future[None] | None = None
        dispatch_error: str | None = None
        with self._futures_lock:
            if self._closed:
                dispatch_error = "Review processing is shutting down; this cell was not dispatched."
            else:
                try:
                    future = self._executor.submit(
                        self._execute_cell,
                        matrix,
                        cell,
                        actor,
                        contract,
                        usage_slot,
                    )
                except RuntimeError:
                    dispatch_error = "Review processing could not dispatch this cell."
                else:
                    self._futures.add(future)
                    self._future_matrix_ids[future] = matrix.id
                    self._future_usage_slots[future] = usage_slot
        if future is None:
            _abandon_usage_context(usage_slot.context)
            try:
                if self._claim_cell(cell):
                    self._fail_cell(
                        cell, dispatch_error or "Review processing could not dispatch this cell."
                    )
            except Exception:  # noqa: BLE001 - claim may have committed before raising
                self._fail_reserved_cell_attempt(
                    cell,
                    dispatch_error or "Review processing could not dispatch this cell.",
                )
            self._finish_matrix(matrix.id)
            return
        future.add_done_callback(self._discard_future)

    def _execute_cell(
        self,
        matrix: ReviewMatrix,
        cell: ReviewCell,
        actor: User,
        contract: _RunContract,
        usage_slot: _UsageContextSlot,
    ) -> None:
        try:
            if self._claimed(cell, usage_slot.context):
                self._answer_cell(matrix, cell, actor, contract, usage_slot)
        except ReviewConflict:
            # A restart sweep or newer rerun owns the cell now. The stale
            # worker must never overwrite that attempt's state.
            _abandon_usage_context(usage_slot.context)
        except Exception as exc:  # noqa: BLE001 - terminal state must survive unexpected worker errors
            self._fail_cell(cell, _failed_cell_error(usage_slot.context, exc))
        finally:
            _abandon_usage_context(usage_slot.context)
            self._finish_matrix(matrix.id)

    def _claimed(self, cell: ReviewCell, usage_context: UsageBudgetRequestContext | None) -> bool:
        try:
            claimed = self._claim_cell(cell)
        except Exception as exc:  # noqa: BLE001 - claim outcome may be pending or committed
            self._fail_reserved_cell_attempt(cell, _failed_cell_error(usage_context, exc))
            return False
        if not claimed:
            _abandon_usage_context(usage_context)
        return claimed

    def _answer_cell(
        self,
        matrix: ReviewMatrix,
        cell: ReviewCell,
        actor: User,
        contract: _RunContract,
        usage_slot: _UsageContextSlot,
    ) -> None:
        column = _column_of(matrix, cell)
        passages, coverage = self._read_document(matrix, cell, column, actor, contract.model)
        if not passages:
            raise ReviewCellExecutionError(
                "No readable indexed text was available for this document and question."
            )
        messages, context_citations = _review_messages(
            column, passages, contract.filters, coverage=coverage, privacy=contract.privacy
        )
        usage_context = self._admitted(matrix, cell, actor, usage_slot)
        if usage_context is None:
            return
        payload = _metered_answer(contract, messages, usage_context, matrix.id)
        answer, citations = _finished_answer(payload, context_citations, contract)
        with self._transition_lock:
            if self._stopped(matrix.id, usage_context):
                return
            # Close authoritative accounting before delivering the cell.
            # A cross-store cell conflict may discard output, but it must
            # never erase or misclassify a provider call already settled.
            usage_context.complete_success()
            self.review_store.complete_cell(
                matrix.id,
                cell.id,
                answer=answer,
                citations=citations,
                expected_attempt=cell.attempt,
                run_token=cell.run_token,
                model_id=contract.model.id,
                coverage=coverage,
            )

    def _admitted(
        self,
        matrix: ReviewMatrix,
        cell: ReviewCell,
        actor: User,
        usage_slot: _UsageContextSlot,
    ) -> UsageBudgetRequestContext | None:
        """The budget this cell is charged to, or None when the run was stopped."""
        if self._stopped(matrix.id, usage_slot.context):
            return None
        if usage_slot.context is None:
            usage_slot.context = self._acquire_usage_context(matrix, cell, actor)
            if self._stopped(matrix.id, usage_slot.context):
                return None
        return usage_slot.context

    def _stopped(self, matrix_id: str, usage_context: UsageBudgetRequestContext | None) -> bool:
        """Whether the run was stopped; a stopped run gives its budget back."""
        with self._transition_lock:
            stopped = self._aborting or matrix_id in self._cancelled_matrix_ids
            if stopped:
                _abandon_usage_context(usage_context)
            return stopped

    def _read_document(
        self,
        matrix: ReviewMatrix,
        cell: ReviewCell,
        column: ReviewColumn,
        actor: User,
        model: ModelConfig,
    ) -> tuple[list[KnowledgeChunk], ReviewCoverage]:
        """What the model gets to read, in the document's own order."""
        vectors = self.seed_store.vector_store
        document = [
            passage
            for config_id in matrix.knowledge_config_ids
            for passage in vectors.chunks_for_document(config_id, cell.document_id)
            if knowledge_chunk_visible_to_user(actor, passage)
        ]
        room = reading_room(model)
        if sum(len(passage.text) for passage in document) <= room:
            return document, "whole"
        closest = vectors.search_document(
            actor,
            matrix.knowledge_config_ids,
            column.question,
            document_id=cell.document_id,
            limit=REVIEW_CONTEXT_CHUNKS,
        )
        return passages_that_fit(document, closest, room), "passages"

    def _fail_undispatched_cells(
        self,
        matrix: ReviewMatrix,
        cells: list[ReviewCell],
        error: str,
    ) -> None:
        for cell in cells:
            if self._claim_cell(cell):
                self._fail_cell(cell, error)
        self._finish_matrix(matrix.id)

    def _claim_cell(self, cell: ReviewCell) -> bool:
        with self._transition_lock:
            if self._aborting or cell.matrix_id in self._cancelled_matrix_ids:
                return False
            try:
                return (
                    self.review_store.mark_cell_running(
                        cell.matrix_id,
                        cell.id,
                        expected_attempt=cell.attempt,
                        run_token=cell.run_token,
                    )
                    is not None
                )
            except ReviewNotFound:
                return False

    def _fail_cell(self, cell: ReviewCell, error: str) -> None:
        with self._transition_lock:
            if self._aborting or cell.matrix_id in self._cancelled_matrix_ids:
                return
            try:
                self.review_store.fail_cell(
                    cell.matrix_id,
                    cell.id,
                    error=error,
                    expected_attempt=cell.attempt,
                    run_token=cell.run_token,
                )
            except (ReviewConflict, ReviewNotFound):
                # Stale attempts are intentionally idempotent no-ops.
                pass

    def _fail_reserved_cell_attempt(self, cell: ReviewCell, error: str) -> None:
        with self._transition_lock:
            if self._aborting or cell.matrix_id in self._cancelled_matrix_ids:
                return
            try:
                self.review_store.fail_reserved_cell_attempt(
                    cell.matrix_id,
                    cell.id,
                    error=error,
                    expected_attempt=cell.attempt,
                    run_token=cell.run_token,
                )
            except (ReviewConflict, ReviewNotFound):
                # A different attempt or a terminal result always wins.
                pass

    def _finish_matrix(self, matrix_id: str) -> None:
        with self._transition_lock:
            if self._aborting or matrix_id in self._cancelled_matrix_ids:
                return
            try:
                self.review_store.finish_matrix_if_terminal(matrix_id)
            except ReviewNotFound:
                pass

    def _discard_future(self, future: Future[None]) -> None:
        with self._futures_lock:
            self._futures.discard(future)
            self._future_matrix_ids.pop(future, None)
            usage_slot = self._future_usage_slots.pop(future, None)
        if future.cancelled() and usage_slot is not None:
            _abandon_usage_context(usage_slot.context)


def passages_that_fit(
    document: list[KnowledgeChunk], closest: list[KnowledgeChunk], room: int
) -> list[KnowledgeChunk]:
    """The closest passage always, then the document's opening, then the next
    closest while there is room for them, all in the document's own order."""
    chosen: set[str] = set()
    for passage in [*closest[:1], *document[:1], *closest[1:]]:
        if passage.id in chosen:
            continue
        room -= len(passage.text)
        if chosen and room < 0:
            break
        chosen.add(passage.id)
    return [passage for passage in document if passage.id in chosen]


def reading_room(model: ModelConfig) -> int:
    """How many characters of a document fit beside the question and answer."""
    if not model.context_window:
        return REVIEW_READING_CHARS
    fits = (model.context_window - REVIEW_RESERVED_TOKENS) * REVIEW_CHARS_PER_TOKEN
    return max(REVIEW_MIN_READING_CHARS, min(REVIEW_READING_CHARS, fits))


def _ask(
    client: ModelGatewayClient, route: ModelGatewayRoute, messages: list[dict[str, Any]]
) -> object:
    """One completion, asked once more if the first try failed on the way. A
    rejected key or a broken route fails the same way twice, so it is not."""
    try:
        return client.complete(route=route, messages=messages, max_tokens=REVIEW_MAX_OUTPUT_TOKENS)
    except (ModelGatewayAuthError, ModelGatewayConfigurationError, ModelContentFiltered):
        raise
    except ModelGatewayError as exc:
        if not exc.retryable:
            raise
        return client.complete(route=route, messages=messages, max_tokens=REVIEW_MAX_OUTPUT_TOKENS)


def _raw_provider_usage(payload: object) -> Mapping[str, Any] | None:
    if not isinstance(payload, Mapping):
        return None
    usage = payload.get("usage")
    if usage is None:
        return None
    if not isinstance(usage, Mapping):
        raise UsageMeteringInvalid("Provider usage must be an object when present.")
    return usage


def _fail_usage_context(
    context: UsageBudgetRequestContext | None,
) -> UsageBudgetError | None:
    if context is None or context.status != "active":
        return None
    try:
        context.fail()
    except UsageBudgetError as exc:
        return exc
    return None


def _abandon_usage_context(
    context: UsageBudgetRequestContext | None,
) -> UsageBudgetError | None:
    if context is None or context.status != "active":
        return None
    try:
        context.abandon()
    except UsageBudgetError as exc:
        return exc
    return None


def _usage_accounting_detail(
    error: UsageBudgetError | UsageProviderExecutionRefused | UsageTenantScopeError,
) -> str:
    if isinstance(error, UsageTenantScopeError):
        return error.detail
    if isinstance(error, UsageProviderExecutionRefused):
        return (
            "Usage accounting could not safely verify this request. "
            "No new provider execution is authorized."
        )
    return map_usage_budget_error(error).detail


def _resolve_filters_fail_closed(store: SeedStore, model: ModelConfig) -> list[ContentFilter]:
    filters = resolve_model_content_filters(store, model)
    resolved_ids = {content_filter.id for content_filter in filters}
    missing_ids = [
        filter_id for filter_id in model.content_filter_ids if filter_id not in resolved_ids
    ]
    if missing_ids:
        raise ReviewRunConfigurationError(
            "One or more assigned content filters are unavailable; review work was not dispatched."
        )
    for content_filter in filters:
        try:
            validate_content_filter_rules(content_filter.rules)
        except ValueError as exc:
            raise ReviewRunConfigurationError(
                f"Content filter '{content_filter.name}' is invalid; review work was not dispatched."
            ) from exc
    # Freeze the accepted run contract. Admin edits mutate SeedStore filter
    # objects in place; queued cells must keep using the rules validated here.
    return [content_filter.model_copy(deep=True) for content_filter in filters]


_FORMAT_INSTRUCTIONS = {
    "text": "Answer concisely in plain text.",
    "yes_no": f"Begin with Yes, No, or {NOT_DETERMINABLE}, then explain briefly.",
    "date": f"Give the supported date, or {NOT_DETERMINABLE}, then explain briefly.",
    "amount": f"Give the supported amount and currency, or {NOT_DETERMINABLE}, then explain briefly.",
}
_COVERAGE_INSTRUCTIONS: dict[ReviewCoverage, str] = {
    "whole": "You are given the whole document, in order.",
    "passages": (
        "The document is long, so you are given its opening and the passages closest to the "
        "question, in order, not all of it."
    ),
}


def _review_messages(
    column: ReviewColumn,
    passages: list[KnowledgeChunk],
    filters: list[ContentFilter],
    *,
    coverage: ReviewCoverage,
    privacy: TenantPrivacyPolicy,
) -> tuple[list[dict[str, Any]], list[ReviewCitation]]:
    def for_the_model(text: str) -> str:
        filtered = _filter_input(text, filters)
        if privacy.enabled and privacy.conceal_from_model:
            return conceal(filtered, privacy.categories).text
        return filtered

    blocks: list[str] = []
    citations: list[ReviewCitation] = []
    for index, passage in enumerate(passages, start=1):
        blocks.append(
            f"[K{index}]{_chunk_location(passage)} {for_the_model(passage.source_name)}\n"
            f"{for_the_model(passage.text)}"
        )
        citations.append(
            ReviewCitation(
                k_index=index,
                knowledge_config_id=passage.knowledge_config_id,
                document_id=passage.document_id,
                chunk_id=passage.id,
                source_name=passage.source_name,
                source_uri=passage.source_uri,
                page_start=passage.page_start,
                page_end=passage.page_end,
                locator=passage.locator,
            )
        )
    system = (
        "You are filling one enterprise document-review cell. "
        f"{_COVERAGE_INSTRUCTIONS[coverage]} Use only the supplied text. "
        "Do not infer facts that it does not support. Cite every supported assertion inline "
        "with the stable labels [K1], [K2], and so on. If the text does not hold the answer, "
        f'begin your reply with "{NOT_DETERMINABLE}" and say in one sentence what is missing. '
        f"{_FORMAT_INSTRUCTIONS[column.answer_format]}"
    )
    user = f"Question: {for_the_model(column.question)}\n\nDocument text:\n\n" + "\n\n".join(blocks)
    return [{"role": "system", "content": system}, {"role": "user", "content": user}], citations


def _chunk_location(chunk: KnowledgeChunk) -> str:
    details = [detail for detail in (page_range(chunk), chunk.locator) if detail]
    return f" ({' · '.join(details)})" if details else ""


def _filter_input(text: str, filters: list[ContentFilter]) -> str:
    evaluation = evaluate_content_filters(filters, text, "input")
    if evaluation.blocked:
        raise ReviewCellExecutionError(_blocked_filter_error(evaluation.blocked[0], "input"))
    return evaluation.text


def _filter_output(text: str, filters: list[ContentFilter]) -> str:
    evaluation = evaluate_content_filters(filters, text, "output")
    if evaluation.blocked:
        raise ReviewCellExecutionError(_blocked_filter_error(evaluation.blocked[0], "output"))
    return evaluation.text


def _blocked_filter_error(match: ContentRuleMatch, direction: str) -> str:
    return (
        f"Review {direction} was blocked by content filter '{match.filter_name}': "
        f"{match.label} detected."
    )


def failure_reason(provider_name: str, failure: ModelGatewayError) -> str:
    """Why the model gave no answer, and what to do about it."""

    if isinstance(failure, ModelGatewayAuthError):
        return (
            f"{provider_name} did not accept the key this workspace uses. "
            "The platform owner can check it in the Platform console, under Providers."
        )
    if failure.status_code == 429:
        return f"{provider_name} is busy right now. Try again in a few minutes."
    if failure.retryable:
        return f"{provider_name} could not be reached. Try again in a few minutes."
    return f"{provider_name} could not answer this: {failure}"


def _column_of(matrix: ReviewMatrix, cell: ReviewCell) -> ReviewColumn:
    for column in matrix.columns:
        if column.id == cell.column_id:
            return column
    raise ReviewCellExecutionError("Review matrix configuration changed before this cell could run.")


def _metered_answer(
    contract: _RunContract,
    messages: list[dict[str, Any]],
    usage_context: UsageBudgetRequestContext,
    matrix_id: str,
) -> object:
    """The model's reply, with what it used charged before anything reads it."""
    completion_id = new_accounting_id()
    try:
        payload = _ask(contract.client, contract.route, messages)
    except ModelGatewayError as exc:
        raise ReviewCellExecutionError(failure_reason(contract.route.provider_name, exc)) from exc
    usage_context.settle_provider_child(
        completion_id=completion_id,
        usage=_raw_provider_usage(payload),
        attribution=ProviderUsageAttribution(
            model_id=contract.model.id,
            provider_name=contract.route.provider_name,
            surface="review",
            message_count=1,
            thread_id=matrix_id,
        ),
    )
    return payload


def _finished_answer(
    payload: object, context_citations: list[ReviewCitation], contract: _RunContract
) -> tuple[str, list[ReviewCitation]]:
    answer = _filter_output(completion_text(payload), contract.filters)
    if len(answer) > MAX_REVIEW_ANSWER_CHARS:
        raise ReviewCellExecutionError(
            f"The model answer exceeded the {MAX_REVIEW_ANSWER_CHARS}-character review cell limit."
        )
    citations = _used_citations(answer, context_citations)
    if contract.privacy.enabled:
        answer = conceal(answer, contract.privacy.categories).text
    return answer, citations


def _failed_cell_error(usage_context: UsageBudgetRequestContext | None, failure: Exception) -> str:
    """Closes the cell's accounting and says why it has no answer. Accounting
    that could not be closed matters more than what failed first."""
    close_error = _fail_usage_context(usage_context)
    if close_error is not None:
        return _usage_accounting_detail(close_error)
    if isinstance(failure, (UsageBudgetError, UsageProviderExecutionRefused, UsageTenantScopeError)):
        return _usage_accounting_detail(failure)
    if isinstance(failure, ReviewCellExecutionError):
        return str(failure)
    return f"Review processing failed unexpectedly ({type(failure).__name__})."


def completion_text(payload: object) -> str:
    if not isinstance(payload, dict):
        raise ReviewCellExecutionError("The model returned an invalid review response.")
    answer = _message_text(_first_message(payload).get("content"))
    if not answer:
        raise ReviewCellExecutionError("The model returned an empty review answer.")
    return answer


def _first_message(payload: dict[str, Any]) -> dict[str, Any]:
    choices = payload.get("choices")
    first = choices[0] if isinstance(choices, list) and choices else None
    message = first.get("message") if isinstance(first, dict) else None
    if not isinstance(message, dict):
        raise ReviewCellExecutionError("The model returned no review answer.")
    return message


def _message_text(content: object) -> str:
    """Providers send a reply as one string or as a list of parts."""
    if isinstance(content, str):
        return content.strip()
    parts = content if isinstance(content, list) else []
    return "\n".join(
        str(part.get("text") or "").strip()
        for part in parts
        if isinstance(part, dict) and part.get("type") in {None, "text", "output_text"}
    ).strip()


def _used_citations(answer: str, citations: list[ReviewCitation]) -> list[ReviewCitation]:
    by_index = {citation.k_index: citation for citation in citations}
    spans = marker_spans(answer, "K")
    if not spans and says_not_determinable(answer):
        return []
    if not spans:
        raise ReviewCellExecutionError(
            "The model answer did not include a verifiable document citation."
        )
    # Drop an invented reference rather than the whole answer. Failing the cell
    # outright meant one stray index discarded work that was otherwise correctly
    # grounded in the supplied chunks.
    cited = (index for first, last in spans for index in by_index if first <= index <= last)
    used = [by_index[index] for index in dict.fromkeys(cited)]
    if not used:
        invented = ", ".join(f"[K{first}]" for first in dict.fromkeys(f for f, _last in spans))
        raise ReviewCellExecutionError(
            f"The model answer cited {invented}, which was not supplied to this review cell."
        )
    return used


def _tenant_attributed_actor(actor: User, matrix: ReviewMatrix) -> User:
    """Bind owner activity to the matrix tenant without changing identity/role."""
    if actor.tenant_id == matrix.tenant_id:
        return actor
    if actor.role != Role.PLATFORM_OWNER:
        raise ReviewRunConfigurationError(
            "The authenticated actor is not in the review matrix tenant."
        )
    return actor.model_copy(update={"tenant_id": matrix.tenant_id})
