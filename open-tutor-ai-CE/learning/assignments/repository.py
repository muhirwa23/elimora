"""Repositories for proctored assignments and forensic submissions."""

from typing import List, Optional

from sqlalchemy.orm import Session

from data.models import Assignment, AssignmentSubmission
from data.repositories.base import BaseRepository


class AssignmentRepository(BaseRepository[Assignment]):
    """Repository for Assignment CRUD."""

    def __init__(self, session: Session):
        super().__init__(session, Assignment)

    def list_all_ordered(self) -> List[Assignment]:
        return (
            self.session.query(Assignment).order_by(Assignment.created_at.desc()).all()
        )

    def count(self) -> int:
        return self.session.query(Assignment).count()


class SubmissionRepository(BaseRepository[AssignmentSubmission]):
    """Repository for AssignmentSubmission CRUD and forensic queries."""

    def __init__(self, session: Session):
        super().__init__(session, AssignmentSubmission)

    def get_for_user_and_assignment(
        self, user_id: str, assignment_id: str
    ) -> Optional[AssignmentSubmission]:
        return (
            self.session.query(AssignmentSubmission)
            .filter(
                AssignmentSubmission.user_id == user_id,
                AssignmentSubmission.assignment_id == assignment_id,
            )
            .order_by(AssignmentSubmission.started_at.desc())
            .first()
        )

    def list_for_user(self, user_id: str) -> List[AssignmentSubmission]:
        return (
            self.session.query(AssignmentSubmission)
            .filter(AssignmentSubmission.user_id == user_id)
            .order_by(AssignmentSubmission.started_at.desc())
            .all()
        )

    def list_all_ordered(self) -> List[AssignmentSubmission]:
        return (
            self.session.query(AssignmentSubmission)
            .order_by(AssignmentSubmission.started_at.desc())
            .all()
        )
