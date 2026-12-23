"""Draft practice questions from class passages, without a model.

Finds definition sentences ("Fixed costs are costs that ...", "... is called
the discriminant") and turns each into a multiple-choice question whose wrong
choices are other terms defined in the same class. Every question remembers
the passage it came from. Drafts are never shown to students until a teacher
approves them.
"""

from __future__ import annotations

import random
import re
from dataclasses import dataclass

from ai.tutor.composer import PassageRef, sentences

_IS = re.compile(
    r"^(?P<term>(?:(?:A|An|The)\s)?[A-Za-z][A-Za-z\-]*(?:\s[A-Za-z\-]+){0,4}?)\s(?:is|are)\s(?P<def>.+)$"
)
_CALLED = re.compile(
    r"^(?P<def>.{20,}?)\s(?:is|are)\s(?:often\s)?called\s(?:the\s|a\s|an\s)?(?P<term>[A-Za-z][A-Za-z\- ]{2,40}?)(?:[,.]|$)"
)
_BAD_FIRST = {
    "if",
    "when",
    "where",
    "while",
    "because",
    "although",
    "since",
    "so",
    "then",
    "for",
    "in",
    "on",
    "at",
    "by",
    "to",
    "from",
    "with",
    "as",
    "and",
    "but",
    "or",
    "special",
    "useful",
    "best",
    "first",
    "next",
    "finally",
    "example",
    "here",
    "these",
    "its",
    "their",
    "his",
    "her",
    "our",
    "my",
    "this",
    "that",
    "such",
    "x",
    "y",
}
_BAD_LAST = {"of", "and", "the", "a", "an", "to", "in", "for", "with", "by", "on"}
_BAD_SUBJECT = {
    "it",
    "this",
    "that",
    "there",
    "these",
    "those",
    "which",
    "he",
    "she",
    "they",
    "here",
    "what",
    "the graph",
    "the formula",
    "the answer",
    "the result",
    "one",
}


@dataclass
class Draft:
    passage: PassageRef
    topic: str
    term: str
    definition: str


def _clean_term(term: str) -> str:
    return re.sub(r"^(a|an|the)\s", "", term.strip(), flags=re.I).strip().lower()


def _topic(heading: str) -> str:
    return re.sub(r"^\d+(\.\d+)*\.?\s*", "", heading or "").strip() or "General"


def find_definitions(passages: list[PassageRef]) -> list[Draft]:
    out: list[Draft] = []
    seen: set[str] = set()
    for p in passages:
        for s in sentences(p.text):
            s = s.rstrip(".")
            term = definition = None
            m = _CALLED.match(s)
            if m:
                term, definition = m.group("term"), m.group("def")
            else:
                m = _IS.match(s)
                if m and m.group("term").strip().lower() not in _BAD_SUBJECT:
                    term, definition = m.group("term"), m.group("def")
            if not term:
                continue
            t = _clean_term(term)
            words = t.split()
            if not t or t in seen or len(t) < 3 or len(definition.split()) < 6:
                continue
            if words[0] in _BAD_FIRST or words[-1] in _BAD_LAST or len(words) > 4:
                continue
            if any(ch.isdigit() for ch in t):
                continue
            letters = sum(c.isalpha() for c in definition)
            if not definition[:1].isalpha() or letters < 0.75 * len(
                definition.replace(" ", "")
            ):
                continue
            if definition.split()[-1].lower() in {
                "it",
                "this",
                "they",
                "them",
                "is",
                "the",
            }:
                continue
            # Hide the term if the definition repeats it
            masked = re.sub(re.escape(t), "___", definition, flags=re.I)
            seen.add(t)
            out.append(Draft(p, _topic(p.heading), t, masked))
    return out


def build_questions(
    passages: list[PassageRef], seed: int = 7, limit: int = 30
) -> list[dict]:
    """Return question dicts: prompt, choices, answer_index, explanation, topic, passage."""
    rng = random.Random(seed)
    drafts = find_definitions(passages)
    terms = [d.term for d in drafts]
    questions = []
    for d in drafts[:limit]:
        # Prefer wrong choices from the same material, so they are plausible
        same = [
            x.term
            for x in drafts
            if x.term != d.term and x.passage.material_id == d.passage.material_id
        ]
        others = same if len(same) >= 3 else [t for t in terms if t != d.term]
        if len(others) < 3:
            continue
        choices = rng.sample(others, 3) + [d.term]
        rng.shuffle(choices)
        questions.append(
            {
                "topic": d.topic,
                "prompt": f"Which term from your notes matches this? “{d.definition[0].upper() + d.definition[1:]}”",
                "choices": [c[0].upper() + c[1:] for c in choices],
                "answer_index": choices.index(d.term),
                "explanation": f"Your notes, {d.passage.material_title} page {d.passage.page}, define {d.term} this way.",
                "passage": d.passage,
            }
        )
    return questions
