"""
SAVO — Google Drive API Router.
Handles OAuth 2.0 connection/disconnection, DPAPI-encrypted credential setup,
folder browsing/creation, duplicate checks, and resumable file uploads.
"""
import html
import os
from typing import Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from ..auth import require_current_user
from ..database import GoogleDriveRepository
from ..google_drive import (
    google_drive_service,
    GoogleDriveAuthError,
    GoogleDriveConfigError,
)
from ..security import check_rate_limit, pick_postmessage_origin

router = APIRouter(prefix="/api/google-drive", tags=["google-drive"])


class GoogleClientConfigRequest(BaseModel):
    client_id: Optional[str] = None
    client_secret: Optional[str] = None
    client_secret_json: Optional[str] = None


class CreateDriveFolderRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    parent_id: str = Field(default="root")


class StartDriveUploadRequest(BaseModel):
    download_id: str
    folder_id: str = Field(default="root")
    folder_name: str = Field(default="My Drive")
    conflict_mode: str = Field(default="keep_both")
    chunk_size_mb: Optional[int] = Field(default=None, ge=1, le=64)


@router.get("/status")
def get_google_drive_status(user: Dict[str, Any] = Depends(require_current_user)):
    """Returns Google Drive connection status for the authenticated user without exposing tokens."""
    return google_drive_service.get_status(user["id"])


@router.post("/client-config")
def configure_google_oauth_client(
    req: GoogleClientConfigRequest,
    request: Request,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Stores Google OAuth Client ID/Secret securely via Windows DPAPI on local server."""
    master_key = os.environ.get("SAVO_API_KEY", "").strip()
    client_host = request.client.host if request.client else "unknown"
    is_local_client = client_host in {"127.0.0.1", "localhost", "::1", "testclient"}
    if user.get("role") != "admin" and user.get("id") != "local" and not (not master_key and is_local_client):
        raise HTTPException(status_code=403, detail="Only local/admin accounts can configure server OAuth client credentials.")
    try:
        base = str(request.base_url).rstrip("/")
        if base.startswith("http://localhost:"):
            base = "http://127.0.0.1:" + base[len("http://localhost:"):]
        default_redirect = f"{base}/api/google-drive/oauth/callback"
        res = google_drive_service.save_oauth_client_config(
            client_id=req.client_id,
            client_secret=req.client_secret,
            client_secret_json=req.client_secret_json,
            default_redirect_uri=default_redirect,
        )
        # If the OAuth Client ID changed, remove stale tokens bound to the old Client ID
        if res.get("client_changed"):
            GoogleDriveRepository.delete_account(user["id"])
        return res
    except GoogleDriveConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/oauth/start")
def start_google_drive_oauth(
    request: Request,
    user: Dict[str, Any] = Depends(require_current_user),
    _rate: bool = Depends(check_rate_limit),
):
    """Starts OAuth 2.0 PKCE authorization flow for connecting the user's Google Drive."""
    redirect_uri = google_drive_service.resolve_redirect_uri(str(request.base_url))
    try:
        data = google_drive_service.start_oauth(user["id"], redirect_uri)
        return {**data, "redirect_uri": redirect_uri}
    except GoogleDriveConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/oauth/callback", response_class=HTMLResponse)
async def google_drive_oauth_callback(
    code: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
):
    """Receives Google OAuth 2.0 authorization code and stores DPAPI-encrypted refresh/access tokens."""
    target_origin = pick_postmessage_origin()
    if error:
        safe_err = html.escape(error)
        return HTMLResponse(
            status_code=400,
            content=f"""<!DOCTYPE html>
<html><head><title>SAVO — Google Drive Connection</title></head>
<body style="background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
<div style="max-width:440px;padding:28px;border-radius:16px;background:#18181b;border:1px solid #7f1d1d;text-align:center;">
<h2 style="color:#f87171;margin-top:0;">Google Drive Connection Cancelled</h2>
<p style="font-size:14px;color:#d4d4d8;">Google returned error: <code>{safe_err}</code></p>
<button onclick="window.close()" style="margin-top:14px;padding:10px 18px;border-radius:10px;border:none;background:#eab308;color:#09090b;font-weight:700;cursor:pointer;">Close Window</button>
<script>if(window.opener){{window.opener.postMessage({{type:'savo_gdrive_oauth',success:false,error:{error!r}}},'{target_origin}');}}</script>
</div></body></html>""",
        )

    if not code or not state:
        raise HTTPException(status_code=400, detail="Missing OAuth code or state parameter.")

    try:
        res = await google_drive_service.complete_oauth(code, state)
        email_txt = html.escape(res.get("google_email") or "Google Account")
        return HTMLResponse(
            content=f"""<!DOCTYPE html>
<html><head><title>SAVO — Google Drive Connected</title></head>
<body style="background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
<div style="max-width:440px;padding:28px;border-radius:16px;background:#18181b;border:1px solid rgba(234,179,8,0.45);text-align:center;">
<h2 style="color:#facc15;margin-top:0;">Google Drive Connected</h2>
<p style="font-size:14px;color:#d4d4d8;">Connected as <strong>{email_txt}</strong>. You can return to SAVO now.</p>
<button onclick="window.close()" style="margin-top:14px;padding:10px 18px;border-radius:10px;border:none;background:#eab308;color:#09090b;font-weight:700;cursor:pointer;">Return to SAVO</button>
<script>
try{{if(window.opener){{window.opener.postMessage({{type:'savo_gdrive_oauth',success:true,google_email:{(res.get("google_email") or "")!r}}},'{target_origin}');}}}}catch(e){{}}
setTimeout(function(){{window.close();}}, 1200);
</script>
</div></body></html>""",
        )
    except Exception as e:
        safe_msg = html.escape(str(e))
        return HTMLResponse(
            status_code=400,
            content=f"""<!DOCTYPE html>
<html><head><title>SAVO — Google Drive Error</title></head>
<body style="background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
<div style="max-width:440px;padding:28px;border-radius:16px;background:#18181b;border:1px solid #7f1d1d;text-align:center;">
<h2 style="color:#f87171;margin-top:0;">Google Drive Authorization Failed</h2>
<p style="font-size:14px;color:#d4d4d8;">{safe_msg}</p>
<button onclick="window.close()" style="margin-top:14px;padding:10px 18px;border-radius:10px;border:none;background:#eab308;color:#09090b;font-weight:700;cursor:pointer;">Close</button>
<script>if(window.opener){{window.opener.postMessage({{type:'savo_gdrive_oauth',success:false,error:{str(e)!r}}},'{target_origin}');}}</script>
</div></body></html>""",
        )


@router.post("/disconnect")
async def disconnect_google_drive(user: Dict[str, Any] = Depends(require_current_user)):
    """Revokes and removes stored Google Drive credentials for the authenticated user."""
    disconnected = await google_drive_service.disconnect(user["id"])
    return {"success": True, "disconnected": disconnected}


@router.get("/folders")
def list_google_drive_folders(
    parent_id: str = Query("root"),
    search: Optional[str] = Query(None),
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Lists folders inside a Google Drive parent folder using Drive folder IDs."""
    try:
        return google_drive_service.list_folders(user["id"], parent_id=parent_id, search=search)
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except GoogleDriveConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/folders")
def create_google_drive_folder(
    req: CreateDriveFolderRequest,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Creates a new subfolder in the user's selected Google Drive parent folder."""
    try:
        return google_drive_service.create_folder(user["id"], name=req.name, parent_id=req.parent_id)
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/folders/ensure")
def ensure_google_drive_folder(
    req: CreateDriveFolderRequest,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Finds an existing folder by exact name under parent_id, or creates it without duplicates."""
    try:
        return google_drive_service.ensure_folder(user["id"], name=req.name, parent_id=req.parent_id)
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/check-duplicate")
def check_google_drive_duplicate(
    download_id: str = Query(...),
    folder_id: str = Query("root"),
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Checks whether a file with the same filename already exists in the chosen Google Drive folder."""
    is_admin = user.get("role") == "admin"
    try:
        return google_drive_service.check_duplicate(user["id"], download_id=download_id, folder_id=folder_id, is_admin=is_admin)
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/upload")
async def start_google_drive_upload(
    req: StartDriveUploadRequest,
    user: Dict[str, Any] = Depends(require_current_user),
    _rate: bool = Depends(check_rate_limit),
):
    """Starts an asynchronous resumable Google Drive upload for one selected SAVO download."""
    if req.conflict_mode not in ("keep_both", "overwrite", "rename"):
        raise HTTPException(status_code=400, detail="conflict_mode must be 'keep_both', 'overwrite', or 'rename'.")
    is_admin = user.get("role") == "admin"
    try:
        return await google_drive_service.start_upload(
            download_id=req.download_id,
            user_id=user["id"],
            folder_id=req.folder_id,
            folder_name=req.folder_name,
            conflict_mode=req.conflict_mode,
            is_admin=is_admin,
            chunk_size_mb=req.chunk_size_mb,
        )
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=409 if "already in progress" in str(e).lower() else 400, detail=str(e))
    except GoogleDriveConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/uploads")
def list_google_drive_uploads(
    limit: int = Query(100, ge=1, le=200),
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Returns Google Drive upload history & active transfers scoped to the authenticated user."""
    user_id = None if user.get("role") == "admin" and user.get("id") == "admin_master" else user["id"]
    rows = GoogleDriveRepository.list_user_uploads(user_id=user_id, limit=limit)
    return [google_drive_service.enrich_upload_record(r) for r in rows]


@router.get("/uploads/{upload_id}")
def get_google_drive_upload_status(
    upload_id: str,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Returns progress and status for a single Google Drive upload job."""
    rec = GoogleDriveRepository.get_upload(upload_id)
    if not rec or (user.get("role") != "admin" and rec["user_id"] != user["id"]):
        raise HTTPException(status_code=404, detail="Google Drive upload not found.")
    return google_drive_service.enrich_upload_record(rec)


@router.post("/uploads/{upload_id}/verify")
async def verify_google_drive_upload(
    upload_id: str,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Re-checks Google Drive file metadata & video playback processing status for a completed upload."""
    is_admin = user.get("role") == "admin"
    try:
        return await google_drive_service.verify_upload_status(upload_id, user["id"], is_admin=is_admin)
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.post("/uploads/{upload_id}/cancel")
async def cancel_google_drive_upload(
    upload_id: str,
    user: Dict[str, Any] = Depends(require_current_user),
):
    """Cancels an active Google Drive upload."""
    is_admin = user.get("role") == "admin"
    try:
        cancelled = await google_drive_service.cancel_upload(upload_id, user["id"], is_admin=is_admin)
        return {"success": cancelled, "id": upload_id, "status": "cancelled"}
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/uploads/{upload_id}/retry")
async def retry_google_drive_upload(
    upload_id: str,
    user: Dict[str, Any] = Depends(require_current_user),
    _rate: bool = Depends(check_rate_limit),
):
    """Retries a failed or cancelled Google Drive upload cleanly."""
    is_admin = user.get("role") == "admin"
    try:
        return await google_drive_service.retry_upload(upload_id, user["id"], is_admin=is_admin)
    except GoogleDriveAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
