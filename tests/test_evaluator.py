"""Tests for Pydantic schema validation, objective grading, and Bloom's 2001 analytics."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from aral.evaluator import compute_analytics, grade_objective_item
from aral.schemas import EvaluatedItem, SecretReviewerItem


def test_mcq_requires_exact_four_options() -> None:
    with pytest.raises(ValidationError):
        SecretReviewerItem(
            id="bad-mcq",
            item_type="multiple_choice",
            prompt="Invalid MCQ?",
            options=["Only one", "Two", "Three"],
            correct_option_index=0,
            correct_answer="Only one",
            explanation="Needs 4 options.",
            bloom_level="Remember",
            knowledge_dimension="Factual",
        )


def test_grade_objective_formats() -> None:
    mcq = SecretReviewerItem(
        id="q1",
        item_type="multiple_choice",
        prompt="Which HTTP method is idempotent?",
        options=["POST", "PUT", "CONNECT", "PATCH"],
        correct_option_index=1,
        correct_answer="PUT",
        explanation="PUT replaces the target resource idempotently.",
        bloom_level="Understand",
        knowledge_dimension="Conceptual",
    )
    assert grade_objective_item(mcq, 1) == (True, 100.0, "PUT")
    assert grade_objective_item(mcq, "B") == (True, 100.0, "PUT")
    assert grade_objective_item(mcq, "put") == (True, 100.0, "PUT")
    assert grade_objective_item(mcq, 0)[0] is False

    tf = SecretReviewerItem(
        id="q2",
        item_type="true_false",
        prompt="TCP guarantees ordered delivery.",
        correct_answer="True",
        explanation="Sequence numbers guarantee order.",
        bloom_level="Remember",
        knowledge_dimension="Factual",
    )
    assert grade_objective_item(tf, True) == (True, 100.0, "True")
    assert grade_objective_item(tf, "t") == (True, 100.0, "True")
    assert grade_objective_item(tf, "False")[0] is False

    ident = SecretReviewerItem(
        id="q3",
        item_type="identification",
        prompt="Name the organelle responsible for photosynthesis.",
        correct_answer="Chloroplast",
        acceptable_answers=["the chloroplasts"],
        explanation="Chloroplasts convert light energy to chemical energy.",
        bloom_level="Remember",
        knowledge_dimension="Factual",
    )
    assert grade_objective_item(ident, "a chloroplast")[0] is True
    assert grade_objective_item(ident, "chloroplast")[0] is True
    assert grade_objective_item(ident, "mitochondria")[0] is False


def test_compute_analytics_matrix_and_recommendations() -> None:
    items = [
        EvaluatedItem(
            id="1",
            item_type="multiple_choice",
            prompt="Q1",
            user_answer_display="A",
            verdict="correct",
            score_percent=100.0,
            earned_points=1.0,
            max_points=1,
            correct_answer="A",
            explanation="Exp 1",
            bloom_level="Remember",
            knowledge_dimension="Factual",
            chapter="Ch 1",
            topic="Kinematics",
        ),
        EvaluatedItem(
            id="2",
            item_type="create_task",
            prompt="Design an experiment.",
            user_answer_display="Plan...",
            verdict="partial",
            score_percent=50.0,
            earned_points=1.5,
            max_points=3,
            correct_answer="Rubric summary",
            model_answer="Complete experimental setup.",
            explanation="Exp 2",
            bloom_level="Create",
            knowledge_dimension="Procedural",
            chapter="Ch 2",
            topic="Experimental Design",
        ),
    ]

    summary = compute_analytics(items, elapsed_seconds=120)
    assert summary.total_items == 2
    assert summary.earned_points == 2.5
    assert summary.max_points == 4.0
    assert summary.percentage == 62.5
    assert summary.mastery_band == "Developing"
    assert len(summary.bloom_knowledge_matrix) == 2
    assert any(s.area == "Kinematics" for s in summary.strengths)
    assert any(w.area == "Experimental Design" for w in summary.weak_areas)
