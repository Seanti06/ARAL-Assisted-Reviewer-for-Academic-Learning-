"""Application configuration and domain exception hierarchy."""

from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv

# Keep Vercel platform environment variables authoritative over local .env files.
load_dotenv(override=False)


class AralError(Exception):
    """Base error mapped cleanly to structured HTTP JSON responses."""

    status_code: int = 500
    code: str = "internal_error"

    def __init__(self, message: str, *, status_code: int | None = None, code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        if status_code is not None:
            self.status_code = status_code
        if code is not None:
            self.code = code


class ConfigError(AralError):
    status_code = 503
    code = "config_error"


class SessionTokenError(AralError):
    status_code = 401
    code = "invalid_session"


class UploadLimitError(AralError):
    status_code = 413
    code = "upload_too_large"


class ExtractionError(AralError):
    status_code = 422
    code = "extraction_failed"


class ForbiddenActionError(AralError):
    status_code = 403
    code = "forbidden"


class GeminiServiceError(AralError):
    status_code = 502
    code = "ai_service_error"


@dataclass(frozen=True, slots=True)
class Settings:
    """Runtime settings sourced from Vercel environment variables."""

    gemini_api_key: str
    gemini_model: str
    session_encryption_key: str
    session_ttl_seconds: int = 14_400
    max_upload_bytes: int = 4 * 1024 * 1024
    max_files: int = 10
    max_source_chars: int = 160_000


def get_settings() -> Settings:
    """Read current environment variables dynamically for runtime and test isolation."""
    if not os.getenv("VERCEL") and not os.getenv("PYTEST_CURRENT_TEST"):
        load_dotenv(override=True)
    raw_ttl = os.getenv("SESSION_TTL_SECONDS", "14400").strip()
    try:
        ttl = int(raw_ttl)
    except ValueError:
        ttl = 14_400
    ttl = max(300, min(ttl, 86_400))

    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    return Settings(
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=model,
        session_encryption_key=os.getenv("SESSION_ENCRYPTION_KEY", "").strip(),
        session_ttl_seconds=ttl,
    )
