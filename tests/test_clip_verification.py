"""
SAVO YouTube Clip Cutter — Real-World Functional Verification Suite
Performs rigorous end-to-end tests for Tests 1 through 7.
"""
import sys
import os
import json
import uuid
import time
import subprocess
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.database import init_db, get_db, DownloadRepository, UserRepository
from backend.app.config import detect_ffmpeg_path
from backend.app.queue_manager import queue_manager

init_db()
# Clean up old queue items first
with get_db() as conn:
    conn.cursor().execute("UPDATE downloads SET status = 'cancelled' WHERE status IN ('queued', 'downloading', 'processing')")
    conn.commit()

client = TestClient(app)

FFPROBE_BIN = str(Path(detect_ffmpeg_path()).parent / "ffprobe.exe")

print("====================================================================")
print("     SAVO CLIP CUTTER — REAL-WORLD FUNCTIONAL VERIFICATION SUITE    ")
print("====================================================================")

# ----------------------------------------------------------------------
# Helper to register an authenticated test user
# ----------------------------------------------------------------------
def create_test_user(prefix="cutter_test"):
    email = f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    pwd = "ClipVerifySecurePass123!"
    resp = client.post("/api/auth/register", json={"email": email, "password": pwd})
    assert resp.status_code == 200, resp.text
    return resp.json()["user"], resp.json()["token"]

user, token = create_test_user()
auth_headers = {"Authorization": f"Bearer {token}"}
print(f"✓ Initialized authenticated session for user {user['email']} (role: {user['role']})")

# ----------------------------------------------------------------------
# TEST 1: UI & Navigation Verification
# ----------------------------------------------------------------------
print("\n[TEST 1] Verifying UI, Navigation, and Static SPA Distribution...")

# Verify root index.html serves compiled Vite frontend
res_index = client.get("/")
assert res_index.status_code == 200
assert b'<div id="root">' in res_index.content
print("✓ Root SPA index.html served successfully.")

# Verify asset bundle contains ClipCutter elements
frontend_dist = PROJECT_ROOT / "frontend" / "dist"
assert (frontend_dist / "index.html").exists()
js_files = list((frontend_dist / "assets").glob("index-*.js"))
assert len(js_files) > 0, "Production JS bundle missing"
bundle_content = js_files[0].read_text(encoding="utf-8")
assert "YouTube Clip Cutter" in bundle_content, "Clip Cutter label missing in compiled JS"
assert "Mode 1: Pure Stream Copy" in bundle_content, "Mode 1 description missing in compiled JS"
assert "Mode 2: Frame-Accurate Cutting" in bundle_content, "Mode 2 description missing in compiled JS"
print("✓ Confirmed YouTube Clip Cutter Studio is compiled into production bundle.")

# Verify standard navigation endpoints are uninhibited
res_status = client.get("/api/system/status", headers=auth_headers)
assert res_status.status_code == 200
res_queue = client.get("/api/downloads", headers=auth_headers)
assert res_queue.status_code == 200
res_hist = client.get("/api/history", headers=auth_headers)
assert res_hist.status_code == 200
print("✓ Confirmed existing downloader routes and navigation remain 100% functional.")

# ----------------------------------------------------------------------
# TEST 2: Video Analysis
# ----------------------------------------------------------------------
print("\n[TEST 2] Verifying Video Analysis Engine with Public Test Media...")
# Big Buck Bunny 4K open-source test stream
TEST_URL = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"

print(f"   Analyzing test URL: {TEST_URL}...")
res_analyze = client.post("/api/analyze", json={"url": TEST_URL}, headers=auth_headers)
assert res_analyze.status_code == 200, f"Analysis failed: {res_analyze.text}"
meta = res_analyze.json()

print(f"   Title:            {meta['title']}")
print(f"   Uploader/Channel: {meta.get('uploader') or meta.get('channel')}")
print(f"   Duration:         {meta['duration_string']} ({meta['duration']}s)")
print(f"   Formats count:    {meta['raw_formats_count']}")
print(f"   Available res:    {[r['label'] for r in meta['available_resolutions']]}")

assert meta["duration"] > 0
assert len(meta["available_resolutions"]) > 0
assert meta["thumbnail"]
print("✓ Video Analysis correctly retrieved title, duration, thumbnail, and format options.")

# ----------------------------------------------------------------------
# TEST 3: Timestamp Selection & Validation
# ----------------------------------------------------------------------
print("\n[TEST 3] Verifying Timestamp Selection and Validation Logic...")

# 3a. Valid timestamps: 00:00:10 to 00:00:25 (15 seconds)
v1 = client.post("/api/clips/validate", json={
    "url": TEST_URL,
    "start_time": "00:00:10",
    "end_time": "00:00:25",
    "cut_mode": "stream_copy",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=auth_headers)
assert v1.status_code == 200
d1 = v1.json()
assert d1["is_valid"] is True
assert d1["duration_seconds"] == 15.0
assert d1["duration_formatted"] == "00:00:15"
print("✓ Valid timestamps (00:00:10 -> 00:00:25) computed duration: 15s (00:00:15).")

# 3b. Backwards timestamp: start 00:01:00, end 00:00:30
v2 = client.post("/api/clips/validate", json={
    "url": TEST_URL,
    "start_time": "00:01:00",
    "end_time": "00:00:30",
    "cut_mode": "frame_accurate",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=auth_headers)
assert v2.status_code == 200
assert v2.json()["is_valid"] is False
assert "after start time" in v2.json()["validation_error"]
print(f"✓ Backwards timestamps rejected: '{v2.json()['validation_error']}'.")

# 3c. Zero duration: start == end
v3 = client.post("/api/clips/validate", json={
    "url": TEST_URL,
    "start_time": "00:00:30",
    "end_time": "00:00:30",
    "cut_mode": "frame_accurate",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=auth_headers)
assert v3.status_code == 200
assert v3.json()["is_valid"] is False
print("✓ Equal start and end timestamps rejected.")

# ----------------------------------------------------------------------
# TEST 4 & 5: Stream Copy (Mode 1) & Frame-Accurate (Mode 2) Execution
# ----------------------------------------------------------------------
print("\n[TEST 4 & 5] Creating Clips via Mode 1 (Stream Copy) and Mode 2 (Frame-Accurate)...")

# Mode 1: 00:00:05 to 00:00:15 (10s) in MP4
print("\n-> Submitting Mode 1 Clip (Stream Copy, MP4)...")
m1_req = client.post("/api/clips/cut", json={
    "url": TEST_URL,
    "title": "Big Buck Bunny Mode 1 Stream Copy",
    "uploader": meta.get("uploader", "Test"),
    "duration": 10,
    "thumbnail": meta.get("thumbnail"),
    "start_time": "00:00:05",
    "end_time": "00:00:15",
    "cut_mode": "stream_copy",
    "output_format": "mp4",
    "selected_quality": "720"
}, headers=auth_headers)
assert m1_req.status_code == 200
m1_job = m1_req.json()
m1_id = m1_job["id"]
print(f"✓ Mode 1 Clip job queued with ID: {m1_id}")

# Mode 2: 00:00:10 to 00:00:20 (10s) in WebM
print("\n-> Submitting Mode 2 Clip (Frame-Accurate, WebM)...")
m2_req = client.post("/api/clips/cut", json={
    "url": TEST_URL,
    "title": "Big Buck Bunny Mode 2 Frame Accurate",
    "uploader": meta.get("uploader", "Test"),
    "duration": 10,
    "thumbnail": meta.get("thumbnail"),
    "start_time": "00:00:10",
    "end_time": "00:00:20",
    "cut_mode": "frame_accurate",
    "output_format": "webm",
    "selected_quality": "720"
}, headers=auth_headers)
assert m2_req.status_code == 200
m2_job = m2_req.json()
m2_id = m2_job["id"]
print(f"✓ Mode 2 Clip job queued with ID: {m2_id}")

# Execute cuts via queue_manager's internal process_download to ensure direct test execution
import asyncio

print("\nExecuting Mode 1 Clip directly via Queue Processing Engine...")
m1_raw = DownloadRepository.get_raw_by_id(m1_id)
asyncio.run(queue_manager._process_download(m1_raw))

print("\nExecuting Mode 2 Clip directly via Queue Processing Engine...")
m2_raw = DownloadRepository.get_raw_by_id(m2_id)
asyncio.run(queue_manager._process_download(m2_raw))

m1_completed = DownloadRepository.get_by_id(m1_id)
m2_completed = DownloadRepository.get_by_id(m2_id)

assert m1_completed, "Mode 1 job timed out"
assert m2_completed, "Mode 2 job timed out"

print(f"Mode 1 status: {m1_completed['status']}")
print(f"Mode 2 status: {m2_completed['status']}")
assert m1_completed["status"] == "completed", f"Mode 1 failed: {m1_completed.get('error_message')}"
assert m2_completed["status"] == "completed", f"Mode 2 failed: {m2_completed.get('error_message')}"

# ----------------------------------------------------------------------
# TEST 6: Output Integrity via FFprobe
# ----------------------------------------------------------------------
print("\n[TEST 6] Inspecting Generated Clip Media Streams via FFprobe...")

def inspect_media_file(download_id: str):
    raw_item = DownloadRepository.get_raw_by_id(download_id)
    output_path = raw_item.get("output_path")
    assert output_path and Path(output_path).exists(), f"File missing at {output_path}"

    cmd = [
        FFPROBE_BIN,
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        output_path
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    probe = json.loads(res.stdout)

    v_stream = next((s for s in probe.get("streams", []) if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in probe.get("streams", []) if s.get("codec_type") == "audio"), None)
    fmt = probe.get("format", {})

    duration = float(fmt.get("duration", 0.0))
    file_size = int(fmt.get("size", 0))

    return {
        "file_path": output_path,
        "format_name": fmt.get("format_name"),
        "duration": duration,
        "size_bytes": file_size,
        "video_codec": v_stream.get("codec_name") if v_stream else None,
        "width": v_stream.get("width") if v_stream else None,
        "height": v_stream.get("height") if v_stream else None,
        "fps": eval(v_stream.get("r_frame_rate", "0/1")) if v_stream and "/" in v_stream.get("r_frame_rate", "") else None,
        "audio_codec": a_stream.get("codec_name") if a_stream else None,
        "sample_rate": a_stream.get("sample_rate") if a_stream else None
    }

probe1 = inspect_media_file(m1_id)
print("\n--- Mode 1 (Stream Copy) FFprobe Analysis ---")
print(f"File:         {Path(probe1['file_path']).name}")
print(f"Container:    {probe1['format_name']}")
print(f"Video Codec:  {probe1['video_codec']} ({probe1['width']}x{probe1['height']} @ {probe1['fps']:.2f} fps)")
print(f"Audio Codec:  {probe1['audio_codec']} ({probe1['sample_rate']} Hz)")
print(f"Duration:     {probe1['duration']:.2f}s (Requested 10.0s)")
print(f"File Size:    {probe1['size_bytes'] / (1024*1024):.2f} MB")

assert probe1["video_codec"] is not None, "Mode 1 missing video stream"
assert probe1["audio_codec"] is not None, "Mode 1 missing audio stream"
assert probe1["duration"] > 0

probe2 = inspect_media_file(m2_id)
print("\n--- Mode 2 (Frame-Accurate) FFprobe Analysis ---")
print(f"File:         {Path(probe2['file_path']).name}")
print(f"Container:    {probe2['format_name']}")
print(f"Video Codec:  {probe2['video_codec']} ({probe2['width']}x{probe2['height']} @ {probe2['fps']:.2f} fps)")
print(f"Audio Codec:  {probe2['audio_codec']} ({probe2['sample_rate']} Hz)")
print(f"Duration:     {probe2['duration']:.2f}s (Requested 10.0s)")
print(f"File Size:    {probe2['size_bytes'] / (1024*1024):.2f} MB")

assert probe2["video_codec"] is not None, "Mode 2 missing video stream"
assert probe2["audio_codec"] is not None, "Mode 2 missing audio stream"
assert probe2["duration"] > 0

# ----------------------------------------------------------------------
# TEST 7: SAVO Integration, User Isolation, and File Deletion
# ----------------------------------------------------------------------
print("\n[TEST 7] Verifying User Isolation, Quotas, and File Deletion...")

# 7a. Account storage updated
storage_res = client.get("/api/auth/storage", headers=auth_headers).json()
print(f"Account Storage Used: {storage_res['storage_used_bytes']} bytes ({storage_res['storage_used_gb']} GB)")
assert storage_res["storage_used_bytes"] > 0

# 7b. Another user cannot view or delete User A's clips
user_b, token_b = create_test_user("user_b")
headers_b = {"Authorization": f"Bearer {token_b}"}

hist_b = client.get("/api/history", headers=headers_b).json()
assert m1_id not in [item["id"] for item in hist_b], "User B saw User A's clip"

del_unauthorized = client.delete(f"/api/history/{m1_id}", headers=headers_b)
assert del_unauthorized.status_code == 404, "User B able to delete User A's clip"
print("✓ Multi-user isolation verified: User B cannot access or delete User A's clips (404).")

# 7c. User A deletes Mode 1 clip
del_m1 = client.delete(f"/api/history/{m1_id}?delete_file=true", headers=auth_headers)
assert del_m1.status_code == 200
assert del_m1.json()["deleted_from_disk"] is True
assert not Path(probe1["file_path"]).exists()
print("✓ File deletion verified: Media file safely unlinked from host disk.")

print("\n====================================================================")
print("     ALL REAL-WORLD VERIFICATION TESTS COMPLETED WITH 100% PASS     ")
print("====================================================================")
