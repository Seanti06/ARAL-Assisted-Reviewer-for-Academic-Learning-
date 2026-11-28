"""Pydantic v2 domain, security, and API request/response schemas."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

ReviewMethod = Literal[
    "multiple_choice",
    "flashcards",
    "true_false",
    "identification",
    "fill_in_the_blanks",
    "short_answer",
    "mixed",
]

ItemType = Literal[
    "multiple_choice",
    "flashcard",
    "true_false",
    "identification",
    "fill_in_the_blanks",
    "short_answer",
    "create_task",
]

StudyMode = Literal["exam", "practice"]
DifficultyLevel = Literal["easy", "medium", "hard", "mixed"]

BloomLevel = Literal["Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"]
KnowledgeDimension = Literal["Factual", "Conceptual", "Procedural", "Metacognitive"]

BLOOM_LEVELS: tuple[BloomLevel, ...] = (
    "Remember",
    "Understand",
    "Apply",
    "Analyze",
    "Evaluate",
    "Create",
)

KNOWLEDGE_DIMENSIONS: tuple[KnowledgeDimension, ...] = (
    "Factual",
    "Conceptual",
    "Procedural",
    "Metacognitive",
)


class ChapterSummary(BaseModel):
    name: str
    topics: list[str] = Field(default_factory=list)


class SecretReviewerItem(BaseModel):
    """Full reviewer item retained inside the AES-256-GCM encrypted session token."""

    id: str
    item_type: ItemType
    prompt: str = Field(..., min_length=3)
    options: list[str] = Field(default_factory=list)
    correct_option_index: int | None = None
    correct_answer: str = Field(..., min_length=1)
    acceptable_answers: list[str] = Field(default_factory=list)
    model_answer: str = ""
    rubric_criteria: list[str] = Field(default_factory=list)
    explanation: str = Field(..., min_length=3)
    key_takeaway: str = ""
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    bloom_rationale: str = ""
    chapter: str = "General"
    topic: str = "Core Concepts"
    points: int = Field(default=1, ge=1, le=5)

    @model_validator(mode="after")
    def validate_item_constraints(self) -> SecretReviewerItem:
        if self.item_type == "multiple_choice":
            cleaned = [opt.strip() for opt in self.options if opt and opt.strip()]
            if len(cleaned) != 4:
                raise ValueError("Multiple-choice items must contain exactly 4 non-empty options.")
            if self.correct_option_index not in (0, 1, 2, 3):
                raise ValueError("Multiple-choice items must specify correct_option_index between 0 and 3.")
            self.options = cleaned
            self.correct_answer = cleaned[self.correct_option_index]
        else:
            self.options = []
            self.correct_option_index = None

        if self.item_type == "true_false":
            normalized = self.correct_answer.strip().lower()
            if normalized in ("true", "t", "yes", "1"):
                self.correct_answer = "True"
            elif normalized in ("false", "f", "no", "0"):
                self.correct_answer = "False"
            else:
                raise ValueError("True/False items must have canonical answer 'True' or 'False'.")

        return self


class PublicReviewerItem(BaseModel):
    """Sanitized item returned to the browser without answer keys or explanations."""

    id: str
    item_type: ItemType
    prompt: str
    options: list[str] = Field(default_factory=list)
    rubric_hints: list[str] = Field(default_factory=list)
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    chapter: str
    topic: str
    points: int


def to_public_item(item: SecretReviewerItem) -> PublicReviewerItem:
    """Strip answer keys, indices, and explanations before sending to the client."""
    return PublicReviewerItem(
        id=item.id,
        item_type=item.item_type,
        prompt=item.prompt,
        options=item.options if item.item_type == "multiple_choice" else [],
        rubric_hints=item.rubric_criteria if item.item_type in ("short_answer", "create_task") else [],
        bloom_level=item.bloom_level,
        knowledge_dimension=item.knowledge_dimension,
        chapter=item.chapter,
        topic=item.topic,
        points=item.points,
    )


class SessionPayload(BaseModel):
    """Stateless encrypted reviewer session stored client-side as an opaque token."""

    v: int = 1
    session_id: str
    title: str
    method: ReviewMethod
    study_mode: StudyMode
    difficulty: DifficultyLevel
    source_filenames: list[str] = Field(default_factory=list)
    source_excerpt: str = ""
    chapters: list[ChapterSummary] = Field(default_factory=list)
    items: list[SecretReviewerItem]
    completed: bool = False
    iat: int = 0
    exp: int = 0


# --- Endpoint Payloads ---


class ExtractedDocInfo(BaseModel):
    filename: str
    extension: str
    size_bytes: int
    word_count: int
    page_or_slide_count: int | None = None
    ocr_required: bool = False
    detected_chapters: list[str] = Field(default_factory=list)
    extracted_text: str = ""
    warning: str | None = None


class ExtractResponse(BaseModel):
    documents: list[ExtractedDocInfo]
    combined_text: str
    total_bytes: int
    total_words: int
    chapters: list[str]
    warnings: list[str] = Field(default_factory=list)
    truncated: bool = False


class GenerateRequest(BaseModel):
    source_text: str = Field(..., min_length=20, max_length=160_000)
    source_filenames: list[str] = Field(default_factory=list, max_length=10)
    method: ReviewMethod
    study_mode: StudyMode = "practice"
    difficulty: DifficultyLevel = "mixed"
    question_count: int = Field(default=35, ge=3, le=500)
    auto_count: bool = True
    append_to_token: str | None = None
    is_final_chunk: bool = True
    queue_total_units: int = Field(default=1, ge=1, le=30)
    total_uploaded_words: int | None = Field(default=None, ge=0)
    bloom_levels: list[BloomLevel] = Field(default_factory=lambda: list(BLOOM_LEVELS))
    bloom_distribution: dict[BloomLevel, int] | None = None
    knowledge_dimensions: list[KnowledgeDimension] = Field(
        default_factory=lambda: list(KNOWLEDGE_DIMENSIONS)
    )
    focus_chapters: list[str] = Field(default_factory=list)
    include_create_tasks: bool = True
    randomize_order: bool = False

    @field_validator("source_filenames")
    @classmethod
    def sanitize_filenames(cls, value: list[str]) -> list[str]:
        return [str(name).strip()[:255] for name in value if str(name).strip()][:10]

    @field_validator("bloom_levels")
    @classmethod
    def ensure_bloom_non_empty(cls, value: list[BloomLevel]) -> list[BloomLevel]:
        deduped = list(dict.fromkeys(value))
        if not deduped:
            raise ValueError("Select at least one Bloom's cognitive level.")
        return deduped

    @field_validator("knowledge_dimensions")
    @classmethod
    def ensure_knowledge_non_empty(
        cls, value: list[KnowledgeDimension]
    ) -> list[KnowledgeDimension]:
        deduped = list(dict.fromkeys(value))
        if not deduped:
            raise ValueError("Select at least one knowledge dimension.")
        return deduped


class GenerateResponse(BaseModel):
    session_token: str
    expires_at: str
    session_id: str
    title: str
    method: ReviewMethod
    study_mode: StudyMode
    difficulty: DifficultyLevel
    chapters: list[ChapterSummary]
    items: list[PublicReviewerItem]
    total_points: int


class FlashcardRevealRequest(BaseModel):
    session_token: str = Field(..., min_length=10)
    item_id: str = Field(..., min_length=1)


class FlashcardRevealResponse(BaseModel):
    item_id: str
    answer: str
    explanation: str
    key_takeaway: str
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    bloom_rationale: str
    chapter: str
    topic: str


class CheckAnswerRequest(BaseModel):
    session_token: str = Field(..., min_length=10)
    item_id: str = Field(..., min_length=1)
    answer: str | int | bool | None = None


class CheckAnswerResponse(BaseModel):
    item_id: str
    is_correct: bool
    score_percent: float
    user_answer_display: str
    correct_answer: str
    explanation: str
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    bloom_rationale: str
    chapter: str
    topic: str


class RubricCriterionResult(BaseModel):
    criterion: str
    met: Literal["met", "partial", "missed"]
    feedback: str


class ShortAnswerEvaluateRequest(BaseModel):
    session_token: str = Field(..., min_length=10)
    item_id: str = Field(..., min_length=1)
    response_text: str = Field(..., min_length=1, max_length=12_000)


class ShortAnswerEvaluateResponse(BaseModel):
    item_id: str
    score_percent: float = Field(..., ge=0.0, le=100.0)
    verdict: Literal["correct", "partial", "incorrect"]
    rubric_breakdown: list[RubricCriterionResult] = Field(default_factory=list)
    strengths: list[str] = Field(default_factory=list)
    missing_concepts: list[str] = Field(default_factory=list)
    feedback: str
    model_answer: str
    explanation: str
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    bloom_rationale: str
    chapter: str
    topic: str


class QuizSubmitRequest(BaseModel):
    session_token: str = Field(..., min_length=10)
    answers: dict[str, Any] = Field(default_factory=dict)
    elapsed_seconds: int | None = Field(default=None, ge=0)

    @field_validator("answers")
    @classmethod
    def validate_answers_bounds(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(value) > 500:
            raise ValueError("Too many answer entries in submission.")
        bounded: dict[str, Any] = {}
        for k, v in value.items():
            key = str(k)[:64]
            if isinstance(v, str) and len(v) > 12_000:
                bounded[key] = v[:12_000]
            else:
                bounded[key] = v
        return bounded


class EvaluatedItem(BaseModel):
    id: str
    item_type: ItemType
    prompt: str
    options: list[str] = Field(default_factory=list)
    user_answer_display: str
    verdict: Literal["correct", "partial", "incorrect"]
    score_percent: float
    earned_points: float
    max_points: int
    correct_answer: str
    model_answer: str = ""
    explanation: str
    rubric_breakdown: list[RubricCriterionResult] = Field(default_factory=list)
    strengths: list[str] = Field(default_factory=list)
    missing_concepts: list[str] = Field(default_factory=list)
    feedback: str = ""
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    bloom_rationale: str = ""
    chapter: str
    topic: str


class DimensionStat(BaseModel):
    label: str
    total_items: int
    correct_items: int
    partial_items: int
    incorrect_items: int
    earned_points: float
    max_points: float
    accuracy_percent: float


class MatrixCellStat(BaseModel):
    bloom_level: BloomLevel
    knowledge_dimension: KnowledgeDimension
    count: int
    accuracy_percent: float
    earned_points: float
    max_points: float


class StudyRecommendation(BaseModel):
    area: str
    category: Literal["chapter", "topic", "bloom", "knowledge"]
    accuracy_percent: float
    advice: str


class AnalyticsSummary(BaseModel):
    total_items: int
    answered_count: int
    correct_count: int
    partial_count: int
    incorrect_count: int
    earned_points: float
    max_points: float
    percentage: float
    mastery_band: Literal["Mastery", "Proficient", "Developing", "Needs Review"]
    elapsed_seconds: int | None = None
    by_bloom: list[DimensionStat]
    by_knowledge: list[DimensionStat]
    by_chapter: list[DimensionStat]
    by_topic: list[DimensionStat]
    by_question_type: list[DimensionStat]
    bloom_knowledge_matrix: list[MatrixCellStat]
    strengths: list[StudyRecommendation]
    weak_areas: list[StudyRecommendation]


class QuizSubmitResponse(BaseModel):
    completed_token: str
    expires_at: str
    analytics: AnalyticsSummary
    results: list[EvaluatedItem]


class ExportRequest(BaseModel):
    session_token: str = Field(..., min_length=10)
    format: Literal["docx", "markdown"]
    include_answers: bool = False
    results: list[EvaluatedItem] | None = None
    analytics: AnalyticsSummary | None = None


class ClearSessionRequest(BaseModel):
    session_token: str | None = None


class RetryIncorrectRequest(BaseModel):
    session_token: str = Field(..., min_length=10)
    incorrect_item_ids: list[str] = Field(..., min_length=1, max_length=500)


class ClearSessionResponse(BaseModel):
    cleared: bool = True
    message: str = "Session cleared."


class FeedbackRequest(BaseModel):
    comment: str = Field(..., min_length=3, max_length=2000)

    @field_validator("comment")
    @classmethod
    def validate_comment(cls, value: str) -> str:
        cleaned = str(value or "").strip()
        if len(cleaned) < 3:
            raise ValueError("Please write at least a short comment before sending.")
        return cleaned


class FeedbackResponse(BaseModel):
    sent: bool = True
    sender_label: str = "Message as a Learner"
    message: str = "Thank you! Your comment was sent anonymously."
