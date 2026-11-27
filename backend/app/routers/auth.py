"""
Router for User Account Management, Registration, Login, Sessions, and User Settings.
"""
from typing import Dict, Any
from fastapi import APIRouter, HTTPException, Depends, Request, Response

from ..schemas import (
    UserRegisterRequest,
    UserLoginRequest,
    UserProfileResponse,
    AuthTokenResponse,
    StorageUsageResponse,
    UserSettingsModel,
    UserSettingsUpdateRequest
)
from ..database import UserRepository, SessionRepository, UserSettingsRepository, DownloadRepository
from ..auth import (
    hash_password,
    verify_password,
    normalize_email,
    validate_email_format,
    validate_password_strength,
    check_login_rate_limit,
    record_failed_login,
    clear_failed_logins,
    set_auth_cookie,
    clear_auth_cookie,
    extract_session_token,
    require_current_user
)
from ..security import check_rate_limit

router = APIRouter(prefix="/api", tags=["auth"])


@router.post("/auth/register", response_model=AuthTokenResponse)
def register(
    req: UserRegisterRequest,
    request: Request,
    response: Response,
    _rate: bool = Depends(check_rate_limit)
):
    """Registers a new user account."""
    if not validate_email_format(req.email):
        raise HTTPException(status_code=400, detail="Invalid email address format.")

    valid_pw, pw_err = validate_password_strength(req.password)
    if not valid_pw:
        raise HTTPException(status_code=400, detail=pw_err)

    normalized_email = normalize_email(req.email)
    existing = UserRepository.get_by_email(normalized_email)
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email address already exists.")

    pw_hash = hash_password(req.password)
    # First registered account gets admin privileges for initial setup; subsequent accounts are 'user'
    role = "admin" if UserRepository.count() == 0 else "user"
    user = UserRepository.create(email=normalized_email, password_hash=pw_hash, role=role)

    session_id, expires_at = SessionRepository.create(user["id"])
    set_auth_cookie(response, session_id)

    used_bytes = DownloadRepository.get_user_storage_used(user["id"])
    return AuthTokenResponse(
        user=UserProfileResponse(
            id=user["id"],
            email=user["email"],
            role=user["role"],
            storage_limit_bytes=user["storage_limit_bytes"],
            storage_used_bytes=used_bytes,
            created_at=user["created_at"]
        ),
        token=session_id,
        expires_at=expires_at
    )


@router.post("/auth/login", response_model=AuthTokenResponse)
def login(
    req: UserLoginRequest,
    request: Request,
    response: Response,
    _rate: bool = Depends(check_rate_limit)
):
    """Authenticates an account and establishes a persistent session."""
    normalized_email = normalize_email(req.email)
    client_ip = request.client.host if request.client else "unknown"
    lockout_key = f"{client_ip}:{normalized_email}"
    check_login_rate_limit(lockout_key)

    user = UserRepository.get_by_email(normalized_email)
    if not user or not verify_password(req.password, user["password_hash"]):
        record_failed_login(lockout_key)
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    clear_failed_logins(lockout_key)
    session_id, expires_at = SessionRepository.create(user["id"])
    set_auth_cookie(response, session_id)

    used_bytes = DownloadRepository.get_user_storage_used(user["id"])
    return AuthTokenResponse(
        user=UserProfileResponse(
            id=user["id"],
            email=user["email"],
            role=user["role"],
            storage_limit_bytes=user["storage_limit_bytes"],
            storage_used_bytes=used_bytes,
            created_at=user["created_at"]
        ),
        token=session_id,
        expires_at=expires_at
    )


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    """Terminates the current session and clears the authentication cookie."""
    token = extract_session_token(request)
    if token:
        SessionRepository.delete(token)
    clear_auth_cookie(response)
    return {"success": True, "message": "Logged out successfully."}


@router.get("/auth/me", response_model=UserProfileResponse)
def get_me(user: Dict[str, Any] = Depends(require_current_user)):
    """Retrieves profile and storage status for the authenticated user."""
    used_bytes = DownloadRepository.get_user_storage_used(user["id"])
    return UserProfileResponse(
        id=user["id"],
        email=user["email"],
        role=user.get("role", "user"),
        storage_limit_bytes=user.get("storage_limit_bytes", 10737418240),
        storage_used_bytes=used_bytes,
        created_at=user.get("created_at", "")
    )


@router.get("/auth/storage", response_model=StorageUsageResponse)
def get_user_storage(user: Dict[str, Any] = Depends(require_current_user)):
    """Returns detailed user storage quota accounting."""
    used_bytes = DownloadRepository.get_user_storage_used(user["id"])
    limit_bytes = user.get("storage_limit_bytes", 10737418240)
    remaining_bytes = max(0, limit_bytes - used_bytes)
    percent = round((used_bytes / limit_bytes) * 100, 1) if limit_bytes > 0 else 0.0

    history = DownloadRepository.get_history(user_id=user["id"], limit=1000)
    total_files = len([h for h in history if h.get("status") == "completed"])

    return StorageUsageResponse(
        storage_limit_bytes=limit_bytes,
        storage_used_bytes=used_bytes,
        storage_remaining_bytes=remaining_bytes,
        storage_limit_gb=round(limit_bytes / (1024 * 1024 * 1024), 2),
        storage_used_gb=round(used_bytes / (1024 * 1024 * 1024), 2),
        usage_percentage=min(100.0, percent),
        percent_used=min(100.0, percent),
        total_files=total_files
    )


@router.get("/user/settings", response_model=UserSettingsModel)
def get_user_settings(user: Dict[str, Any] = Depends(require_current_user)):
    """Retrieves account-specific preferences."""
    return UserSettingsRepository.get(user["id"])


@router.put("/user/settings", response_model=UserSettingsModel)
def update_user_settings(
    updates: UserSettingsUpdateRequest,
    user: Dict[str, Any] = Depends(require_current_user)
):
    """Updates account-specific preferences."""
    update_dict = updates.model_dump(exclude_unset=True)
    return UserSettingsRepository.update(user["id"], update_dict)
