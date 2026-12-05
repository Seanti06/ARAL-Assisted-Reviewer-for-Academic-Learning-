"""Tests for /tmp multi-document extraction, 4 MB ceiling, and scanned PDF OCR detection."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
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
    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>'
        "</w:styles>"
    )
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>"
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 2: Thermodynamics</w:t></w:r></w:p>'
        "<w:p><w:r><w:t>The first law of thermodynamics states that energy cannot be created or destroyed, "
        "only transformed between internal energy, heat, and mechanical work.</w:t></w:r></w:p>"
        "<w:tbl>"
        "<w:tr><w:tc><w:p><w:r><w:t>Variable</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Meaning</w:t></w:r></w:p></w:tc></w:tr>"
        "<w:tr><w:tc><w:p><w:r><w:t>Delta U</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Change in internal energy</w:t></w:r></w:p></w:tc></w:tr>"
        "</w:tbl>"
        "</w:body>"
        "</w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/styles.xml", styles_xml)
        zf.writestr("word/document.xml", document_xml)
    return buf.getvalue()


def _make_pptx_bytes(*, include_group: bool = False) -> bytes:
    presentation_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>'
        "</p:presentation>"
    )
    pres_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>'
        "</Relationships>"
    )
    slide_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>'
        "</Relationships>"
    )
    grouped_xml = (
        "<p:grpSp><p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:txBody><a:p><a:r><a:t>"
        "Grouped diagram label: Idempotent methods repeat safely."
        "</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp>"
        if include_group
        else ""
    )
    slide_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        "<p:cSld><p:spTree>"
        '<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>'
        "<p:txBody><a:p><a:r><a:t>Module 3: HTTP and REST</a:t></a:r></p:p></p:txBody></p:sp>"
        "<p:sp><p:nvSpPr><p:nvPr><p:ph/></p:nvPr></p:nvSpPr>"
        "<p:txBody><a:p><a:r><a:t>Stateless request-response semantics enable horizontal scalability.</a:t></a:r></a:p></p:txBody></p:sp>"
        f"{grouped_xml}"
        "</p:spTree></p:cSld>"
        "</p:sld>"
    ).replace("</p:p>", "</a:p>")
    notes_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        "<p:cSld><p:spTree>"
        '<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr>'
        "<p:txBody><a:p><a:r><a:t>1</a:t></a:r></p:p></p:txBody></p:sp>"
        '<p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>'
        "<p:txBody><a:p><a:r><a:t>Emphasize idempotency of GET and PUT.</a:t></a:r></p:p></p:txBody></p:sp>"
        "</p:spTree></p:cSld>"
        "</p:notes>"
    ).replace("</p:p>", "</a:p>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("ppt/presentation.xml", presentation_xml)
        zf.writestr("ppt/_rels/presentation.xml.rels", pres_rels_xml)
        zf.writestr("ppt/slides/_rels/slide1.xml.rels", slide_rels_xml)
        zf.writestr("ppt/slides/slide1.xml", slide_xml)
        zf.writestr("ppt/notesSlides/notesSlide1.xml", notes_xml)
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
async def test_extract_pptx_grouped_shapes_and_missing_docx_xml() -> None:
    res = await extract_uploaded_files(
        [_upload("grouped.pptx", _make_pptx_bytes(include_group=True))],
        max_bytes=4 * 1024 * 1024,
        max_files=10,
        max_chars=80_000,
    )
    assert "Grouped diagram label: Idempotent methods repeat safely." in res.combined_text

    bad_docx = io.BytesIO()
    with zipfile.ZipFile(bad_docx, "w") as zf:
        zf.writestr("word/other.xml", "<root/>")
    with pytest.raises(ExtractionError) as exc_info:
        await extract_uploaded_files(
            [_upload("broken.docx", bad_docx.getvalue())],
            max_bytes=4 * 1024 * 1024,
            max_files=10,
            max_chars=80_000,
        )
    assert "Missing document content" in exc_info.value.message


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
