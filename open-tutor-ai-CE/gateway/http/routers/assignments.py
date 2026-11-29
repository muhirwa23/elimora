"""Router for FairExam proctored assignments and forensic integrity reports."""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from common.exceptions import AuthorizationError, NotFoundError, ValidationError
from data.models import User
from gateway.http.dependencies import get_assignments_service, get_current_user
from learning.assignments.service import AssignmentsService

router = APIRouter(prefix="/assignments", tags=["assignments"])


class AssignmentCreateRequest(BaseModel):
    title: str
    description: Optional[str] = None
    course: Optional[str] = "REB / TVET / University Assessment"
    subject: Optional[str] = "STEM & Curriculum"
    track: Optional[str] = "reb_secondary"
    points: Optional[int] = 100
    due_date: Optional[str] = "2026-12-01"
    duration_minutes: Optional[int] = 25
    require_fullscreen: Optional[bool] = True
    block_clipboard: Optional[bool] = True
    require_webcam: Optional[bool] = False
    max_tab_switches: Optional[int] = 3
    viva_duration_seconds: Optional[int] = 60
    prompt_instructions: Optional[str] = None


class ExamViolationEventRequest(BaseModel):
    event_type: str
    away_ms: Optional[int] = 0
    detail: Optional[str] = None


class ExamAnswerSubmitRequest(BaseModel):
    answer_text: str
    total_keystrokes: Optional[int] = 0
    backspace_count: Optional[int] = 0
    synthetic_input_detected: Optional[bool] = False
    webcam_verified: Optional[bool] = False
    time_spent_seconds: Optional[int] = 0


class ExamVivaSubmitRequest(BaseModel):
    viva_answer: str


class GradeSubmissionRequest(BaseModel):
    score: int
    teacher_feedback: Optional[str] = None


@router.get("/list")
async def list_assignments(
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> List[Dict[str, Any]]:
    return svc.list_for_learner(current_user)


@router.post("/create")
async def create_assignment(
    data: AssignmentCreateRequest,
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> Dict[str, Any]:
    try:
        created = svc.create_assignment(current_user, data.model_dump())
        return created.to_dict()
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.message)


@router.post("/{assignment_id}/start")
async def start_assignment_exam(
    assignment_id: str,
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> Dict[str, Any]:
    try:
        sub = svc.start_exam(current_user, assignment_id)
        return sub.to_dict()
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)


@router.post("/submissions/{submission_id}/event")
async def log_exam_violation(
    submission_id: str,
    data: ExamViolationEventRequest,
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> Dict[str, Any]:
    try:
        sub = svc.log_violation_event(
            current_user,
            submission_id,
            event_type=data.event_type,
            away_ms=data.away_ms or 0,
            detail=data.detail,
        )
        return sub.to_dict()
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)
    except AuthorizationError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=exc.message)


@router.post("/submissions/{submission_id}/submit")
async def submit_exam_answer(
    submission_id: str,
    data: ExamAnswerSubmitRequest,
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> Dict[str, Any]:
    try:
        sub = svc.submit_answer(current_user, submission_id, data.model_dump())
        return sub.to_dict()
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)
    except AuthorizationError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=exc.message)
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.message)


@router.post("/submissions/{submission_id}/viva")
async def submit_exam_viva(
    submission_id: str,
    data: ExamVivaSubmitRequest,
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> Dict[str, Any]:
    try:
        sub = svc.submit_viva(current_user, submission_id, data.viva_answer)
        return sub.to_dict()
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)
    except AuthorizationError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=exc.message)
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.message)


@router.get("/submissions/all")
async def list_all_submissions(
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> List[Dict[str, Any]]:
    return svc.list_all_submissions(current_user)


@router.patch("/submissions/{submission_id}/grade")
async def grade_submission(
    submission_id: str,
    data: GradeSubmissionRequest,
    current_user: User = Depends(get_current_user),
    svc: AssignmentsService = Depends(get_assignments_service),
) -> Dict[str, Any]:
    try:
        sub = svc.grade_submission(
            current_user,
            submission_id,
            score=data.score,
            teacher_feedback=data.teacher_feedback,
        )
        return sub.to_dict()
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)
