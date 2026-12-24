"""Class course materials and their passages (the text answers cite)."""

from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, LargeBinary, String, Text

from data.database import Base


class Material(Base):
    __tablename__ = "materials"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(
        String(36), ForeignKey("classrooms.id"), nullable=False, index=True
    )
    uploader_id = Column(String(36), nullable=False)
    title = Column(String(255), nullable=False)
    filename = Column(Text, nullable=False)
    content_type = Column(String(255), nullable=True)
    size = Column(Integer, nullable=False, default=0)
    path = Column(Text, nullable=False)
    status = Column(
        String(20), nullable=False, default="processing"
    )  # processing|ready|failed
    error = Column(Text, nullable=True)
    pages = Column(Integer, nullable=True)
    passages_count = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "class_id": self.class_id,
            "title": self.title,
            "filename": self.filename,
            "size": self.size,
            "status": self.status,
            "error": self.error,
            "pages": self.pages,
            "passages": self.passages_count,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class Passage(Base):
    __tablename__ = "passages"

    id = Column(String(36), primary_key=True)
    school_id = Column(String(36), ForeignKey("schools.id"), nullable=False, index=True)
    class_id = Column(
        String(36), ForeignKey("classrooms.id"), nullable=False, index=True
    )
    material_id = Column(
        String(36), ForeignKey("materials.id"), nullable=False, index=True
    )
    page = Column(Integer, nullable=False)
    ordinal = Column(Integer, nullable=False)
    heading = Column(String(255), nullable=False, default="")
    text = Column(Text, nullable=False)


class MaterialFile(Base):
    """The uploaded file itself, kept in the database.

    Serverless hosts have no lasting disk, so the original bytes live next to
    the rest of the class data. Files are small (the host caps uploads at a few
    MB), and the class index is built from Passage rows, not from this blob.
    """

    __tablename__ = "material_files"

    material_id = Column(String(36), ForeignKey("materials.id"), primary_key=True)
    data = Column(LargeBinary, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
