"""The response header that tells a client a refusal cannot be fixed by retrying."""

from __future__ import annotations

# Sent with the value "false" on a refusal that an immediate retry cannot fix.
NOT_RETRYABLE_HEADER = "X-Aperture-Retryable"
NOT_RETRYABLE: dict[str, str] = {NOT_RETRYABLE_HEADER: "false"}
