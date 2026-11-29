"""Service for FairExam proctored assignments and forensic integrity scoring."""

import re
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from common.exceptions import AuthorizationError, NotFoundError, ValidationError
from data.models import Assignment, AssignmentSubmission, User
from learning.assignments.repository import AssignmentRepository, SubmissionRepository

_DEFAULT_RWANDA_ASSIGNMENTS = [
    {
        "title": "REB S6 National Exam Prep: Electromagnetic Induction & Solar Mini-Grid Physics",
        "description": (
            "Calculate total daily energy demand and 48V battery bank capacity for a rural health post "
            "in Bugesera District, and explain Faraday's Law in the inverter step-up stage."
        ),
        "course": "REB S6 PCM / MPC · National Exam Prep",
        "subject": "Physics & STEM",
        "track": "reb_secondary",
        "points": 100,
        "due_date": "2026-11-15",
        "duration_minutes": 25,
        "require_fullscreen": True,
        "block_clipboard": True,
        "require_webcam": False,
        "max_tab_switches": 3,
        "viva_duration_seconds": 60,
        "prompt_instructions": (
            "A rural health post in Bugesera consumes 4.5 kWh during daytime and 3.5 kWh overnight.\n"
            "1. Show your step-by-step calculation for total daily energy demand with a 25% safety margin.\n"
            "2. Calculate required battery bank capacity (Ah) at 48V and explain in 2 sentences how electromagnetic "
            "induction steps up the AC voltage for medical equipment."
        ),
    },
    {
        "title": "Cambridge IGCSE & A-Level CS (0478 / 9618): SQL Inventory & Trace Table Practical",
        "description": (
            "Write an SQL query and normalization justification for tracking science lab equipment stock "
            "according to Cambridge IGCSE and AS/A-Level Computer Science mark schemes."
        ),
        "course": "Cambridge IGCSE / A-Level Computer Science (0478 / 9618)",
        "subject": "Computer Science & Python/SQL",
        "track": "cambridge_igcse",
        "points": 100,
        "due_date": "2026-11-18",
        "duration_minutes": 25,
        "require_fullscreen": True,
        "block_clipboard": True,
        "require_webcam": False,
        "max_tab_switches": 3,
        "viva_duration_seconds": 60,
        "prompt_instructions": (
            "Task:\n1. Write a clear SQL query selecting item_id, lab_room, quantity_in_stock, and unit_cost_rwf "
            "from lab_inventory where quantity_in_stock < 10 ordered from lowest stock to highest.\n"
            "2. In 2-3 sentences of your own words, explain why separating supplier details into a second table "
            "prevents update anomalies in a high school database."
        ),
    },
    {
        "title": "IB Diploma Biology HL & TOK: Cellular Energetics & Scientific Evidence Defense",
        "description": (
            "Analyze the rate-limiting steps of aerobic respiration and evaluate how experimental uncertainty "
            "affects knowledge claims in IB Biology HL and Theory of Knowledge (TOK)."
        ),
        "course": "IB Diploma Programme · Biology HL & TOK",
        "subject": "Biology & TOK Inquiry",
        "track": "ib_diploma",
        "points": 100,
        "due_date": "2026-11-20",
        "duration_minutes": 30,
        "require_fullscreen": True,
        "block_clipboard": True,
        "require_webcam": False,
        "max_tab_switches": 3,
        "viva_duration_seconds": 60,
        "prompt_instructions": (
            "1. Explain how chemiosmosis couples electron transport to ATP synthesis across the inner mitochondrial membrane.\n"
            "2. State one methodological limitation when measuring oxygen consumption in a school respirometer lab and how you control for it."
        ),
    },
]


def _extract_focus_phrase(answer_text: str) -> str:
    """Extract a meaningful key phrase or clause from the learner's own answer for the Viva check."""
    cleaned = (answer_text or "").strip()
    if not cleaned:
        return "your main conclusion"
    sentences = [
        s.strip() for s in re.split(r"[.!?\n]+", cleaned) if len(s.strip().split()) >= 4
    ]
    if sentences:
        target = sentences[0]
        if len(target) > 90:
            target = target[:87].rstrip() + "..."
        return f'"{target}"'
    words = cleaned.split()
    snippet = " ".join(words[: min(len(words), 10)])
    return f'"{snippet}"'


def generate_viva_question(assignment: Assignment, answer_text: str) -> str:
    """Generate a targeted 60-second Viva verification question referencing the learner's own submission."""
    focus = _extract_focus_phrase(answer_text)
    return (
        f"Live 60s Viva Verification — In your submission for '{assignment.title}', you wrote {focus}. "
        "In 1 to 2 sentences of your own words, explain WHY you chose that approach and what would change "
        "if the main constraint in the problem were doubled."
    )


def compute_forensic_trust_score(
    assignment: Assignment, submission: AssignmentSubmission
) -> tuple[int, str]:
    """Compute a deterministic 0-100 FairExam Trust Score and integrity badge."""
    score = 100
    answer_len = len((submission.answer_text or "").strip())

    # 1. Tab switch penalty
    if submission.tab_switches > 0:
        score -= min(submission.tab_switches * 12, 48)

    # 2. Away duration penalty (distinguishes <3s accidental popup from >15s lookup)
    if submission.away_duration_ms > 15000:
        score -= 25
    elif submission.away_duration_ms > 4000:
        score -= 10

    # 3. Fullscreen exit penalty
    if submission.fullscreen_exits > 0:
        score -= min(submission.fullscreen_exits * 10, 30)

    # 4. Clipboard / paste attempt penalty
    if submission.paste_attempts > 0:
        score -= min(submission.paste_attempts * 8, 24)

    # 5. Keystroke Biometrics & Synthetic Input Forensics
    if submission.synthetic_input_detected:
        score -= 40
    elif answer_len >= 40:
        ratio = submission.total_keystrokes / max(answer_len, 1)
        if ratio < 0.75:
            # Fewer keystrokes than characters typed -> injected or pasted bypass
            score -= 35
        elif submission.backspace_count == 0 and answer_len > 160:
            # Long text with zero corrections/backspaces -> possible phone transcription
            score -= 12

    # 6. 60-Second Viva Defense Verification
    viva_words = len((submission.viva_answer or "").strip().split())
    if viva_words < 5:
        score -= 25

    # 7. Locked violation state
    if (
        submission.status == "locked_violation"
        or submission.tab_switches > assignment.max_tab_switches
    ):
        score = min(score, 35)

    final_score = max(0, min(100, score))
    if (
        final_score >= 80
        and not submission.synthetic_input_detected
        and submission.tab_switches <= assignment.max_tab_switches
    ):
        badge = "verified_clean"
    elif final_score >= 50:
        badge = "flagged_review"
    else:
        badge = "protocol_violated"

    return final_score, badge


class AssignmentsService:
    """Service orchestrating FairExam assignments, proctoring telemetry, and Viva checks."""

    def __init__(self, session: Session):
        self.session = session
        self.assignment_repo = AssignmentRepository(session)
        self.submission_repo = SubmissionRepository(session)

    def ensure_seed_assignments(self, creator_id: str) -> None:
        if self.assignment_repo.count() > 0:
            return
        for item in _DEFAULT_RWANDA_ASSIGNMENTS:
            self.assignment_repo.create(
                id=str(uuid.uuid4()),
                creator_id=creator_id,
                created_at=datetime.utcnow(),
                updated_at=datetime.utcnow(),
                **item,
            )

    def list_for_learner(self, user: User) -> List[Dict[str, Any]]:
        self.ensure_seed_assignments(user.id)
        assignments = self.assignment_repo.list_all_ordered()
        results: List[Dict[str, Any]] = []
        for a in assignments:
            sub = self.submission_repo.get_for_user_and_assignment(user.id, a.id)
            item = a.to_dict()
            item["submission"] = sub.to_dict() if sub else None
            if not sub:
                item["status"] = "pending"
            elif sub.status in ("submitted", "locked_violation"):
                item["status"] = "completed"
            else:
                item["status"] = "in-progress"
            results.append(item)
        return results

    def create_assignment(self, user: User, data: Dict[str, Any]) -> Assignment:
        title = (data.get("title") or "").strip()
        if not title:
            raise ValidationError("Assignment title is required", field="title")
        return self.assignment_repo.create(
            id=str(uuid.uuid4()),
            creator_id=user.id,
            title=title,
            description=data.get("description"),
            course=data.get("course") or "REB / TVET / University Assessment",
            subject=data.get("subject") or "STEM & Curriculum",
            track=data.get("track") or "reb_secondary",
            points=int(data.get("points") or 100),
            due_date=data.get("due_date") or "2026-12-01",
            duration_minutes=int(data.get("duration_minutes") or 25),
            require_fullscreen=bool(data.get("require_fullscreen", True)),
            block_clipboard=bool(data.get("block_clipboard", True)),
            require_webcam=bool(data.get("require_webcam", False)),
            max_tab_switches=int(data.get("max_tab_switches", 3)),
            viva_duration_seconds=int(data.get("viva_duration_seconds", 60)),
            prompt_instructions=data.get("prompt_instructions")
            or data.get("description"),
            created_at=datetime.utcnow(),
            updated_at=datetime.utcnow(),
        )

    def start_exam(self, user: User, assignment_id: str) -> AssignmentSubmission:
        assignment = self.assignment_repo.get_by_id(assignment_id)
        if not assignment:
            raise NotFoundError("Assignment", assignment_id)

        existing = self.submission_repo.get_for_user_and_assignment(
            user.id, assignment_id
        )
        if existing and existing.status in ("in_progress", "viva_pending"):
            return existing

        return self.submission_repo.create(
            id=str(uuid.uuid4()),
            assignment_id=assignment_id,
            user_id=user.id,
            learner_name=user.name,
            learner_email=user.email,
            status="in_progress",
            started_at=datetime.utcnow(),
            violation_log=[],
            trust_score=100,
            integrity_badge="verified_clean",
        )

    def _get_owned_submission(
        self, user: User, submission_id: str
    ) -> tuple[AssignmentSubmission, Assignment]:
        sub = self.submission_repo.get_by_id(submission_id)
        if not sub:
            raise NotFoundError("AssignmentSubmission", submission_id)
        if sub.user_id != user.id and not user.is_admin:
            raise AuthorizationError("You do not own this exam submission")
        assignment = self.assignment_repo.get_by_id(sub.assignment_id)
        if not assignment:
            raise NotFoundError("Assignment", sub.assignment_id)
        return sub, assignment

    def log_violation_event(
        self,
        user: User,
        submission_id: str,
        event_type: str,
        away_ms: int = 0,
        detail: Optional[str] = None,
    ) -> AssignmentSubmission:
        sub, assignment = self._get_owned_submission(user, submission_id)
        if sub.status in ("submitted", "locked_violation"):
            return sub

        log_entries = list(sub.violation_log or [])
        log_entries.append(
            {
                "event_type": event_type,
                "away_ms": max(0, int(away_ms or 0)),
                "detail": detail or "",
                "timestamp": datetime.utcnow().isoformat(),
            }
        )

        tab_switches = sub.tab_switches
        fullscreen_exits = sub.fullscreen_exits
        paste_attempts = sub.paste_attempts
        away_duration_ms = sub.away_duration_ms + max(0, int(away_ms or 0))
        synthetic_input_detected = bool(sub.synthetic_input_detected)

        if event_type == "tab_switch":
            tab_switches += 1
        elif event_type == "fullscreen_exit":
            fullscreen_exits += 1
        elif event_type == "paste_attempt":
            paste_attempts += 1
        elif event_type == "synthetic_input":
            synthetic_input_detected = True

        new_status = sub.status
        if tab_switches > assignment.max_tab_switches:
            new_status = "locked_violation"

        sub = self.submission_repo.update(
            sub.id,
            tab_switches=tab_switches,
            fullscreen_exits=fullscreen_exits,
            paste_attempts=paste_attempts,
            away_duration_ms=away_duration_ms,
            synthetic_input_detected=synthetic_input_detected,
            violation_log=log_entries,
            status=new_status,
        )
        trust_score, badge = compute_forensic_trust_score(assignment, sub)
        return self.submission_repo.update(
            sub.id,
            trust_score=trust_score,
            integrity_badge=badge,
        )

    def submit_answer(
        self, user: User, submission_id: str, data: Dict[str, Any]
    ) -> AssignmentSubmission:
        sub, assignment = self._get_owned_submission(user, submission_id)
        answer_text = (data.get("answer_text") or "").strip()
        if not answer_text:
            raise ValidationError("Answer text cannot be empty", field="answer_text")

        viva_q = generate_viva_question(assignment, answer_text)
        now = datetime.utcnow()
        elapsed = max(
            1,
            int(
                data.get("time_spent_seconds") or (now - sub.started_at).total_seconds()
            ),
        )

        sub = self.submission_repo.update(
            sub.id,
            answer_text=answer_text,
            viva_question=viva_q,
            submitted_at=now,
            total_keystrokes=max(0, int(data.get("total_keystrokes") or 0)),
            backspace_count=max(0, int(data.get("backspace_count") or 0)),
            synthetic_input_detected=bool(
                data.get("synthetic_input_detected") or sub.synthetic_input_detected
            ),
            webcam_verified=bool(data.get("webcam_verified") or sub.webcam_verified),
            time_spent_seconds=elapsed,
            status=(
                "locked_violation"
                if sub.status == "locked_violation"
                else "viva_pending"
            ),
        )
        trust_score, badge = compute_forensic_trust_score(assignment, sub)
        return self.submission_repo.update(
            sub.id, trust_score=trust_score, integrity_badge=badge
        )

    def submit_viva(
        self, user: User, submission_id: str, viva_answer: str
    ) -> AssignmentSubmission:
        sub, assignment = self._get_owned_submission(user, submission_id)
        cleaned_viva = (viva_answer or "").strip()
        if not cleaned_viva:
            raise ValidationError(
                "Viva verification response is required", field="viva_answer"
            )

        sub = self.submission_repo.update(
            sub.id,
            viva_answer=cleaned_viva,
            viva_submitted_at=datetime.utcnow(),
            status=(
                "locked_violation" if sub.status == "locked_violation" else "submitted"
            ),
        )
        trust_score, badge = compute_forensic_trust_score(assignment, sub)
        return self.submission_repo.update(
            sub.id,
            trust_score=trust_score,
            integrity_badge=badge,
        )

    def list_all_submissions(self, user: User) -> List[Dict[str, Any]]:
        self.ensure_seed_assignments(user.id)
        submissions = self.submission_repo.list_all_ordered()
        results: List[Dict[str, Any]] = []
        for s in submissions:
            item = s.to_dict()
            assignment = self.assignment_repo.get_by_id(s.assignment_id)
            item["assignment_title"] = assignment.title if assignment else "Assignment"
            item["assignment_course"] = assignment.course if assignment else ""
            item["assignment_points"] = assignment.points if assignment else 100
            results.append(item)
        return results

    def grade_submission(
        self,
        user: User,
        submission_id: str,
        score: int,
        teacher_feedback: Optional[str] = None,
    ) -> AssignmentSubmission:
        sub = self.submission_repo.get_by_id(submission_id)
        if not sub:
            raise NotFoundError("AssignmentSubmission", submission_id)
        return self.submission_repo.update(
            sub.id,
            score=int(score),
            teacher_feedback=teacher_feedback,
        )
