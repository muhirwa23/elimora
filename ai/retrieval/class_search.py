"""Search inside one class's materials (BM25, pure Python).

Why BM25 and not embeddings for the pilot: it needs no model download, runs on
any CPU in milliseconds for a class-sized corpus (hundreds to a few thousand
passages), and its matches are explainable to a teacher. Its weakness is
paraphrase ("cost of making goods" vs "production cost"); a hybrid with a small
multilingual embedding model is the planned next step and can slot in behind
``search``.

The caller passes only passages the student may see (one class), so this
module never decides access.
"""

from __future__ import annotations

import functools
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from typing import Iterable, Protocol

_STOP = set(
    """a an and are as at be been but by can could did do does doing for from had has
    have how i if in into is it its me my no not of on or our so such than that the
    their them then there these they this those to too us was we were what when where
    which who whom why will with would you your yours about above after again against
    all am any because before being below between both down during each few further
    here more most other own same she he her his him some only over under until up
    very just also may might must shall should one two use used using give explain
    tell define describe show find please le la les des un une et est en du de que qui
    pour dans sur au aux par pas ne ce cette ces se sa son ses
    know happen happens work works mean means get make need want way thing things
    example examples""".split()
)

_TOKEN = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")


def _fold(text: str) -> str:
    text = text.lower()
    if text.isascii():
        return text
    text = unicodedata.normalize("NFKD", text)
    return "".join(c for c in text if not unicodedata.combining(c))


@functools.lru_cache(maxsize=50000)
def _stem(tok: str) -> str:
    # Light English suffix stripping; enough to match plural/verb forms.
    for suf in (
        "wards",
        "ward",
        "ations",
        "ation",
        "ings",
        "ing",
        "ies",
        "ied",
        "es",
        "ed",
        "s",
    ):
        if suf.startswith("ward") and tok.endswith(suf) and len(tok) > len(suf) + 1:
            return tok[: -len(suf)]
        if len(tok) > len(suf) + 3 and tok.endswith(suf):
            if suf in ("ies", "ied"):
                return tok[: -len(suf)] + "y"
            return tok[: -len(suf)]
    return tok


def tokenize(text: str) -> list[str]:
    stop = _STOP
    return [
        _stem(t)
        for t in _TOKEN.findall(_fold(text))
        if (len(t) > 1 or t.isdigit()) and t not in stop
    ]


class SearchablePassage(Protocol):
    id: str
    text: str
    heading: str


@dataclass
class Hit:
    passage: SearchablePassage
    score: float
    coverage: float  # share of the question's (in-class) terms found in this passage
    known: float = (
        1.0  # share of the question's terms that appear anywhere in the class
    )
    matched_terms: list[str] = field(default_factory=list)


class ClassIndex:
    """Tokenized passages of one class, built once and reused for every question."""

    def __init__(self, passages: Iterable[SearchablePassage]):
        self.docs = list(passages)
        self.tf = [Counter(tokenize(f"{d.heading}\n{d.text}")) for d in self.docs]
        self.lengths = [sum(c.values()) or 1 for c in self.tf]
        self.n = len(self.docs)
        self.avgdl = (sum(self.lengths) / self.n) if self.n else 1.0
        self.df: Counter = Counter()
        for c in self.tf:
            self.df.update(c.keys())
        # term -> doc indexes, so a question only scores passages sharing a word
        self.postings: dict[str, list[int]] = {}
        for i, c in enumerate(self.tf):
            for t in c:
                self.postings.setdefault(t, []).append(i)

    def search(
        self, question: str, k: int = 4, k1: float = 1.4, b: float = 0.75
    ) -> list[Hit]:
        if not self.docs:
            return []
        q_terms = list(dict.fromkeys(tokenize(question)))
        if not q_terms:
            return []
        n, df = self.n, self.df
        idf = {t: math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5)) for t in q_terms}
        # Coverage is measured over words the class materials use at all, so one
        # unusual word ("calculate") doesn't hide a good match; ``known`` keeps
        # questions that are mostly about other things ("first president of
        # Rwanda") from passing on one shared word.
        in_vocab = [t for t in q_terms if df[t] > 0]
        known = len(in_vocab) / len(q_terms)
        total_idf = sum(idf[t] for t in in_vocab) or 1.0
        candidates = sorted({i for t in in_vocab for i in self.postings.get(t, ())})
        hits: list[Hit] = []
        for i in candidates:
            tf, dl = self.tf[i], self.lengths[i]
            score = 0.0
            matched = []
            for t in q_terms:
                f = tf.get(t, 0)
                if not f:
                    continue
                matched.append(t)
                score += (
                    idf[t] * f * (k1 + 1) / (f + k1 * (1 - b + b * dl / self.avgdl))
                )
            # coverage weighted by idf so rare words matter more than common ones
            cov = sum(idf[t] for t in matched) / total_idf
            hits.append(Hit(self.docs[i], score, cov, known, matched))
        hits.sort(key=lambda h: h.score, reverse=True)
        return hits[:k]


def search(
    question: str, passages: Iterable[SearchablePassage], k: int = 4
) -> list[Hit]:
    """One-off search (builds a throwaway index). Services should reuse a ClassIndex."""
    return ClassIndex(passages).search(question, k=k)


def is_grounded(
    hits: list[Hit], min_coverage: float = 0.5, min_known: float = 0.6
) -> bool:
    """Whether the best passage covers enough of the question to answer from.

    Calibrated on scripts/eval_citations.py; see docs/elimora/ for the score.
    """
    return (
        bool(hits) and hits[0].coverage >= min_coverage and hits[0].known >= min_known
    )
