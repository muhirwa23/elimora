"""Split extracted pages into passages that keep their page and heading.

Passages never cross a page boundary, so every citation points at exactly one
page. Long pages are split on paragraph boundaries into passages of about
``max_words``; very short trailing pieces are merged into the previous passage
on the same page.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from content.materials.extraction import Page

_NUMBERED_HEADING = re.compile(
    r"^(\d+(\.\d+)*\.?|[IVX]+\.|Chapter \d+|Unit \d+|Topic \d+)\s+[A-Z(]"
)


@dataclass
class Passage:
    page: int
    ordinal: int  # order within the material
    heading: str
    text: str

    @property
    def word_count(self) -> int:
        return len(self.text.split())


def looks_like_heading(line: str) -> bool:
    s = line.strip()
    if not s or len(s) > 80 or len(s.split()) > 10:
        return False
    if s.endswith((".", ",", ";", "?")) and not _NUMBERED_HEADING.match(s):
        return False
    if _NUMBERED_HEADING.match(s):
        return True
    letters = [c for c in s if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) / len(letters) > 0.8:
        return True
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z'-]*", s)]
    small = {"of", "and", "the", "in", "on", "a", "an", "to", "for", "with", "vs"}
    return bool(words) and all(w[0].isupper() or w.lower() in small for w in words)


def chunk_pages(
    pages: list[Page], max_words: int = 450, min_words: int = 40
) -> list[Passage]:
    passages: list[Passage] = []
    heading = ""
    ordinal = 0
    for page in pages:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n|\n(?=[•\-\*] )", page.text)]
        # PDFs often lose blank lines: fall back to single lines as paragraphs
        if len(paragraphs) <= 1:
            paragraphs = [ln.strip() for ln in page.text.splitlines()]
        buf: list[str] = []
        buf_heading = heading
        words = 0

        def flush():
            nonlocal buf, words, ordinal
            text = "\n".join(buf).strip()
            if not text:
                buf, words = [], 0
                return
            if (
                passages
                and passages[-1].page == page.number
                and len(text.split()) < min_words
                and passages[-1].word_count + len(text.split()) <= max_words * 1.3
            ):
                passages[-1].text += "\n" + text
            else:
                passages.append(Passage(page.number, ordinal, buf_heading, text))
                ordinal += 1
            buf, words = [], 0

        for para in paragraphs:
            if not para:
                continue
            first_line = para.splitlines()[0]
            if looks_like_heading(first_line):
                heading = first_line.strip()
                if words >= min_words:
                    flush()
                if not buf:
                    buf_heading = heading
            n = len(para.split())
            if words + n > max_words and buf:
                flush()
                buf_heading = heading
            buf.append(para)
            words += n
        flush()
    return passages
