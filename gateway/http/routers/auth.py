"""Authentication router — /auths/* routes matching UI calls."""

import os
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from jwt import encode
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session

from accounts.users.service import AccountService
from common.exceptions import ValidationError as DomainValidationError
from config import settings
from data.database import get_db
from data.models import User
from gateway.http.dependencies import get_account_service, get_current_user
from learning.classrooms.service import ClassroomService

router = APIRouter(prefix="/auths", tags=["auth"])


class SignInRequest(BaseModel):
    email: str
    password: str


class SignUpRequest(BaseModel):
    email: EmailStr
    name: str
    password: str
    profile_image_url: Optional[str] = None
    role: Optional[str] = None  # ignored: a client never chooses its own role
    invite: Optional[str] = None  # Elimora: the sign-up link's token


class SchoolSignUpRequest(BaseModel):
    email: EmailStr
    name: str
    password: str
    school_name: str
    school_kind: str = "secondary"  # secondary | university


class AddUserRequest(BaseModel):
    name: str
    email: EmailStr
    password: str
    role: str = "user"
    profile_image_url: Optional[str] = None


class UpdateProfileRequest(BaseModel):
    name: str
    profile_image_url: str


class UpdatePasswordRequest(BaseModel):
    password: str
    new_password: str


def _create_token(user_id: str) -> str:
    expires = datetime.utcnow() + timedelta(hours=settings.JWT_EXPIRATION_HOURS)
    return encode(
        {"sub": user_id, "exp": expires, "iat": datetime.utcnow()},
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


def _user_payload(token: str, user: User) -> dict:
    return {
        "token": token,
        "token_type": "Bearer",
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": "admin" if user.is_admin else (user.role or "user"),
        "profile_image_url": user.profile_image_url,
    }


@router.get("/")
async def get_session_user(current_user: User = Depends(get_current_user)):
    """Return current session user — UI getSessionUser."""
    return {
        "id": current_user.id,
        "email": current_user.email,
        "name": current_user.name,
        "role": "admin" if current_user.is_admin else (current_user.role or "user"),
        "profile_image_url": current_user.profile_image_url,
    }


@router.post("/signin")
async def sign_in(
    request: SignInRequest,
    svc: AccountService = Depends(get_account_service),
):
    """Sign in — UI calls /auths/signin."""
    user = svc.authenticate(request.email, request.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials"
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Account inactive"
        )
    return _user_payload(_create_token(user.id), user)


@router.post("/login")
async def login(
    request: SignInRequest,
    svc: AccountService = Depends(get_account_service),
):
    """Login alias — kept for internal/tool use."""
    return await sign_in(request, svc)


def _signup_mode() -> str:
    """ELIMORA_SIGNUP_MODE: "invite" (default) or "open" (upstream behaviour)."""
    return os.getenv("ELIMORA_SIGNUP_MODE", "invite").strip().lower()


@router.post("/signup")
async def signup(
    request: SignUpRequest,
    svc: AccountService = Depends(get_account_service),
    db: Session = Depends(get_db),
):
    """Sign up.

    Invite mode (Elimora default): a valid, unused invite is required, and it
    decides the user's school, role and class. Nobody becomes admin by signing
    up; create the platform admin with scripts/elimora/create_platform_admin.py.

    Open mode keeps the upstream behaviour (first user becomes admin) for
    single-user installs, but never lets the client pick its own role.
    """
    classes = ClassroomService(db)
    if len(request.password) < 8:
        raise HTTPException(
            status_code=400, detail="Use a password of at least 8 characters"
        )
    if _signup_mode() != "open" or request.invite:
        if not request.invite:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Sign-up is by invitation. Ask your school or teacher for a link.",
            )
        try:
            inv = classes.check_invite(request.invite, request.email)
        except DomainValidationError as exc:
            raise HTTPException(status_code=400, detail=exc.message)
        try:
            user = svc.create_user(
                email=request.email,
                name=request.name,
                password_plain=request.password,
                profile_image_url=request.profile_image_url,
                is_admin=False,
                role=inv.role,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        classes.redeem_invite(inv, user)
        return _user_payload(_create_token(user.id), user)

    is_admin = svc.count_users() == 0
    try:
        user = svc.create_user(
            email=request.email,
            name=request.name,
            password_plain=request.password,
            profile_image_url=request.profile_image_url,
            is_admin=is_admin,
            role="user",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return _user_payload(_create_token(user.id), user)


def _self_serve_enabled() -> bool:
    """ELIMORA_SELF_SERVE=on lets anyone create a school workspace and become
    its admin. Off by default: the platform admin creates schools."""
    return os.getenv("ELIMORA_SELF_SERVE", "off").strip().lower() in ("on", "1", "true")


@router.post("/signup-school")
async def signup_school(
    request: SchoolSignUpRequest,
    svc: AccountService = Depends(get_account_service),
    db: Session = Depends(get_db),
):
    """Create a school workspace and its first admin (who can also teach)."""
    if not _self_serve_enabled():
        raise HTTPException(
            status_code=403,
            detail="New schools are added by Elimora. Contact us to start a pilot.",
        )
    if len(request.password) < 8:
        raise HTTPException(
            status_code=400, detail="Use a password of at least 8 characters"
        )
    if not request.name.strip():
        raise HTTPException(status_code=400, detail="Enter your name")
    if svc.get_user_by_email(request.email.strip().lower()):
        raise HTTPException(
            status_code=400,
            detail="An account with this email already exists. Sign in instead.",
        )
    classes = ClassroomService(db)
    try:
        school = classes.create_school_self_serve(
            request.school_name, request.school_kind
        )
    except DomainValidationError as exc:
        raise HTTPException(status_code=400, detail=exc.message)
    try:
        user = svc.create_user(
            email=request.email,
            name=request.name.strip(),
            password_plain=request.password,
            is_admin=False,
            role="school_admin",
        )
    except ValueError as exc:
        db.delete(school)
        db.commit()
        raise HTTPException(status_code=400, detail=str(exc))
    svc.update_user(user.id, school_id=school.id)
    user = svc.get_user_by_email(request.email.strip().lower())
    return _user_payload(_create_token(user.id), user)


@router.get("/signout")
async def sign_out(response: Response):
    """Sign out — clears session cookie."""
    response.delete_cookie("token")
    return {"status": "success"}


@router.get("/user-count")
async def get_user_count(svc: AccountService = Depends(get_account_service)):
    return {"count": svc.count_users()}


@router.post("/add")
async def add_user(
    request: AddUserRequest,
    current_user: User = Depends(get_current_user),
    svc: AccountService = Depends(get_account_service),
):
    """Admin creates a new user with a specified role."""
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    try:
        user = svc.create_user(
            email=request.email,
            name=request.name,
            password_plain=request.password,
            profile_image_url=request.profile_image_url,
            is_admin=(request.role == "admin"),
            role=request.role or "user",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    token = _create_token(user.id)
    return _user_payload(token, user)


@router.post("/update/profile")
async def update_profile(
    request: UpdateProfileRequest,
    current_user: User = Depends(get_current_user),
    svc: AccountService = Depends(get_account_service),
):
    user = svc.update_user(
        current_user.id,
        name=request.name,
        profile_image_url=request.profile_image_url,
    )
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": "admin" if user.is_admin else (user.role or "user"),
        "profile_image_url": user.profile_image_url,
    }


@router.post("/update/password")
async def update_password(
    request: UpdatePasswordRequest,
    current_user: User = Depends(get_current_user),
    svc: AccountService = Depends(get_account_service),
):
    if not svc.authenticate(current_user.email, request.password):
        raise HTTPException(status_code=400, detail="Invalid current password")
    svc.update_password(current_user.id, request.new_password)
    return {"message": "Password updated successfully"}


# ── Admin config stubs ────────────────────────────────────────────────────────


@router.get("/admin/details")
async def get_admin_details(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return {"name": settings.APP_NAME, "version": settings.APP_VERSION}


@router.get("/admin/config")
async def get_admin_config(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return {
        "signUpEnabled": True,
        "defaultUserRole": "user",
        "jwtExpiresDuration": settings.JWT_EXPIRATION_HOURS,
        "ldap": {"enabled": False},
    }


@router.post("/admin/config")
async def update_admin_config(
    body: Dict[str, Any],
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return body


@router.get("/admin/config/ldap")
async def get_ldap_config(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return {"enabled": False}


@router.post("/admin/config/ldap")
async def update_ldap_config(
    body: Dict[str, Any],
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return body


@router.get("/admin/config/ldap/server")
async def get_ldap_server_config(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return {}


@router.post("/admin/config/ldap/server")
async def update_ldap_server_config(
    body: Dict[str, Any],
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return body


@router.get("/signup/enabled")
async def get_signup_enabled():
    return True


@router.post("/signup/enabled/toggle")
async def toggle_signup_enabled(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return True


@router.post("/signup/user/role")
async def update_default_user_role(
    body: Dict[str, Any],
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return body


@router.get("/token/expires")
async def get_token_expires(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return {"duration": settings.JWT_EXPIRATION_HOURS}


@router.post("/token/expires/update")
async def update_token_expires(
    body: Dict[str, Any],
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")
    return body


@router.get("/api_key")
async def get_api_key(current_user: User = Depends(get_current_user)):
    return {"api_key": ""}


@router.post("/api_key")
async def create_api_key(current_user: User = Depends(get_current_user)):
    return {"api_key": ""}


@router.delete("/api_key")
async def delete_api_key(current_user: User = Depends(get_current_user)):
    return {"api_key": ""}


@router.post("/ldap")
async def ldap_login(
    body: Dict[str, Any],
    svc: AccountService = Depends(get_account_service),
):
    raise HTTPException(status_code=501, detail="LDAP authentication not implemented")
