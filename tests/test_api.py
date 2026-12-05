"""End-to-end FastAPI endpoint tests covering the full study workflow and security guarantees."""

from __future__ import annotations

import io
import json
import xml.etree.ElementTree as ET
import zipfile
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from main import app

TEST_SECRET = "aral-pytest-session-encryption-secret-32"


@pytest.fixture(autouse=True)
def _env_setup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "test-fake-gemini-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-4-hydrogen")
    monkeypatch.setenv("SESSION_ENCRYPTION_KEY", TEST_SECRET)


class _FakeInteractions:
    def __init__(self, mode: str = "mixed") -> None:
        self.mode = mode
        self.calls: list[dict[str, Any]] = []

    def create(self, **kwargs: Any) -> SimpleNamespace:
        self.calls.append(kwargs)
        # Verify Gemini SDK best practices: store=False and structured response_format
        assert kwargs.get("store") is False
        assert kwargs["response_format"]["mime_type"] == "application/json"
        assert kwargs["generation_config"]["thinking_level"] in ("minimal", "low")
        assert kwargs["generation_config"]["max_output_tokens"] == 32768

        prompt = str(kwargs.get("input", ""))
        if "<student_submissions>" in prompt or "SUBMISSIONS:" in prompt:
            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "evaluations": [
                            {
                                "item_id": "item-3",
                                "score_percent": 85,
                                "verdict": "correct",
                                "rubric_breakdown": [
                                    {
                                        "criterion": "Clear system architecture",
                                        "met": "met",
                                        "feedback": "Strong component breakdown.",
                                    }
                                ],
                                "strengths": ["Addressed caching clearly"],
                                "missing_concepts": ["Mentioned TTL edge case briefly"],
                                "feedback": "Well-structured proposal grounded in the lecture notes.",
                            }
                        ]
                    }
                )
            )

        if "flashcards" in prompt.lower():
            items = [
                {
                    "item_type": "flashcard",
                    "prompt": "What does CAP theorem state for distributed stores?",
                    "options": [],
                    "correct_answer": "Under a network partition, a store chooses Consistency or Availability.",
                    "explanation": "Partition tolerance is mandatory in distributed networks.",
                    "key_takeaway": "CAP = pick C or A during P.",
                    "bloom_level": "Understand",
                    "knowledge_dimension": "Conceptual",
                    "bloom_rationale": "Requires explaining trade-offs rather than memorizing an acronym.",
                    "chapter": "Chapter 1: Distributed Systems",
                    "topic": "CAP Theorem",
                }
            ]
        else:
            items = [
                {
                    "item_type": "multiple_choice",
                    "prompt": "Which HTTP status code indicates an unauthenticated or expired session?",
                    "options": ["200 OK", "401 Unauthorized", "404 Not Found", "500 Internal Server Error"],
                    "correct_option_index": 1,
                    "correct_answer": "401 Unauthorized",
                    "explanation": "401 signals missing or expired credentials/session tokens.",
                    "bloom_level": "Remember",
                    "knowledge_dimension": "Factual",
                    "bloom_rationale": "Recalls standard HTTP semantics.",
                    "chapter": "Chapter 1: Web APIs",
                    "topic": "Status Codes",
                },
                {
                    "item_type": "true_false",
                    "prompt": "Stateless serverless functions preserve in-memory Python globals reliably across requests.",
                    "options": [],
                    "correct_answer": "False",
                    "explanation": "Serverless instances may spin down or scale independently across invocations.",
                    "bloom_level": "Understand",
                    "knowledge_dimension": "Conceptual",
                    "bloom_rationale": "Evaluates conceptual understanding of serverless execution.",
                    "chapter": "Chapter 1: Web APIs",
                    "topic": "Serverless Architecture",
                },
                {
                    "item_type": "create_task",
                    "prompt": "Design a stateless session workflow for an anonymous exam platform on Vercel.",
                    "options": [],
                    "correct_answer": "Encrypt answer keys with AES-GCM inside an expiring client-held token.",
                    "model_answer": "Seal answers with AES-256-GCM + expiration timestamp and grade server-side.",
                    "rubric_criteria": [
                        "Clear system architecture",
                        "Prevents answer leakage before exam submission",
                    ],
                    "explanation": "Authenticated encryption avoids database overhead while protecting answer keys.",
                    "bloom_level": "Create",
                    "knowledge_dimension": "Procedural",
                    "bloom_rationale": "Requires synthesizing security and serverless constraints into a new design.",
                    "chapter": "Chapter 2: Security",
                    "topic": "Stateless Sessions",
                },
            ]

        return SimpleNamespace(
            output_text=json.dumps(
                {
                    "title": "Distributed Web Systems Reviewer",
                    "chapters": [
                        {"name": "Chapter 1: Web APIs", "topics": ["Status Codes", "Serverless Architecture"]},
                        {"name": "Chapter 2: Security", "topics": ["Stateless Sessions"]},
                    ],
                    "items": items,
                }
            )
        )


@pytest.fixture
def fake_genai(monkeypatch: pytest.MonkeyPatch) -> _FakeInteractions:
    fake_interactions = _FakeInteractions()
    fake_client = SimpleNamespace(interactions=fake_interactions)
    monkeypatch.setattr("aral.gemini_service.genai.Client", lambda api_key, **_: fake_client)
    return fake_interactions


def test_home_and_static_assets() -> None:
    client = TestClient(app)
    res = client.get("/")
    assert res.status_code == 200
    assert "/css/app.css" in res.text
    assert "/js/app.js" in res.text

    assert client.get("/css/app.css").status_code == 200
    assert client.get("/js/app.js").status_code == 200
    assert client.get("/favicon.svg").status_code == 200

    health = client.get("/api/health").json()
    assert health["status"] == "ok"
    assert health["gemini_configured"] is True
    assert health["session_key_configured"] is True
    assert TEST_SECRET not in json.dumps(health)


def test_extract_endpoint_and_limit() -> None:
    client = TestClient(app)
    res = client.post(
        "/api/extract",
        files=[
            (
                "files",
                (
                    "notes.md",
                    b"# Chapter 1: Web Architecture\nStateless APIs allow serverless platforms to scale seamlessly across cold starts and regions.",
                    "text/markdown",
                ),
            )
        ],
    )
    assert res.status_code == 200
    data = res.json()
    assert data["total_words"] >= 15
    assert "Chapter 1: Web Architecture" in data["chapters"]

    huge = client.post(
        "/api/extract",
        files=[("files", ("big.txt", b"x" * (4 * 1024 * 1024 + 512), "text/plain"))],
    )
    assert huge.status_code == 413


def test_exam_mode_security_submit_and_export(fake_genai: _FakeInteractions) -> None:
    client = TestClient(app)
    gen_res = client.post(
        "/api/generate",
        json={
            "source_text": "Chapter 1 covers HTTP status codes and serverless architecture. Chapter 2 designs stateless AES-GCM sessions.",
            "source_filenames": ["notes.md"],
            "method": "mixed",
            "study_mode": "exam",
            "difficulty": "medium",
            "question_count": 3,
            "bloom_levels": ["Remember", "Understand", "Create"],
            "knowledge_dimensions": ["Factual", "Conceptual", "Procedural"],
            "include_create_tasks": True,
        },
    )
    assert gen_res.status_code == 200
    payload = gen_res.json()
    token = payload["session_token"]

    # Exam mode must NEVER leak answers or explanations to client
    raw_json = json.dumps(payload["items"])
    assert "correct_answer" not in raw_json
    assert "correct_option_index" not in raw_json
    assert "401 signals missing" not in raw_json

    # Immediate checking and answer exports must return 403 in Exam mode
    check_res = client.post(
        "/api/quiz/check-answer",
        json={"session_token": token, "item_id": "item-1", "answer": 1},
    )
    assert check_res.status_code == 403

    eval_res = client.post(
        "/api/short-answer/evaluate",
        json={"session_token": token, "item_id": "item-3", "response_text": "My design"},
    )
    assert eval_res.status_code == 403

    premature_export = client.post(
        "/api/export",
        json={"session_token": token, "format": "markdown", "include_answers": True},
    )
    assert premature_export.status_code == 403

    # Submit complete exam
    mcq_idx = payload["items"][0]["options"].index("401 Unauthorized")
    submit_res = client.post(
        "/api/quiz/submit",
        json={
            "session_token": token,
            "answers": {
                "item-1": mcq_idx,
                "item-2": "False",
                "item-3": "Encrypt answers using AES-GCM inside a client token and grade on submit.",
            },
            "elapsed_seconds": 95,
        },
    )
    assert submit_res.status_code == 200
    submitted = submit_res.json()
    assert submitted["analytics"]["total_items"] == 3
    assert submitted["analytics"]["percentage"] > 80.0

    completed_token = submitted["completed_token"]

    # Exports now succeed with answers included
    docx_res = client.post(
        "/api/export",
        json={
            "session_token": completed_token,
            "format": "docx",
            "include_answers": True,
            "results": submitted["results"],
            "analytics": submitted["analytics"],
        },
    )
    assert docx_res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(docx_res.content), "r") as zf:
        assert "[Content_Types].xml" in zf.namelist()
        assert "word/document.xml" in zf.namelist()
        doc_root = ET.fromstring(zf.read("word/document.xml"))
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    full_doc_text = "".join(t.text or "" for t in doc_root.findall(f".//{w_ns}t"))
    assert "Answer Key & Explanations" in full_doc_text

    md_res = client.post(
        "/api/export",
        json={"session_token": completed_token, "format": "markdown", "include_answers": True},
    )
    assert md_res.status_code == 200
    assert "## Answer Key & Explanations" in md_res.text


def test_practice_mode_flashcards_and_clear(fake_genai: _FakeInteractions) -> None:
    client = TestClient(app)

    # Practice quiz
    gen_res = client.post(
        "/api/generate",
        json={
            "source_text": "Chapter 1 covers HTTP status codes and serverless architecture. Chapter 2 designs stateless AES-GCM sessions.",
            "method": "mixed",
            "study_mode": "practice",
            "question_count": 3,
        },
    )
    gen_json = gen_res.json()
    token = gen_json["session_token"]
    mcq_letter = chr(ord("A") + gen_json["items"][0]["options"].index("401 Unauthorized"))

    chk = client.post(
        "/api/quiz/check-answer",
        json={"session_token": token, "item_id": "item-1", "answer": mcq_letter},
    )
    assert chk.status_code == 200
    assert chk.json()["is_correct"] is True
    assert chk.json()["explanation"].startswith("Based on the uploaded document, ")

    ev = client.post(
        "/api/short-answer/evaluate",
        json={
            "session_token": token,
            "item_id": "item-3",
            "response_text": "Use AES-256-GCM to encrypt session keys.",
        },
    )
    assert ev.status_code == 200
    assert ev.json()["score_percent"] == 85.0

    # Flashcard reveal
    fc_gen = client.post(
        "/api/generate",
        json={
            "source_text": "CAP theorem governs distributed databases during network partitions with consistency or availability choices.",
            "method": "flashcards",
            "question_count": 3,
        },
    )
    fc_token = fc_gen.json()["session_token"]
    rev = client.post(
        "/api/flashcards/reveal",
        json={"session_token": fc_token, "item_id": "item-1"},
    )
    assert rev.status_code == 200
    assert "Consistency or Availability" in rev.json()["answer"]
    assert not rev.json()["explanation"].lower().startswith("based on the uploaded document")

    # Clear session
    clr = client.post("/api/session/clear", json={"session_token": token})
    assert clr.status_code == 200
    assert clr.json()["cleared"] is True
    assert clr.headers.get("cache-control") == "no-store"


def test_submit_without_elapsed_seconds_does_not_crash(fake_genai: _FakeInteractions) -> None:
    client = TestClient(app)
    gen_res = client.post(
        "/api/generate",
        json={
            "source_text": "Chapter 1 covers HTTP status codes and serverless architecture. Chapter 2 designs stateless AES-GCM sessions.",
            "method": "mixed",
            "study_mode": "practice",
            "question_count": 3,
        },
    )
    gen_json = gen_res.json()
    token = gen_json["session_token"]
    mcq_idx = gen_json["items"][0]["options"].index("401 Unauthorized")
    sub = client.post(
        "/api/quiz/submit",
        json={"session_token": token, "answers": {"item-1": mcq_idx}},
    )
    assert sub.status_code == 200
    assert sub.json()["analytics"]["elapsed_seconds"] is None


def test_sample_section_text_covers_start_middle_and_end() -> None:
    from aral.gemini_service import _sample_section_text

    pages = [
        f"[Page {idx}]\nChapter {idx} content discussing unique topic_{idx} in detail. " + ("word " * 320)
        for idx in range(1, 31)
    ]
    full_doc = "\n\n".join(pages)
    sampled = _sample_section_text(full_doc, max_chars=16_000)
    assert len(sampled) <= 16_000
    assert "topic_1 " in sampled
    assert "topic_15 " in sampled or "topic_16 " in sampled
    assert "topic_30 " in sampled

    four_pages = "\n\n".join(
        f"[Page {i}]\nChapter {i}: Core Subject {i}\n" + ("concept detail " * 190)
        for i in range(1, 5)
    )
    sampled_4p = _sample_section_text(four_pages, max_chars=9_000)
    assert len(sampled_4p) <= 9_000
    for i in range(1, 5):
        assert f"Chapter {i}: Core Subject {i}" in sampled_4p


def test_sequential_multi_doc_queue_and_compact_density(monkeypatch: pytest.MonkeyPatch) -> None:
    from aral.gemini_service import _auto_targets_for_text

    # Compact 1-page study sheet (~210 words, 18 bullet definitions) must NOT be capped low
    compact_one_page = "[Page 1]\n" + "\n".join(
        f"- Term_{i}: Concise academic definition explaining core principle {i} in practice."
        for i in range(1, 20)
    )
    target_1p, min_1p = _auto_targets_for_text(compact_one_page, queue_total_units=1)
    assert target_1p >= 38
    assert min_1p == 35

    call_idx = 0

    class _QueueFakeInteractions:
        def create(self, **kwargs: Any) -> SimpleNamespace:
            nonlocal call_idx
            call_idx += 1
            prompt = str(kwargs.get("input", ""))
            if call_idx == 1:
                batch_items = [
                    {
                        "item_type": "multiple_choice",
                        "prompt": "What protocol operates at Layer 4 for reliable byte streams?",
                        "options": ["TCP", "UDP", "ICMP", "ARP"],
                        "correct_option_index": 0,
                        "explanation": "TCP provides reliable connection-oriented transport.",
                        "bloom_level": "Remember",
                        "knowledge_dimension": "Factual",
                        "chapter": "Doc 1: Transport Layer",
                        "topic": "TCP",
                    },
                    {
                        "item_type": "multiple_choice",
                        "prompt": "How many packets complete a standard TCP handshake?",
                        "options": ["Two packets", "Three packets", "Four packets", "Five packets"],
                        "correct_option_index": 1,
                        "explanation": "SYN, SYN-ACK, and ACK complete the 3-way handshake.",
                        "bloom_level": "Understand",
                        "knowledge_dimension": "Procedural",
                        "chapter": "Doc 1: Transport Layer",
                        "topic": "Handshake",
                    },
                ]
                ch_name = "Doc 1: Transport Layer"
            else:
                assert "<already_covered_questions>" in prompt
                batch_items = [
                    # Intentional duplicate of Doc 1 item-1 — must be deduplicated!
                    {
                        "item_type": "multiple_choice",
                        "prompt": "What protocol operates at Layer 4 for reliable byte streams?",
                        "options": ["TCP", "UDP", "ICMP", "ARP"],
                        "correct_option_index": 0,
                        "explanation": "Duplicate check.",
                        "bloom_level": "Remember",
                        "knowledge_dimension": "Factual",
                        "chapter": "Doc 1: Transport Layer",
                        "topic": "TCP",
                    },
                    {
                        "item_type": "multiple_choice",
                        "prompt": "Which record maps a domain name to an IPv6 address?",
                        "options": ["A record", "CNAME record", "AAAA record", "MX record"],
                        "correct_option_index": 2,
                        "explanation": "AAAA records map hostnames to 128-bit IPv6 addresses.",
                        "bloom_level": "Remember",
                        "knowledge_dimension": "Factual",
                        "chapter": "Doc 2: Application DNS",
                        "topic": "DNS Records",
                    },
                ]
                ch_name = "Doc 2: Application DNS"

            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "title": "Computer Networks Handout",
                        "chapters": [{"name": ch_name, "topics": ["Core"]}],
                        "items": batch_items,
                    }
                )
            )

    fake_client = SimpleNamespace(interactions=_QueueFakeInteractions())
    monkeypatch.setattr("aral.gemini_service.genai.Client", lambda api_key, **_: fake_client)

    client = TestClient(app)
    ext = client.post(
        "/api/extract",
        files=[
            ("files", ("doc1.md", b"# Transport\nTCP uses a three-way handshake for reliable delivery across networks.", "text/markdown")),
            ("files", ("doc2.md", b"# DNS\nAAAA records resolve domain names to 128-bit IPv6 network addresses.", "text/markdown")),
        ],
    )
    assert ext.status_code == 200
    docs = ext.json()["documents"]
    assert len(docs) == 2
    assert "=== SOURCE: doc1.md ===" in docs[0]["extracted_text"]
    assert "=== SOURCE: doc2.md ===" in docs[1]["extracted_text"]

    # Step 1 of sequential queue (Doc 1)
    step1 = client.post(
        "/api/generate",
        json={
            "source_text": docs[0]["extracted_text"],
            "source_filenames": ["doc1.md"],
            "method": "multiple_choice",
            "study_mode": "exam",
            "auto_count": True,
            "is_final_chunk": False,
            "queue_total_units": 2,
            "total_uploaded_words": 40,
        },
    )
    assert step1.status_code == 200
    s1_data = step1.json()
    assert len(s1_data["items"]) == 2
    assert "correct_answer" not in json.dumps(s1_data["items"])

    # Step 2 of sequential queue (Doc 2 appended to Step 1 token)
    step2 = client.post(
        "/api/generate",
        json={
            "source_text": docs[1]["extracted_text"],
            "source_filenames": ["doc2.md"],
            "method": "multiple_choice",
            "study_mode": "exam",
            "auto_count": True,
            "append_to_token": s1_data["session_token"],
            "is_final_chunk": True,
            "queue_total_units": 2,
            "total_uploaded_words": 40,
        },
    )
    assert step2.status_code == 200
    s2_data = step2.json()
    # 2 from Doc 1 + 1 unique from Doc 2 (duplicate dropped) = 3 sequentially numbered items
    assert [it["id"] for it in s2_data["items"]] == ["item-1", "item-2", "item-3"]
    assert len(s2_data["chapters"]) == 2
    assert "correct_answer" not in json.dumps(s2_data["items"])


def test_compact_wire_schema_decoding(monkeypatch: pytest.MonkeyPatch) -> None:
    class _CompactFakeInteractions:
        def create(self, **kwargs: Any) -> SimpleNamespace:
            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "title": "IT Service Management Reviewer",
                        "chapters": [{"name": "Chapter 1: ITIL Service Value System", "topics": ["Governance"]}],
                        "items": [
                            {
                                "q": "Which ITIL practice restores normal service operation as fast as possible?",
                                "o": ["Incident Management", "Problem Management", "Change Enablement", "Release Management"],
                                "a": 0,
                                "e": "Incident Management minimizes disruption by restoring normal service quickly.",
                                "b": "Remember",
                                "k": "Factual",
                                "c": 0,
                                "t": "Incident Management",
                            }
                        ],
                    }
                )
            )

    fake_client = SimpleNamespace(interactions=_CompactFakeInteractions())
    monkeypatch.setattr("aral.gemini_service.genai.Client", lambda api_key, **_: fake_client)

    client = TestClient(app)
    res = client.post(
        "/api/generate",
        json={
            "source_text": "ITIL 4 Service Value System includes Incident Management, Problem Management, and Change Enablement.",
            "source_filenames": ["itsm.pdf"],
            "method": "multiple_choice",
            "study_mode": "practice",
            "auto_count": True,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert len(data["items"]) == 1
    assert data["items"][0]["chapter"] == "Chapter 1: ITIL Service Value System"
    assert "Incident Management" in data["items"][0]["options"]


def test_doc_time_budget_gives_slow_first_attempt_room() -> None:
    from aral.gemini_service import _allocate_doc_budget

    # Two equal documents sharing ~29s: each gets ~14.5s and a first attempt well above the old 11.7s cap.
    budget, cap = _allocate_doc_budget(29.0, 9000, 18000)
    assert 14.0 <= budget <= 14.6
    assert cap > 12.0
    # Single document uses nearly the whole window.
    budget1, cap1 = _allocate_doc_budget(29.0, 9000, 9000)
    assert budget1 == 29.0
    assert cap1 <= 22.0


def test_backend_internal_multi_doc_queue_and_ratelimit_mapping(monkeypatch: pytest.MonkeyPatch) -> None:
    from aral.gemini_service import _FALLBACK_MODELS, _friendly_gemini_error

    assert "gemini-4-hydrogen" not in _FALLBACK_MODELS
    assert "gemini-4-argon" not in _FALLBACK_MODELS

    class RateLimitError(Exception):
        status_code = 429

    mapped = _friendly_gemini_error(RateLimitError("Too many requests"))
    assert "busy right now" in mapped.message

    calls: list[dict[str, Any]] = []

    class _BackendQueueFake:
        def create(self, **kwargs: Any) -> SimpleNamespace:
            calls.append(kwargs)
            idx = len(calls)
            q_text = (
                "How does TCP sliding window regulate segment transmission?"
                if idx == 1
                else "How do DNS AAAA resource records map IPv6 hostnames?"
            )
            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "title": "Combined Course Reviewer",
                        "chapters": [{"name": f"Chapter {idx}", "topics": [f"Topic {idx}"]}],
                        "items": [
                            {
                                "q": q_text,
                                "o": ["Choice A", "Choice B", "Choice C", "Choice D"],
                                "a": 0,
                                "e": "Grounded in document.",
                                "b": "Understand",
                                "k": "Conceptual",
                                "c": 0,
                                "t": f"Topic {idx}",
                            }
                        ],
                    }
                )
            )

    fake_client = SimpleNamespace(interactions=_BackendQueueFake())
    monkeypatch.setattr("aral.gemini_service.genai.Client", lambda api_key, **_: fake_client)

    combined = (
        "=== SOURCE: handout1.pdf ===\n[Page 1]\nFirst handout covering transport protocols and flow control.\n\n"
        "=== SOURCE: handout2.pdf ===\n[Page 1]\nSecond handout covering DNS resolution and IPv6 addressing."
    )
    client = TestClient(app)
    res = client.post(
        "/api/generate",
        json={
            "source_text": combined,
            "source_filenames": ["handout1.pdf", "handout2.pdf"],
            "method": "multiple_choice",
            "study_mode": "practice",
            "auto_count": True,
            "randomize_order": False,
        },
    )
    assert res.status_code == 200
    assert len(calls) == 2
    assert calls[0]["model"] != calls[1]["model"]
    body = res.json()
    assert len(body["items"]) == 2
    assert body["items"][0]["chapter"] == "Chapter 1"
    assert body["items"][1]["chapter"] == "Chapter 2"


def test_dense_single_handout_splits_across_parallel_buckets() -> None:
    from aral.gemini_service import _expand_dense_single_doc

    medium_doc = "=== SOURCE: big_handout.pdf ===\n" + "\n\n".join(
        f"[Page {p}]\nSection {p}: " + ("Detailed academic explanation covering protocol behavior. " * 22)
        for p in range(1, 6)
    )
    segs = _expand_dense_single_doc(medium_doc)
    assert len(segs) == 2

    huge_doc = "=== SOURCE: huge_handout.pdf ===\n" + "\n\n".join(
        f"[Page {p}]\nSection {p}: " + ("Comprehensive systems architecture discussion and examples. " * 35)
        for p in range(1, 10)
    )
    huge_segs = _expand_dense_single_doc(huge_doc)
    assert len(huge_segs) == 3


def test_feedback_resend_and_smtp_without_email_exposure(monkeypatch: pytest.MonkeyPatch) -> None:
    secret_inbox = "private-owner-inbox@example.com"
    monkeypatch.setenv("FEEDBACK_TO_EMAIL", secret_inbox)
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key_123")

    captured: list[dict[str, Any]] = []

    class _FakeResp:
        status = 200

        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

    def fake_urlopen(req: Any, timeout: int = 10) -> _FakeResp:
        captured.append(
            {
                "url": req.full_url,
                "body": json.loads(req.data.decode("utf-8")),
                "timeout": timeout,
            }
        )
        return _FakeResp()

    monkeypatch.setattr("aral.feedback_mailer.urllib.request.urlopen", fake_urlopen)

    client = TestClient(app)
    landing = client.get("/")
    assert landing.status_code == 200
    assert "Sample item" not in landing.text
    assert "How many continents" not in landing.text
    assert 'id="hero-preview-stage"' in landing.text
    assert 'data-preview-tab="mixed"' in landing.text
    assert 'data-quick-method="mixed"' in landing.text
    assert secret_inbox not in landing.text
    assert "Message as a Learner" in landing.text
    assert 'id="nav-feedback-btn"' in landing.text

    res = client.post("/api/feedback", json={"comment": "Great practice quizzes!"})
    assert res.status_code == 200
    data = res.json()
    assert data["sent"] is True
    assert data["sender_label"] == "Message as a Learner"
    assert secret_inbox not in json.dumps(data)
    assert len(captured) == 1
    assert captured[0]["body"]["to"] == [secret_inbox]
    assert captured[0]["body"]["subject"] == "[ARAL] Message as a Learner"
    assert "Message as a Learner" in captured[0]["body"]["text"]
    assert "Great practice quizzes!" in captured[0]["body"]["text"]

    # Fallback to SMTP when Resend key is absent
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setenv("SMTP_USER", "sender@example.com")
    monkeypatch.setenv("SMTP_PASS", "app-pass-xyz")
    smtp_sent: list[Any] = []

    class _FakeSmtp:
        def __init__(self, host: str, port: int, timeout: int = 10) -> None:
            self.host = host
            self.port = port

        def __enter__(self) -> _FakeSmtp:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def ehlo(self) -> None:
            return None

        def starttls(self) -> None:
            return None

        def login(self, user: str, pwd: str) -> None:
            assert user == "sender@example.com"
            assert pwd == "app-pass-xyz"

        def send_message(self, msg: Any) -> None:
            smtp_sent.append(msg)

    monkeypatch.setattr("aral.feedback_mailer.smtplib.SMTP", _FakeSmtp)
    smtp_res = client.post("/api/feedback", json={"comment": "Love the flashcard mode."})
    assert smtp_res.status_code == 200
    assert len(smtp_sent) == 1
    assert smtp_sent[0]["To"] == secret_inbox
    assert "Message as a Learner" in smtp_sent[0].get_content()

    # Reject short/empty comments and return 503 if unconfigured (without leaking config)
    bad = client.post("/api/feedback", json={"comment": "hi"})
    assert bad.status_code == 422

    monkeypatch.delenv("FEEDBACK_TO_EMAIL", raising=False)
    unconfigured = client.post("/api/feedback", json={"comment": "Another test comment"})
    assert unconfigured.status_code == 503
    assert secret_inbox not in unconfigured.text


def test_mcq_options_jumbled_evenly_and_explanation_grounded(monkeypatch: pytest.MonkeyPatch) -> None:
    from aral.config import Settings
    from aral.gemini_service import generate_reviewer
    from aral.schemas import GenerateRequest

    distinct_prompts = [
        "Which coordinate marks the lower-left texture corner?",
        "What buffer tracks pixel distance from the camera?",
        "How many vertices define one rasterized triangle?",
        "Which shader stage runs once per triangle vertex?",
        "What matrix moves geometry from local space to world space?",
        "Which blending mode multiplies fragment alpha over background color?",
        "What vector stands perpendicular to a surface polygon?",
        "Which filter interpolates texels smoothly across magnified faces?",
    ]
    biased_items = [
        {
            "item_type": "multiple_choice",
            "prompt": distinct_prompts[i],
            "options": [f"Correct {i}", "Wrong 1", "Wrong 2", "Wrong 3"],
            "correct_option_index": 0,
            "explanation": "Texture coordinates start at (0,0) for the lower-left corner. More extra detail ignored.",
            "bloom_level": "Remember",
            "knowledge_dimension": "Factual",
            "chapter": "Chapter 1",
            "topic": f"Topic {i}",
        }
        for i in range(8)
    ]

    class _BiasedFake:
        def create(self, **kwargs: Any) -> SimpleNamespace:
            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "title": "Graphics Notes",
                        "chapters": [{"name": "Chapter 1", "topics": ["Coordinates"]}],
                        "items": biased_items,
                    }
                )
            )

    fake_client = SimpleNamespace(interactions=_BiasedFake())
    req = GenerateRequest(
        source_text="Texture coordinates start at (0,0) for the lower-left corner across all shaders. " * 3,
        method="multiple_choice",
        question_count=8,
        auto_count=False,
    )
    settings = Settings(gemini_api_key="k", gemini_model="gemini-3.5-flash-lite", session_encryption_key=TEST_SECRET)
    _, _, items = generate_reviewer(req, settings, client=fake_client)

    assert len(items) == 8
    counts = {0: 0, 1: 0, 2: 0, 3: 0}
    for idx, it in enumerate(items):
        assert it.correct_option_index is not None
        counts[it.correct_option_index] += 1
        assert it.options[it.correct_option_index] == f"Correct {idx}"
        assert it.explanation == "Based on the uploaded document, texture coordinates start at (0,0) for the lower-left corner."
    assert counts == {0: 2, 1: 2, 2: 2, 3: 2}
