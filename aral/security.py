"""Stateless AES-256-GCM authenticated encryption for anonymous reviewer sessions."""

from __future__ import annotations

import base64
import hashlib
import os
import time
import zlib
from datetime import datetime, timezone

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from aral.config import ConfigError, SessionTokenError
from aral.schemas import SessionPayload

_TOKEN_PREFIX = "v1."
_AAD = b"aral:session:v1"
_NONCE_LEN = 12
_MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024  # Guard against zip-bomb payloads


def _derive_key(secret: str) -> bytes:
    cleaned = secret.strip()
    if len(cleaned) < 16:
        raise ConfigError(
            "SESSION_ENCRYPTION_KEY is missing or too short (minimum 16 characters required)."
        )
    return hashlib.sha256(cleaned.encode("utf-8")).digest()


def seal_session(
    payload: SessionPayload, secret: str, ttl_seconds: int
) -> tuple[str, str]:
    """Compress and AES-256-GCM encrypt a session payload into a URL-safe expiring token."""
    key = _derive_key(secret)
    now = int(time.time())
    exp = now + ttl_seconds
    stamped = payload.model_copy(update={"iat": now, "exp": exp})

    raw_json = stamped.model_dump_json().encode("utf-8")
    compressed = zlib.compress(raw_json, level=9)
    nonce = os.urandom(_NONCE_LEN)
    ciphertext = AESGCM(key).encrypt(nonce, compressed, _AAD)
    encoded = base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")
    expires_iso = datetime.fromtimestamp(exp, tz=timezone.utc).isoformat()
    return f"{_TOKEN_PREFIX}{encoded}", expires_iso


def open_session(token: str, secret: str) -> SessionPayload:
    """Verify, decrypt, decompress, and check expiration of a session token."""
    key = _derive_key(secret)
    if not isinstance(token, str) or not token.startswith(_TOKEN_PREFIX):
        raise SessionTokenError("Session token is missing or malformed.")

    raw_b64 = token[len(_TOKEN_PREFIX) :]
    try:
        blob = base64.urlsafe_b64decode(raw_b64.encode("ascii"))
    except Exception as exc:
        raise SessionTokenError("Session token encoding is invalid.") from exc

    if len(blob) <= _NONCE_LEN + 16:
        raise SessionTokenError("Session token is incomplete.")

    nonce = blob[:_NONCE_LEN]
    ciphertext = blob[_NONCE_LEN:]

    try:
        compressed = AESGCM(key).decrypt(nonce, ciphertext, _AAD)
    except InvalidTag as exc:
        raise SessionTokenError(
            "Session token failed authentication. Please regenerate your reviewer."
        ) from exc

    try:
        decompressor = zlib.decompressobj()
        raw_json = decompressor.decompress(compressed, _MAX_DECOMPRESSED_BYTES)
        if decompressor.unconsumed_tail:
            raise SessionTokenError("Session payload exceeds safety size limit.")
        payload = SessionPayload.model_validate_json(raw_json)
    except SessionTokenError:
        raise
    except Exception as exc:
        raise SessionTokenError("Session payload could not be decoded.") from exc

    if payload.exp <= int(time.time()):
        raise SessionTokenError(
            "Your study session has expired. Please generate a fresh reviewer."
        )

    return payload
