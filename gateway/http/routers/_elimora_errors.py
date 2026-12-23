"""Translate Elimora domain exceptions into HTTP errors at the transport edge."""

from contextlib import contextmanager

from fastapi import HTTPException, status

from common.exceptions import AuthorizationError, NotFoundError, ValidationError


@contextmanager
def domain_errors():
    try:
        yield
    except NotFoundError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, exc.message)
    except AuthorizationError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, exc.message)
    except ValidationError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, exc.message)
