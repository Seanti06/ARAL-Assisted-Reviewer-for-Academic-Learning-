"""In-memory reviewer export generators (DOCX and Markdown) with zero persistent storage."""

from __future__ import annotations

import io
import re
import zipfile
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from aral.schemas import AnalyticsSummary, EvaluatedItem, SessionPayload

_INVALID_XML_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

_CONTENT_TYPES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"""

_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""

_DOC_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""

_STYLES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:after="160"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListBullet">
    <w:name w:val="List Bullet"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="360"/></w:pPr>
  </w:style>
</w:styles>"""


def _xml_text(value: str) -> str:
    cleaned = _INVALID_XML_CHARS_RE.sub("", value)
    return escape(cleaned)


def _run_xml(text: str, *, bold: bool = False) -> str:
    rpr = "<w:rPr><w:b/></w:rPr>" if bold else ""
    return f'<w:r>{rpr}<w:t xml:space="preserve">{_xml_text(text)}</w:t></w:r>'


def _para_xml(runs: list[str], *, style: str | None = None) -> str:
    ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f"<w:p>{ppr}{''.join(runs)}</w:p>"


def _plain_para(text: str, *, style: str | None = None) -> str:
    return _para_xml([_run_xml(text)], style=style)


def build_docx(
    session: SessionPayload,
    *,
    include_answers: bool,
    results: list[EvaluatedItem] | None = None,
    analytics: AnalyticsSummary | None = None,
) -> bytes:
    """Build a formatted .docx study reviewer inside an in-memory BytesIO buffer."""
    paragraphs: list[str] = [
        _plain_para(session.title or "ARAL Study Reviewer", style="Title"),
        _para_xml(
            [
                _run_xml("Method: ", bold=True),
                _run_xml(f"{session.method.replace('_', ' ').title()}   |   "),
                _run_xml("Difficulty: ", bold=True),
                _run_xml(f"{session.difficulty.title()}   |   "),
                _run_xml("Generated: ", bold=True),
                _run_xml(datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")),
            ]
        ),
    ]

    if session.source_filenames:
        paragraphs.append(
            _para_xml(
                [
                    _run_xml("Source Materials: ", bold=True),
                    _run_xml(", ".join(session.source_filenames)),
                ]
            )
        )

    if session.chapters:
        paragraphs.append(_plain_para("Detected Chapters & Topics", style="Heading1"))
        for ch in session.chapters:
            topics = f" — {', '.join(ch.topics)}" if ch.topics else ""
            paragraphs.append(_plain_para(f"• {ch.name}{topics}", style="ListBullet"))

    if analytics is not None:
        paragraphs.append(_plain_para("Performance Summary", style="Heading1"))
        paragraphs.append(
            _plain_para(
                f"Score: {analytics.percentage:.1f}% ({analytics.earned_points:.1f}/{analytics.max_points:.1f} pts) — "
                f"{analytics.mastery_band} | Correct: {analytics.correct_count}, "
                f"Partial: {analytics.partial_count}, Needs Review: {analytics.incorrect_count}"
            )
        )

    paragraphs.append(_plain_para("Reviewer Prompts", style="Heading1"))
    for idx, item in enumerate(session.items, start=1):
        paragraphs.append(
            _para_xml([_run_xml(f"{idx}. ", bold=True), _run_xml(item.prompt)])
        )

        if item.item_type == "multiple_choice":
            for opt_idx, opt in enumerate(item.options):
                letter = chr(ord("A") + opt_idx)
                paragraphs.append(_plain_para(f"    {letter}. {opt}"))
        elif item.item_type == "true_false":
            paragraphs.append(_plain_para("    [ ] True    [ ] False"))
        elif item.rubric_criteria:
            paragraphs.append(_para_xml([_run_xml("Assessment Rubric:", bold=True)]))
            for crit in item.rubric_criteria:
                paragraphs.append(_plain_para(f"• {crit}", style="ListBullet"))

    if include_answers:
        result_map = {r.id: r for r in (results or [])}
        paragraphs.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        paragraphs.append(_plain_para("Answer Key & Explanations", style="Heading1"))
        for idx, item in enumerate(session.items, start=1):
            paragraphs.append(
                _para_xml(
                    [
                        _run_xml(f"{idx}. Answer: ", bold=True),
                        _run_xml(item.model_answer or item.correct_answer),
                    ]
                )
            )

            if item.id in result_map:
                res = result_map[item.id]
                paragraphs.append(
                    _para_xml(
                        [
                            _run_xml("Your Response: ", bold=True),
                            _run_xml(
                                f"{res.user_answer_display} ({res.verdict.title()}, {res.score_percent:.0f}%)"
                            ),
                        ]
                    )
                )

            paragraphs.append(
                _para_xml(
                    [_run_xml("Explanation: ", bold=True), _run_xml(item.explanation)]
                )
            )

    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(paragraphs)}<w:sectPr/></w:body>"
        "</w:document>"
    )

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES_XML)
        zf.writestr("_rels/.rels", _RELS_XML)
        zf.writestr("word/_rels/document.xml.rels", _DOC_RELS_XML)
        zf.writestr("word/styles.xml", _STYLES_XML)
        zf.writestr("word/document.xml", document_xml)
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

    return "\n".join(lines).strip() + "\n"
