"""Tutor service: grounded answers and worked examples for one class."""

from __future__ import annotations

import logging
import threading
import uuid
from collections import OrderedDict
from typing import Optional

from sqlalchemy.orm import Session

from ai.retrieval.class_search import ClassIndex, is_grounded
from ai.tutor import llm
from ai.tutor.composer import (
    SYSTEM_PROMPT,
    AnswerKeyRef,
    InvalidModelTurn,
    PassageRef,
    extractive_answer,
    model_prompt,
    not_covered,
    parse_model_turn,
    worked_example,
)
from ai.tutor.lesson import LessonTurn
from common.exceptions import NotFoundError, ValidationError
from content.materials.service import MaterialsService
from data.models import AnswerKey, LessonEvent, Material, User
from learning.classrooms.service import ClassroomService

log = logging.getLogger(__name__)

# Per-process cache of class search indexes. The key includes a signature of
# the class's ready materials, so an upload or delete builds a fresh index.
_INDEX_CACHE: "OrderedDict[str, tuple[tuple, ClassIndex]]" = OrderedDict()
_INDEX_LOCK = threading.Lock()
_INDEX_MAX = 64


class TutorService:
    def __init__(self, session: Session):
        self.db = session
        self.classes = ClassroomService(session)
        self.materials = MaterialsService(session)

    def _check_student_allowed(self, actor: User, role_in_class: str) -> None:
        self.classes.require_consent(actor, role_in_class)

    def passage_refs(self, class_id: str, school_id: str) -> list[PassageRef]:
        titles = {
            m.id: m.title
            for m in self.db.query(Material.id, Material.title).filter(
                Material.class_id == class_id
            )
        }
        return [
            PassageRef(
                id=p.id,
                material_id=p.material_id,
                material_title=titles.get(p.material_id, ""),
                page=p.page,
                heading=p.heading,
                text=p.text,
            )
            for p in self.materials.class_passages(class_id, school_id)
        ]

    def class_index(self, class_id: str, school_id: str) -> ClassIndex:
        sig = tuple(
            sorted(
                (m.id, m.passages_count or 0)
                for m in self.db.query(Material.id, Material.passages_count).filter(
                    Material.class_id == class_id, Material.status == "ready"
                )
            )
        )
        with _INDEX_LOCK:
            hit = _INDEX_CACHE.get(class_id)
            if hit and hit[0] == sig:
                _INDEX_CACHE.move_to_end(class_id)
                return hit[1]
        index = ClassIndex(self.passage_refs(class_id, school_id))
        with _INDEX_LOCK:
            _INDEX_CACHE[class_id] = (sig, index)
            while len(_INDEX_CACHE) > _INDEX_MAX:
                _INDEX_CACHE.popitem(last=False)
        return index

    async def ask(
        self, actor: User, class_id: str, question: str
    ) -> tuple[LessonTurn, str]:
        question = (question or "").strip()
        if not 2 <= len(question) <= 500:
            raise ValidationError("Ask a question of 2 to 500 characters", "question")
        cls, role = self.classes.access(actor, class_id)
        self._check_student_allowed(actor, role)

        hits = self.class_index(cls.id, cls.school_id).search(question, k=4)
        prompt_tokens = completion_tokens = 0
        model: Optional[str] = None

        if not is_grounded(hits):
            turn = not_covered(question, hits[0].passage if hits else None)
        else:
            turn = extractive_answer(question, hits)
            if llm.configured():
                try:
                    res = await llm.chat_json(
                        SYSTEM_PROMPT, model_prompt(question, [h.passage for h in hits])
                    )
                    prompt_tokens, completion_tokens = (
                        res.prompt_tokens,
                        res.completion_tokens,
                    )
                    model = llm.model_name()
                    turn = parse_model_turn(res.content, [h.passage for h in hits])
                except (llm.LLMUnavailable, InvalidModelTurn) as exc:
                    # Keep the extractive answer: it only quotes the class notes.
                    log.warning("tutor model turn rejected, using extractive: %s", exc)

        event_id = self._log(
            actor,
            cls,
            "ask",
            question,
            turn,
            [h.passage.id for h in hits],
            model,
            prompt_tokens,
            completion_tokens,
        )
        return turn, event_id

    def teach_example(
        self, actor: User, class_id: str, key_id: str
    ) -> tuple[LessonTurn, str]:
        cls, role = self.classes.access(actor, class_id)
        self._check_student_allowed(actor, role)
        key = (
            self.db.query(AnswerKey)
            .filter(AnswerKey.id == key_id, AnswerKey.class_id == cls.id)
            .first()
        )
        if key is None:
            raise NotFoundError("Answer key", key_id)
        turn = worked_example(
            AnswerKeyRef(
                key.id, key.topic, key.problem, list(key.steps), key.final_answer
            )
        )
        event_id = self._log(actor, cls, "example", key.problem, turn, [], None, 0, 0)
        return turn, event_id

    def _log(self, actor, cls, kind, question, turn, passage_ids, model, pt, ct) -> str:
        ev = LessonEvent(
            id=str(uuid.uuid4()),
            school_id=cls.school_id,
            class_id=cls.id,
            student_id=actor.id,
            kind=kind,
            question=question,
            turn=turn.model_dump(),
            grounded=turn.grounded,
            passage_ids=passage_ids,
            source=turn.source,
            model=model,
            prompt_tokens=pt,
            completion_tokens=ct,
        )
        self.db.add(ev)
        self.db.commit()
        return ev.id

    def flag(self, actor: User, event_id: str, note: str) -> None:
        ev = (
            self.db.query(LessonEvent)
            .filter(
                LessonEvent.id == event_id, LessonEvent.school_id == actor.school_id
            )
            .first()
            if actor.school_id
            else None
        )
        if ev is None:
            raise NotFoundError("Answer", event_id)
        if ev.student_id != actor.id:
            self.classes.access(actor, ev.class_id, need="teacher")
        ev.flagged = True
        ev.flag_note = (note or "").strip()[:500] or None
        self.db.commit()
