"""Schools, classes, invites, enrolment and consent: Elimora's tenancy rules.

Access rules, enforced here and nowhere else:

- A user only ever sees rows of their own school (``user.school_id``).
  A class id from another school behaves exactly like a missing class, so the
  API never confirms that another school's class exists.
- Within a school: the school admin sees every class; a teacher sees classes
  they teach; a student sees classes they are enrolled in.
- Only the platform admin creates schools. School admins invite teachers and
  students; a teacher invites students to a class they teach.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from common.exceptions import AuthorizationError, NotFoundError, ValidationError
from data.models import ClassMember, Classroom, ConsentRecord, Invite, School, User

ROLES = ("platform_admin", "school_admin", "teacher", "student", "parent")
INVITE_DAYS = 14


def role_of(user: User) -> str:
    if user.is_admin:
        return "platform_admin"
    return user.role or "user"


class ClassroomService:
    def __init__(self, session: Session):
        self.db = session

    # ── Schools ────────────────────────────────────────────────────────────

    def create_school(self, actor: User, name: str, kind: str) -> School:
        if role_of(actor) != "platform_admin":
            raise AuthorizationError("Only the platform admin creates schools")
        if kind not in ("university", "secondary"):
            raise ValidationError("kind must be university or secondary", "kind")
        school = School(id=str(uuid.uuid4()), name=name.strip(), kind=kind)
        self.db.add(school)
        self.db.commit()
        return school

    def create_school_self_serve(self, name: str, kind: str) -> School:
        """A school created at sign-up (ELIMORA_SELF_SERVE). The caller makes
        the signing-up user its admin."""
        name = (name or "").strip()
        if not name:
            raise ValidationError("Enter your school or university name", "school_name")
        if kind not in ("university", "secondary"):
            raise ValidationError("kind must be university or secondary", "kind")
        school = School(id=str(uuid.uuid4()), name=name[:200], kind=kind)
        self.db.add(school)
        self.db.commit()
        return school

    def get_school(self, actor: User) -> School:
        if not actor.school_id:
            raise NotFoundError("School", "-")
        school = self.db.get(School, actor.school_id)
        if school is None:
            raise NotFoundError("School", actor.school_id)
        return school

    # ── Classes ────────────────────────────────────────────────────────────

    def create_class(
        self, actor: User, name: str, subject: str, level: str
    ) -> Classroom:
        if role_of(actor) not in ("school_admin", "teacher") or not actor.school_id:
            raise AuthorizationError("Only school admins and teachers create classes")
        cls = Classroom(
            id=str(uuid.uuid4()),
            school_id=actor.school_id,
            name=name.strip(),
            subject=subject.strip(),
            level=level.strip(),
            created_by=actor.id,
        )
        self.db.add(cls)
        self.db.flush()  # Postgres checks the member's class_id foreign key
        # A school admin who creates a class teaches it too (small schools and
        # self-serve sign-ups often have one person doing both).
        self.db.add(self._member(cls, actor.id, "teacher"))
        self.db.commit()
        return cls

    def _member(self, cls: Classroom, user_id: str, role: str) -> ClassMember:
        return ClassMember(
            id=str(uuid.uuid4()),
            school_id=cls.school_id,
            class_id=cls.id,
            user_id=user_id,
            role=role,
        )

    def list_classes(self, actor: User) -> list[tuple[Classroom, str]]:
        """Classes the user can see, with their role in each."""
        if not actor.school_id:
            return []
        if role_of(actor) == "school_admin":
            rows = (
                self.db.query(Classroom)
                .filter(Classroom.school_id == actor.school_id)
                .order_by(Classroom.name)
                .all()
            )
            return [(c, "school_admin") for c in rows]
        rows = (
            self.db.query(Classroom, ClassMember.role)
            .join(ClassMember, ClassMember.class_id == Classroom.id)
            .filter(
                ClassMember.user_id == actor.id,
                Classroom.school_id == actor.school_id,
            )
            .order_by(Classroom.name)
            .all()
        )
        return [(c, r) for c, r in rows]

    def access(
        self, actor: User, class_id: str, need: str = "member"
    ) -> tuple[Classroom, str]:
        """Return (class, role in class) or raise. ``need``: member|teacher."""
        cls = (
            self.db.query(Classroom)
            .filter(Classroom.id == class_id, Classroom.school_id == actor.school_id)
            .first()
            if actor.school_id
            else None
        )
        if cls is None:
            raise NotFoundError("Class", class_id)
        if role_of(actor) == "school_admin":
            return cls, "school_admin"
        m = (
            self.db.query(ClassMember)
            .filter(ClassMember.class_id == cls.id, ClassMember.user_id == actor.id)
            .first()
        )
        if m is None:
            raise NotFoundError("Class", class_id)
        if need == "teacher" and m.role != "teacher":
            raise AuthorizationError("Only this class's teachers can do that")
        return cls, m.role

    def roster(self, actor: User, class_id: str) -> list[dict]:
        cls, _ = self.access(actor, class_id, need="teacher")
        rows = (
            self.db.query(User, ClassMember.role)
            .join(ClassMember, ClassMember.user_id == User.id)
            .filter(ClassMember.class_id == cls.id)
            .order_by(ClassMember.role, User.name)
            .all()
        )
        consented = {
            r.student_id
            for r in self.db.query(ConsentRecord.student_id).filter(
                ConsentRecord.school_id == cls.school_id
            )
        }
        return [
            {
                "id": u.id,
                "name": u.name,
                "email": u.email,
                "role": r,
                "needs_consent": bool(u.needs_consent),
                "consent_recorded": u.id in consented,
            }
            for u, r in rows
        ]

    # ── Invites ────────────────────────────────────────────────────────────

    def create_invite(
        self,
        actor: User,
        role: str,
        class_id: Optional[str] = None,
        email: Optional[str] = None,
        needs_consent: bool = False,
    ) -> Invite:
        actor_role = role_of(actor)
        if role not in ("school_admin", "teacher", "student"):
            raise ValidationError(
                "role must be school_admin, teacher or student", "role"
            )
        if actor_role == "teacher":
            if role != "student" or not class_id:
                raise AuthorizationError(
                    "Teachers invite students to a class they teach"
                )
            self.access(actor, class_id, need="teacher")
        elif actor_role == "school_admin":
            if class_id:
                self.access(actor, class_id)
        else:
            raise AuthorizationError("Only school admins and teachers send invites")
        if role == "school_admin" and class_id:
            raise ValidationError(
                "A school admin invite is not tied to a class", "class_id"
            )
        inv = Invite(
            id=secrets.token_urlsafe(24),
            school_id=actor.school_id,
            class_id=class_id,
            role=role,
            email=(email or "").strip().lower() or None,
            needs_consent=bool(needs_consent) and role == "student",
            created_by=actor.id,
            expires_at=datetime.utcnow() + timedelta(days=INVITE_DAYS),
        )
        self.db.add(inv)
        self.db.commit()
        return inv

    def create_school_admin_invite(
        self, actor: User, school_id: str, email: str
    ) -> Invite:
        """The platform admin's way in for a new school's first admin."""
        if role_of(actor) != "platform_admin":
            raise AuthorizationError("Only the platform admin does this")
        if self.db.get(School, school_id) is None:
            raise NotFoundError("School", school_id)
        inv = Invite(
            id=secrets.token_urlsafe(24),
            school_id=school_id,
            role="school_admin",
            email=email.strip().lower(),
            created_by=actor.id,
            expires_at=datetime.utcnow() + timedelta(days=INVITE_DAYS),
        )
        self.db.add(inv)
        self.db.commit()
        return inv

    def check_invite(self, token: str, email: str) -> Invite:
        inv = self.db.get(Invite, token or "")
        if inv is None or inv.used_by or inv.expires_at < datetime.utcnow():
            raise ValidationError(
                "This invite link is not valid or was already used", "invite"
            )
        if inv.email and inv.email != email.strip().lower():
            raise ValidationError("This invite is for another email address", "invite")
        return inv

    def redeem_invite(self, inv: Invite, user: User) -> None:
        """Attach a newly created user to the invite's school and class."""
        user.school_id = inv.school_id
        user.role = inv.role
        user.needs_consent = inv.needs_consent
        inv.used_by = user.id
        inv.used_at = datetime.utcnow()
        if inv.class_id:
            cls = self.db.get(Classroom, inv.class_id)
            if cls is not None:
                member_role = "teacher" if inv.role == "teacher" else "student"
                self.db.add(self._member(cls, user.id, member_role))
        self.db.commit()

    def join_class(self, actor: User, token: str) -> Classroom:
        """An existing user in the same school uses a class invite to join it."""
        inv = self.check_invite(token, actor.email)
        if inv.school_id != actor.school_id or not inv.class_id:
            raise ValidationError("This invite is not for your school", "invite")
        cls = self.db.get(Classroom, inv.class_id)
        exists = (
            self.db.query(ClassMember)
            .filter(ClassMember.class_id == cls.id, ClassMember.user_id == actor.id)
            .first()
        )
        if not exists:
            role = (
                "teacher"
                if inv.role == "teacher" and role_of(actor) == "teacher"
                else "student"
            )
            self.db.add(self._member(cls, actor.id, role))
        inv.used_by = actor.id
        inv.used_at = datetime.utcnow()
        self.db.commit()
        return cls

    # ── Consent ────────────────────────────────────────────────────────────

    def record_consent(
        self,
        actor: User,
        student_id: str,
        parent_name: str,
        parent_contact: str,
        method: str,
        note: Optional[str] = None,
    ) -> ConsentRecord:
        if role_of(actor) not in ("school_admin", "teacher"):
            raise AuthorizationError("Only school staff record consent")
        student = self.db.get(User, student_id)
        if student is None or student.school_id != actor.school_id:
            raise NotFoundError("Student", student_id)
        if role_of(actor) == "teacher":
            shared = (
                self.db.query(ClassMember)
                .filter(
                    ClassMember.user_id == student_id, ClassMember.role == "student"
                )
                .join(
                    Classroom,
                    Classroom.id == ClassMember.class_id,
                )
                .all()
            )
            teaches = {
                m.class_id
                for m in self.db.query(ClassMember).filter(
                    ClassMember.user_id == actor.id, ClassMember.role == "teacher"
                )
            }
            if not any(m.class_id in teaches for m in shared):
                raise NotFoundError("Student", student_id)
        rec = ConsentRecord(
            id=str(uuid.uuid4()),
            school_id=actor.school_id,
            student_id=student_id,
            parent_name=parent_name.strip(),
            parent_contact=parent_contact.strip(),
            method=method.strip(),
            given_at=datetime.utcnow(),
            recorded_by=actor.id,
            note=note,
        )
        self.db.add(rec)
        self.db.commit()
        return rec

    def require_consent(self, actor: User, role_in_class: str) -> None:
        if role_in_class == "student" and not self.has_consent(actor):
            raise AuthorizationError(
                "Your school is waiting for a parent or guardian's consent before you can use Elimora."
            )

    def has_consent(self, student: User) -> bool:
        if not student.needs_consent:
            return True
        return (
            self.db.query(ConsentRecord)
            .filter(
                ConsentRecord.student_id == student.id,
                ConsentRecord.school_id == student.school_id,
            )
            .first()
            is not None
        )
