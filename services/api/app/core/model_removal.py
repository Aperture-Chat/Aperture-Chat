"""Take models and agents out of the catalog, or move them, safely.

Every save checks every reference in the whole configuration. A model that
leaves while an enabled automation still runs on it, or while a Hermes agent
still has saved memories, would fail every later save on the platform. All
removals go through ``remove_models`` so nothing is left pointing at a model
that is gone.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from fastapi import HTTPException, status

from app.core import clock
from app.core.automation_runner import RUN_HISTORY_LIMIT
from app.models.schemas import Automation, AutomationRunRecord, ModelConfig, User
from app.repositories.seed import SeedStore


def remove_models(
    store: SeedStore, models: Iterable[ModelConfig], actor: User, *, because: str
) -> None:
    """Remove ``models`` and pause the automations that ran on them.

    Pausing, not refusing: a catalog sync cannot wait on one person's
    automation, and the author deleting an agent may not be allowed to know
    whose automations use it. Each pause says why where its owner looks, and is
    audited. ``because`` finishes the sentence "the agent X ...". The caller
    records its own audit event, which saves everything together.
    """
    removed = {model.id: model for model in models}
    if not removed:
        return
    with store._store_lock:
        for model_id in removed:
            store.models.pop(model_id, None)
        for memory in list(store.companion_memories.values()):
            if memory.profile_id in removed:
                del store.companion_memories[memory.id]
        _recount_providers(store, {model.provider_id for model in removed.values()})
        paused = [
            automation
            for automation in store.automations.values()
            if automation.enabled and _models_used(automation, removed)
        ]
        for automation in paused:
            _pause(automation, _models_used(automation, removed), because)
        for automation in paused:
            store.record_audit(
                actor,
                "automation.auto_paused",
                automation.id,
                {
                    "tenant_id": automation.tenant_id,
                    "reason": automation.run_history[0].detail,
                    "removed_model_ids": [model.id for model in _models_used(automation, removed)],
                },
                runtime_state_changed=False,
            )


def assert_model_can_move(store: SeedStore, model: ModelConfig, tenant_id: str | None) -> None:
    """Refuse to move a model away from the workspace that still depends on it.

    Moving is rare and the person doing it is a platform owner, so it is safer
    to name what is in the way than to pause another workspace's automations or
    carry one firm's saved memories into another.
    """
    if tenant_id is None or tenant_id == model.tenant_id:
        return
    automations = sorted(
        automation.name
        for automation in store.automations.values()
        if automation.tenant_id != tenant_id and _models_used(automation, {model.id: model})
    )
    if automations:
        names = ", ".join(f'"{name}"' for name in automations)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f'"{model.name}" cannot move to another workspace yet. These automations use '
                f"it: {names}. Choose another model or agent for them first."
            ),
        )
    if any(memory.profile_id == model.id for memory in store.companion_memories.values()):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f'"{model.name}" cannot move to another workspace while it remembers things '
                "from this one. Delete its saved memories first."
            ),
        )


def _models_used(
    automation: Automation, models: Mapping[str, ModelConfig]
) -> list[ModelConfig]:
    used = dict.fromkeys(step.model_id for step in automation.steps if step.model_id in models)
    return [models[model_id] for model_id in used]


def _pause(automation: Automation, models: list[ModelConfig], because: str) -> None:
    causes = " and ".join(
        f'the {"agent" if model.is_custom else "model"} "{model.name}" {because}'
        for model in models
    )
    reason = (
        f"Paused because {causes}. Choose another model or agent for this automation, "
        "then turn it on again."
    )
    now = clock.now_iso()
    record = AutomationRunRecord(
        at=now, status="skipped", trigger="scheduled", detail=reason, steps=len(automation.steps)
    )
    automation.enabled = False
    automation.updated_at = now
    # "failed:" is the prefix that makes the automation's card show the text.
    automation.last_run_status = f"failed: {reason}"
    automation.run_history = [record, *automation.run_history][:RUN_HISTORY_LIMIT]


def _recount_providers(store: SeedStore, provider_ids: set[str]) -> None:
    for provider_id in provider_ids:
        provider = store.providers.get(provider_id)
        if provider is None:
            continue
        offered = [model for model in store.models.values() if model.provider_id == provider_id]
        provider.model_count = len(offered)
        provider.enabled_model_count = sum(1 for model in offered if model.platform_enabled)
