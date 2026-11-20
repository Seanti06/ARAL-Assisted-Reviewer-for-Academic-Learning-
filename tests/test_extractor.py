"""Tests for /tmp multi-document extraction, 4 MB ceiling, and scanned PDF OCR detection."""

from __future__ import annotations

import io
from pathlib import Path

import pymupdf
import pytest
from docx import Document as DocxDocument
from pptx import Presentation
from starlette.datastructures import UploadFile

from aral.config import ExtractionError, UploadLimitError
from aral.extractor import extract_uploaded_files


def _make_text_pdf_bytes() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text(
        (72, 72),
        "Chapter 1: Cell Membranes\n"
        "Phospholipid bilayers regulate selective permeability across biological cells. "
        "Integral transport proteins facilitate active ion exchange against gradients.",
    )
    data = doc.tobytes()
    doc.close()
    return data


def _make_scanned_pdf_bytes() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    # Create a small solid raster image so the PDF has images but zero embedded text
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 120, 120), False)
    pix.set_rect(pix.irect, (200, 200, 200))
    page.insert_image(pymupdf.Rect(50, 50, 300, 300), pixmap=pix)
    data = doc.tobytes()
    doc.close()
    return data


def _make_docx_bytes() -> bytes:
    doc = DocxDocument()
    doc.add_heading("Chapter 2: Thermodynamics", level=1)
    doc.add_paragraph(
        "The first law of thermodynamics states that energy cannot be created or destroyed, "
        "only transformed between internal energy, heat, and mechanical work."
    )
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Variable"
    table.cell(0, 1).text = "Meaning"
    table.cell(1, 0).text = "Delta U"
    table.cell(1, 1).text = "Change in internal energy"
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _make_pptx_bytes() -> bytes:
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "Module 3: HTTP and REST"
    slide.placeholders[1].text = "Stateless request-response semantics enable horizontal scalability."
    slide.notes_slide.notes_text_frame.text = "Emphasize idempotency of GET and PUT."
    buf = io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _upload(filename: str, content: bytes) -> UploadFile:
    return UploadFile(filename=filename, file=io.BytesIO(content))


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.mark.anyio
async def test_extract_multi_format_documents() -> None:
    files = [
        _upload("notes.pdf", _make_text_pdf_bytes()),
        _upload("thermo.docx", _make_docx_bytes()),
        _upload("slides.pptx", _make_pptx_bytes()),
        _upload("extra.md", b"# Chapter 4: Algorithms\nBinary search runs in logarithmic time over sorted arrays."),
    ]
    res = await extract_uploaded_files(
        files,
        max_bytes=4 * 1024 * 1024,
        max_files=10,
        max_chars=80_000,
    )
    assert len(res.documents) == 4
    assert "Phospholipid bilayers" in res.combined_text
    assert "first law of thermodynamics" in res.combined_text
    assert "Delta U | Change in internal energy" in res.combined_text
    assert "idempotency of GET and PUT" in res.combined_text
    assert "Binary search" in res.combined_text
    assert "Chapter 2: Thermodynamics" in res.chapters
    assert "Module 3: HTTP and REST" in res.chapters
    assert "Chapter 4: Algorithms" in res.chapters


@pytest.mark.anyio
async def test_scanned_pdf_triggers_ocr_error() -> None:
    files = [_upload("scanned_handout.pdf", _make_scanned_pdf_bytes())]
    with pytest.raises(ExtractionError) as exc_info:
        await extract_uploaded_files(
            files, max_bytes=4 * 1024 * 1024, max_files=10, max_chars=80_000
        )
    assert "without OCR" in exc_info.value.message


@pytest.mark.anyio
async def test_scanned_pdf_alongside_text_doc_warns_without_crashing() -> None:
    files = [
        _upload("scanned_page.pdf", _make_scanned_pdf_bytes()),
        _upload("notes.txt", b"Chapter 1: Ecology\nEcosystems cycle carbon and nitrogen across trophic levels continuously."),
    ]
    res = await extract_uploaded_files(
        files, max_bytes=4 * 1024 * 1024, max_files=10, max_chars=80_000
    )
    assert res.documents[0].ocr_required is True
    assert any("OCR" in w for w in res.warnings)
    assert "Ecosystems cycle carbon" in res.combined_text


@pytest.mark.anyio
async def test_oversized_upload_rejected_with_413() -> None:
    big_bytes = b"A " * (2_200_000)  # ~4.4 MB
    files = [_upload("huge.txt", big_bytes)]
    with pytest.raises(UploadLimitError) as exc_info:
        await extract_uploaded_files(
            files, max_bytes=4 * 1024 * 1024, max_files=10, max_chars=80_000
        )
    assert exc_info.value.status_code == 413


@pytest.mark.anyio
async def test_temp_files_cleaned_up(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import tempfile

    monkeypatch.setattr(tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setattr(Path, "is_dir", lambda self: False if str(self) == "/tmp" else Path.exists(self))
    files = [_upload("lecture.txt", b"Chapter 1: Cleanliness\nTemporary processing files must always be deleted cleanly after extraction.")]
    await extract_uploaded_files(
        files, max_bytes=4 * 1024 * 1024, max_files=10, max_chars=80_000
    )
    assert list(tmp_path.iterdir()) == []
