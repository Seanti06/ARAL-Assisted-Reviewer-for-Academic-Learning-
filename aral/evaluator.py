"""Deterministic grading for objective questions and Bloom's Taxonomy analytics."""

from __future__ import annotations

import difflib
import re
import unicodedata
from collections import defaultdict
from typing import Any

from aral.schemas import (
    BLOOM_LEVELS,
    KNOWLEDGE_DIMENSIONS,
    AnalyticsSummary,
    BloomLevel,
    DimensionStat,
    EvaluatedItem,
    KnowledgeDimension,
    MatrixCellStat,
    SecretReviewerItem,
    StudyRecommendation,
)

_NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]")
_ARTICLES_RE = re.compile(r"^(?:a|an|the)\s+")
_ITEM_TYPE_LABELS = {
    "multiple_choice": "Multiple Choice",
    "flashcard": "Flashcard",
    "true_false": "True or False",
    "identification": "Identification",
    "fill_in_the_blanks": "Fill in the Blanks",
    "short_answer": "Short Answer",
    "create_task": "Create Practical Task",
}


def normalize_text(value: str, *, strip_articles: bool = True) -> str:
    """Normalize text for fair objective comparison (case, accents, punctuation, articles)."""
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    normalized = normalized.lower().strip()
    normalized = _NON_ALNUM_RE.sub(" ", normalized)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    if strip_articles:
        normalized = _ARTICLES_RE.sub("", normalized).strip()
    return normalized


def grade_objective_item(
    item: SecretReviewerItem, raw_answer: Any
) -> tuple[bool, float, str]:
    """Grade MCQ, True/False, Identification, or Fill-in-the-Blanks answers deterministically."""
    if raw_answer is None or (isinstance(raw_answer, str) and not raw_answer.strip()):
        return False, 0.0, "No answer provided"

    if item.item_type == "multiple_choice":
        selected_idx: int | None = None
        if isinstance(raw_answer, bool):
            return False, 0.0, str(raw_answer)
        if isinstance(raw_answer, int):
            selected_idx = raw_answer
        elif isinstance(raw_answer, str):
            trimmed = raw_answer.strip()
            if trimmed.isdigit():
                selected_idx = int(trimmed)
            elif len(trimmed) == 1 and trimmed.upper() in ("A", "B", "C", "D"):
                selected_idx = ord(trimmed.upper()) - ord("A")
            else:
                norm_input = normalize_text(trimmed, strip_articles=False)
                for idx, opt in enumerate(item.options):
                    if normalize_text(opt, strip_articles=False) == norm_input:
                        selected_idx = idx
                        break

        if selected_idx is not None and 0 <= selected_idx < len(item.options):
            display = item.options[selected_idx]
            is_correct = selected_idx == item.correct_option_index
            return is_correct, (100.0 if is_correct else 0.0), display
        return False, 0.0, str(raw_answer)

    if item.item_type == "true_false":
        if isinstance(raw_answer, bool):
            norm_tf = "True" if raw_answer else "False"
        else:
            token = str(raw_answer).strip().lower()
            if token in ("true", "t", "yes", "1"):
                norm_tf = "True"
            elif token in ("false", "f", "no", "0"):
                norm_tf = "False"
            else:
                return False, 0.0, str(raw_answer).strip()
        is_correct = norm_tf == item.correct_answer
        return is_correct, (100.0 if is_correct else 0.0), norm_tf

    # Identification & Fill in the Blanks
    user_str = str(raw_answer).strip()
    norm_user = normalize_text(user_str)
    candidates = [item.correct_answer, *item.acceptable_answers]

    for candidate in candidates:
        norm_cand = normalize_text(candidate)
        if not norm_cand:
            continue
        if norm_user == norm_cand:
            return True, 100.0, user_str
        # Allow tiny typo tolerance only on longer non-numeric terms
        if (
            len(norm_cand) >= 6
            and not norm_cand.isdigit()
            and difflib.SequenceMatcher(None, norm_user, norm_cand).ratio() >= 0.88
        ):
            return True, 100.0, user_str

    return False, 0.0, user_str


def evaluate_blank_subjective(item: SecretReviewerItem) -> EvaluatedItem:
    """Create a 0-score result for an unanswered short-answer or Create task without calling AI."""
    return EvaluatedItem(
        id=item.id,
        item_type=item.item_type,
        prompt=item.prompt,
        options=item.options,
        user_answer_display="No answer provided",
        verdict="incorrect",
        score_percent=0.0,
        earned_points=0.0,
        max_points=item.points,
        correct_answer=item.correct_answer,
        model_answer=item.model_answer or item.correct_answer,
        explanation=item.explanation,
        rubric_breakdown=[],
        strengths=[],
        missing_concepts=["No response submitted."],
        feedback="No answer was submitted for this prompt. Review the model answer and rubric criteria.",
        bloom_level=item.bloom_level,
        knowledge_dimension=item.knowledge_dimension,
        bloom_rationale=item.bloom_rationale,
        chapter=item.chapter,
        topic=item.topic,
    )


def _group_stats(
    items: list[EvaluatedItem],
    key_fn: Any,
    ordered_keys: list[str] | tuple[str, ...] | None = None,
) -> list[DimensionStat]:
    buckets: dict[str, list[EvaluatedItem]] = defaultdict(list)
    for item in items:
        buckets[key_fn(item)].append(item)

    keys = (
        [k for k in ordered_keys if k in buckets]
        if ordered_keys is not None
        else sorted(buckets.keys())
    )

    stats: list[DimensionStat] = []
    for label in keys:
        group = buckets[label]
        earned = sum(i.earned_points for i in group)
        max_pts = sum(i.max_points for i in group)
        pct = round((earned / max_pts) * 100.0, 1) if max_pts else 0.0
        stats.append(
            DimensionStat(
                label=label,
                total_items=len(group),
                correct_items=sum(1 for i in group if i.verdict == "correct"),
                partial_items=sum(1 for i in group if i.verdict == "partial"),
                incorrect_items=sum(1 for i in group if i.verdict == "incorrect"),
                earned_points=round(earned, 2),
                max_points=round(max_pts, 2),
                accuracy_percent=pct,
            )
        )
    return stats


def _mastery_band(percentage: float) -> str:
    if percentage >= 90.0:
        return "Mastery"
    if percentage >= 75.0:
        return "Proficient"
    if percentage >= 60.0:
        return "Developing"
    return "Needs Review"


def compute_analytics(
    evaluated_items: list[EvaluatedItem],
    elapsed_seconds: int | None = None,
) -> AnalyticsSummary:
    """Aggregate score, Bloom 2001 cognitive × knowledge matrix, chapter/topic mastery, and advice."""
    total_items = len(evaluated_items)
    answered_count = sum(
        1 for i in evaluated_items if i.user_answer_display != "No answer provided"
    )
    correct_count = sum(1 for i in evaluated_items if i.verdict == "correct")
    partial_count = sum(1 for i in evaluated_items if i.verdict == "partial")
    incorrect_count = sum(1 for i in evaluated_items if i.verdict == "incorrect")

    earned_points = round(sum(i.earned_points for i in evaluated_items), 2)
    max_points = round(sum(i.max_points for i in evaluated_items), 2)
    percentage = round((earned_points / max_points) * 100.0, 1) if max_points else 0.0

    by_bloom = _group_stats(evaluated_items, lambda i: i.bloom_level, BLOOM_LEVELS)
    by_knowledge = _group_stats(
        evaluated_items, lambda i: i.knowledge_dimension, KNOWLEDGE_DIMENSIONS
    )
    by_chapter = _group_stats(evaluated_items, lambda i: i.chapter)
    by_topic = _group_stats(evaluated_items, lambda i: i.topic)
    by_question_type = _group_stats(
        evaluated_items,
        lambda i: _ITEM_TYPE_LABELS.get(i.item_type, i.item_type),
    )

    matrix_buckets: dict[tuple[BloomLevel, KnowledgeDimension], list[EvaluatedItem]] = defaultdict(
        list
    )
    for item in evaluated_items:
        matrix_buckets[(item.bloom_level, item.knowledge_dimension)].append(item)

    matrix: list[MatrixCellStat] = []
    for bloom in BLOOM_LEVELS:
        for knowledge in KNOWLEDGE_DIMENSIONS:
            cell_items = matrix_buckets.get((bloom, knowledge))
            if not cell_items:
                continue
            cell_earned = round(sum(i.earned_points for i in cell_items), 2)
            cell_max = round(sum(i.max_points for i in cell_items), 2)
            cell_pct = round((cell_earned / cell_max) * 100.0, 1) if cell_max else 0.0
            matrix.append(
                MatrixCellStat(
                    bloom_level=bloom,
                    knowledge_dimension=knowledge,
                    count=len(cell_items),
                    accuracy_percent=cell_pct,
                    earned_points=cell_earned,
                    max_points=cell_max,
                )
            )

    strengths: list[StudyRecommendation] = []
    weak_areas: list[StudyRecommendation] = []

    for stat in sorted(by_topic, key=lambda s: s.accuracy_percent, reverse=True):
        if stat.accuracy_percent >= 80.0 and len(strengths) < 4:
            strengths.append(
                StudyRecommendation(
                    area=stat.label,
                    category="topic",
                    accuracy_percent=stat.accuracy_percent,
                    advice=f"Strong command of {stat.label} ({stat.accuracy_percent:.0f}%).",
                )
            )
    for stat in sorted(by_bloom, key=lambda s: s.accuracy_percent, reverse=True):
        if stat.accuracy_percent >= 80.0 and len(strengths) < 5:
            strengths.append(
                StudyRecommendation(
                    area=stat.label,
                    category="bloom",
                    accuracy_percent=stat.accuracy_percent,
                    advice=f"Solid performance at the {stat.label} cognitive level.",
                )
            )

    for stat in sorted(by_topic, key=lambda s: s.accuracy_percent):
        if stat.accuracy_percent < 75.0 and len(weak_areas) < 4:
            weak_areas.append(
                StudyRecommendation(
                    area=stat.label,
                    category="topic",
                    accuracy_percent=stat.accuracy_percent,
                    advice=f"Revisit lecture sections covering {stat.label} and retest with Practice mode.",
                )
            )
    for stat in sorted(by_bloom, key=lambda s: s.accuracy_percent):
        if stat.accuracy_percent < 75.0 and len(weak_areas) < 5:
            weak_areas.append(
                StudyRecommendation(
                    area=stat.label,
                    category="bloom",
                    accuracy_percent=stat.accuracy_percent,
                    advice=f"Practice more {stat.label}-level prompts to strengthen higher-order transfer.",
                )
            )

    return AnalyticsSummary(
        total_items=total_items,
        answered_count=answered_count,
        correct_count=correct_count,
        partial_count=partial_count,
        incorrect_count=incorrect_count,
        earned_points=earned_points,
        max_points=max_points,
        percentage=percentage,
        mastery_band=_mastery_band(percentage),  # type: ignore[arg-type]
        elapsed_seconds=elapsed_seconds,
        by_bloom=by_bloom,
        by_knowledge=by_knowledge,
        by_chapter=by_chapter,
        by_topic=by_topic,
        by_question_type=by_question_type,
        bloom_knowledge_matrix=matrix,
        strengths=strengths,
        weak_areas=weak_areas,
    )
