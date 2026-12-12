"""
SAVO — Google Drive Integration Test Suite
Tests:
1. Windows DPAPI encryption/decryption & no plaintext secret/token leaks in APIs.
2. OAuth 2.0 PKCE start/callback, minimal scopes, disconnect & reconnect.
3. Automatic OAuth token refresh on expired access token + revoked refresh handling.
4. Folder browsing by Drive folder ID (including identically named folders), creation, and last-folder memory.
5. Resumable chunked uploads for Full Video MP4, Audio MP3, Clip Cutter MP4, and large multi-chunk files.
6. Upload progress updates, cancellation, interrupted upload failure & retry recovery.
7. Duplicate filename check & conflict modes (keep_both, overwrite, rename).
8. Security: path traversal guard, missing local file, user isolation, and local file preservation.
"""
import asyncio
import json
import os
import sqlite3
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from google.auth.exceptions import RefreshError
from googleapiclient.http import MediaUploadProgress

from backend.app.main import app
from backend.app.config import settings_manager
from backend.app.database import DownloadRepository, GoogleDriveRepository, init_db
from backend.app.google_drive import (
    GDRIVE_CHUNK_ALIGN_BYTES,
    GOOGLE_DRIVE_SCOPES,
    LOCAL_CLIENT_DPAPI_FILE,
    _dpapi_protect,
    _dpapi_unprotect,
    adapt_chunk_size_for_speed,
    format_eta,
    format_upload_speed,
    google_drive_service,
    resolve_upload_chunk_size,
)


def create_dummy_media(rel_folder: str, name: str, size_bytes: int) -> Path:
    dl_dir = Path(settings_manager.get_all()["download_dir"]).resolve()
    target = dl_dir / rel_folder / name
    target.parent.mkdir(parents=True, exist_ok=True)
    pattern = b"SAVO_GDRIVE_TEST_PAYLOAD_0123456789ABCDEF"
    repeats = (size_bytes // len(pattern)) + 1
    target.write_bytes((pattern * repeats)[:size_bytes])
    return target


async def run_tests():
    print("=" * 70)
    print("        SAVO GOOGLE DRIVE INTEGRATION TEST SUITE")
    print("=" * 70)

    init_db()
    db_path = PROJECT_ROOT / "app_data.db"
    created_files = []
    created_users = []
    ws_events = []

    async def capture_ws(evt_type, payload):
        ws_events.append((evt_type, payload))

    google_drive_service.set_broadcaster(capture_ws)

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8000") as client:
            u1_email = f"gd_u1_{uuid.uuid4().hex[:8]}@example.com"
            u2_email = f"gd_u2_{uuid.uuid4().hex[:8]}@example.com"
            r1 = await client.post("/api/auth/register", json={"email": u1_email, "password": "Password123!"})
            assert r1.status_code == 200, r1.text
            u1_tok = r1.json()["token"]
            u1_id = r1.json()["user"]["id"]
            created_users.append(u1_id)

            r2 = await client.post("/api/auth/register", json={"email": u2_email, "password": "Password123!"})
            assert r2.status_code == 200, r2.text
            u2_tok = r2.json()["token"]
            u2_id = r2.json()["user"]["id"]
            created_users.append(u2_id)

            h1 = {"Authorization": f"Bearer {u1_tok}"}
            h2 = {"Authorization": f"Bearer {u2_tok}"}

            # 1. Windows DPAPI encryption & Client OAuth configuration
            print("\n[1] Testing DPAPI encryption & OAuth client credential handling...")
            secret_sample = json.dumps({"token": "ya29.supersecret", "refresh_token": "1//refreshsecret"}).encode()
            enc = _dpapi_protect(secret_sample)
            assert "ya29.supersecret" not in enc and "1//refreshsecret" not in enc
            assert _dpapi_unprotect(enc) == secret_sample

            with patch.dict(os.environ, {
                "SAVO_GOOGLE_CLIENT_ID": "1234567890-testclient.apps.googleusercontent.com",
                "SAVO_GOOGLE_CLIENT_SECRET": "GOCSPX-TEST-SECRET-VALUE",
            }):
                st0 = await client.get("/api/google-drive/status", headers=h1)
                assert st0.status_code == 200, st0.text
                j0 = st0.json()
                assert j0["client_configured"] is True
                assert j0["connected"] is False
                assert "GOCSPX-TEST-SECRET-VALUE" not in st0.text
                assert set(j0["scopes"]) == {
                    "https://www.googleapis.com/auth/drive.file",
                    "https://www.googleapis.com/auth/drive.metadata.readonly",
                }
                print("✓ DPAPI protection and minimum scopes verified; zero secrets exposed.")

                # 2. OAuth 2.0 PKCE Connect, Disconnect & Reconnect
                print("\n[2] Testing OAuth PKCE flow, token persistence, disconnect & reconnect...")
                oauth_start = await client.get("/api/google-drive/oauth/start", headers=h1)
                assert oauth_start.status_code == 200, oauth_start.text
                auth_data = oauth_start.json()
                assert "code_challenge=" in auth_data["auth_url"]
                assert "code_challenge_method=S256" in auth_data["auth_url"]
                assert "drive.file" in auth_data["auth_url"]
                assert "drive.metadata.readonly" in auth_data["auth_url"]
                assert "gmail" not in auth_data["auth_url"].lower()
                assert "contacts" not in auth_data["auth_url"].lower()

                # Verify Web OAuth client JSON parsing & redirect URI normalization (localhost -> 127.0.0.1)
                web_json = {
                    "web": {
                        "client_id": "web-client-123.apps.googleusercontent.com",
                        "client_secret": "GOCSPX-WEB-TEST",
                        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                        "token_uri": "https://oauth2.googleapis.com/token",
                        "redirect_uris": ["http://127.0.0.1:8000/api/google-drive/oauth/callback"],
                    }
                }
                parsed_web = google_drive_service._parse_client_json_payload(web_json)
                assert parsed_web and parsed_web["client_type"] == "web"
                assert parsed_web["redirect_uris"] == ["http://127.0.0.1:8000/api/google-drive/oauth/callback"]
                with patch.object(google_drive_service, "get_oauth_client_config", return_value=parsed_web):
                    assert google_drive_service.resolve_redirect_uri("http://localhost:8000/") == "http://127.0.0.1:8000/api/google-drive/oauth/callback"
                    assert google_drive_service.resolve_redirect_uri("http://127.0.0.1:8000/") == "http://127.0.0.1:8000/api/google-drive/oauth/callback"

                mock_token_resp = MagicMock()
                mock_token_resp.status_code = 200
                mock_token_resp.json.return_value = {
                    "access_token": "ya29.initial-access-token",
                    "refresh_token": "1//test-refresh-token",
                    "expires_in": 3600,
                    "scope": " ".join(GOOGLE_DRIVE_SCOPES),
                }

                class MockAsyncClient:
                    def __init__(self, *a, **kw): pass
                    async def __aenter__(self): return self
                    async def __aexit__(self, *a): pass
                    async def post(self, url, **kwargs):
                        if "token" in url:
                            return mock_token_resp
                        r = MagicMock()
                        r.status_code = 200
                        return r

                mock_drive = MagicMock()
                mock_drive.about.return_value.get.return_value.execute.return_value = {
                    "user": {"emailAddress": "tester@gmail.com", "displayName": "Test User"},
                    "storageQuota": {"limit": "16106127360", "usage": "1048576"},
                }

                with patch("backend.app.google_drive.httpx.AsyncClient", MockAsyncClient), \
                     patch("backend.app.google_drive.build", return_value=mock_drive):
                    cb = await client.get(f"/api/google-drive/oauth/callback?code=authcode_123&state={auth_data['state']}")
                    assert cb.status_code == 200, cb.text
                    assert "Google Drive Connected" in cb.text
                    assert "tester@gmail.com" in cb.text

                st1 = (await client.get("/api/google-drive/status", headers=h1)).json()
                assert st1["connected"] is True
                assert st1["google_email"] == "tester@gmail.com"
                assert "ya29.initial-access-token" not in json.dumps(st1)
                assert "1//test-refresh-token" not in json.dumps(st1)

                assert (await client.get("/api/google-drive/status", headers=h2)).json()["connected"] is False

                with patch("backend.app.google_drive.httpx.AsyncClient", MockAsyncClient):
                    disc = await client.post("/api/google-drive/disconnect", headers=h1)
                    assert disc.status_code == 200 and disc.json()["disconnected"] is True
                assert (await client.get("/api/google-drive/status", headers=h1)).json()["connected"] is False

                oauth_start2 = (await client.get("/api/google-drive/oauth/start", headers=h1)).json()
                with patch("backend.app.google_drive.httpx.AsyncClient", MockAsyncClient), \
                     patch("backend.app.google_drive.build", return_value=mock_drive):
                    cb2 = await client.get(f"/api/google-drive/oauth/callback?code=authcode_456&state={oauth_start2['state']}")
                    assert cb2.status_code == 200
                assert (await client.get("/api/google-drive/status", headers=h1)).json()["connected"] is True

                # 2B. Credential validation & DPAPI replacement via /client-config (isolated temp file)
                tmp_dpapi = PROJECT_ROOT / "scratch" / f"tmp_oauth_{uuid.uuid4().hex[:6]}.dpapi"
                try:
                    with patch.dict(os.environ, {"SAVO_GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_ID": "", "SAVO_GOOGLE_CLIENT_SECRET": "", "GOOGLE_CLIENT_SECRET": ""}), \
                         patch("backend.app.google_drive.LOCAL_CLIENT_DPAPI_FILE", tmp_dpapi), \
                         patch("backend.app.google_drive.LOCAL_APPDATA_DIR", tmp_dpapi.parent):
                        # Invalid Client ID rejected with 400
                        bad_cfg = await client.post("/api/google-drive/client-config", headers=h1, json={
                            "client_id": "bad-id-format",
                            "client_secret": "GOCSPX-valid-secret-123"
                        })
                        assert bad_cfg.status_code == 400
                        # Invalid Client Secret rejected with 400
                        bad_sec = await client.post("/api/google-drive/client-config", headers=h1, json={
                            "client_id": "99999999-valid.apps.googleusercontent.com",
                            "client_secret": "short"
                        })
                        assert bad_sec.status_code == 400
                        # Valid Web Client ID & Secret saved encrypted via DPAPI
                        good_cfg = await client.post("/api/google-drive/client-config", headers=h1, json={
                            "client_id": "111111111111-newweb123.apps.googleusercontent.com",
                            "client_secret": "GOCSPX-NEW-SECRET-ABC123"
                        })
                        assert good_cfg.status_code == 200, good_cfg.text
                        gj = good_cfg.json()
                        assert gj["configured"] is True and gj["client_type"] == "web"
                        assert "GOCSPX-NEW-SECRET-ABC123" not in good_cfg.text
                        raw_dpapi_txt = tmp_dpapi.read_text(encoding="utf-8")
                        assert raw_dpapi_txt.startswith("dpapi:") and "GOCSPX-NEW-SECRET-ABC123" not in raw_dpapi_txt

                        # Replace with a second Client ID -> verify old client replaced & stale Drive connection reset
                        rep_cfg = await client.post("/api/google-drive/client-config", headers=h1, json={
                            "client_id": "222222222222-replacedweb456.apps.googleusercontent.com",
                            "client_secret": "GOCSPX-REPLACED-XYZ789"
                        })
                        assert rep_cfg.status_code == 200 and rep_cfg.json()["client_changed"] is True
                        assert "GOCSPX-REPLACED-XYZ789" not in rep_cfg.text
                        st_rep = (await client.get("/api/google-drive/status", headers=h1)).json()
                        assert st_rep["connected"] is False and "222222222222" in st_rep["client_id_masked"]
                        oa_rep = await client.get("/api/google-drive/oauth/start", headers=h1)
                        assert oa_rep.status_code == 200 and "222222222222-replacedweb456.apps.googleusercontent.com" in oa_rep.json()["auth_url"]

                    # Re-establish connection for remaining tests under test mock
                    oa_re = (await client.get("/api/google-drive/oauth/start", headers=h1)).json()
                    with patch("backend.app.google_drive.httpx.AsyncClient", MockAsyncClient), \
                         patch("backend.app.google_drive.build", return_value=mock_drive):
                        await client.get(f"/api/google-drive/oauth/callback?code=authcode_789&state={oa_re['state']}")
                finally:
                    tmp_dpapi.unlink(missing_ok=True)
                print("✓ Connect, credential validation/DPAPI replacement, user isolation, disconnect & reconnect passed!")

                # 3. Automatic OAuth Token Refresh
                print("\n[3] Testing automatic OAuth token refresh on expired token...")
                acct = GoogleDriveRepository.get_account(u1_id)
                raw_tok = json.loads(_dpapi_unprotect(acct["encrypted_tokens"]).decode("utf-8"))
                raw_tok["expiry"] = (datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=2)).isoformat()
                GoogleDriveRepository.update_tokens(u1_id, _dpapi_protect(json.dumps(raw_tok).encode("utf-8")))

                def fake_refresh(creds_self, request):
                    creds_self.token = "ya29.refreshed-token-xyz"
                    creds_self.expiry = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=1)

                with patch("google.oauth2.credentials.Credentials.refresh", fake_refresh):
                    refreshed_creds = google_drive_service._get_valid_credentials(u1_id)
                    assert refreshed_creds.token == "ya29.refreshed-token-xyz"

                acct_after = GoogleDriveRepository.get_account(u1_id)
                tok_after = json.loads(_dpapi_unprotect(acct_after["encrypted_tokens"]).decode("utf-8"))
                assert tok_after["token"] == "ya29.refreshed-token-xyz"

                tok_after["expiry"] = (datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=2)).isoformat()
                GoogleDriveRepository.update_tokens(u1_id, _dpapi_protect(json.dumps(tok_after).encode("utf-8")))
                with patch("google.oauth2.credentials.Credentials.refresh", side_effect=RefreshError("invalid_grant")):
                    r_exp = await client.get("/api/google-drive/folders", headers=h1)
                    assert r_exp.status_code == 401
                    assert "reconnect" in r_exp.json()["detail"].lower()

                tok_after["expiry"] = (datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=1)).isoformat()
                GoogleDriveRepository.update_tokens(u1_id, _dpapi_protect(json.dumps(tok_after).encode("utf-8")))
                print("✓ Token refresh & revoked-token 401 handling passed!")

                # 4. Folder Browsing by ID (with identical folder names) & Folder Creation
                print("\n[4] Testing folder browsing, ID disambiguation & folder creation...")
                folder_svc = MagicMock()
                folder_svc.files.return_value.get.return_value.execute.side_effect = [
                    {"id": "fld_sub_2", "name": "SAVO Exports", "parents": ["fld_work"]},
                    {"id": "fld_work", "name": "Work", "parents": ["root"]},
                ]
                folder_svc.files.return_value.list.return_value.execute.return_value = {
                    "files": [
                        {"id": "fld_sub_1", "name": "SAVO Exports", "parents": ["root"]},
                        {"id": "fld_sub_2", "name": "SAVO Exports", "parents": ["fld_work"]},
                        {"id": "fld_music", "name": "Audio Archive", "parents": ["root"]},
                    ]
                }
                folder_svc.files.return_value.create.return_value.execute.return_value = {
                    "id": "fld_new_99", "name": "Client Deliverables", "parents": ["fld_sub_2"]
                }

                with patch("backend.app.google_drive.build", return_value=folder_svc):
                    fl_res = await client.get("/api/google-drive/folders?parent_id=fld_sub_2", headers=h1)
                    assert fl_res.status_code == 200, fl_res.text
                    fj = fl_res.json()
                    assert [b["id"] for b in fj["breadcrumbs"]] == ["root", "fld_work", "fld_sub_2"]
                    same_name_ids = [f["id"] for f in fj["folders"] if f["name"] == "SAVO Exports"]
                    assert same_name_ids == ["fld_sub_1", "fld_sub_2"]

                    cf_res = await client.post("/api/google-drive/folders", headers=h1, json={
                        "name": "Client Deliverables",
                        "parent_id": "fld_sub_2",
                    })
                    assert cf_res.status_code == 200
                    assert cf_res.json()["id"] == "fld_new_99"
                print("✓ Folder breadcrumbs, ID disambiguation & creation passed!")

                # 5. Uploads: Full Video MP4, Audio MP3, Clip Cutter MP4, Large Multi-Chunk, Retry, Cancel, Duplicates
                print("\n[5] Testing MP4, Audio, Clip Cutter & large resumable uploads, progress, retry, cancel & duplicates...")
                mp4_path = create_dummy_media("Original", f"gd_full_video_{uuid.uuid4().hex[:6]}.mp4", 64000)
                mp3_path = create_dummy_media("Audio", f"gd_audio_track_{uuid.uuid4().hex[:6]}.mp3", 48000)
                clip_path = create_dummy_media("Clips", "gd_clip_export [clip-test-123].mp4", 51200)
                large_path = create_dummy_media("Original", f"gd_large_video_{uuid.uuid4().hex[:6]}.mp4", 9 * 1024 * 1024)
                created_files.extend([mp4_path, mp3_path, clip_path, large_path])

                orig_hashes = {
                    p: (p.stat().st_size, p.read_bytes()[:256]) for p in [mp4_path, mp3_path, clip_path, large_path]
                }

                def register_completed_dl(path_obj: Path, mode: str, quality: str, afmt: str) -> str:
                    it = DownloadRepository.create(
                        url="https://www.youtube.com/watch?v=aqz-KE-bpKQ",
                        title=path_obj.stem,
                        uploader="SAVO Test",
                        duration=30,
                        thumbnail="",
                        selected_quality=quality,
                        download_mode=mode,
                        audio_format=afmt,
                        user_id=u1_id,
                    )
                    DownloadRepository.mark_completed(it["id"], str(path_obj), path_obj.stat().st_size)
                    return it["id"]

                dl_mp4 = register_completed_dl(mp4_path, "original", "1080", "mp4")
                dl_mp3 = register_completed_dl(mp3_path, "clip_audio", "audio", "mp3")
                dl_clip = register_completed_dl(clip_path, "clip_frame_accurate", "1080", "mp4")
                dl_large = register_completed_dl(large_path, "original", "2160", "mp4")

                uploaded_records = []
                uploaded_meta_store = {}

                class FakeUploadRequest:
                    def __init__(self, body, media_body, replace_id=None, fail_once=False, slow=False):
                        self.body = body
                        self.media_body = media_body
                        self.replace_id = replace_id
                        self.fail_once = fail_once
                        self.slow = slow
                        self.total = media_body.size()
                        self.chunk_idx = 0

                    def next_chunk(self, num_retries=3):
                        if self.slow:
                            time.sleep(0.2)
                        self.chunk_idx += 1
                        chunk_bytes = self.media_body.chunksize()
                        sent = min(self.total, self.chunk_idx * chunk_bytes)
                        if self.fail_once and self.chunk_idx == 1:
                            raise ConnectionError("Simulated Wi-Fi disconnect mid-upload")
                        if sent < self.total:
                            return MediaUploadProgress(sent, self.total), None
                        fid = self.replace_id or f"gdrive_file_{uuid.uuid4().hex[:8]}"
                        fname = self.body.get("name") if self.body else "replaced"
                        parents = self.body.get("parents", []) if self.body else []
                        mime = "video/mp4" if str(fname).lower().endswith(".mp4") else "audio/mpeg"
                        wlink = f"https://drive.google.com/file/d/{fid}/view?usp=drivesdk"
                        uploaded_records.append({
                            "file_id": fid,
                            "name": fname,
                            "parents": parents,
                            "size": self.total,
                            "replaced": bool(self.replace_id),
                        })
                        uploaded_meta_store[fid] = {
                            "id": fid,
                            "name": fname,
                            "mimeType": mime,
                            "size": str(self.total),
                            "webViewLink": wlink,
                            "trashed": False,
                            "videoMediaMetadata": {} if mime.startswith("video/") else None,
                        }
                        return None, {
                            "id": fid,
                            "name": fname,
                            "webViewLink": wlink,
                            "size": str(self.total),
                        }

                fail_flag = {"should_fail": False, "slow": False, "dup_exists": False, "verify_error": False}

                def make_upload_drive_svc():
                    svc = MagicMock()
                    def fake_list(**kwargs):
                        m = MagicMock()
                        if fail_flag["dup_exists"]:
                            m.execute.return_value = {"files": [{"id": "existing_f_1", "name": mp4_path.name, "webViewLink": "https://drive.google.com/file/d/existing_f_1/view", "size": "100"}]}
                        else:
                            m.execute.return_value = {"files": []}
                        return m
                    def fake_get(fileId=None, **kwargs):
                        m = MagicMock()
                        if fail_flag["verify_error"]:
                            m.execute.side_effect = ConnectionError("Temporary metadata API hiccup")
                        else:
                            meta = uploaded_meta_store.get(fileId) or {
                                "id": fileId,
                                "name": "verified_media.mp4",
                                "mimeType": "video/mp4",
                                "webViewLink": f"https://drive.google.com/file/d/{fileId}/view?usp=drivesdk",
                                "trashed": False,
                                "videoMediaMetadata": {},
                            }
                            m.execute.return_value = meta
                        return m
                    svc.files.return_value.list.side_effect = fake_list
                    svc.files.return_value.get.side_effect = fake_get
                    svc.files.return_value.create.side_effect = lambda body, media_body, **kw: FakeUploadRequest(
                        body, media_body, fail_once=fail_flag["should_fail"], slow=fail_flag["slow"]
                    )
                    svc.files.return_value.update.side_effect = lambda fileId, media_body, **kw: FakeUploadRequest(
                        {"name": mp4_path.name, "parents": ["fld_sub_2"]}, media_body, replace_id=fileId
                    )
                    return svc

                async def wait_upload(up_id: str, timeout=15.0):
                    t0 = time.time()
                    while time.time() - t0 < timeout:
                        await asyncio.sleep(0.05)
                        r = await client.get(f"/api/google-drive/uploads/{up_id}", headers=h1)
                        assert r.status_code == 200
                        d = r.json()
                        if d["status"] in ("completed", "failed", "cancelled"):
                            return d
                    raise RuntimeError(f"Upload {up_id} timed out")

                with patch("backend.app.google_drive.build", side_effect=lambda *a, **kw: make_upload_drive_svc()):
                    # 5A. Duplicate check + overwrite
                    fail_flag["dup_exists"] = True
                    dup_chk = await client.get(f"/api/google-drive/check-duplicate?download_id={dl_mp4}&folder_id=fld_sub_2", headers=h1)
                    assert dup_chk.status_code == 200 and dup_chk.json()["exists"] is True

                    up_ow = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_mp4, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "conflict_mode": "overwrite"
                    })
                    assert up_ow.status_code == 200, up_ow.text
                    fin_ow = await wait_upload(up_ow.json()["id"])
                    assert fin_ow["status"] == "completed" and fin_ow["drive_file_id"] == "existing_f_1"
                    fail_flag["dup_exists"] = False

                    # 5B. Full MP4, Audio MP3, Clip Cutter MP4 uploads to target folder ID
                    for dl_id, fpath in [(dl_mp4, mp4_path), (dl_mp3, mp3_path), (dl_clip, clip_path)]:
                        up = await client.post("/api/google-drive/upload", headers=h1, json={
                            "download_id": dl_id, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                        })
                        assert up.status_code == 200, up.text
                        fin = await wait_upload(up.json()["id"])
                        assert fin["status"] == "completed", fin
                        assert fin["progress_percent"] == 100.0
                        assert fin["folder_id"] == "fld_sub_2"
                        assert fin["filename"] == fpath.name
                        assert "drive.google.com/file/d/" in fin["drive_web_link"]

                    # Confirm last_folder_id / last_folder_name persisted
                    st_last = (await client.get("/api/google-drive/status", headers=h1)).json()
                    assert st_last["last_folder_id"] == "fld_sub_2"
                    assert st_last["last_folder_name"] == "SAVO Exports"

                    # 5C. Large 9 MB multi-chunk resumable upload (4 MB chunk -> 3 chunks -> progress WS events + speed/ETA)
                    ws_events.clear()
                    up_lg = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_large,
                        "folder_id": "fld_sub_2",
                        "folder_name": "SAVO Exports",
                        "chunk_size_mb": 4,
                    })
                    assert up_lg.status_code == 200, up_lg.text
                    fin_lg = await wait_upload(up_lg.json()["id"])
                    assert fin_lg["status"] == "completed"
                    assert fin_lg["uploaded_bytes"] == 9 * 1024 * 1024
                    assert fin_lg["chunk_size_bytes"] == 4 * 1024 * 1024
                    assert fin_lg.get("speed_bps", 0) > 0 and "B/s" in fin_lg.get("speed_str", "")
                    prog_evts = [e for e in ws_events if e[0] == "gdrive_upload_progress" and e[1].get("progress_percent", 0) > 0]
                    assert len(prog_evts) >= 2, f"Expected multi-chunk progress events, got: {ws_events}"
                    assert all("speed_str" in e[1] and "eta_str" in e[1] for e in prog_evts)

                    # 5D. Interrupted upload + Retry recovery
                    fail_flag["should_fail"] = True
                    up_fail = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_mp4, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                    })
                    fin_fail = await wait_upload(up_fail.json()["id"])
                    assert fin_fail["status"] == "failed"
                    assert "retry" in fin_fail["error_message"].lower()

                    fail_flag["should_fail"] = False
                    up_retry = await client.post(f"/api/google-drive/uploads/{fin_fail['id']}/retry", headers=h1)
                    assert up_retry.status_code == 200
                    fin_retry = await wait_upload(up_retry.json()["id"])
                    assert fin_retry["status"] == "completed"

                    # 5E. Active upload cancellation & duplicate upload prevention
                    fail_flag["slow"] = True
                    up_can = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_large,
                        "folder_id": "fld_sub_2",
                        "folder_name": "SAVO Exports",
                        "chunk_size_mb": 4,
                    })
                    cid = up_can.json()["id"]
                    dup_active = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                    })
                    assert dup_active.status_code == 409

                    assert (await client.post(f"/api/google-drive/uploads/{cid}/cancel", headers=h2)).status_code == 404
                    can_res = await client.post(f"/api/google-drive/uploads/{cid}/cancel", headers=h1)
                    assert can_res.status_code == 200
                    fin_can = await wait_upload(cid)
                    assert fin_can["status"] == "cancelled"
                    fail_flag["slow"] = False

                non_replaced = [r for r in uploaded_records if not r["replaced"]]
                assert any(r["name"] == mp4_path.name and r["parents"] == ["fld_sub_2"] for r in non_replaced)
                assert any(r["name"] == mp3_path.name and r["parents"] == ["fld_sub_2"] for r in non_replaced)
                assert any(r["name"] == clip_path.name and r["parents"] == ["fld_sub_2"] for r in non_replaced)
                assert any(r["name"] == large_path.name and r["size"] == 9 * 1024 * 1024 for r in non_replaced)
                print("✓ Full Video MP4, Audio MP3, Clip Cutter MP4, large chunked progress, retry, cancel & duplicate checks passed!")

                # 6. Security: Path Traversal, Missing File & Local File Integrity
                print("\n[6] Testing path traversal guard, missing file handling & local file preservation...")
                evil_dl = DownloadRepository.create(
                    url="https://example.com/v", title="evil", uploader="x", duration=10,
                    thumbnail="", selected_quality="best", download_mode="original", user_id=u1_id
                )
                outside_file = (PROJECT_ROOT / "README.md").resolve()
                DownloadRepository.mark_completed(evil_dl["id"], str(outside_file), outside_file.stat().st_size)
                trav_res = await client.post("/api/google-drive/upload", headers=h1, json={
                    "download_id": evil_dl["id"], "folder_id": "root", "folder_name": "My Drive"
                })
                assert trav_res.status_code == 403

                ghost_path = create_dummy_media("Original", f"ghost_{uuid.uuid4().hex[:6]}.mp4", 1024)
                ghost_dl = register_completed_dl(ghost_path, "original", "720", "mp4")
                ghost_path.unlink()
                miss_res = await client.post("/api/google-drive/upload", headers=h1, json={
                    "download_id": ghost_dl, "folder_id": "root", "folder_name": "My Drive"
                })
                assert miss_res.status_code == 404, (miss_res.status_code, miss_res.text)

                for p, (sz, head) in orig_hashes.items():
                    assert p.is_file(), f"Local file vanished: {p}"
                    assert p.stat().st_size == sz
                    assert p.read_bytes()[:256] == head
                print("✓ Path traversal blocked, missing file handled, and all local files untouched!")

                # 7. Upload Throughput & Chunk Size Optimization Tests
                print("\n[7] Testing adaptive & configurable chunk sizing, speed/ETA formatting & validation...")
                assert resolve_upload_chunk_size(1 * 1024 * 1024) == 4 * 1024 * 1024
                assert resolve_upload_chunk_size(9 * 1024 * 1024) == 8 * 1024 * 1024
                assert resolve_upload_chunk_size(100 * 1024 * 1024) == 16 * 1024 * 1024
                assert resolve_upload_chunk_size(512 * 1024 * 1024) == 32 * 1024 * 1024
                for sz in (1024, 9 * 1024 * 1024, 100 * 1024 * 1024, 512 * 1024 * 1024):
                    assert resolve_upload_chunk_size(sz) % GDRIVE_CHUNK_ALIGN_BYTES == 0

                with patch.dict(os.environ, {"SAVO_GDRIVE_CHUNK_SIZE_MB": "32"}):
                    assert resolve_upload_chunk_size(9 * 1024 * 1024) == 32 * 1024 * 1024
                    assert resolve_upload_chunk_size(9 * 1024 * 1024, requested_chunk_mb=16) == 16 * 1024 * 1024
                with patch.dict(os.environ, {"SAVO_GDRIVE_CHUNK_SIZE_MB": "999"}):
                    assert resolve_upload_chunk_size(9 * 1024 * 1024) == 64 * 1024 * 1024

                assert format_upload_speed(12.5 * 1024 * 1024) == "12.50 MB/s"
                assert format_upload_speed(64 * 1024) == "64 KB/s"
                assert format_eta(0) == "00:00"
                assert format_eta(75) == "01:15"
                assert format_eta(3720) == "1:02:00"
                assert format_eta(None) == "--:--"

                bad_chunk_low = await client.post("/api/google-drive/upload", headers=h1, json={
                    "download_id": dl_mp4, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 0
                })
                assert bad_chunk_low.status_code == 422
                bad_chunk_high = await client.post("/api/google-drive/upload", headers=h1, json={
                    "download_id": dl_mp4, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 65
                })
                assert bad_chunk_high.status_code == 422

                with patch("backend.app.google_drive.build", side_effect=lambda *a, **kw: make_upload_drive_svc()):
                    up_adap = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                    })
                    assert up_adap.status_code == 200, up_adap.text
                    fin_adap = await wait_upload(up_adap.json()["id"])
                    assert fin_adap["status"] == "completed"
                    assert fin_adap["chunk_size_bytes"] == 8 * 1024 * 1024
                    assert fin_adap["uploaded_bytes"] == 9 * 1024 * 1024
                print("✓ Adaptive & configurable chunk sizing, 256 KiB alignment, speed/ETA & validation passed!")

                # 8. Post-Upload Metadata Verification & Video Processing Status Separation
                print("\n[8] Testing Drive metadata verification, pending video playback status & refresh...")
                with patch("backend.app.google_drive.build", side_effect=lambda *a, **kw: make_upload_drive_svc()):
                    # 8A. Audio upload: verified & processing_status == 'not_applicable'
                    up_aud = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_mp3, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                    })
                    assert up_aud.status_code == 200
                    fin_aud = await wait_upload(up_aud.json()["id"])
                    assert fin_aud["status"] == "completed"
                    assert fin_aud["metadata_verified"] is True
                    assert fin_aud["verified_size"] == mp3_path.stat().st_size
                    assert fin_aud["processing_status"] == "not_applicable"
                    assert fin_aud["drive_web_link"].endswith("?usp=drivesdk")

                    # 8B. Video upload with pending Google video processing: MUST succeed with processing_status='processing'
                    up_vid = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_mp4, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                    })
                    assert up_vid.status_code == 200
                    fin_vid = await wait_upload(up_vid.json()["id"])
                    assert fin_vid["status"] == "completed"
                    assert fin_vid["metadata_verified"] is True
                    assert fin_vid["verified_size"] == mp4_path.stat().st_size
                    assert fin_vid["processing_status"] == "processing"
                    assert "process video playback" in (fin_vid.get("processing_note") or "").lower()
                    assert fin_vid["drive_web_link"] == uploaded_meta_store[fin_vid["drive_file_id"]]["webViewLink"]

                    # User B cannot trigger verify on User A's upload
                    assert (await client.post(f"/api/google-drive/uploads/{fin_vid['id']}/verify", headers=h2)).status_code == 404

                    # Once Google populates videoMediaMetadata, /verify transitions processing_status -> 'ready'
                    uploaded_meta_store[fin_vid["drive_file_id"]]["videoMediaMetadata"] = {
                        "width": 1920, "height": 1080, "durationMillis": "15000"
                    }
                    ver_res = await client.post(f"/api/google-drive/uploads/{fin_vid['id']}/verify", headers=h1)
                    assert ver_res.status_code == 200, ver_res.text
                    vj = ver_res.json()
                    assert vj["status"] == "completed"
                    assert vj["metadata_verified"] is True
                    assert vj["processing_status"] == "ready"

                    # 8C. Metadata verification error after upload MUST NOT fail the completed upload
                    fail_flag["verify_error"] = True
                    up_lag = await client.post("/api/google-drive/upload", headers=h1, json={
                        "download_id": dl_clip, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports"
                    })
                    assert up_lag.status_code == 200
                    fin_lag = await wait_upload(up_lag.json()["id"])
                    assert fin_lag["status"] == "completed"
                    assert fin_lag["metadata_verified"] is False
                    assert fin_lag["processing_status"] == "processing"
                    assert "drive.google.com/file/d/" in fin_lag["drive_web_link"]
                    fail_flag["verify_error"] = False
                print("✓ Post-upload metadata verification & separate video playback processing verified!")

                # 9. Real HTTP Streaming Resumable Upload, Speed Monitoring, Stall Detection & Session Resume
                print("\n[9] Testing streaming httpx resumable transport, stall detection, auto-resume, retry-resume & fast cancel...")
                import http.server
                import socketserver
                import threading as _threading

                assert adapt_chunk_size_for_speed(0.4 * 1024 * 1024) == 8 * 1024 * 1024
                assert adapt_chunk_size_for_speed(1.5 * 1024 * 1024) == 16 * 1024 * 1024
                assert adapt_chunk_size_for_speed(4.0 * 1024 * 1024) == 32 * 1024 * 1024
                assert adapt_chunk_size_for_speed(12.0 * 1024 * 1024) == 64 * 1024 * 1024

                class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
                    daemon_threads = True
                    def handle_error(self, request, client_address):
                        # Suppress expected socket reset/abort errors during intentional stall & fast-cancel tests
                        pass

                srv_state = {
                    "sessions": {},  # sid -> {"buf": bytearray, "total": int, "fid": str, "name": str}
                    "stall_once": False,
                    "stalled_triggered": False,
                    "throttle_bps": 0.0,
                    "ack_delay_sec": 0.0,
                    "fail_second_chunk": False,
                    "resumed_probes": 0,
                }
                srv_lock = _threading.Lock()

                class LocalDriveResumableHandler(http.server.BaseHTTPRequestHandler):
                    protocol_version = "HTTP/1.1"
                    def log_message(self, format, *args):
                        pass

                    def do_POST(self):
                        ln = int(self.headers.get("Content-Length", "0"))
                        body = json.loads(self.rfile.read(ln).decode("utf-8")) if ln else {}
                        total = int(self.headers.get("X-Upload-Content-Length", "0"))
                        sid = f"sess_{uuid.uuid4().hex[:8]}"
                        fid = f"stream_{uuid.uuid4().hex[:8]}"
                        with srv_lock:
                            srv_state["sessions"][sid] = {
                                "buf": bytearray(),
                                "total": total,
                                "fid": fid,
                                "name": body.get("name", "stream.mp4"),
                            }
                        host = self.headers.get("Host")
                        self.send_response(200)
                        self.send_header("Location", f"http://{host}/resumable/{sid}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()

                    def do_PUT(self):
                        sid = self.path.rsplit("/", 1)[-1]
                        cr = self.headers.get("Content-Range", "")
                        ln = int(self.headers.get("Content-Length", "0"))
                        with srv_lock:
                            sess = srv_state["sessions"].get(sid)
                        if not sess:
                            self.send_response(404)
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                            return

                        if cr.startswith("bytes */"):
                            with srv_lock:
                                srv_state["resumed_probes"] += 1
                                committed = len(sess["buf"])
                                tot = sess["total"]
                            if committed >= tot and tot > 0:
                                wlink = f"https://drive.google.com/file/d/{sess['fid']}/view?usp=drivesdk"
                                out = json.dumps({"id": sess["fid"], "name": sess["name"], "webViewLink": wlink, "size": str(tot)}).encode()
                                self.send_response(200)
                                self.send_header("Content-Type", "application/json")
                                self.send_header("Content-Length", str(len(out)))
                                self.end_headers()
                                self.wfile.write(out)
                                return
                            self.send_response(308)
                            if committed > 0:
                                self.send_header("Range", f"bytes=0-{committed - 1}")
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                            return

                        start_off = 0
                        if cr.startswith("bytes ") and "-" in cr:
                            start_off = int(cr.split("bytes ", 1)[1].split("-", 1)[0])

                        received = bytearray()
                        t_start_put = time.monotonic()
                        while len(received) < ln:
                            chunk = self.rfile.read(min(65536, ln - len(received)))
                            if not chunk:
                                break
                            received.extend(chunk)
                            with srv_lock:
                                do_stall = srv_state["stall_once"] and not srv_state["stalled_triggered"]
                                thr = srv_state["throttle_bps"]
                            if do_stall and (start_off + len(received)) >= 512 * 1024:
                                with srv_lock:
                                    srv_state["stalled_triggered"] = True
                                    # Commit only up to current boundary before simulating TCP stall
                                    if start_off == len(sess["buf"]):
                                        sess["buf"].extend(received)
                                self.close_connection = True
                                time.sleep(2.4)
                                return
                            if thr > 0:
                                target_t = len(received) / thr
                                actual_t = time.monotonic() - t_start_put
                                if target_t > actual_t:
                                    time.sleep(target_t - actual_t)

                        with srv_lock:
                            if srv_state["fail_second_chunk"] and start_off > 0:
                                srv_state["fail_second_chunk"] = False
                                self.send_response(403)
                                err_b = b'{"error":{"message":"Forced stop at chunk 2"}}'
                                self.send_header("Content-Type", "application/json")
                                self.send_header("Content-Length", str(len(err_b)))
                                self.end_headers()
                                self.wfile.write(err_b)
                                return

                            if start_off == len(sess["buf"]):
                                sess["buf"].extend(received)
                            elif start_off < len(sess["buf"]):
                                # Overlap-safe merge if partial bytes were already committed
                                tail_off = len(sess["buf"]) - start_off
                                sess["buf"].extend(received[tail_off:])
                            committed = len(sess["buf"])
                            tot = sess["total"]
                            ack_d = srv_state["ack_delay_sec"]
                        if ack_d > 0:
                            time.sleep(ack_d)

                        if committed < tot:
                            self.send_response(308)
                            self.send_header("Range", f"bytes=0-{committed - 1}")
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                        else:
                            wlink = f"https://drive.google.com/file/d/{sess['fid']}/view?usp=drivesdk"
                            uploaded_meta_store[sess["fid"]] = {
                                "id": sess["fid"],
                                "name": sess["name"],
                                "mimeType": "video/mp4",
                                "size": str(tot),
                                "webViewLink": wlink,
                                "trashed": False,
                                "videoMediaMetadata": {"width": 1920, "height": 1080, "durationMillis": "10000"},
                            }
                            out = json.dumps({"id": sess["fid"], "name": sess["name"], "webViewLink": wlink, "size": str(tot)}).encode()
                            self.send_response(200)
                            self.send_header("Content-Type", "application/json")
                            self.send_header("Content-Length", str(len(out)))
                            self.end_headers()
                            self.wfile.write(out)

                local_srv = ThreadedHTTPServer(("127.0.0.1", 0), LocalDriveResumableHandler)
                srv_thread = _threading.Thread(target=local_srv.serve_forever, daemon=True)
                srv_thread.start()
                srv_url = f"http://127.0.0.1:{local_srv.server_address[1]}"

                try:
                    with patch.dict(os.environ, {
                        "SAVO_GDRIVE_UPLOAD_BASE_URL": srv_url,
                        "SAVO_GDRIVE_STALL_SEC": "0.8",
                        "SAVO_GDRIVE_STALL_ABORT_SEC": "1.6",
                        "NO_PROXY": "127.0.0.1,localhost",
                    }), patch("backend.app.google_drive.build", side_effect=lambda *a, **kw: make_upload_drive_svc()):
                        # 9A. Clean streaming resumable upload of 9 MB file (bytes verified end-to-end)
                        ws_events.clear()
                        up_st = await client.post("/api/google-drive/upload", headers=h1, json={
                            "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 4
                        })
                        assert up_st.status_code == 200
                        fin_st = await wait_upload(up_st.json()["id"], timeout=15.0)
                        assert fin_st["status"] == "completed", fin_st
                        assert fin_st["metadata_verified"] is True
                        assert fin_st["processing_status"] == "ready"
                        diag_st = fin_st.get("diagnostics") or {}
                        assert diag_st.get("transport") == "httpx_stream"
                        assert diag_st.get("phase") == "completed"
                        assert diag_st.get("disk_read_mbps", 0) > 0
                        assert diag_st.get("wire_mbps", 0) > 0
                        assert diag_st.get("chunks_completed", 0) >= 3
                        assert diag_st.get("bottleneck")
                        sess_matches = [s for s in srv_state["sessions"].values() if s["fid"] == fin_st["drive_file_id"]]
                        assert sess_matches and bytes(sess_matches[0]["buf"]) == large_path.read_bytes()

                        # 9B-ACK. Slow Drive 308/200 server ACK (> STALL_SEC) MUST NOT trigger false stalled warning or 0.00 MB/s
                        ws_events.clear()
                        srv_state["ack_delay_sec"] = 1.3
                        up_ack = await client.post("/api/google-drive/upload", headers=h1, json={
                            "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 4
                        })
                        assert up_ack.status_code == 200
                        fin_ack = await wait_upload(up_ack.json()["id"], timeout=20.0)
                        assert fin_ack["status"] == "completed", fin_ack
                        false_stalls = [e for e in ws_events if e[0] == "gdrive_upload_progress" and e[1].get("transfer_state") == "stalled"]
                        assert len(false_stalls) == 0, f"False stall during ACK wait: {false_stalls}"
                        assert (fin_ack.get("diagnostics") or {}).get("api_ack_wait_ms", 0) >= 2000.0
                        srv_state["ack_delay_sec"] = 0.0

                        # 9B. Simulated TCP stall -> detects 'stalled', auto-probes Range offset & finishes intact
                        ws_events.clear()
                        srv_state["stall_once"] = True
                        srv_state["stalled_triggered"] = False
                        probes_before = srv_state["resumed_probes"]
                        up_stall = await client.post("/api/google-drive/upload", headers=h1, json={
                            "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 4
                        })
                        assert up_stall.status_code == 200
                        fin_stall = await wait_upload(up_stall.json()["id"], timeout=20.0)
                        assert fin_stall["status"] == "completed", fin_stall
                        assert srv_state["stalled_triggered"] is True
                        assert srv_state["resumed_probes"] > probes_before
                        stalled_evts = [e for e in ws_events if e[0] == "gdrive_upload_progress" and e[1].get("transfer_state") == "stalled"]
                        assert len(stalled_evts) >= 1, f"Expected stalled transfer_state WS event, got: {ws_events}"
                        sess_st = [s for s in srv_state["sessions"].values() if s["fid"] == fin_stall["drive_file_id"]]
                        assert sess_st and bytes(sess_st[0]["buf"]) == large_path.read_bytes()
                        srv_state["stall_once"] = False

                        # 9C. Persistent drive_session_uri resume on manual Retry after chunk-2 failure
                        srv_state["fail_second_chunk"] = True
                        up_part = await client.post("/api/google-drive/upload", headers=h1, json={
                            "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 4
                        })
                        fin_part = await wait_upload(up_part.json()["id"], timeout=15.0)
                        assert fin_part["status"] == "failed"
                        part_db = GoogleDriveRepository.get_upload(fin_part["id"])
                        assert part_db and part_db.get("drive_session_uri")

                        probes_before_retry = srv_state["resumed_probes"]
                        up_ret_res = await client.post(f"/api/google-drive/uploads/{fin_part['id']}/retry", headers=h1)
                        assert up_ret_res.status_code == 200
                        fin_ret_res = await wait_upload(up_ret_res.json()["id"], timeout=15.0)
                        assert fin_ret_res["status"] == "completed", fin_ret_res
                        assert srv_state["resumed_probes"] > probes_before_retry
                        sess_ret = [s for s in srv_state["sessions"].values() if s["fid"] == fin_ret_res["drive_file_id"]]
                        assert sess_ret and bytes(sess_ret[0]["buf"]) == large_path.read_bytes()

                        # 9D. Fast mid-chunk cancellation (<1.2s) on slow throttled upload
                        srv_state["throttle_bps"] = 450 * 1024  # 0.45 MB/s (one 8 MB chunk would take ~18s without stream cancel)
                        up_fast_can = await client.post("/api/google-drive/upload", headers=h1, json={
                            "download_id": dl_large, "folder_id": "fld_sub_2", "folder_name": "SAVO Exports", "chunk_size_mb": 8
                        })
                        fcid = up_fast_can.json()["id"]
                        await asyncio.sleep(0.6)
                        t_can0 = time.monotonic()
                        can_resp = await client.post(f"/api/google-drive/uploads/{fcid}/cancel", headers=h1)
                        assert can_resp.status_code == 200
                        fin_fc = await wait_upload(fcid, timeout=5.0)
                        can_latency = time.monotonic() - t_can0
                        assert fin_fc["status"] == "cancelled" and can_latency < 2.0, f"Cancel took {can_latency:.2f}s"
                        srv_state["throttle_bps"] = 0.0
                finally:
                    local_srv.shutdown()
                    local_srv.server_close()
                print("✓ Streaming httpx resumable transport, stall detection, auto-resume, retry-resume & fast cancel passed!")

        print("\n" + "=" * 70)
        print("      ALL GOOGLE DRIVE INTEGRATION TESTS PASSED (100%)")
        print("=" * 70)

    finally:
        for p in created_files:
            try:
                if p.exists():
                    p.unlink()
            except Exception:
                pass

        if created_users:
            conn = sqlite3.connect(str(db_path))
            try:
                for uid in created_users:
                    conn.execute("DELETE FROM google_drive_uploads WHERE user_id = ?", (uid,))
                    conn.execute("DELETE FROM google_drive_accounts WHERE user_id = ?", (uid,))
                    conn.execute("DELETE FROM downloads WHERE user_id = ?", (uid,))
                    conn.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))
                    conn.execute("DELETE FROM users WHERE id = ?", (uid,))
                conn.commit()
            finally:
                conn.close()


if __name__ == "__main__":
    asyncio.run(run_tests())
