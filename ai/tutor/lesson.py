"""The lesson turn: one JSON format read by the board, the avatar and tools.

The tutor never returns free text alone. The board draws ``board`` operations,
the avatar speaks ``say``, and both advance step by step, which keeps them in
step. Citations are filled in by the server from the database, never taken
from the model, so a page number can't be invented.
"""

from __future__ import annotations

import re
from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field


class TitleOp(BaseModel):
    op: Literal["title"] = "title"
    text: str = Field(max_length=200)


class WriteOp(BaseModel):
    op: Literal["write"] = "write"
    text: str = Field(max_length=400)
    style: Literal["body", "math", "note"] = "body"


class StepOp(BaseModel):
    op: Literal["step"] = "step"
    n: int = Field(ge=1, le=50)
    text: str = Field(max_length=300)


class BoxOp(BaseModel):
    op: Literal["box"] = "box"
    text: str = Field(max_length=200)


class ArrowOp(BaseModel):
    op: Literal["arrow"] = "arrow"
    text: str = Field(max_length=200)


class UnderlineOp(BaseModel):
    """Underline an earlier op on the board, by its index in the whole turn."""

    op: Literal["underline"] = "underline"
    target: int = Field(ge=0)


class GraphOp(BaseModel):
    """Plot y = fn(x). The client parses ``fn`` with a safe maths parser."""

    op: Literal["graph"] = "graph"
    fn: str = Field(max_length=80, pattern=r"^[0-9x+\-*/^(). a-z]*$")
    xmin: float = -5
    xmax: float = 5


class CiteOp(BaseModel):
    op: Literal["cite"] = "cite"
    passage_id: str


class ClearOp(BaseModel):
    op: Literal["clear"] = "clear"


BoardOp = Annotated[
    Union[
        TitleOp, WriteOp, StepOp, BoxOp, ArrowOp, UnderlineOp, GraphOp, CiteOp, ClearOp
    ],
    Field(discriminator="op"),
]


class LessonStep(BaseModel):
    say: str = Field(max_length=800)
    board: list[BoardOp] = Field(default_factory=list, max_length=12)


class Citation(BaseModel):
    passage_id: str
    material_id: str
    material_title: str
    page: int
    quote: str


class SuggestedTool(BaseModel):
    tool: Literal["graph", "code"]
    reason: str
    payload: dict = Field(default_factory=dict)


class LessonTurn(BaseModel):
    kind: Literal["answer", "worked_example", "not_covered"]
    title: str
    steps: list[LessonStep] = Field(max_length=20)
    citations: list[Citation] = Field(default_factory=list)
    grounded: bool
    suggested_tool: Optional[SuggestedTool] = None
    follow_up: Optional[str] = None
    source: Literal["model", "extractive", "answer_key"]

    def cited_ids(self) -> set[str]:
        ids = {c.passage_id for c in self.citations}
        for step in self.steps:
            ids |= {op.passage_id for op in step.board if isinstance(op, CiteOp)}
        return ids


_SPEAK = [
    (re.compile(r"(\w)\^2\b"), r"\1 squared"),
    (re.compile(r"(\w)\^3\b"), r"\1 cubed"),
    (re.compile(r"(\w)\^(\w+)"), r"\1 to the power \2"),
    (re.compile(r"\bsqrt\(([^)]*)\)"), r"the square root of \1"),
    (re.compile(r"\s*=\s*"), " equals "),
    (re.compile(r"\s+\*\s+|(?<=\d)\s*\*\s*(?=\w)"), " times "),
    (re.compile(r"\s+/\s+"), " divided by "),
    (re.compile(r"(?<=\s)-(?=\s)"), "minus"),
    (re.compile(r"(?<=\s)\+(?=\s)"), "plus"),
]


def speakable(text: str) -> str:
    """Turn board maths into words a speech voice reads naturally."""
    out = text
    for pat, rep in _SPEAK:
        out = pat.sub(rep, out)
    return re.sub(r"\s+", " ", out).strip()
