"""Extract text page by page from teacher course materials.

Every page keeps its 1-based page number so answers can cite it. Supported:

- PDF  -> one page per PDF page (pypdf)
- PPTX -> one page per slide (standard library zip + XML)
- DOCX -> pages split on explicit/rendered page breaks (standard library)
- TXT / MD -> pages split on form feeds, else one page per ~500 words

Scanned PDFs (no text layer) come back with empty pages; the caller marks the
material as failed with a clear message instead of guessing (OCR is release 1.5).
"""

from __future__ import annotations

import io
import re
import zipfile
from dataclasses import dataclass
from xml.etree import ElementTree as ET

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"

SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".txt", ".md"}


class ExtractionError(Exception):
    """Raised when a file cannot be read as course material."""


@dataclass
class Page:
    number: int  # 1-based, as the student sees it
    text: str


def _ext(filename: str) -> str:
    m = re.search(r"(\.[A-Za-z0-9]+)$", filename or "")
    return m.group(1).lower() if m else ""


def extract_pages(filename: str, contents: bytes) -> list[Page]:
    """Return the file's pages with their text. Raises ExtractionError."""
    ext = _ext(filename)
    if ext not in SUPPORTED_EXTENSIONS:
        raise ExtractionError(
            f"Unsupported file type '{ext or 'none'}'. Upload PDF, Word, PowerPoint or text."
        )
    try:
        if ext == ".pdf":
            pages = _pdf_pages(contents)
        elif ext == ".pptx":
            pages = _pptx_pages(contents)
        elif ext == ".docx":
            pages = _docx_pages(contents)
        else:
            pages = _text_pages(contents.decode("utf-8", errors="replace"))
    except ExtractionError:
        raise
    except Exception as exc:  # corrupt or encrypted files
        raise ExtractionError(f"Could not read the file: {exc}") from exc

    pages = [Page(p.number, _clean(p.text)) for p in pages]
    if not any(p.text.strip() for p in pages):
        raise ExtractionError(
            "No text found. The file may be a scan or image-only; scanned notes are "
            "not supported yet."
        )
    return pages


def _clean(text: str) -> str:
    text = text.replace("\u00ad", "")  # soft hyphen
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)  # de-hyphenate line breaks
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _pdf_pages(contents: bytes) -> list[Page]:
    from pypdf import PdfReader  # listed in requirements.txt

    reader = PdfReader(io.BytesIO(contents))
    if reader.is_encrypted:
        try:
            reader.decrypt("")
        except Exception as exc:
            raise ExtractionError("The PDF is password-protected.") from exc
    return [
        Page(i + 1, page.extract_text() or "") for i, page in enumerate(reader.pages)
    ]


def _pptx_pages(contents: bytes) -> list[Page]:
    with zipfile.ZipFile(io.BytesIO(contents)) as zf:
        slides = sorted(
            (n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
            key=lambda n: int(re.search(r"(\d+)\.xml$", n).group(1)),
        )
        pages = []
        for i, name in enumerate(slides):
            root = ET.fromstring(zf.read(name))
            paras = []
            for p in root.iter(f"{_A}p"):
                line = "".join(t.text or "" for t in p.iter(f"{_A}t")).strip()
                if line:
                    paras.append(line)
            pages.append(Page(i + 1, "\n".join(paras)))
        return pages


def _docx_pages(contents: bytes) -> list[Page]:
    with zipfile.ZipFile(io.BytesIO(contents)) as zf:
        root = ET.fromstring(zf.read("word/document.xml"))
    pages: list[list[str]] = [[]]
    explicit_breaks = 0
    for p in root.iter(f"{_W}p"):
        parts: list[str] = []
        for el in p.iter():
            if el.tag == f"{_W}t":
                parts.append(el.text or "")
            elif el.tag == f"{_W}tab":
                parts.append(" ")
            elif (
                el.tag == f"{_W}br" and el.get(f"{_W}type") == "page"
            ) or el.tag == f"{_W}lastRenderedPageBreak":
                if parts:
                    pages[-1].append("".join(parts))
                    parts = []
                if pages[-1]:
                    pages.append([])
                    explicit_breaks += 1
        line = "".join(parts).strip()
        if line:
            pages[-1].append(line)
    if explicit_breaks == 0:
        return _text_pages("\n".join(pages[0]))
    return [Page(i + 1, "\n".join(lines)) for i, lines in enumerate(pages) if lines]


def _text_pages(text: str, words_per_page: int = 500) -> list[Page]:
    if "\f" in text:
        return [Page(i + 1, t) for i, t in enumerate(text.split("\f"))]
    lines = text.splitlines()
    pages, current, count = [], [], 0
    for line in lines:
        current.append(line)
        count += len(line.split())
        if count >= words_per_page and not line.strip():
            pages.append("\n".join(current))
            current, count = [], 0
    if current:
        pages.append("\n".join(current))
    return [Page(i + 1, t) for i, t in enumerate(pages)]
