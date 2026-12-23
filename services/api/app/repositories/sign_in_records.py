"""Read-only questions about how people sign in, answered from stored records."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.orm import AuditEventRow, UserTotpFactorRow
from app.repositories.application_state import ApplicationStateRepository


def users_with_two_step_verification(repository: ApplicationStateRepository) -> set[str]:
    """Ids only: nothing about the authenticator itself leaves the database."""
    return repository.run_transaction(
        lambda session: set(session.scalars(select(UserTotpFactorRow.user_id)))
    )


def sso_sign_in_was_audited(repository: ApplicationStateRepository, sso_config_id: str) -> bool:
    def operation(session: Session) -> bool:
        found = session.scalar(
            select(AuditEventRow.sequence)
            .where(
                AuditEventRow.action == "auth.login",
                AuditEventRow.event_metadata["sso_config_id"].as_string() == sso_config_id,
            )
            .limit(1)
        )
        return found is not None

    return repository.run_transaction(operation)
