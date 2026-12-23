"""Answer keys, practice questions, spaced-repetition cards, attempts, lesson log."""

from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)

from data.database import Base


class AnswerKey(Base):
    """A teacher's worked solution; the board lesson follows it step by step."""

    __tablename__ = "answer_keys"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(
        String(36), ForeignKey("classrooms.id"), nullable=False, index=True
    )
    topic = Column(String(255), nullable=False)
    problem = Column(Text, nullable=False)
    steps = Column(JSON, nullable=False)
    final_answer = Column(Text, nullable=False)
    created_by = Column(String(36), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "topic": self.topic,
            "problem": self.problem,
            "steps": self.steps,
            "final_answer": self.final_answer,
        }


class Question(Base):
    __tablename__ = "practice_questions"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(
        String(36), ForeignKey("classrooms.id"), nullable=False, index=True
    )
    material_id = Column(String(36), nullable=True)
    passage_id = Column(String(36), nullable=True)
    topic = Column(String(255), nullable=False, default="")
    prompt = Column(Text, nullable=False)
    choices = Column(JSON, nullable=False)
    answer_index = Column(Integer, nullable=False)
    explanation = Column(Text, nullable=True)
    status = Column(
        String(20), nullable=False, default="draft"
    )  # draft|approved|rejected
    origin = Column(
        String(20), nullable=False, default="generated"
    )  # generated|teacher
    created_by = Column(String(36), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    def to_dict(self, with_answer: bool = True) -> dict:
        d = {
            "id": self.id,
            "topic": self.topic,
            "prompt": self.prompt,
            "choices": self.choices,
            "status": self.status,
            "passage_id": self.passage_id,
        }
        if with_answer:
            d["answer_index"] = self.answer_index
            d["explanation"] = self.explanation
        return d


class ReviewCard(Base):
    """FSRS scheduling state for one student and one question."""

    __tablename__ = "review_cards"
    __table_args__ = (
        UniqueConstraint("student_id", "question_id", name="uq_review_card"),
    )

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(String(36), nullable=False, index=True)
    student_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    question_id = Column(
        String(36), ForeignKey("practice_questions.id"), nullable=False
    )
    card = Column(JSON, nullable=False)
    due = Column(DateTime, nullable=False, index=True)


class Attempt(Base):
    __tablename__ = "practice_attempts"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(String(36), nullable=False, index=True)
    student_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    question_id = Column(
        String(36), ForeignKey("practice_questions.id"), nullable=False
    )
    chosen_index = Column(Integer, nullable=False)
    correct = Column(Boolean, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class LessonEvent(Base):
    """One tutor turn, kept for the dashboard, quality checks and cost tracking."""

    __tablename__ = "lesson_events"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(String(36), nullable=False, index=True)
    student_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String(20), nullable=False)  # ask|example
    question = Column(Text, nullable=False)
    turn = Column(JSON, nullable=False)
    grounded = Column(Boolean, nullable=False)
    passage_ids = Column(JSON, nullable=False)
    source = Column(String(20), nullable=False)
    model = Column(String(120), nullable=True)
    prompt_tokens = Column(Integer, nullable=False, default=0)
    completion_tokens = Column(Integer, nullable=False, default=0)
    flagged = Column(Boolean, nullable=False, default=False)
    flag_note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
