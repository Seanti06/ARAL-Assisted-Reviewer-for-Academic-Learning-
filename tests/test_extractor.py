"""Tests for /tmp multi-document extraction, 4 MB ceiling, and scanned PDF OCR detection."""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from docx import Document as DocxDocument
from pptx import Presentation
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject
from starlette.datastructures import UploadFile

from aral.config import ExtractionError, UploadLimitError
from aral.extractor import extract_uploaded_files


def _make_text_pdf_bytes() -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    font_ref = writer._add_object(font)
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
    )
    stream = DecodedStreamObject()
    stream.set_data(
        b"BT /F1 12 Tf 72 720 Td (Chapter 1: Cell Membranes) Tj "
        b"0 -18 Td (Phospholipid bilayers regulate selective permeability across biological cells. "
        b"Integral transport proteins facilitate active ion exchange against gradients.) Tj ET"
    )
    page[NameObject("/Contents")] = writer._add_object(stream)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _make_scanned_pdf_bytes() -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    # Create a small solid raster image XObject so the PDF has images but zero embedded text
    img_stream = DecodedStreamObject()
    img_stream.set_data(b"\xc8" * (4 * 4 * 3))
    img_stream.update(
        {
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(4),
            NameObject("/Height"): NumberObject(4),
            NameObject("/ColorSpace"): NameObject("/DeviceRGB"),
            NameObject("/BitsPerComponent"): NumberObject(8),
        }
    )
    img_ref = writer._add_object(img_stream)
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/XObject"): DictionaryObject({NameObject("/Im0"): img_ref})}
    )
    content = DecodedStreamObject()
    content.set_data(b"q 200 0 0 200 50 50 cm /Im0 Do Q")
    page[NameObject("/Contents")] = writer._add_object(content)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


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
