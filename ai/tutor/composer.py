"""Build lesson turns: from class passages (answers) or teacher answer keys.

Pure functions, no database or network, so they're easy to test. The tutor
service passes in passages it already filtered to the student's class.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Optional

from pydantic import ValidationError

from ai.retrieval.class_search import Hit, tokenize
from ai.tutor.lesson import (
    BoxOp,
    Citation,
    CiteOp,
    GraphOp,
    LessonStep,
    LessonTurn,
    StepOp,
    SuggestedTool,
    TitleOp,
    WriteOp,
    speakable,
)


@dataclass
class PassageRef:
    id: str
    material_id: str
    material_title: str
    page: int
    heading: str
    text: str


@dataclass
class AnswerKeyRef:
    id: str
    topic: str
    problem: str
    steps: list[str]
    final_answer: str


_SENT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9(])")
_PARA = re.compile(r"\n\s*\n|\n(?=\s*[•\-\*] )")
_GRAPHABLE = re.compile(r"\b(?:y|f\(x\))\s*=\s*([0-9x+\-*/^(). ]{3,60})")


def sentences(text: str) -> list[str]:
    """Split into sentences. PDF line breaks inside a paragraph are joined first."""
    out = []
    for para in _PARA.split(text):
        lines = [ln.strip() for ln in para.splitlines() if ln.strip()]
        joined = ""
        for ln in lines:
            # keep a heading-like first line apart from the paragraph body
            if not joined:
                joined = ln
            elif (
                joined
                and not joined.endswith((".", "!", "?", ":"))
                and len(joined.split()) <= 10
                and ln[:1].isupper()
                and joined == lines[0]
            ):
                joined = joined + ". " + ln
            else:
                joined = joined + " " + ln
        for s in _SENT.split(joined):
            s = s.strip(" •-*\t")
            if len(s.split()) >= 4:
                out.append(s)
    return out


def _quote(text: str, limit: int = 220) -> str:
    t = re.sub(r"\s+", " ", text).strip()
    return t if len(t) <= limit else t[: limit - 1].rsplit(" ", 1)[0] + "…"


def citation_for(p: PassageRef, quote: Optional[str] = None) -> Citation:
    return Citation(
        passage_id=p.id,
        material_id=p.material_id,
        material_title=p.material_title,
        page=p.page,
        quote=_quote(quote or p.text),
    )


def _best_sentences(question: str, text: str, n: int = 3) -> list[str]:
    q = set(tokenize(question))
    scored = []
    for i, s in enumerate(sentences(text)):
        overlap = len(q & set(tokenize(s)))
        scored.append((overlap, -i, s))
    scored.sort(reverse=True)
    chosen = [s for ov, _, s in scored[:n] if ov > 0] or [s for _, _, s in scored[:1]]
    order = {s: i for i, s in enumerate(sentences(text))}
    return sorted(chosen, key=lambda s: order.get(s, 0))


def _graph_tool(text: str) -> Optional[tuple[GraphOp, SuggestedTool]]:
    m = _GRAPHABLE.search(text)
    if not m:
        return None
    fn = m.group(1).strip().rstrip(".")
    try:
        op = GraphOp(fn=fn.replace(" ", ""), xmin=-5, xmax=5)
    except ValidationError:
        return None
    tool = SuggestedTool(
        tool="graph",
        reason="This example has a function you can explore on a graph.",
        payload={"fn": op.fn},
    )
    return op, tool


def not_covered(question: str, nearest: Optional[PassageRef] = None) -> LessonTurn:
    say = (
        "I couldn't find this in your class materials, so I won't guess. "
        "You can ask your teacher, or ask me about a topic from your notes."
    )
    board = [
        TitleOp(text="Not in your class materials"),
        WriteOp(text=question, style="note"),
    ]
    follow = None
    if nearest and nearest.heading:
        follow = f"Do you want to look at “{nearest.heading}” instead?"
        board.append(
            WriteOp(
                text=f"Closest topic in your notes: {nearest.heading}", style="note"
            )
        )
    return LessonTurn(
        kind="not_covered",
        title="Not in your class materials",
        steps=[LessonStep(say=say, board=board)],
        citations=[],
        grounded=False,
        follow_up=follow,
        source="extractive",
    )


def extractive_answer(question: str, hits: list[Hit]) -> LessonTurn:
    """Answer with sentences quoted from the best passages (no model needed)."""
    top: list[PassageRef] = [h.passage for h in hits[:2] if h.coverage >= 0.34] or [
        hits[0].passage
    ]
    steps: list[LessonStep] = []
    citations: list[Citation] = []
    title = _quote(question, 120)
    steps.append(
        LessonStep(
            say="Let's look at what your class notes say about this.",
            board=[TitleOp(text=title)],
        )
    )
    for p in top:
        chosen = _best_sentences(question, p.text)
        citations.append(citation_for(p, " ".join(chosen)))
        for s in chosen:
            steps.append(
                LessonStep(say=speakable(s), board=[WriteOp(text=_quote(s, 400))])
            )
        steps[-1].board.append(CiteOp(passage_id=p.id))
    tool = None
    g = _graph_tool(" ".join(p.text for p in top))
    if g:
        op, tool = g
        steps.append(
            LessonStep(say="Here is that function drawn as a graph.", board=[op])
        )
    return LessonTurn(
        kind="answer",
        title=title,
        steps=steps,
        citations=citations,
        grounded=True,
        suggested_tool=tool,
        follow_up="Want a quick question to check you've got it?",
        source="extractive",
    )


def worked_example(key: AnswerKeyRef) -> LessonTurn:
    """Teach the teacher's worked solution on the board, every step, in order."""
    steps = [
        LessonStep(
            say=f"Let's work through this together. {speakable(key.problem)}",
            board=[TitleOp(text=key.topic), WriteOp(text=key.problem, style="math")],
        )
    ]
    for i, s in enumerate(key.steps, start=1):
        steps.append(
            LessonStep(say=f"Step {i}. {speakable(s)}", board=[StepOp(n=i, text=s)])
        )
    steps.append(
        LessonStep(
            say=f"So the answer is {speakable(key.final_answer)}.",
            board=[BoxOp(text=key.final_answer)],
        )
    )
    tool = None
    g = _graph_tool(key.problem + " " + " ".join(key.steps))
    if g:
        op, tool = g
        steps.append(LessonStep(say="Let's see it on a graph.", board=[op]))
    return LessonTurn(
        kind="worked_example",
        title=key.topic,
        steps=steps,
        citations=[],
        grounded=True,
        suggested_tool=tool,
        follow_up="Try a similar question on your own?",
        source="answer_key",
    )


# ── Model-written turns ───────────────────────────────────────────────────────

SYSTEM_PROMPT = """You are Elimora, a patient teacher for secondary and university students.
You teach on a board, step by step, like a real teacher at a whiteboard.
Rules:
- Use ONLY the numbered passages from the student's class materials. Never use outside facts.
- If the passages do not answer the question, set "grounded": false and give no steps.
- Every step you write must be supported by a passage you cite.
- Keep each "say" under 60 words, plain and warm. Board text is short, like notes.
Return one JSON object:
{"grounded": true|false, "title": str,
 "steps": [{"say": str, "board": [ops]}],
 "cite": [passage ids you used], "follow_up": str}
Board ops: {"op":"title","text"}, {"op":"write","text","style":"body|math|note"},
{"op":"step","n","text"}, {"op":"box","text"}, {"op":"arrow","text"},
{"op":"underline","target": index}, {"op":"graph","fn":"x^2-4","xmin":-5,"xmax":5},
{"op":"cite","passage_id"}."""


def model_prompt(question: str, passages: list[PassageRef]) -> str:
    blocks = [
        f"[{p.id}] ({p.material_title}, page {p.page}; {p.heading or 'no heading'})\n{p.text}"
        for p in passages
    ]
    return "Passages:\n\n" + "\n\n".join(blocks) + f"\n\nStudent question: {question}"


class InvalidModelTurn(Exception):
    pass


def parse_model_turn(raw: str, passages: list[PassageRef]) -> LessonTurn:
    """Validate a model's JSON. Citations must point at the given passages."""
    by_id = {p.id: p for p in passages}
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise InvalidModelTurn(f"not JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise InvalidModelTurn("not an object")
    cites = [c for c in data.get("cite") or [] if isinstance(c, str)]
    if any(c not in by_id for c in cites):
        raise InvalidModelTurn("cites a passage that was not retrieved")
    if not data.get("grounded"):
        return not_covered(data.get("title") or "")
    if not cites:
        raise InvalidModelTurn("grounded answer without citations")
    try:
        steps = [LessonStep.model_validate(s) for s in data.get("steps") or []]
    except ValidationError as exc:
        raise InvalidModelTurn(f"bad steps: {exc.errors()[:2]}") from exc
    if not steps:
        raise InvalidModelTurn("no steps")
    for st in steps:
        for op in st.board:
            if isinstance(op, CiteOp) and op.passage_id not in by_id:
                raise InvalidModelTurn("board cites unknown passage")
    turn = LessonTurn(
        kind="answer",
        title=str(data.get("title") or "")[:200] or "Answer",
        steps=steps,
        citations=[citation_for(by_id[c]) for c in dict.fromkeys(cites)],
        grounded=True,
        follow_up=(str(data["follow_up"])[:300] if data.get("follow_up") else None),
        source="model",
    )
    g = next((op for st in steps for op in st.board if isinstance(op, GraphOp)), None)
    if g:
        turn.suggested_tool = SuggestedTool(
            tool="graph", reason="Explore this function.", payload={"fn": g.fn}
        )
    return turn
