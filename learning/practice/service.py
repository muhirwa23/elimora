"""Answer keys, question drafts and approval, daily reviews (FSRS), mastery, dashboard."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Optional

from fsrs import Card, Rating, Scheduler
from sqlalchemy import func
from sqlalchemy.orm import Session

from common.exceptions import NotFoundError, ValidationError
from data.models import (
    AnswerKey,
    Attempt,
    ClassMember,
    LessonEvent,
    Question,
    ReviewCard,
    User,
)
from learning.classrooms.service import ClassroomService
from learning.practice.generator import build_questions

_scheduler = Scheduler(enable_fuzzing=False)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _naive(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


class PracticeService:
    def __init__(self, session: Session):
        self.db = session
        self.classes = ClassroomService(session)

    # ── Answer keys (teacher) ───────────────────────────────────────────────

    def add_answer_key(
        self,
        actor: User,
        class_id: str,
        topic: str,
        problem: str,
        steps: list[str],
        final_answer: str,
    ) -> AnswerKey:
        cls, _ = self.classes.access(actor, class_id, need="teacher")
        steps = [s.strip() for s in steps if s and s.strip()]
        if (
            not topic.strip()
            or not problem.strip()
            or not steps
            or not final_answer.strip()
        ):
            raise ValidationError(
                "An answer key needs a topic, a problem, steps and an answer", "steps"
            )
        if len(steps) > 18:
            raise ValidationError("Keep a worked example to 18 steps or fewer", "steps")
        key = AnswerKey(
            id=str(uuid.uuid4()),
            school_id=cls.school_id,
            class_id=cls.id,
            topic=topic.strip()[:255],
            problem=problem.strip(),
            steps=steps,
            final_answer=final_answer.strip(),
            created_by=actor.id,
        )
        self.db.add(key)
        self.db.commit()
        return key

    def list_answer_keys(self, actor: User, class_id: str) -> list[AnswerKey]:
        cls, _ = self.classes.access(actor, class_id)
        return (
            self.db.query(AnswerKey)
            .filter(AnswerKey.class_id == cls.id)
            .order_by(AnswerKey.created_at)
            .all()
        )

    # ── Questions (teacher) ────────────────────────────────────────────────

    def generate_drafts(
        self, actor: User, class_id: str, passages: list
    ) -> list[Question]:
        cls, _ = self.classes.access(actor, class_id, need="teacher")
        existing = {
            q.passage_id + "|" + str(q.choices[q.answer_index]).lower()
            for q in self.db.query(Question).filter(Question.class_id == cls.id)
            if q.passage_id
        }
        made = []
        for q in build_questions(passages):
            sig = q["passage"].id + "|" + q["choices"][q["answer_index"]].lower()
            if sig in existing:
                continue
            row = Question(
                id=str(uuid.uuid4()),
                school_id=cls.school_id,
                class_id=cls.id,
                material_id=q["passage"].material_id,
                passage_id=q["passage"].id,
                topic=q["topic"][:255],
                prompt=q["prompt"],
                choices=q["choices"],
                answer_index=q["answer_index"],
                explanation=q["explanation"],
                status="draft",
                origin="generated",
                created_by=actor.id,
            )
            self.db.add(row)
            made.append(row)
        self.db.commit()
        return made

    def add_question(
        self,
        actor: User,
        class_id: str,
        topic: str,
        prompt: str,
        choices: list[str],
        answer_index: int,
        explanation: Optional[str] = None,
    ) -> Question:
        cls, _ = self.classes.access(actor, class_id, need="teacher")
        choices = [c.strip() for c in choices if c and c.strip()]
        if (
            not prompt.strip()
            or not 2 <= len(choices) <= 6
            or not 0 <= answer_index < len(choices)
        ):
            raise ValidationError(
                "A question needs a prompt, 2 to 6 choices and a valid answer",
                "choices",
            )
        row = Question(
            id=str(uuid.uuid4()),
            school_id=cls.school_id,
            class_id=cls.id,
            topic=(topic or "General").strip()[:255],
            prompt=prompt.strip(),
            choices=choices,
            answer_index=answer_index,
            explanation=explanation,
            status="approved",
            origin="teacher",
            created_by=actor.id,
        )
        self.db.add(row)
        self.db.commit()
        return row

    def list_questions(
        self, actor: User, class_id: str, status: Optional[str] = None
    ) -> list[Question]:
        cls, _ = self.classes.access(actor, class_id, need="teacher")
        q = self.db.query(Question).filter(Question.class_id == cls.id)
        if status:
            q = q.filter(Question.status == status)
        return q.order_by(Question.topic, Question.created_at).all()

    def review_question(
        self, actor: User, question_id: str, status: str, edits: dict
    ) -> Question:
        q = self._question(actor, question_id)
        self.classes.access(actor, q.class_id, need="teacher")
        if status not in ("approved", "rejected", "draft"):
            raise ValidationError(
                "status must be approved, rejected or draft", "status"
            )
        for f in ("prompt", "topic", "explanation"):
            if edits.get(f) is not None:
                setattr(q, f, str(edits[f]).strip())
        if edits.get("choices") is not None:
            ch = [str(c).strip() for c in edits["choices"] if str(c).strip()]
            ai = int(edits.get("answer_index", q.answer_index))
            if not 2 <= len(ch) <= 6 or not 0 <= ai < len(ch):
                raise ValidationError("2 to 6 choices and a valid answer", "choices")
            q.choices, q.answer_index = ch, ai
        q.status = status
        self.db.commit()
        return q

    def _question(self, actor: User, question_id: str) -> Question:
        q = (
            self.db.query(Question)
            .filter(Question.id == question_id, Question.school_id == actor.school_id)
            .first()
            if actor.school_id
            else None
        )
        if q is None:
            raise NotFoundError("Question", question_id)
        return q

    # ── Student practice ───────────────────────────────────────────────────

    def daily_review(
        self, actor: User, class_id: str, limit: int = 10
    ) -> list[Question]:
        """Due reviews first, then approved questions the student hasn't seen."""
        cls, role = self.classes.access(actor, class_id)
        self.classes.require_consent(actor, role)
        now = _naive(_now())
        due_ids = [
            c.question_id
            for c in self.db.query(ReviewCard)
            .filter(
                ReviewCard.student_id == actor.id,
                ReviewCard.class_id == cls.id,
                ReviewCard.due <= now,
            )
            .order_by(ReviewCard.due)
            .limit(limit)
        ]
        seen = {
            c.question_id
            for c in self.db.query(ReviewCard.question_id).filter(
                ReviewCard.student_id == actor.id, ReviewCard.class_id == cls.id
            )
        }
        approved = (
            self.db.query(Question)
            .filter(Question.class_id == cls.id, Question.status == "approved")
            .order_by(Question.topic, Question.created_at)
            .all()
        )
        by_id = {q.id: q for q in approved}
        out = [by_id[i] for i in due_ids if i in by_id]
        for q in approved:
            if len(out) >= limit:
                break
            if q.id not in seen:
                out.append(q)
        return out

    def answer(self, actor: User, question_id: str, chosen_index: int) -> dict:
        q = self._question(actor, question_id)
        cls, role = self.classes.access(actor, q.class_id)
        self.classes.require_consent(actor, role)
        if q.status != "approved":
            raise NotFoundError("Question", question_id)
        if not 0 <= chosen_index < len(q.choices):
            raise ValidationError("Choose one of the options", "chosen_index")
        correct = chosen_index == q.answer_index
        self.db.add(
            Attempt(
                id=str(uuid.uuid4()),
                school_id=cls.school_id,
                class_id=cls.id,
                student_id=actor.id,
                question_id=q.id,
                chosen_index=chosen_index,
                correct=correct,
            )
        )
        rc = (
            self.db.query(ReviewCard)
            .filter(ReviewCard.student_id == actor.id, ReviewCard.question_id == q.id)
            .first()
        )
        card = Card.from_dict(rc.card) if rc else Card()
        card, _ = _scheduler.review_card(
            card, Rating.Good if correct else Rating.Again, _now()
        )
        if rc is None:
            rc = ReviewCard(
                id=str(uuid.uuid4()),
                school_id=cls.school_id,
                class_id=cls.id,
                student_id=actor.id,
                question_id=q.id,
                card={},
                due=_naive(card.due),
            )
            self.db.add(rc)
        rc.card, rc.due = card.to_dict(), _naive(card.due)
        self.db.commit()
        return {
            "correct": correct,
            "answer_index": q.answer_index,
            "explanation": q.explanation,
            "passage_id": q.passage_id,
            "next_review": card.due.isoformat(),
        }

    def mastery(
        self, actor: User, class_id: str, student_id: Optional[str] = None
    ) -> list[dict]:
        cls, role = self.classes.access(actor, class_id)
        sid = actor.id
        if student_id and student_id != actor.id:
            self.classes.access(actor, class_id, need="teacher")
            sid = student_id
        questions = (
            self.db.query(Question)
            .filter(Question.class_id == cls.id, Question.status == "approved")
            .all()
        )
        latest: dict[str, bool] = {}
        for a in (
            self.db.query(Attempt)
            .filter(Attempt.class_id == cls.id, Attempt.student_id == sid)
            .order_by(Attempt.created_at)
        ):
            latest[a.question_id] = a.correct
        topics: dict[str, list[Question]] = defaultdict(list)
        for q in questions:
            topics[q.topic or "General"].append(q)
        out = []
        for topic, qs in sorted(topics.items()):
            done = [latest[q.id] for q in qs if q.id in latest]
            level = (sum(done) / len(qs)) if qs else 0.0
            if not done:
                state = "not started"
            elif level >= 0.8 and len(done) == len(qs):
                state = "mastered"
            elif level >= 0.5:
                state = "practising"
            else:
                state = "needs work"
            out.append(
                {
                    "topic": topic,
                    "questions": len(qs),
                    "answered": len(done),
                    "level": round(level, 2),
                    "state": state,
                }
            )
        return out

    # ── Teacher dashboard ──────────────────────────────────────────────────

    def dashboard(self, actor: User, class_id: str) -> dict:
        cls, _ = self.classes.access(actor, class_id, need="teacher")
        since = datetime.utcnow() - timedelta(days=7)
        students = [
            m.user_id
            for m in self.db.query(ClassMember).filter(
                ClassMember.class_id == cls.id, ClassMember.role == "student"
            )
        ]
        sset = set(students)
        active = {
            r[0]
            for r in self.db.query(LessonEvent.student_id).filter(
                LessonEvent.class_id == cls.id, LessonEvent.created_at >= since
            )
        } | {
            r[0]
            for r in self.db.query(Attempt.student_id).filter(
                Attempt.class_id == cls.id, Attempt.created_at >= since
            )
        }
        active &= sset
        asks = (
            self.db.query(LessonEvent)
            .filter(
                LessonEvent.class_id == cls.id,
                LessonEvent.kind == "ask",
                LessonEvent.student_id.in_(students) if students else False,
            )
            .order_by(LessonEvent.created_at.desc())
            .all()
        )
        asks_week = [e for e in asks if e.created_at >= since]
        names = (
            {u.id: u.name for u in self.db.query(User).filter(User.id.in_(students))}
            if students
            else {}
        )

        # weak topics: class average of per-student mastery levels
        per_topic: dict[str, list[float]] = defaultdict(list)
        for sid in students:
            for row in self.mastery(actor, class_id, sid):
                if row["answered"]:
                    per_topic[row["topic"]].append(row["level"])
        weak = sorted(
            (
                {"topic": t, "average": round(sum(v) / len(v), 2), "students": len(v)}
                for t, v in per_topic.items()
                if sum(v) / len(v) < 0.8
            ),
            key=lambda r: r["average"],
        )
        attempts_week = (
            self.db.query(func.count(Attempt.id))
            .filter(Attempt.class_id == cls.id, Attempt.created_at >= since)
            .scalar()
        )
        tokens = (
            self.db.query(
                func.coalesce(
                    func.sum(LessonEvent.prompt_tokens + LessonEvent.completion_tokens),
                    0,
                )
            )
            .filter(LessonEvent.class_id == cls.id, LessonEvent.created_at >= since)
            .scalar()
        )
        return {
            "class": cls.to_dict(),
            "students": len(students),
            "active_students_7d": len(active),
            "questions_asked_7d": len(asks_week),
            "not_covered_7d": sum(1 for e in asks_week if not e.grounded),
            "practice_answers_7d": attempts_week,
            "model_tokens_7d": int(tokens or 0),
            "weak_topics": weak[:5],
            "flagged": [
                {
                    "id": e.id,
                    "student": names.get(e.student_id, ""),
                    "question": e.question,
                    "note": e.flag_note,
                    "at": e.created_at.isoformat(),
                }
                for e in asks
                if e.flagged
            ][:20],
            "recent_questions": [
                {
                    "student": names.get(e.student_id, ""),
                    "question": e.question,
                    "grounded": e.grounded,
                    "at": e.created_at.isoformat(),
                }
                for e in asks[:20]
            ],
            "drafts_waiting": self.db.query(func.count(Question.id))
            .filter(Question.class_id == cls.id, Question.status == "draft")
            .scalar(),
        }
