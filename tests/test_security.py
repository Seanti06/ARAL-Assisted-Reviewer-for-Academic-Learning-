"""Tests for stateless AES-256-GCM session tokens and answer stripping."""

from __future__ import annotations

import time

import pytest

from aral.config import ConfigError, SessionTokenError
from aral.schemas import SecretReviewerItem, SessionPayload, to_public_item
from aral.security import open_session, seal_session

SECRET = "test-super-secret-encryption-key-32chars"


def _sample_session() -> SessionPayload:
    item = SecretReviewerItem(
        id="item-1",
        item_type="multiple_choice",
        prompt="Which organelle synthesizes ATP via oxidative phosphorylation?",
        options=["Mitochondria", "Golgi apparatus", "Ribosome", "Lysosome"],
        correct_option_index=0,
        correct_answer="Mitochondria",
        explanation="ATP synthase resides in the inner mitochondrial membrane.",
        bloom_level="Remember",
        knowledge_dimension="Factual",
        bloom_rationale="Recalls a core cellular structure-function fact.",
        chapter="Chapter 1: Cell Biology",
        topic="Bioenergetics",
    )
    return SessionPayload(
        session_id="sess123",
        title="Biology Midterm",
        method="multiple_choice",
        study_mode="exam",
        difficulty="medium",
        source_filenames=["bio.pdf"],
        items=[item],
    )


def test_seal_and_open_roundtrip() -> None:
    session = _sample_session()
    token, expires_at = seal_session(session, SECRET, ttl_seconds=3600)
    assert token.startswith("v1.")
    assert "T" in expires_at

    decoded = open_session(token, SECRET)
    assert decoded.session_id == "sess123"
    assert decoded.items[0].correct_answer == "Mitochondria"


def test_tampered_token_rejected() -> None:
    token, _ = seal_session(_sample_session(), SECRET, ttl_seconds=3600)
    flipped_char = "A" if token[-2] != "A" else "B"
    tampered = token[:-2] + flipped_char + token[-1]
    with pytest.raises(SessionTokenError):
        open_session(tampered, SECRET)


def test_wrong_key_rejected() -> None:
    token, _ = seal_session(_sample_session(), SECRET, ttl_seconds=3600)
    with pytest.raises(SessionTokenError):
        open_session(token, "completely-different-secret-key-here")


def test_weak_or_missing_key_raises_config_error() -> None:
    with pytest.raises(ConfigError):
        seal_session(_sample_session(), "too-short", ttl_seconds=3600)


def test_expired_token_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 1_800_000_000
    monkeypatch.setattr(time, "time", lambda: now)
    token, _ = seal_session(_sample_session(), SECRET, ttl_seconds=60)

    monkeypatch.setattr(time, "time", lambda: now + 61)
    with pytest.raises(SessionTokenError):
        open_session(token, SECRET)


def test_public_item_strips_secret_fields() -> None:
    secret_item = _sample_session().items[0]
    public = to_public_item(secret_item)
    dumped = public.model_dump()
    assert "correct_answer" not in dumped
    assert "correct_option_index" not in dumped
    assert "explanation" not in dumped
    assert dumped["options"] == ["Mitochondria", "Golgi apparatus", "Ribosome", "Lysosome"]
