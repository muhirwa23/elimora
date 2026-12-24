# tests/conftest.py
"""Pytest configuration and fixtures."""

import os

os.environ.setdefault("SECRET_KEY", "test-secret-key-for-pytest")
os.environ.setdefault("DEBUG", "true")
# Upstream tests were written for open sign-up (first user becomes admin).
# Elimora defaults to invite-only; tests/test_elimora_*.py switch it back on.
os.environ.setdefault("ELIMORA_SIGNUP_MODE", "open")
os.environ.setdefault("UPLOAD_DIR", "/tmp/elimora-test-uploads")
os.environ.pop("ELIMORA_LLM_BASE_URL", None)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from data.database import Base, get_db
from gateway.http.app import create_app


@pytest.fixture
def db():
    """Create test database.

    In-memory SQLite by default. Set TEST_DATABASE_URL to a throwaway Postgres
    database to run the same tests there (Postgres enforces foreign keys and
    column types that SQLite lets slide). Its tables are dropped each test.
    """
    url = os.getenv("TEST_DATABASE_URL")
    if url:
        engine = create_engine(url)
        Base.metadata.drop_all(bind=engine)
    else:
        engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
    Base.metadata.create_all(bind=engine)

    SessionLocal = sessionmaker(bind=engine)
    session = SessionLocal()

    yield session

    session.close()
    engine.dispose()


@pytest.fixture
def client(db):
    """Create test client."""

    def override_get_db():
        yield db

    app = create_app()
    app.dependency_overrides[get_db] = override_get_db

    return TestClient(app)
