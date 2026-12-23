"""Elimora schools, classes, memberships, invites and consent records.

Every row carries ``school_id``: the school is the tenant, and every query in
the services filters by the authenticated user's school, never by a school id
taken from a request body.
"""

from datetime import datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
)

from data.database import Base


class School(Base):
    __tablename__ = "schools"

    id = Column(String(36), primary_key=True)
    name = Column(String(255), nullable=False)
    kind = Column(
        String(20), nullable=False, default="secondary"
    )  # university|secondary
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    def to_dict(self) -> dict:
        return {"id": self.id, "name": self.name, "kind": self.kind}


class Classroom(Base):
    __tablename__ = "classrooms"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    subject = Column(String(120), nullable=False, default="")
    level = Column(String(60), nullable=False, default="")
    created_by = Column(String(36), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "subject": self.subject,
            "level": self.level,
        }


class ClassMember(Base):
    __tablename__ = "class_members"
    __table_args__ = (UniqueConstraint("class_id", "user_id", name="uq_class_member"),)

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(
        String(36), ForeignKey("classrooms.id"), nullable=False, index=True
    )
    user_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    role = Column(String(20), nullable=False)  # teacher|student
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class Invite(Base):
    """A one-time sign-up link. ``id`` is the secret token."""

    __tablename__ = "invites"

    id = Column(String(64), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(String(36), ForeignKey("classrooms.id"), nullable=True)
    role = Column(String(20), nullable=False)  # school_admin|teacher|student|parent
    email = Column(String(255), nullable=True)  # optional: lock the invite to one email
    needs_consent = Column(Boolean, default=False, nullable=False)
    created_by = Column(String(36), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    used_by = Column(String(36), nullable=True)
    used_at = Column(DateTime, nullable=True)


class ConsentRecord(Base):
    """Parent or guardian consent for a student under 16 (Rwanda Law 058/2021 art. 9).

    Deliberately no birth date, ID number or address.
    """

    __tablename__ = "consent_records"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    parent_name = Column(String(255), nullable=False)
    parent_contact = Column(String(255), nullable=False)
    method = Column(String(60), nullable=False)  # paper form, phone call, ...
    given_at = Column(DateTime, nullable=False)
    recorded_by = Column(String(36), nullable=False)
    note = Column(Text, nullable=True)
