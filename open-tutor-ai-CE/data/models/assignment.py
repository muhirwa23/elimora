"""FairExam proctored assignment and submission domain models."""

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
)
from sqlalchemy.orm import relationship

from data.database import Base


class Assignment(Base):
    """Assignment model with FairExam anti-cheating protocol settings."""

    __tablename__ = "assignments"

    id = Column(String(36), primary_key=True)
    creator_id = Column(String(36), ForeignKey("users.id"), nullable=False)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    course = Column(String(255), nullable=True)
    subject = Column(String(255), nullable=True)
    track = Column(String(50), nullable=False, default="reb_secondary")
    points = Column(Integer, nullable=False, default=100)
    due_date = Column(String(50), nullable=True)
    duration_minutes = Column(Integer, nullable=False, default=25)

    # FairExam Protocol configuration
    require_fullscreen = Column(Boolean, nullable=False, default=True)
    block_clipboard = Column(Boolean, nullable=False, default=True)
    require_webcam = Column(Boolean, nullable=False, default=False)
    max_tab_switches = Column(Integer, nullable=False, default=3)
    viva_duration_seconds = Column(Integer, nullable=False, default=60)
    prompt_instructions = Column(Text, nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    submissions = relationship(
        "AssignmentSubmission",
        back_populates="assignment",
        cascade="all, delete-orphan",
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "creator_id": self.creator_id,
            "title": self.title,
            "description": self.description,
            "course": self.course,
            "subject": self.subject,
            "track": self.track,
            "points": self.points,
            "due_date": self.due_date,
            "duration_minutes": self.duration_minutes,
            "require_fullscreen": bool(self.require_fullscreen),
            "block_clipboard": bool(self.block_clipboard),
            "require_webcam": bool(self.require_webcam),
            "max_tab_switches": self.max_tab_switches,
            "viva_duration_seconds": self.viva_duration_seconds,
            "prompt_instructions": self.prompt_instructions,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class AssignmentSubmission(Base):
    """Proctored exam session & forensic telemetry submission model."""

    __tablename__ = "assignment_submissions"

    id = Column(String(36), primary_key=True)
    assignment_id = Column(
        String(36), ForeignKey("assignments.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(String(36), ForeignKey("users.id"), nullable=False)
    learner_name = Column(String(255), nullable=True)
    learner_email = Column(String(255), nullable=True)
    status = Column(String(50), nullable=False, default="in_progress")

    # Server-authoritative timestamps
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    submitted_at = Column(DateTime, nullable=True)
    viva_submitted_at = Column(DateTime, nullable=True)

    # Written work & 60s Viva verification
    answer_text = Column(Text, nullable=True)
    viva_question = Column(Text, nullable=True)
    viva_answer = Column(Text, nullable=True)

    # Forensic Telemetry (8-Shield FairExam Protocol)
    tab_switches = Column(Integer, nullable=False, default=0)
    fullscreen_exits = Column(Integer, nullable=False, default=0)
    paste_attempts = Column(Integer, nullable=False, default=0)
    away_duration_ms = Column(Integer, nullable=False, default=0)
    total_keystrokes = Column(Integer, nullable=False, default=0)
    backspace_count = Column(Integer, nullable=False, default=0)
    synthetic_input_detected = Column(Boolean, nullable=False, default=False)
    webcam_verified = Column(Boolean, nullable=False, default=False)
    time_spent_seconds = Column(Integer, nullable=False, default=0)
    violation_log = Column(JSON, nullable=True)

    # Integrity & Grading
    trust_score = Column(Integer, nullable=False, default=100)
    integrity_badge = Column(String(50), nullable=False, default="verified_clean")
    score = Column(Integer, nullable=True)
    teacher_feedback = Column(Text, nullable=True)

    assignment = relationship("Assignment", back_populates="submissions")

    def to_dict(self) -> dict:
        char_len = len((self.answer_text or "").strip())
        keystroke_ratio = (
            round(self.total_keystrokes / max(char_len, 1), 2) if char_len > 0 else 0.0
        )
        return {
            "id": self.id,
            "assignment_id": self.assignment_id,
            "user_id": self.user_id,
            "learner_name": self.learner_name,
            "learner_email": self.learner_email,
            "status": self.status,
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "submitted_at": (
                self.submitted_at.isoformat() if self.submitted_at else None
            ),
            "viva_submitted_at": (
                self.viva_submitted_at.isoformat() if self.viva_submitted_at else None
            ),
            "answer_text": self.answer_text,
            "viva_question": self.viva_question,
            "viva_answer": self.viva_answer,
            "tab_switches": self.tab_switches,
            "fullscreen_exits": self.fullscreen_exits,
            "paste_attempts": self.paste_attempts,
            "away_duration_ms": self.away_duration_ms,
            "total_keystrokes": self.total_keystrokes,
            "backspace_count": self.backspace_count,
            "keystroke_ratio": keystroke_ratio,
            "synthetic_input_detected": bool(self.synthetic_input_detected),
            "webcam_verified": bool(self.webcam_verified),
            "time_spent_seconds": self.time_spent_seconds,
            "violation_log": self.violation_log or [],
            "trust_score": self.trust_score,
            "integrity_badge": self.integrity_badge,
            "score": self.score,
            "teacher_feedback": self.teacher_feedback,
        }
