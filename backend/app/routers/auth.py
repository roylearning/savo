"""
Router for User Account Management, Google OIDC Login, Registration, Sessions, and User Settings.
IMPORTANT: Google Login uses strictly `openid email profile` scopes and NEVER requests
Google Drive permissions. Drive authorization remains a completely separate OAuth flow.
"""
import base64
import hashlib
import html
import json
import logging
import os
import secrets
import threading
import time
from typing import Dict, Any, Optional
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Depends, Query, Request, Response
from fastapi.responses import HTMLResponse
from google.auth.transport import requests as google_auth_requests
from google.oauth2 import id_token as google_id_token

from ..schemas import (
    UserRegisterRequest,
    UserLoginRequest,
    UserProfileResponse,
    AuthTokenResponse,
    StorageUsageResponse,
    UserSettingsModel,
    UserSettingsUpdateRequest,
    GoogleIdTokenRequest,
    AuthConfigResponse,
)
from ..database import UserRepository, SessionRepository, UserSettingsRepository, DownloadRepository
from ..google_drive import LOCAL_APPDATA_DIR, _dpapi_protect, _dpapi_unprotect
from ..auth import (
    GOOGLE_ONLY_PASSWORD_MARKER,
    is_google_only_hash,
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
    require_current_user,
)
from ..security import (
    check_rate_limit,
    get_client_ip,
    is_public_mode,
    is_auth_enabled,
    is_local_auto_auth_allowed,
    pick_postmessage_origin,
)

router = APIRouter(prefix="/api", tags=["auth"])
logger = logging.getLogger("savo.auth")

_KNOWN_OAUTH_ERROR_MESSAGES = {
    "invalid_client": "Google rejected the OAuth client credentials (invalid_client). Re-save the Web Application Client ID and Client Secret.",
    "redirect_uri_mismatch": "Google reported redirect_uri_mismatch. Verify the callback URL in Google Cloud Console.",
    "invalid_grant": "Google rejected the authorization code (invalid_grant). Please try signing in again.",
    "unauthorized_client": "This OAuth client is not authorized for web authorization code exchange (unauthorized_client).",
    "access_denied": "Google sign-in access was denied.",
}


def _sanitize_oauth_error_code(resp: httpx.Response) -> str:
    """Extracts only a safe, non-sensitive OAuth error code string from Google's JSON response."""
    try:
        data = resp.json()
    except Exception:
        return "unknown_error"
    if not isinstance(data, dict):
        return "unknown_error"
    raw = str(data.get("error") or "").strip().lower()
    if raw and all(ch.isalnum() or ch in ("_", "-") for ch in raw) and len(raw) <= 64:
        return raw
    return "unknown_error"

GOOGLE_OIDC_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_OIDC_TOKEN_URL = "https://oauth2.googleapis.com/token"
# Strictly identity-only scopes — ZERO Google Drive permissions
GOOGLE_LOGIN_SCOPES = ["openid", "email", "profile"]

LOCAL_LOGIN_CLIENT_DPAPI_FILE = LOCAL_APPDATA_DIR / "google_login_oauth_client.dpapi"

_pending_login_states: Dict[str, Dict[str, Any]] = {}
_login_state_lock = threading.Lock()


def save_google_login_client_config(
    client_id: str,
    client_secret: str,
    redirect_uris: Optional[list[str]] = None,
) -> Dict[str, Any]:
    """
    Stores dedicated Google Login Web Application OAuth credentials securely encrypted
    with Windows DPAPI (or Fernet on Linux) at %LOCALAPPDATA%\\SAVO\\google_login_oauth_client.dpapi.
    Never modifies Google Drive credentials and never logs or returns the client secret.
    """
    cid = (client_id or "").strip()
    csec = (client_secret or "").strip()
    if not cid or not cid.endswith(".apps.googleusercontent.com"):
        raise ValueError("Client ID must end with '.apps.googleusercontent.com'.")
    if len(csec) < 8:
        raise ValueError("Client Secret appears invalid (too short).")

    redirects = [str(u).strip() for u in (redirect_uris or []) if str(u).strip()]
    if not redirects:
        redirects = ["http://127.0.0.1:8000/api/auth/google/callback"]

    LOCAL_APPDATA_DIR.mkdir(parents=True, exist_ok=True)
    payload = json.dumps({
        "client_type": "web",
        "client_id": cid,
        "client_secret": csec,
        "redirect_uris": redirects,
    }).encode("utf-8")
    protected = _dpapi_protect(payload)
    LOCAL_LOGIN_CLIENT_DPAPI_FILE.write_text(protected, encoding="utf-8")

    masked_id = f"{cid[:12]}...{cid[-22:]}" if len(cid) > 36 else cid
    return {
        "client_type": "web",
        "client_id_masked": masked_id,
        "redirect_uris": redirects,
        "source": "local_login_dpapi",
        "path": str(LOCAL_LOGIN_CLIENT_DPAPI_FILE),
    }


def get_google_login_client_metadata() -> Dict[str, Any]:
    """Returns non-secret metadata describing the active Google Login OAuth client."""
    cfg = _get_google_login_client_config()
    if not cfg:
        return {
            "configured": False,
            "client_type": None,
            "client_id_masked": None,
            "redirect_uris": [],
            "source": None,
        }
    cid = cfg["client_id"]
    masked_id = f"{cid[:12]}...{cid[-22:]}" if len(cid) > 36 else cid
    return {
        "configured": True,
        "client_type": cfg.get("client_type") or "web",
        "client_id_masked": masked_id,
        "redirect_uris": cfg.get("redirect_uris") or [],
        "source": cfg.get("source"),
    }


def _get_google_login_client_config() -> Optional[Dict[str, Any]]:
    """
    Resolve dedicated OAuth client credentials for Google Login ONLY:
      1. Environment variables: SAVO_GOOGLE_LOGIN_CLIENT_ID / SAVO_GOOGLE_LOGIN_CLIENT_SECRET
      2. Dedicated encrypted local file: %LOCALAPPDATA%\\SAVO\\google_login_oauth_client.dpapi
    Never falls back to Google Drive Desktop OAuth credentials.
    """
    dedicated_id = (os.environ.get("SAVO_GOOGLE_LOGIN_CLIENT_ID") or "").strip()
    dedicated_sec = (os.environ.get("SAVO_GOOGLE_LOGIN_CLIENT_SECRET") or "").strip()
    if dedicated_id and dedicated_sec:
        return {
            "client_id": dedicated_id,
            "client_secret": dedicated_sec,
            "client_type": "web",
            "redirect_uris": [],
            "source": "env",
        }

    if LOCAL_LOGIN_CLIENT_DPAPI_FILE.is_file():
        try:
            raw = _dpapi_unprotect(LOCAL_LOGIN_CLIENT_DPAPI_FILE.read_text(encoding="utf-8").strip())
            parsed = json.loads(raw.decode("utf-8"))
            if isinstance(parsed, dict) and parsed.get("client_id") and parsed.get("client_secret"):
                # Reject non-web / installed Desktop client configs stored here accidentally
                client_type = str(parsed.get("client_type") or "web").strip().lower()
                if client_type != "web":
                    return None
                return {
                    "client_id": str(parsed["client_id"]).strip(),
                    "client_secret": str(parsed["client_secret"]).strip(),
                    "client_type": "web",
                    "redirect_uris": [
                        str(u).strip() for u in (parsed.get("redirect_uris") or []) if str(u).strip()
                    ],
                    "source": "local_login_dpapi",
                }
        except Exception:
            # Never log ciphertext or secrets; fail closed as unconfigured
            return None

    return None


def _resolve_login_redirect_uri(request: Request) -> str:
    explicit = (os.environ.get("SAVO_GOOGLE_LOGIN_REDIRECT_URI") or "").strip()
    if explicit:
        return explicit
    public_base = (os.environ.get("SAVO_PUBLIC_BASE_URL") or "").strip().rstrip("/")
    if public_base:
        return f"{public_base}/api/auth/google/callback"
    base = str(request.base_url).rstrip("/")
    if base.startswith("http://localhost:"):
        base = "http://127.0.0.1:" + base[len("http://localhost:"):]
    return f"{base}/api/auth/google/callback"


def _build_user_profile(user: Dict[str, Any]) -> UserProfileResponse:
    used_bytes = DownloadRepository.get_user_storage_used(user["id"])
    return UserProfileResponse(
        id=user["id"],
        email=user["email"],
        role=user.get("role", "user"),
        storage_limit_bytes=user.get("storage_limit_bytes", 10737418240),
        storage_used_bytes=used_bytes,
        created_at=user.get("created_at", ""),
        display_name=user.get("display_name"),
        avatar_url=user.get("avatar_url"),
        auth_provider=user.get("auth_provider") or "local",
    )


def _verify_google_id_token_server_side(
    raw_id_token: str,
    expected_client_id: str,
    expected_nonce: Optional[str] = None,
) -> Dict[str, Any]:
    """Cryptographically verifies Google's signed OIDC ID token against Google's public keys."""
    if not raw_id_token or not isinstance(raw_id_token, str):
        raise HTTPException(status_code=401, detail="Missing Google ID token.")

    try:
        req_adapter = google_auth_requests.Request()
        claims = google_id_token.verify_oauth2_token(
            raw_id_token.strip(),
            req_adapter,
            audience=expected_client_id,
        )
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired Google ID token.")

    iss = claims.get("iss")
    if iss not in ("https://accounts.google.com", "accounts.google.com"):
        raise HTTPException(status_code=401, detail="Invalid Google token issuer.")

    if expected_nonce is not None and claims.get("nonce") != expected_nonce:
        raise HTTPException(status_code=401, detail="Google login nonce validation failed.")

    if not claims.get("email_verified"):
        raise HTTPException(status_code=403, detail="Your Google email address must be verified.")

    sub = str(claims.get("sub") or "").strip()
    email = normalize_email(str(claims.get("email") or ""))
    if not sub or not validate_email_format(email):
        raise HTTPException(status_code=401, detail="Google token missing verified identity claims.")

    return {
        "sub": sub,
        "email": email,
        "name": (str(claims.get("name") or "").strip() or None),
        "picture": (str(claims.get("picture") or "").strip() or None),
    }


def _find_or_create_google_user(claims: Dict[str, Any]) -> Dict[str, Any]:
    """
    Matches returning Google users by immutable `sub` claim first, links verified
    email accounts cleanly, or creates a brand-new SAVO account on first login.
    """
    user = UserRepository.get_by_google_sub(claims["sub"])
    if user:
        return user

    existing_email_user = UserRepository.get_by_email(claims["email"])
    if existing_email_user:
        linked = UserRepository.link_google_account(
            user_id=existing_email_user["id"],
            google_sub=claims["sub"],
            display_name=claims.get("name"),
            avatar_url=claims.get("picture"),
        )
        return linked or existing_email_user

    role = "admin" if UserRepository.count() == 0 else "user"
    return UserRepository.create(
        email=claims["email"],
        password_hash=GOOGLE_ONLY_PASSWORD_MARKER,
        role=role,
        google_sub=claims["sub"],
        display_name=claims.get("name"),
        avatar_url=claims.get("picture"),
        auth_provider="google",
    )


@router.get("/auth/config", response_model=AuthConfigResponse)
def get_auth_config(request: Request):
    """Public capability flags for frontend auth UX (never exposes secrets)."""
    login_cfg = _get_google_login_client_config()
    return AuthConfigResponse(
        public_mode=is_public_mode(),
        auth_required=is_auth_enabled(),
        local_auto_auth=is_local_auto_auth_allowed(request),
        google_login_enabled=bool(login_cfg),
    )


@router.get("/auth/google/start")
def start_google_login(
    request: Request,
    origin: Optional[str] = Query(None),
    _rate: bool = Depends(check_rate_limit),
):
    """
    Starts Google OAuth 2.0 / OpenID Connect login flow using PKCE, state, and nonce.
    Requests ONLY `openid email profile` — never Google Drive permissions.
    """
    cfg = _get_google_login_client_config()
    if not cfg:
        raise HTTPException(
            status_code=503,
            detail=(
                "Google Login is not configured on this server. Set SAVO_GOOGLE_LOGIN_CLIENT_ID and "
                "SAVO_GOOGLE_LOGIN_CLIENT_SECRET, or save a dedicated Web OAuth client to "
                "%LOCALAPPDATA%\\SAVO\\google_login_oauth_client.dpapi."
            ),
        )

    redirect_uri = _resolve_login_redirect_uri(request)
    target_origin = pick_postmessage_origin(origin or request.headers.get("origin"))
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(24)
    code_verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")

    now = time.time()
    with _login_state_lock:
        expired = [k for k, v in _pending_login_states.items() if v["expires_at"] <= now]
        for k in expired:
            _pending_login_states.pop(k, None)
        _pending_login_states[state] = {
            "nonce": nonce,
            "code_verifier": code_verifier,
            "redirect_uri": redirect_uri,
            "target_origin": target_origin,
            "expires_at": now + 600.0,
        }

    params = {
        "client_id": cfg["client_id"],
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(GOOGLE_LOGIN_SCOPES),
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return {
        "auth_url": f"{GOOGLE_OIDC_AUTH_URL}?{urlencode(params)}",
        "redirect_uri": redirect_uri,
        "scopes": GOOGLE_LOGIN_SCOPES,
    }


@router.get("/auth/google/callback", response_class=HTMLResponse)
async def google_login_callback(
    request: Request,
    code: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
):
    """Handles Google OIDC login callback, verifies ID token, creates/signs in SAVO user."""
    default_origin = pick_postmessage_origin()
    if error:
        safe_err = html.escape(error)
        payload = json.dumps({"type": "savo_google_login", "success": False, "error": error})
        return HTMLResponse(
            status_code=400,
            content=f"""<!DOCTYPE html>
<html><head><title>SAVO — Sign In Cancelled</title></head>
<body style="background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
<div style="max-width:420px;padding:28px;border-radius:16px;background:#18181b;border:1px solid #7f1d1d;text-align:center;">
<h2 style="color:#f87171;margin-top:0;">Google Sign-In Cancelled</h2>
<p style="font-size:14px;color:#d4d4d8;">Google returned: <code>{safe_err}</code></p>
<button onclick="window.close()" style="margin-top:14px;padding:10px 18px;border-radius:10px;border:none;background:#38bdf8;color:#09090b;font-weight:700;cursor:pointer;">Close Window</button>
<script>try{{if(window.opener){{window.opener.postMessage({payload},{json.dumps(default_origin)});}}}}catch(e){{}}</script>
</div></body></html>""",
        )

    if not code or not state:
        raise HTTPException(status_code=400, detail="Missing OAuth code or state parameter.")

    with _login_state_lock:
        pending = _pending_login_states.pop(state, None)
    if not pending or pending["expires_at"] <= time.time():
        raise HTTPException(status_code=400, detail="Google login session expired or invalid state.")

    target_origin = pending.get("target_origin") or default_origin
    cfg = _get_google_login_client_config()
    if not cfg:
        raise HTTPException(status_code=503, detail="Google Login is not configured on this server.")

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            tok_resp = await client.post(
                GOOGLE_OIDC_TOKEN_URL,
                data={
                    "code": code,
                    "client_id": cfg["client_id"],
                    "client_secret": cfg["client_secret"],
                    "redirect_uri": pending["redirect_uri"],
                    "grant_type": "authorization_code",
                    "code_verifier": pending["code_verifier"],
                },
            )
        if tok_resp.status_code != 200:
            err_code = _sanitize_oauth_error_code(tok_resp)
            logger.warning(
                "Google OAuth token exchange failed: status=%s error=%s redirect_uri=%s",
                tok_resp.status_code,
                err_code,
                pending["redirect_uri"],
            )
            friendly = _KNOWN_OAUTH_ERROR_MESSAGES.get(
                err_code,
                f"Failed to exchange Google authorization code ({err_code}).",
            )
            raise HTTPException(status_code=401, detail=friendly)
        tok_data = tok_resp.json()
        raw_id_token = tok_data.get("id_token") or ""
        claims = _verify_google_id_token_server_side(
            raw_id_token=raw_id_token,
            expected_client_id=cfg["client_id"],
            expected_nonce=pending["nonce"],
        )

        user = _find_or_create_google_user(claims)
        session_id, expires_at = SessionRepository.create(user["id"])
        profile = _build_user_profile(user).model_dump()
        payload = json.dumps({
            "type": "savo_google_login",
            "success": True,
            "token": session_id,
            "expires_at": expires_at,
            "user": profile,
        })
        safe_name = html.escape(user.get("display_name") or user["email"])
        resp = HTMLResponse(
            content=f"""<!DOCTYPE html>
<html><head><title>SAVO — Signed In</title></head>
<body style="background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
<div style="max-width:420px;padding:28px;border-radius:16px;background:#18181b;border:1px solid rgba(56,189,248,0.45);text-align:center;">
<h2 style="color:#38bdf8;margin-top:0;">Signed In to SAVO</h2>
<p style="font-size:14px;color:#d4d4d8;">Welcome, <strong>{safe_name}</strong>. Returning to SAVO…</p>
<button onclick="window.close()" style="margin-top:14px;padding:10px 18px;border-radius:10px;border:none;background:#38bdf8;color:#09090b;font-weight:700;cursor:pointer;">Return to SAVO</button>
<script>
try{{if(window.opener){{window.opener.postMessage({payload},{json.dumps(target_origin)});}}}}catch(e){{}}
setTimeout(function(){{window.close();}}, 900);
</script>
</div></body></html>""",
        )
        set_auth_cookie(resp, session_id, request)
        return resp
    except HTTPException as exc:
        safe_msg = html.escape(str(exc.detail))
        payload = json.dumps({"type": "savo_google_login", "success": False, "error": str(exc.detail)})
        return HTMLResponse(
            status_code=exc.status_code,
            content=f"""<!DOCTYPE html>
<html><head><title>SAVO — Sign In Failed</title></head>
<body style="background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
<div style="max-width:420px;padding:28px;border-radius:16px;background:#18181b;border:1px solid #7f1d1d;text-align:center;">
<h2 style="color:#f87171;margin-top:0;">Google Sign-In Failed</h2>
<p style="font-size:14px;color:#d4d4d8;">{safe_msg}</p>
<button onclick="window.close()" style="margin-top:14px;padding:10px 18px;border-radius:10px;border:none;background:#38bdf8;color:#09090b;font-weight:700;cursor:pointer;">Close</button>
<script>try{{if(window.opener){{window.opener.postMessage({payload},{json.dumps(target_origin)});}}}}catch(e){{}}</script>
</div></body></html>""",
        )


@router.post("/auth/google/token", response_model=AuthTokenResponse)
def login_with_google_id_token(
    req: GoogleIdTokenRequest,
    request: Request,
    response: Response,
    _rate: bool = Depends(check_rate_limit),
):
    """Verifies a Google ID token server-side and creates or signs into the matching SAVO account."""
    cfg = _get_google_login_client_config()
    if not cfg:
        raise HTTPException(
            status_code=503,
            detail="Google Login is not configured on this server.",
        )

    claims = _verify_google_id_token_server_side(
        raw_id_token=req.id_token,
        expected_client_id=cfg["client_id"],
    )
    user = _find_or_create_google_user(claims)
    session_id, expires_at = SessionRepository.create(user["id"])
    set_auth_cookie(response, session_id, request)
    return AuthTokenResponse(
        user=_build_user_profile(user),
        token=session_id,
        expires_at=expires_at,
    )


@router.post("/auth/register", response_model=AuthTokenResponse)
def register(
    req: UserRegisterRequest,
    request: Request,
    response: Response,
    _rate: bool = Depends(check_rate_limit),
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
    role = "admin" if UserRepository.count() == 0 else "user"
    user = UserRepository.create(email=normalized_email, password_hash=pw_hash, role=role)

    session_id, expires_at = SessionRepository.create(user["id"])
    set_auth_cookie(response, session_id, request)
    return AuthTokenResponse(
        user=_build_user_profile(user),
        token=session_id,
        expires_at=expires_at,
    )


@router.post("/auth/login", response_model=AuthTokenResponse)
def login(
    req: UserLoginRequest,
    request: Request,
    response: Response,
    _rate: bool = Depends(check_rate_limit),
):
    """Authenticates an account and establishes a persistent session."""
    normalized_email = normalize_email(req.email)
    client_ip = get_client_ip(request)
    lockout_key = f"{client_ip}:{normalized_email}"
    check_login_rate_limit(lockout_key)

    user = UserRepository.get_by_email(normalized_email)
    if not user or is_google_only_hash(user.get("password_hash")) or not verify_password(req.password, user["password_hash"]):
        record_failed_login(lockout_key)
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    clear_failed_logins(lockout_key)
    session_id, expires_at = SessionRepository.create(user["id"])
    set_auth_cookie(response, session_id, request)
    return AuthTokenResponse(
        user=_build_user_profile(user),
        token=session_id,
        expires_at=expires_at,
    )


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    """Terminates the current session and clears the authentication cookie."""
    token = extract_session_token(request)
    if token:
        SessionRepository.delete(token)
    clear_auth_cookie(response, request)
    return {"success": True, "message": "Logged out successfully."}


@router.get("/auth/me", response_model=UserProfileResponse)
def get_me(user: Dict[str, Any] = Depends(require_current_user)):
    """Retrieves profile and storage status for the authenticated user."""
    return _build_user_profile(user)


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
        total_files=total_files,
    )


@router.get("/user/settings", response_model=UserSettingsModel)
def get_user_settings(user: Dict[str, Any] = Depends(require_current_user)):
    """Retrieves account-specific preferences."""
    return UserSettingsRepository.get(user["id"])


@router.put("/user/settings", response_model=UserSettingsModel)
def update_user_settings(
    updates: UserSettingsUpdateRequest,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Updates account-specific preferences."""
    update_dict = updates.model_dump(exclude_unset=True)
    return UserSettingsRepository.update(user["id"], update_dict)
