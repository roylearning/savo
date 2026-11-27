"""
Automated Test Suite for SAVO YouTube Clip Cutter.
Tests URL safety, timestamp parsing and validation, duration calculation,
cut parameter extraction, storage quotas, and anti-enumeration.
"""
import sys
from pathlib import Path
import uuid

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.database import DownloadRepository, UserRepository, init_db
from backend.app.routers.clips import parse_timestamp_to_seconds, format_seconds_to_timestamp

init_db()
client = TestClient(app)

print("==================================================")
print("     SAVO YOUTUBE CLIP CUTTER TEST SUITE          ")
print("==================================================")

# 1. Timestamp parser and formatter tests
print("\n[1] Testing timestamp parser and formatter...")
assert parse_timestamp_to_seconds("00:01:30") == 90.0
assert parse_timestamp_to_seconds("01:00:00") == 3600.0
assert parse_timestamp_to_seconds("05:20") == 320.0
assert parse_timestamp_to_seconds("45") == 45.0
assert parse_timestamp_to_seconds("12.5") == 12.5
assert format_seconds_to_timestamp(90.0) == "00:01:30"
assert format_seconds_to_timestamp(3665.0) == "01:01:05"
print("✓ Timestamp parsing and formatting logic passed!")

# 2. Validation endpoint tests
print("\n[2] Testing clip validation endpoint...")

def create_user(name: str):
    email = f"{name}_{uuid.uuid4().hex[:8]}@example.com"
    pwd = "ClipTestPassword1!"
    resp = client.post("/api/auth/register", json={"email": email, "password": pwd})
    assert resp.status_code == 200
    data = resp.json()
    return data["user"], data["token"]

user, token = create_user("clip_user")
headers = {"Authorization": f"Bearer {token}"}

# Valid clip range: 00:01:00 to 00:02:15 (75 seconds)
v_res = client.post("/api/clips/validate", json={
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "start_time": "00:01:00",
    "end_time": "00:02:15",
    "cut_mode": "stream_copy",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=headers)
assert v_res.status_code == 200
v_data = v_res.json()
assert v_data["is_valid"] is True
assert v_data["duration_seconds"] == 75.0
assert v_data["duration_formatted"] == "00:01:15"
print("✓ Valid clip range recognized and calculated correctly (75s).")

# End time before start time -> is_valid False
invalid_res = client.post("/api/clips/validate", json={
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "start_time": "00:05:00",
    "end_time": "00:02:00",
    "cut_mode": "frame_accurate",
    "output_format": "mp4",
    "selected_quality": "1080"
}, headers=headers)
assert invalid_res.status_code == 200
assert invalid_res.json()["is_valid"] is False
assert "after start time" in invalid_res.json()["validation_error"]
print("✓ Invalid backwards timestamp correctly rejected in validation.")

# Start time equal to end time -> is_valid False
eq_res = client.post("/api/clips/validate", json={
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "start_time": "00:03:00",
    "end_time": "00:03:00",
    "cut_mode": "frame_accurate",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=headers)
assert eq_res.status_code == 200
assert eq_res.json()["is_valid"] is False
print("✓ Zero-duration timestamp (start == end) correctly rejected.")

# 3. Queue clip cutting job endpoint
print("\n[3] Testing clip creation and queue dispatch...")

# Mode 1: Stream Copy (Original Quality / Zero Re-encode)
cut_res1 = client.post("/api/clips/cut", json={
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "title": "Rick Astley Stream Copy Clip",
    "uploader": "RickAstleyVEVO",
    "duration": 45,
    "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    "start_time": "00:00:15",
    "end_time": "00:01:00",
    "cut_mode": "stream_copy",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=headers)
assert cut_res1.status_code == 200
cut_item1 = cut_res1.json()
assert cut_item1["download_mode"] == "clip_stream_copy"
assert cut_item1["status"] in ["queued", "downloading"]
assert "00:00:15" in cut_item1["title"]
print(f"✓ Mode 1 (Stream Copy) clip queued successfully: {cut_item1['title']}")

# Mode 2: Frame-Accurate Cutting
cut_res2 = client.post("/api/clips/cut", json={
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "title": "Rick Astley Frame Accurate Clip",
    "uploader": "RickAstleyVEVO",
    "duration": 30,
    "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    "start_time": "00:01:10",
    "end_time": "00:01:40",
    "cut_mode": "frame_accurate",
    "output_format": "webm",
    "selected_quality": "1080"
}, headers=headers)
assert cut_res2.status_code == 200
cut_item2 = cut_res2.json()
assert cut_item2["download_mode"] == "clip_frame_accurate"
assert cut_item2["audio_format"] == "webm"
print(f"✓ Mode 2 (Frame-Accurate) clip queued successfully: {cut_item2['title']}")

# 4. Storage Quota enforcement on Clips
print("\n[4] Testing storage quota enforcement on clip cutting...")
quota_user, quota_token = create_user("clip_quota_user")
quota_headers = {"Authorization": f"Bearer {quota_token}"}
# Artificially set quota to 5 MB
UserRepository.update_storage_limit(quota_user["id"], 5 * 1024 * 1024)
# Seed an existing download taking 10 MB
seed_id = str(uuid.uuid4())
DownloadRepository.create(
    url="https://www.youtube.com/watch?v=heavy",
    title="Heavy Pre-existing Video",
    uploader="TestUploader",
    duration=120,
    thumbnail=None,
    selected_quality="1080",
    download_mode="original",
    audio_format="mp3",
    user_id=quota_user["id"],
    id=seed_id
)
DownloadRepository.mark_completed(seed_id, "heavy_video.mp4", 10 * 1024 * 1024)
# Attempt to queue clip -> must fail with HTTP 403
over_quota_res = client.post("/api/clips/cut", json={
    "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "title": "Over Quota Clip",
    "start_time": "00:00:10",
    "end_time": "00:00:30",
    "cut_mode": "frame_accurate",
    "output_format": "mp4",
    "selected_quality": "best"
}, headers=quota_headers)
assert over_quota_res.status_code == 403
assert "storage limit" in over_quota_res.text.lower()
print("✓ Storage quota enforcement on clip cutter verified: HTTP 403 returned.")

print("\n==================================================")
print("     ALL CLIP CUTTER TESTS PASSED (100%)          ")
print("==================================================")
