"""FastAPI entry point for ARAL (Vercel zero-config Python 3.14 deployment)."""

from __future__ import annotations

import random
import re
import threading
import time
import uuid
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from aral import evaluator, exporter, feedback_mailer, gemini_service
from aral.config import AralError, ForbiddenActionError, get_settings
from aral.extractor import extract_uploaded_files
from aral.schemas import (
    BLOOM_LEVELS,
    KNOWLEDGE_DIMENSIONS,
    CheckAnswerRequest,
    CheckAnswerResponse,
    ClearSessionRequest,
    ClearSessionResponse,
    EvaluatedItem,
    ExportRequest,
    ExtractResponse,
    FeedbackRequest,
    FeedbackResponse,
    FlashcardRevealRequest,
    FlashcardRevealResponse,
    GenerateRequest,
    GenerateResponse,
    QuizSubmitRequest,
    QuizSubmitResponse,
    RetryIncorrectRequest,
    SecretReviewerItem,
    SessionPayload,
    ShortAnswerEvaluateRequest,
    ShortAnswerEvaluateResponse,
    to_public_item,
)
from aral.security import open_session, seal_session

BASE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = BASE_DIR / "templates"
PUBLIC_DIR = BASE_DIR / "public"

METHODS_METADATA: list[dict[str, str]] = [
    {
        "id": "multiple_choice",
        "title": "Multiple Choice",
        "subtitle": "Pick the best answer from 4 choices.",
        "badge": "4 Options",
    },
    {
        "id": "flashcards",
        "title": "Flashcards",
        "subtitle": "Flip cards to test your recall.",
        "badge": "Flip Cards",
    },
    {
        "id": "true_false",
        "title": "True or False",
        "subtitle": "Quick checks on key facts.",
        "badge": "Quick Check",
    },
    {
        "id": "identification",
        "title": "Identification",
        "subtitle": "Type the exact term or concept.",
        "badge": "Type Answer",
    },
    {
        "id": "fill_in_the_blanks",
        "title": "Fill in the Blanks",
        "subtitle": "Complete missing words in sentences.",
        "badge": "Fill Blank",
    },
    {
        "id": "short_answer",
        "title": "Short Answer",
        "subtitle": "Write explanations in your own words.",
        "badge": "Written",
    },
    {
        "id": "mixed",
        "title": "Mixed Quiz",
        "subtitle": "A mix of all question types.",
        "badge": "All Formats",
    },
]

app = FastAPI(
    title="ARAL — AI Study Reviewer",
    description="Anonymous, Vercel-native AI study reviewer powered by Gemini and Revised Bloom's Taxonomy (2001).",
    version="1.0.0",
)

templates = Jinja2Templates(directory=str(TEMPLATES_DIR))

_CSP_HEADER = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next: Any) -> Response:
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    response.headers.setdefault("Content-Security-Policy", _CSP_HEADER)
    return response


class _SlidingWindowRateLimiter:
    """Thread-safe per-IP sliding-window rate limiter with bounded bucket count."""

    def __init__(self, max_buckets: int = 2048) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._max_buckets = max_buckets

    def check(self, key: str, *, limit: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            if key not in self._buckets and len(self._buckets) >= self._max_buckets:
                stale_keys = [k for k, q in self._buckets.items() if not q or q[-1] < cutoff]
                for k in stale_keys:
                    del self._buckets[k]
                if len(self._buckets) >= self._max_buckets:
                    oldest = next(iter(self._buckets))
                    del self._buckets[oldest]

            dq = self._buckets[key]
            while dq and dq[0] < cutoff:
                dq.popleft()
            if len(dq) >= limit:
                raise AralError(
                    "Too many requests in a short period. Please wait a minute and try again.",
                    status_code=429,
                    code="rate_limited",
                )
            dq.append(now)


_rate_limiter = _SlidingWindowRateLimiter()


def _client_ip(request: Request) -> str:
    vercel_ip = request.headers.get("x-vercel-forwarded-for", "").strip()
    if vercel_ip:
        return vercel_ip.split(",")[0].strip()
    real_ip = request.headers.get("x-real-ip", "").strip()
    if real_ip:
        return real_ip
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


def _enforce_rate_limit(request: Request, scope: str, *, limit: int, window_seconds: int = 60) -> None:
    ip = _client_ip(request)
    _rate_limiter.check(f"{scope}:{ip}", limit=limit, window_seconds=window_seconds)


@app.exception_handler(AralError)
async def handle_aral_error(_request: Request, exc: AralError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "code": exc.code},
    )


def _find_item(session: SessionPayload, item_id: str) -> SecretReviewerItem:
    for item in session.items:
        if item.id == item_id:
            return item
    raise HTTPException(status_code=404, detail="Question or card not found in this session.")


def _safe_filename(title: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", (title or "aral-reviewer")).strip("-").lower()
    return slug[:60] or "aral-reviewer"


@app.get("/", response_class=HTMLResponse)
async def home(request: Request) -> HTMLResponse:
    settings = get_settings()
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "methods": METHODS_METADATA,
            "bloom_levels": list(BLOOM_LEVELS),
            "knowledge_dimensions": list(KNOWLEDGE_DIMENSIONS),
            "max_upload_bytes": settings.max_upload_bytes,
            "max_upload_mb": round(settings.max_upload_bytes / (1024 * 1024), 1),
            "max_files": settings.max_files,
        },
    )


@app.get("/api/health")
async def health() -> dict[str, Any]:
    settings = get_settings()
    return {
        "status": "ok",
        "gemini_configured": bool(settings.gemini_api_key),
        "session_key_configured": len(settings.session_encryption_key) >= 16,
        "model": settings.gemini_model,
        "max_upload_bytes": settings.max_upload_bytes,
    }


@app.post("/api/extract", response_model=ExtractResponse)
async def extract_documents(request: Request, files: list[UploadFile] = File(...)) -> ExtractResponse:
    _enforce_rate_limit(request, "extract", limit=20)
    settings = get_settings()
    return await extract_uploaded_files(
        files,
        max_bytes=settings.max_upload_bytes,
        max_files=settings.max_files,
        max_chars=settings.max_source_chars,
    )


@app.post("/api/generate", response_model=GenerateResponse)
def generate_study_reviewer(request: Request, payload: GenerateRequest) -> GenerateResponse:
    _enforce_rate_limit(request, "generate", limit=30)
    settings = get_settings()

    prev_session: SessionPayload | None = None
    if payload.append_to_token:
        prev_session = open_session(payload.append_to_token, settings.session_encryption_key)

    title, new_chapters, new_items = gemini_service.generate_reviewer(
        payload,
        settings,
        existing_items=prev_session.items if prev_session else None,
    )

    if prev_session is not None:
        merged_filenames = list(
            dict.fromkeys([*prev_session.source_filenames, *payload.source_filenames])
        )
        chapter_map: dict[str, Any] = {ch.name.casefold(): ch for ch in prev_session.chapters}
        merged_chapters = list(prev_session.chapters)
        for ch in new_chapters:
            key = ch.name.casefold()
            if key in chapter_map:
                existing_ch = chapter_map[key]
                combined_topics = list(dict.fromkeys([*existing_ch.topics, *ch.topics]))
                updated_ch = existing_ch.model_copy(update={"topics": combined_topics})
                chapter_map[key] = updated_ch
                merged_chapters = [
                    updated_ch if c.name.casefold() == key else c for c in merged_chapters
                ]
            else:
                chapter_map[key] = ch
                merged_chapters.append(ch)

        merged_items = [*prev_session.items, *new_items]
        if payload.is_final_chunk and payload.randomize_order and len(merged_items) > 1:
            random.shuffle(merged_items)
        merged_items = [
            item.model_copy(update={"id": f"item-{idx}"})
            for idx, item in enumerate(merged_items, start=1)
        ]

        combined_excerpt = (
            f"{prev_session.source_excerpt[:2400]}\n\n{payload.source_text[:1800]}".strip()
        )[:4200]
        final_title = (
            prev_session.title
            if prev_session.title and prev_session.title != "Study Reviewer"
            else title
        )
        session = SessionPayload(
            session_id=prev_session.session_id,
            title=final_title,
            method=prev_session.method,
            study_mode=prev_session.study_mode,
            difficulty=prev_session.difficulty,
            source_filenames=merged_filenames,
            source_excerpt=combined_excerpt,
            chapters=merged_chapters,
            items=merged_items,
            completed=False,
        )
    else:
        session = SessionPayload(
            session_id=uuid.uuid4().hex[:12],
            title=title,
            method=payload.method,
            study_mode=payload.study_mode,
            difficulty=payload.difficulty,
            source_filenames=payload.source_filenames,
            source_excerpt=payload.source_text[:4000],
            chapters=new_chapters,
            items=new_items,
            completed=False,
        )

    token, expires_at = seal_session(
        session, settings.session_encryption_key, settings.session_ttl_seconds
    )

    return GenerateResponse(
        session_token=token,
        expires_at=expires_at,
        session_id=session.session_id,
        title=session.title,
        method=session.method,
        study_mode=session.study_mode,
        difficulty=session.difficulty,
        chapters=session.chapters,
        items=[to_public_item(item) for item in session.items],
        total_points=sum(item.points for item in session.items),
    )


@app.post("/api/flashcards/reveal", response_model=FlashcardRevealResponse)
def reveal_flashcard(req: FlashcardRevealRequest) -> FlashcardRevealResponse:
    settings = get_settings()
    session = open_session(req.session_token, settings.session_encryption_key)
    item = _find_item(session, req.item_id)
    if item.item_type != "flashcard":
        raise ForbiddenActionError("Only flashcard items can be revealed with this endpoint.")

    return FlashcardRevealResponse(
        item_id=item.id,
        answer=item.correct_answer,
        explanation=item.explanation,
        key_takeaway=item.key_takeaway,
        bloom_level=item.bloom_level,
        knowledge_dimension=item.knowledge_dimension,
        bloom_rationale=item.bloom_rationale,
        chapter=item.chapter,
        topic=item.topic,
    )


@app.post("/api/quiz/check-answer", response_model=CheckAnswerResponse)
def check_practice_answer(req: CheckAnswerRequest) -> CheckAnswerResponse:
    settings = get_settings()
    session = open_session(req.session_token, settings.session_encryption_key)
    if session.study_mode != "practice":
        raise ForbiddenActionError(
            "Answer checking is locked during Exam mode. Submit the exam to view results."
        )

    item = _find_item(session, req.item_id)
    if item.item_type in ("short_answer", "create_task", "flashcard"):
        raise AralError(
            "Use the short-answer evaluation or flashcard reveal endpoint for this item.",
            status_code=400,
            code="unsupported_check_type",
        )

    is_correct, score_pct, user_display = evaluator.grade_objective_item(item, req.answer)
    return CheckAnswerResponse(
        item_id=item.id,
        is_correct=is_correct,
        score_percent=score_pct,
        user_answer_display=user_display,
        correct_answer=item.correct_answer,
        explanation=item.explanation,
        bloom_level=item.bloom_level,
        knowledge_dimension=item.knowledge_dimension,
        bloom_rationale=item.bloom_rationale,
        chapter=item.chapter,
        topic=item.topic,
    )


@app.post("/api/short-answer/evaluate", response_model=ShortAnswerEvaluateResponse)
def evaluate_short_answer(request: Request, req: ShortAnswerEvaluateRequest) -> ShortAnswerEvaluateResponse:
    _enforce_rate_limit(request, "evaluate", limit=25)
    settings = get_settings()
    session = open_session(req.session_token, settings.session_encryption_key)
    if session.study_mode == "exam" and not session.completed:
        raise ForbiddenActionError(
            "AI response feedback is locked during Exam mode until you submit."
        )

    item = _find_item(session, req.item_id)
    if item.item_type not in ("short_answer", "create_task"):
        raise AralError(
            "This item is objective and does not use short-answer evaluation.",
            status_code=400,
            code="unsupported_eval_type",
        )

    evaluated_map = gemini_service.evaluate_short_answers(
        [(item, req.response_text.strip())],
        session.source_excerpt,
        settings,
    )
    ev = evaluated_map[item.id]
    return ShortAnswerEvaluateResponse(
        item_id=ev.id,
        score_percent=ev.score_percent,
        verdict=ev.verdict,
        rubric_breakdown=ev.rubric_breakdown,
        strengths=ev.strengths,
        missing_concepts=ev.missing_concepts,
        feedback=ev.feedback,
        model_answer=ev.model_answer,
        explanation=ev.explanation,
        bloom_level=ev.bloom_level,
        knowledge_dimension=ev.knowledge_dimension,
        bloom_rationale=ev.bloom_rationale,
        chapter=ev.chapter,
        topic=ev.topic,
    )


@app.post("/api/quiz/submit", response_model=QuizSubmitResponse)
def submit_quiz(request: Request, req: QuizSubmitRequest) -> QuizSubmitResponse:
    _enforce_rate_limit(request, "submit", limit=15)
    settings = get_settings()
    session = open_session(req.session_token, settings.session_encryption_key)

    subjective_pairs: list[tuple[SecretReviewerItem, str]] = []
    preliminary: dict[str, EvaluatedItem] = {}

    for item in session.items:
        raw_ans = req.answers.get(item.id)
        if item.item_type in ("short_answer", "create_task"):
            resp_text = str(raw_ans).strip() if raw_ans is not None else ""
            if resp_text:
                subjective_pairs.append((item, resp_text))
            else:
                preliminary[item.id] = evaluator.evaluate_blank_subjective(item)
        elif item.item_type == "flashcard":
            rating = str(raw_ans or "").strip().lower()
            if rating == "mastered":
                verdict, pct, pts, disp = "correct", 100.0, float(item.points), "Mastered"
            elif rating == "review":
                verdict, pct, pts, disp = "incorrect", 0.0, 0.0, "Needs Review"
            else:
                verdict, pct, pts, disp = "incorrect", 0.0, 0.0, "No answer provided"
            preliminary[item.id] = EvaluatedItem(
                id=item.id,
                item_type=item.item_type,
                prompt=item.prompt,
                options=[],
                user_answer_display=disp,
                verdict=verdict,
                score_percent=pct,
                earned_points=pts,
                max_points=item.points,
                correct_answer=item.correct_answer,
                model_answer=item.key_takeaway,
                explanation=item.explanation,
                bloom_level=item.bloom_level,
                knowledge_dimension=item.knowledge_dimension,
                bloom_rationale=item.bloom_rationale,
                chapter=item.chapter,
                topic=item.topic,
            )
        else:
            is_correct, score_pct, user_display = evaluator.grade_objective_item(item, raw_ans)
            preliminary[item.id] = EvaluatedItem(
                id=item.id,
                item_type=item.item_type,
                prompt=item.prompt,
                options=item.options,
                user_answer_display=user_display,
                verdict="correct" if is_correct else "incorrect",
                score_percent=score_pct,
                earned_points=float(item.points) if is_correct else 0.0,
                max_points=item.points,
                correct_answer=item.correct_answer,
                explanation=item.explanation,
                bloom_level=item.bloom_level,
                knowledge_dimension=item.knowledge_dimension,
                bloom_rationale=item.bloom_rationale,
                chapter=item.chapter,
                topic=item.topic,
            )

    if subjective_pairs:
        ai_results = gemini_service.evaluate_short_answers(
            subjective_pairs, session.source_excerpt, settings
        )
        preliminary.update(ai_results)

    ordered_results = [preliminary[item.id] for item in session.items]
    clamped_elapsed = req.elapsed_seconds
    if clamped_elapsed is not None and session.iat > 0:
        max_elapsed = max(1, int(time.time()) - session.iat + 5)
        clamped_elapsed = min(clamped_elapsed, max_elapsed)
    analytics = evaluator.compute_analytics(ordered_results, elapsed_seconds=clamped_elapsed)

    completed_session = session.model_copy(update={"completed": True})
    completed_token, expires_at = seal_session(
        completed_session,
        settings.session_encryption_key,
        settings.session_ttl_seconds,
    )

    return QuizSubmitResponse(
        completed_token=completed_token,
        expires_at=expires_at,
        analytics=analytics,
        results=ordered_results,
    )


@app.post("/api/export")
def export_reviewer(req: ExportRequest) -> Response:
    settings = get_settings()
    session = open_session(req.session_token, settings.session_encryption_key)
    if req.include_answers and session.study_mode == "exam" and not session.completed:
        raise ForbiddenActionError(
            "Answer keys cannot be exported during an active Exam until submission."
        )

    slug = _safe_filename(session.title)
    if req.format == "docx":
        data = exporter.build_docx(
            session,
            include_answers=req.include_answers,
            results=req.results,
            analytics=req.analytics,
        )
        return Response(
            content=data,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={
                "Content-Disposition": f'attachment; filename="{slug}.docx"',
                "Cache-Control": "no-store",
            },
        )

    md_text = exporter.build_markdown(
        session,
        include_answers=req.include_answers,
        results=req.results,
        analytics=req.analytics,
    )
    return Response(
        content=md_text.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{slug}.md"',
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/quiz/retry-incorrect", response_model=GenerateResponse)
def retry_incorrect_items(req: RetryIncorrectRequest) -> GenerateResponse:
    """Create a focused Practice session containing only missed/partial items."""
    settings = get_settings()
    session = open_session(req.session_token, settings.session_encryption_key)
    if session.study_mode == "exam" and not session.completed:
        raise ForbiddenActionError("Finish and submit the exam before retrying missed items.")

    wanted = set(req.incorrect_item_ids)
    filtered = [item for item in session.items if item.id in wanted]
    if not filtered:
        raise HTTPException(status_code=404, detail="No matching items found to retry.")

    retry_items = [
        item.model_copy(update={"id": f"item-{idx}"})
        for idx, item in enumerate(filtered, start=1)
    ]
    retry_session = SessionPayload(
        session_id=uuid.uuid4().hex[:12],
        title=f"{session.title} (Retry Focus)",
        method=session.method,
        study_mode="practice",
        difficulty=session.difficulty,
        source_filenames=session.source_filenames,
        source_excerpt=session.source_excerpt,
        chapters=session.chapters,
        items=retry_items,
        completed=False,
    )
    token, expires_at = seal_session(
        retry_session, settings.session_encryption_key, settings.session_ttl_seconds
    )
    return GenerateResponse(
        session_token=token,
        expires_at=expires_at,
        session_id=retry_session.session_id,
        title=retry_session.title,
        method=retry_session.method,
        study_mode=retry_session.study_mode,
        difficulty=retry_session.difficulty,
        chapters=retry_session.chapters,
        items=[to_public_item(item) for item in retry_session.items],
        total_points=sum(item.points for item in retry_session.items),
    )


@app.post("/api/session/clear", response_model=ClearSessionResponse)
def clear_session(_req: ClearSessionRequest | None = None) -> JSONResponse:
    return JSONResponse(
        content=ClearSessionResponse().model_dump(),
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/feedback", response_model=FeedbackResponse)
def submit_feedback(request: Request, req: FeedbackRequest) -> FeedbackResponse:
    """Forward an anonymous learner comment to the configured inbox without exposing it."""
    _enforce_rate_limit(request, "feedback", limit=5, window_seconds=300)
    settings = get_settings()
    feedback_mailer.send_learner_feedback(req.comment, settings)
    return FeedbackResponse()


# Local parity with Vercel's automatic public/ Edge CDN routing
if (PUBLIC_DIR / "css").is_dir():
    app.mount("/css", StaticFiles(directory=str(PUBLIC_DIR / "css")), name="css")
if (PUBLIC_DIR / "js").is_dir():
    app.mount("/js", StaticFiles(directory=str(PUBLIC_DIR / "js")), name="js")


@app.get("/favicon.svg", include_in_schema=False)
async def favicon() -> Response:
    svg_path = PUBLIC_DIR / "favicon.svg"
    if not svg_path.is_file():
        raise HTTPException(status_code=404)
    return FileResponse(svg_path, media_type="image/svg+xml")
