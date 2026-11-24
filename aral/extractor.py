"""Deployment-safe multi-document text extraction with /tmp isolation and OCR detection."""

from __future__ import annotations

import re
import tempfile
import uuid
import zipfile
from pathlib import Path
from typing import Any, Iterable

from docx import Document as DocxDocument
from fastapi import UploadFile
from pptx import Presentation
from pypdf import PdfReader

from aral.config import ExtractionError, UploadLimitError
from aral.schemas import ExtractedDocInfo, ExtractResponse

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".txt", ".md"}
_CHUNK_SIZE = 64 * 1024
_MAX_PDF_PAGES = 200
_MAX_ZIP_ENTRIES = 2000
_MAX_UNCOMPRESSED_ZIP_BYTES = 25 * 1024 * 1024
_ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")
_HEADING_PATTERN = re.compile(
    r"^(?:#{1,3}\s+.+|(?:chapter|unit|module|lesson|section|part)\s+[0-9ivxlcdm]+(?:[:.\-\s]+.+)?)$",
    re.IGNORECASE,
)


def _clean_whitespace(text: str) -> str:
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _dedupe_chapters(candidates: Iterable[str], limit: int = 24) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for raw in candidates:
        title = re.sub(r"^#+\s*", "", raw).strip(" :-–—\t\n")
        title = re.sub(r"\s+", " ", title)
        if not (3 <= len(title) <= 90):
            continue
        key = title.casefold()
        if key not in seen:
            seen.add(key)
            result.append(title)
            if len(result) >= limit:
                break
    return result


def _xobjects_contain_image(resources: Any, visited: set[int] | None = None) -> bool:
    """Inspect PDF /Resources dictionaries for embedded /Image XObjects without decoding pixels."""
    if not resources:
        return False
    if visited is None:
        visited = set()
    try:
        res_obj = resources.get_object() if hasattr(resources, "get_object") else resources
        if not isinstance(res_obj, dict):
            return False
        xobjects = res_obj.get("/XObject")
        if not xobjects:
            return False
        xobj_dict = xobjects.get_object() if hasattr(xobjects, "get_object") else xobjects
        if not isinstance(xobj_dict, dict):
            return False
        for ref in xobj_dict.values():
            obj_id = id(ref)
            if obj_id in visited:
                continue
            visited.add(obj_id)
            obj = ref.get_object() if hasattr(ref, "get_object") else ref
            if not isinstance(obj, dict):
                continue
            subtype = str(obj.get("/Subtype", ""))
            if subtype == "/Image":
                return True
            if subtype == "/Form" and _xobjects_contain_image(obj.get("/Resources"), visited):
                return True
    except Exception:
        return False
    return False


def _page_has_images(page: Any) -> bool:
    if _xobjects_contain_image(page.get("/Resources")):
        return True
    try:
        contents = page.get_contents()
        if contents is not None:
            raw_data = contents.get_data()
            if b"\nBI" in raw_data or b" BI " in raw_data or raw_data.startswith(b"BI "):
                return True
    except Exception:
        pass
    return False


def _extract_pdf(path: Path, display_name: str) -> tuple[str, list[str], int, bool, str | None]:
    pages_text: list[str] = []
    chapter_candidates: list[str] = []
    low_text_image_pages = 0
    pages_with_images = 0
    total_alnum = 0

    reader = PdfReader(str(path))
    if reader.is_encrypted:
        try:
            decrypted = reader.decrypt("")
        except Exception as exc:
            raise ExtractionError(
                f"Could not read '{display_name}'. The file is password-protected."
            ) from exc
        if not decrypted:
            raise ExtractionError(
                f"Could not read '{display_name}'. The file is password-protected."
            )

    page_count = len(reader.pages)
    if page_count > _MAX_PDF_PAGES:
        raise ExtractionError(
            f"'{display_name}' has {page_count} pages (maximum {_MAX_PDF_PAGES} pages supported). "
            "Please split the PDF before uploading."
        )
    for idx, page in enumerate(reader.pages, start=1):
        raw_text = page.extract_text() or ""
        alnum = sum(1 for ch in raw_text if ch.isalnum())
        total_alnum += alnum
        has_images = alnum < 25 and _page_has_images(page)
        if has_images:
            pages_with_images += 1
            low_text_image_pages += 1

        cleaned = _clean_whitespace(raw_text)
        if cleaned:
            pages_text.append(f"[Page {idx}]\n{cleaned}")
            for line in cleaned.splitlines()[:12]:
                stripped = line.strip()
                if _HEADING_PATTERN.match(stripped):
                    chapter_candidates.append(stripped)

    ocr_required = page_count > 0 and (
        (low_text_image_pages / page_count) >= 0.7
        or (total_alnum < 40 and pages_with_images > 0)
    )
    warning: str | None = None
    if ocr_required:
        warning = (
            f"'{display_name}' appears to be an image-only or scanned PDF "
            "and cannot be extracted accurately without OCR."
        )
    elif total_alnum == 0:
        warning = f"No readable text was found inside '{display_name}'."

    return "\n\n".join(pages_text), _dedupe_chapters(chapter_candidates), page_count, ocr_required, warning


def _extract_docx(path: Path, display_name: str) -> tuple[str, list[str], str | None]:
    doc = DocxDocument(str(path))
    parts: list[str] = []
    chapters: list[str] = []

    for para in doc.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style_name = (para.style.name if para.style else "") or ""
        if style_name.lower().startswith("heading") or _HEADING_PATTERN.match(text):
            chapters.append(text)
        parts.append(text)

    for table in doc.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                parts.append(" | ".join(dict.fromkeys(cells)))

    combined = _clean_whitespace("\n".join(parts))
    warning = None if combined else f"No readable text was found inside '{display_name}'."
    return combined, _dedupe_chapters(chapters), warning


def _extract_pptx(path: Path, display_name: str) -> tuple[str, list[str], int, str | None]:
    prs = Presentation(str(path))
    slides_out: list[str] = []
    chapters: list[str] = []
    slide_count = len(prs.slides)

    for idx, slide in enumerate(prs.slides, start=1):
        slide_lines: list[str] = []
        title_shape = slide.shapes.title
        if title_shape is not None and title_shape.has_text_frame:
            title_text = title_shape.text.strip()
            if title_text:
                chapters.append(title_text)
                slide_lines.append(f"Slide {idx}: {title_text}")

        for shape in slide.shapes:
            if shape == title_shape:
                continue
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    txt = para.text.strip()
                    if txt:
                        slide_lines.append(txt)
            elif shape.has_table:
                for row in shape.table.rows:
                    cells = [c.text.strip() for c in row.cells if c.text.strip()]
                    if cells:
                        slide_lines.append(" | ".join(dict.fromkeys(cells)))

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                slide_lines.append(f"Notes: {notes}")

        if slide_lines:
            slides_out.append("\n".join(slide_lines))

    combined = _clean_whitespace("\n\n".join(slides_out))
    warning = None if combined else f"No readable text was found inside '{display_name}'."
    return combined, _dedupe_chapters(chapters), slide_count, warning


def _validate_upload_safety(path: Path, ext: str, display_name: str) -> None:
    """Verify file magic bytes and guard against DOCX/PPTX zip-bomb decompression."""
    with path.open("rb") as f:
        head = f.read(8192)

    if ext == ".pdf":
        if not head.lstrip().startswith(b"%PDF-"):
            raise ExtractionError(f"'{display_name}' is not a valid PDF file.")
    elif ext in (".docx", ".pptx"):
        if not head.startswith(_ZIP_MAGICS):
            raise ExtractionError(f"'{display_name}' is not a valid {ext.upper().lstrip('.')} archive.")
        try:
            with zipfile.ZipFile(path, "r") as zf:
                infos = zf.infolist()
                if len(infos) > _MAX_ZIP_ENTRIES:
                    raise ExtractionError(f"'{display_name}' contains too many archive entries.")
                total_uncompressed = sum(max(0, info.file_size) for info in infos)
                if total_uncompressed > _MAX_UNCOMPRESSED_ZIP_BYTES:
                    raise UploadLimitError(
                        f"'{display_name}' expands beyond the 25 MB safety limit."
                    )
        except (ExtractionError, UploadLimitError):
            raise
        except Exception as exc:
            raise ExtractionError(f"'{display_name}' is corrupted or not a valid archive.") from exc
    elif ext in (".txt", ".md"):
        if b"\x00" in head:
            raise ExtractionError(f"'{display_name}' appears to be a binary file, not plain text.")


def _extract_plain(path: Path, display_name: str) -> tuple[str, list[str], str | None]:
    raw = path.read_bytes().decode("utf-8", errors="replace")
    cleaned = _clean_whitespace(raw)
    chapters = [
        line.strip()
        for line in cleaned.splitlines()
        if _HEADING_PATTERN.match(line.strip())
    ]
    warning = None if cleaned else f"'{display_name}' is empty."
    return cleaned, _dedupe_chapters(chapters), warning


async def extract_uploaded_files(
    files: list[UploadFile],
    *,
    max_bytes: int,
    max_files: int,
    max_chars: int,
) -> ExtractResponse:
    """Validate upload limits, extract text in /tmp, delete temp files, and detect scanned PDFs."""
    if not files:
        raise ExtractionError("Please upload at least one study document.")
    if len(files) > max_files:
        raise UploadLimitError(f"Please upload at most {max_files} files at a time.")

    tmp_root = "/tmp" if Path("/tmp").is_dir() else None
    total_bytes = 0
    doc_infos: list[ExtractedDocInfo] = []
    text_blocks: list[str] = []
    all_chapters: list[str] = []
    warnings: list[str] = []

    with tempfile.TemporaryDirectory(prefix="aral_", dir=tmp_root) as tmp_dir:
        tmp_path = Path(tmp_dir)

        for upload in files:
            display_name = Path(upload.filename or "document").name
            ext = Path(display_name).suffix.lower()
            if ext not in ALLOWED_EXTENSIONS:
                raise ExtractionError(
                    f"Unsupported file type '{ext or 'unknown'}' for '{display_name}'. "
                    "Allowed types: PDF, DOCX, PPTX, TXT, MD."
                )

            temp_file = tmp_path / f"{uuid.uuid4().hex}{ext}"
            file_size = 0
            with temp_file.open("wb") as out:
                while True:
                    chunk = await upload.read(_CHUNK_SIZE)
                    if not chunk:
                        break
                    file_size += len(chunk)
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        limit_mb = max_bytes / (1024 * 1024)
                        raise UploadLimitError(
                            f"Combined upload exceeds the {limit_mb:.1f} MB limit. "
                            "Remove a file or split large PDFs before uploading."
                        )
                    out.write(chunk)

            if file_size == 0:
                warning = f"'{display_name}' is empty (0 bytes)."
                warnings.append(warning)
                doc_infos.append(
                    ExtractedDocInfo(
                        filename=display_name,
                        extension=ext,
                        size_bytes=0,
                        word_count=0,
                        warning=warning,
                    )
                )
                continue

            page_or_slide: int | None = None
            ocr_required = False
            warning = None
            chapters: list[str] = []
            extracted = ""

            try:
                _validate_upload_safety(temp_file, ext, display_name)
                if ext == ".pdf":
                    extracted, chapters, page_or_slide, ocr_required, warning = _extract_pdf(
                        temp_file, display_name
                    )
                elif ext == ".docx":
                    extracted, chapters, warning = _extract_docx(temp_file, display_name)
                elif ext == ".pptx":
                    extracted, chapters, page_or_slide, warning = _extract_pptx(
                        temp_file, display_name
                    )
                else:
                    extracted, chapters, warning = _extract_plain(temp_file, display_name)
            except (ExtractionError, UploadLimitError):
                raise
            except Exception as exc:
                raise ExtractionError(
                    f"Could not read '{display_name}'. The file may be corrupted or password-protected."
                ) from exc
            finally:
                if temp_file.exists():
                    temp_file.unlink(missing_ok=True)

            if warning:
                warnings.append(warning)

            words = len(extracted.split()) if extracted else 0
            usable = bool(extracted and not (ocr_required and words < 15))
            doc_block = f"=== SOURCE: {display_name} ===\n{extracted}" if usable else ""
            doc_infos.append(
                ExtractedDocInfo(
                    filename=display_name,
                    extension=ext,
                    size_bytes=file_size,
                    word_count=words,
                    page_or_slide_count=page_or_slide,
                    ocr_required=ocr_required,
                    detected_chapters=chapters,
                    extracted_text=doc_block,
                    warning=warning,
                )
            )
            all_chapters.extend(chapters)

            if usable:
                text_blocks.append(doc_block)

    combined = "\n\n".join(text_blocks).strip()
    if len(combined.split()) < 15:
        detail = warnings[0] if warnings else "No readable study content could be extracted."
        raise ExtractionError(detail)

    truncated = False
    if len(combined) > max_chars:
        combined = combined[:max_chars].rsplit(" ", 1)[0].strip()
        truncated = True
        per_doc_cap = max(4_000, max_chars // max(1, sum(1 for d in doc_infos if d.extracted_text)))
        doc_infos = [
            d.model_copy(
                update={
                    "extracted_text": (
                        d.extracted_text[:per_doc_cap].rsplit(" ", 1)[0].strip()
                        if len(d.extracted_text) > per_doc_cap
                        else d.extracted_text
                    )
                }
            )
            for d in doc_infos
        ]
        warnings.append(
            f"Combined study text exceeded {max_chars:,} characters and was trimmed to fit serverless limits."
        )

    deduped_chapters = _dedupe_chapters(all_chapters)
    total_words = sum(info.word_count for info in doc_infos)

    return ExtractResponse(
        documents=doc_infos,
        combined_text=combined,
        total_bytes=total_bytes,
        total_words=total_words,
        chapters=deduped_chapters,
        warnings=warnings,
        truncated=truncated,
    )
