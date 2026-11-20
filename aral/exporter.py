"""In-memory reviewer export generators (DOCX and Markdown) with zero persistent storage."""

from __future__ import annotations

import io
from datetime import datetime, timezone

from docx import Document

from aral.schemas import AnalyticsSummary, EvaluatedItem, SessionPayload


def build_docx(
    session: SessionPayload,
    *,
    include_answers: bool,
    results: list[EvaluatedItem] | None = None,
    analytics: AnalyticsSummary | None = None,
) -> bytes:
    """Build a formatted .docx study reviewer inside an in-memory BytesIO buffer."""
    doc = Document()
    doc.add_heading(session.title or "ARAL Study Reviewer", level=0)

    meta = doc.add_paragraph()
    meta.add_run("Method: ").bold = True
    meta.add_run(f"{session.method.replace('_', ' ').title()}   |   ")
    meta.add_run("Difficulty: ").bold = True
    meta.add_run(f"{session.difficulty.title()}   |   ")
    meta.add_run("Generated: ").bold = True
    meta.add_run(datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"))

    if session.source_filenames:
        src_p = doc.add_paragraph()
        src_p.add_run("Source Materials: ").bold = True
        src_p.add_run(", ".join(session.source_filenames))

    if session.chapters:
        doc.add_heading("Detected Chapters & Topics", level=1)
        for ch in session.chapters:
            topics = f" — {', '.join(ch.topics)}" if ch.topics else ""
            doc.add_paragraph(f"{ch.name}{topics}", style="List Bullet")

    if analytics is not None:
        doc.add_heading("Performance Summary", level=1)
        summary = doc.add_paragraph()
        summary.add_run(
            f"Score: {analytics.percentage:.1f}% ({analytics.earned_points:.1f}/{analytics.max_points:.1f} pts) — "
            f"{analytics.mastery_band} | Correct: {analytics.correct_count}, "
            f"Partial: {analytics.partial_count}, Needs Review: {analytics.incorrect_count}"
        )

    doc.add_heading("Reviewer Prompts", level=1)
    for idx, item in enumerate(session.items, start=1):
        tag_line = (
            f"[{item.bloom_level} · {item.knowledge_dimension} · "
            f"{item.chapter} / {item.topic} · {item.points} pt{'s' if item.points != 1 else ''}]"
        )
        p_head = doc.add_paragraph()
        p_head.add_run(f"{idx}. ").bold = True
        p_head.add_run(item.prompt)
        tag_p = doc.add_paragraph()
        tag_run = tag_p.add_run(tag_line)
        tag_run.italic = True

        if item.item_type == "multiple_choice":
            for opt_idx, opt in enumerate(item.options):
                letter = chr(ord("A") + opt_idx)
                doc.add_paragraph(f"    {letter}. {opt}")
        elif item.item_type == "true_false":
            doc.add_paragraph("    [ ] True    [ ] False")
        elif item.rubric_criteria:
            crit_p = doc.add_paragraph()
            crit_p.add_run("Assessment Rubric:").bold = True
            for crit in item.rubric_criteria:
                doc.add_paragraph(crit, style="List Bullet")

    if include_answers:
        result_map = {r.id: r for r in (results or [])}
        doc.add_page_break()
        doc.add_heading("Answer Key & Explanations", level=1)
        for idx, item in enumerate(session.items, start=1):
            ans_p = doc.add_paragraph()
            ans_p.add_run(f"{idx}. Answer: ").bold = True
            ans_p.add_run(item.model_answer or item.correct_answer)

            if item.id in result_map:
                res = result_map[item.id]
                stu_p = doc.add_paragraph()
                stu_p.add_run("Your Response: ").bold = True
                stu_p.add_run(f"{res.user_answer_display} ({res.verdict.title()}, {res.score_percent:.0f}%)")

            exp_p = doc.add_paragraph()
            exp_p.add_run("Explanation: ").bold = True
            exp_p.add_run(item.explanation)
            if item.bloom_rationale:
                br_p = doc.add_paragraph()
                br_p.add_run("Bloom Rationale: ").bold = True
                br_p.add_run(item.bloom_rationale)

    buffer = io.BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


def build_markdown(
    session: SessionPayload,
    *,
    include_answers: bool,
    results: list[EvaluatedItem] | None = None,
    analytics: AnalyticsSummary | None = None,
) -> str:
    """Build a portable Markdown study reviewer sheet."""
    lines: list[str] = [
        f"# {session.title or 'ARAL Study Reviewer'}",
        "",
        f"- **Method:** {session.method.replace('_', ' ').title()}",
        f"- **Difficulty:** {session.difficulty.title()}",
    ]
    if session.source_filenames:
        lines.append(f"- **Sources:** {', '.join(session.source_filenames)}")

    if analytics is not None:
        lines.extend(
            [
                "",
                "## Performance Summary",
                f"- **Score:** {analytics.percentage:.1f}% ({analytics.earned_points:.1f}/{analytics.max_points:.1f} pts) — **{analytics.mastery_band}**",
                f"- **Breakdown:** {analytics.correct_count} correct, {analytics.partial_count} partial, {analytics.incorrect_count} incorrect",
            ]
        )

    if session.chapters:
        lines.extend(["", "## Detected Chapters & Topics"])
        for ch in session.chapters:
            topics = f": {', '.join(ch.topics)}" if ch.topics else ""
            lines.append(f"- **{ch.name}**{topics}")

    lines.extend(["", "## Study Questions"])
    for idx, item in enumerate(session.items, start=1):
        lines.extend(
            [
                "",
                f"### {idx}. {item.prompt}",
                f"*{item.bloom_level} · {item.knowledge_dimension} · {item.chapter} / {item.topic} · {item.points} pt(s)*",
            ]
        )
        if item.item_type == "multiple_choice":
            for opt_idx, opt in enumerate(item.options):
                letter = chr(ord("A") + opt_idx)
                lines.append(f"- {letter}. {opt}")
        elif item.item_type == "true_false":
            lines.append("- True / False")
        elif item.rubric_criteria:
            lines.append("")
            lines.append("**Rubric Criteria:**")
            for crit in item.rubric_criteria:
                lines.append(f"- {crit}")

    if include_answers:
        result_map = {r.id: r for r in (results or [])}
        lines.extend(["", "---", "", "## Answer Key & Explanations"])
        for idx, item in enumerate(session.items, start=1):
            lines.append("")
            lines.append(f"**{idx}. Answer:** {item.model_answer or item.correct_answer}")
            if item.id in result_map:
                res = result_map[item.id]
                lines.append(
                    f"- **Your Response:** {res.user_answer_display} ({res.verdict}, {res.score_percent:.0f}%)"
                )
            lines.append(f"- **Explanation:** {item.explanation}")
            if item.bloom_rationale:
                lines.append(f"- **Bloom Rationale:** {item.bloom_rationale}")

    return "\n".join(lines).strip() + "\n"
