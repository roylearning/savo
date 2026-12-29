"""
SAVO — User Authentication, Password Hashing, Sessions, and Permissions.
"""
import os
import re
import time
import hmac
import hashlib
import secrets
from typing import Optional, Dict, Any, Tuple
from fastapi import Request, Response, Header, Query, Depends, HTTPException

from .database import UserRepository, SessionRepository
from . import security as sec

COOKIE_NAME = "savo_session"
SESSION_DURATION_SECONDS = 30 * 86400  # 30 days
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# In-memory tracking of failed login attempts for brute-force mitigation: { identifier: [timestamp, ...] }
_failed_logins: Dict[str, list] = {}
LOGIN_ATTEMPT_LIMIT = 5
LOGIN_LOCKOUT_WINDOW = 300  # 5 minutes


def hash_password(password: str) -> str:
    """Hashes a password using OWASP-recommended scrypt memory-hard function."""
    salt = os.urandom(16)
    hashed = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return f"scrypt:16384:8:1:{salt.hex()}:{hashed.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verifies a password against the stored scrypt hash in constant time."""
    try:
        parts = stored_hash.split(":")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected_hash = bytes.fromhex(parts[5])
        computed_hash = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p)
        return hmac.compare_digest(computed_hash, expected_hash)
    except Exception:
        return False


def normalize_email(email: str) -> str:
    return email.strip().lower() if email else ""


def validate_email_format(email: str) -> bool:
    normalized = normalize_email(email)
    return bool(normalized and EMAIL_REGEX.match(normalized))


def validate_password_strength(password: str) -> Tuple[bool, str]:
    if not password or len(password) < 8:
        return False, "Password must be at least 8 characters in length."
    return True, ""


def check_login_rate_limit(identifier: str) -> None:
    now = time.time()
    cutoff = now - LOGIN_LOCKOUT_WINDOW
    history = _failed_logins.get(identifier, [])
    history = [t for t in history if t > cutoff]
    _failed_logins[identifier] = history

    if len(history) >= LOGIN_ATTEMPT_LIMIT:
        raise HTTPException(
            status_code=429,
            detail="Too many failed login attempts. Please wait 5 minutes before trying again.",
            headers={"Retry-After": "300"}
        )


def record_failed_login(identifier: str) -> None:
    now = time.time()
    history = _failed_logins.get(identifier, [])
    history.append(now)
    _failed_logins[identifier] = history


def clear_failed_logins(identifier: str) -> None:
    _failed_logins.pop(identifier, None)


GOOGLE_ONLY_PASSWORD_MARKER = "!google-oauth-only!"


def is_google_only_hash(stored_hash: Optional[str]) -> bool:
    return bool(stored_hash == GOOGLE_ONLY_PASSWORD_MARKER)


def set_auth_cookie(response: Response, session_token: str, request: Optional[Request] = None) -> None:
    """Sets an HTTP-only session cookie appropriate for HTTPS public or HTTP local mode."""
    use_secure = sec.is_public_mode()
    if request is not None:
        proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
        if proto == "https":
            use_secure = True
    response.set_cookie(
        key=COOKIE_NAME,
        value=session_token,
        max_age=SESSION_DURATION_SECONDS,
        httponly=True,
        secure=use_secure,
        samesite="none" if use_secure else "lax",
        path="/"
    )


def clear_auth_cookie(response: Response, request: Optional[Request] = None) -> None:
    """Clears the session cookie on logout."""
    use_secure = sec.is_public_mode()
    if request is not None:
        proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
        if proto == "https":
            use_secure = True
    response.delete_cookie(
        key=COOKIE_NAME,
        httponly=True,
        secure=use_secure,
        samesite="none" if use_secure else "lax",
        path="/"
    )


def extract_session_token(
    request: Request,
    authorization: Optional[str] = Header(None),
    x_savo_session_token: Optional[str] = Header(None, alias="X-SAVO-SESSION-TOKEN"),
    token: Optional[str] = Query(None),
    session_token: Optional[str] = Query(None)
) -> Optional[str]:
    # 1. Explicit Authorization Header (Bearer token) takes precedence over ambient cookies
    raw_auth = request.headers.get("authorization")
    if raw_auth and raw_auth.strip():
        auth = raw_auth.strip()
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return auth
    if isinstance(authorization, str) and authorization.strip():
        auth = authorization.strip()
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return auth

    # 2. Explicit Custom Header
    raw_custom = request.headers.get("x-savo-session-token")
    if raw_custom and raw_custom.strip():
        return raw_custom.strip()
    if isinstance(x_savo_session_token, str) and x_savo_session_token.strip():
        return x_savo_session_token.strip()

    # 3. HTTP-Only Cookie
    cookie_token = request.cookies.get(COOKIE_NAME)
    if isinstance(cookie_token, str) and cookie_token.strip():
        return cookie_token.strip()

    # 4. Query Parameter (for direct browser file streaming)
    query_token = request.query_params.get("token") or request.query_params.get("session_token")
    if query_token and query_token.strip():
        return query_token.strip()
    if isinstance(token, str) and token.strip():
        return token.strip()
    if isinstance(session_token, str) and session_token.strip():
        return session_token.strip()

    return None


def get_current_user(
    request: Request,
    authorization: Optional[str] = Header(None),
    x_savo_session_token: Optional[str] = Header(None, alias="X-SAVO-SESSION-TOKEN"),
    token: Optional[str] = Query(None),
    session_token: Optional[str] = Query(None)
) -> Optional[Dict[str, Any]]:
    """Resolves authenticated user from session token, master API key, or falls back to local dev user."""
    # 0. Check Master SAVO_API_KEY if configured
    master_key = os.environ.get("SAVO_API_KEY", "").strip() or sec.SAVO_API_KEY
    if master_key:
        api_key = (
            request.headers.get("x-savo-api-key") or
            request.query_params.get("api_key")
        )
        raw_auth = request.headers.get("authorization")
        if raw_auth and raw_auth.strip():
            auth_val = raw_auth.strip()
            if auth_val.lower().startswith("bearer "):
                bearer_candidate = auth_val[7:].strip()
                if hmac.compare_digest(bearer_candidate, master_key):
                    api_key = bearer_candidate
            elif hmac.compare_digest(auth_val, master_key):
                api_key = auth_val
        if api_key and hmac.compare_digest(api_key.strip(), master_key):
            return {
                "id": "admin_master",
                "email": "master@savo.system",
                "role": "admin",
                "storage_limit_bytes": 1099511627776
            }

    st = extract_session_token(request, authorization, x_savo_session_token, token, session_token)
    if st:
        session = SessionRepository.get(st)
        if session:
            user = UserRepository.get_by_id(session["user_id"])
            if user:
                return user

    # Backward compatibility: Single-user local desktop Windows mode ONLY when explicitly permitted
    # and never behind a reverse proxy or in SAVO_PUBLIC_MODE.
    if sec.is_local_auto_auth_allowed(request):
        return {
            "id": "local",
            "email": "local@savo.dev",
            "role": "admin",
            "storage_limit_bytes": 107374182400,  # 100 GB for local owner
            "created_at": "2026-01-01T00:00:00Z"
        }

    return None


def require_current_user(user: Optional[Dict[str, Any]] = Depends(get_current_user)) -> Dict[str, Any]:
    """Dependency enforcing that an authenticated user account session is present."""
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please log in or register an account.",
            headers={"WWW-Authenticate": "Bearer"}
        )
    return user


def require_admin_user(
    request: Request,
    user: Optional[Dict[str, Any]] = Depends(get_current_user),
    x_savo_api_key: Optional[str] = Header(None, alias="X-SAVO-API-KEY")
) -> Dict[str, Any]:
    """Dependency restricting access to server administrators or master key holders."""
    master_key = os.environ.get("SAVO_API_KEY", "").strip()

    # 1. Master Server API Key takes absolute precedence
    if master_key and x_savo_api_key:
        if hmac.compare_digest(x_savo_api_key.strip(), master_key):
            return {
                "id": "admin_master",
                "email": "master@savo.system",
                "role": "admin",
                "storage_limit_bytes": 1099511627776  # 1 TB
            }

    # 2. Authenticated user with admin role
    if user and user.get("role") == "admin":
        return user

    # 3. Local desktop mode fallback (blocked in public mode and behind reverse proxies)
    if sec.is_local_auto_auth_allowed(request):
        return {
            "id": "local",
            "email": "local@savo.dev",
            "role": "admin",
            "storage_limit_bytes": 1099511627776
        }

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please log in or register an account.",
            headers={"WWW-Authenticate": "Bearer"}
        )

    raise HTTPException(
        status_code=403,
        detail="Forbidden: Administrative privileges required."
    )
