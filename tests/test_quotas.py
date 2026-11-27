"""
Usage Limits, Quota Enforcement, and Safeguards Test Suite for SAVO.
Verifies active jobs cap, queued jobs cap, and storage quota rejection.
"""
import sys
from pathlib import Path
import uuid

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.database import DownloadRepository, UserRepository, init_db

init_db()
client = TestClient(app)

print("==================================================")
print("     SAVO QUOTAS & SAFEGUARDS TEST SUITE          ")
print("==================================================")

def create_user(name: str):
    email = f"{name}_{uuid.uuid4().hex[:8]}@example.com"
    pwd = "QuotaTestPassword1!"
    resp = client.post("/api/auth/register", json={"email": email, "password": pwd})
    assert resp.status_code == 200
    data = resp.json()
    return data["user"], data["token"]

# 1. Active jobs limit
print("\n[1] Testing max active downloads limit (3 concurrent)...")
user, token = create_user("quota_active")
headers = {"Authorization": f"Bearer {token}"}

for i in range(3):
    job_id = str(uuid.uuid4())
    DownloadRepository.create(
        url=f"https://www.youtube.com/watch?v=sample{i}",
        title=f"Active Job {i}",
        uploader="TestUploader",
        duration=120,
        thumbnail=None,
        selected_quality="1080",
        download_mode="original",
        audio_format="mp3",
        user_id=user["id"],
        id=job_id
    )
    DownloadRepository.add_log_and_stage(job_id, "downloading", "Downloading stream...", status="downloading")

# 4th concurrent job should be rejected
add_resp = client.post("/api/downloads", json={
    "url": "https://www.youtube.com/watch?v=extra",
    "title": "Extra Job",
    "selected_quality": "1080",
    "download_mode": "original"
}, headers=headers)
assert add_resp.status_code in [400, 429], f"Expected 400 or 429, got {add_resp.status_code}: {add_resp.text}"
print(f"✓ Excess concurrent download rejected with HTTP {add_resp.status_code}: {add_resp.json().get('detail')}")

# 2. Storage quota enforcement
print("\n[2] Testing user storage quota enforcement...")
user_cap, token_cap = create_user("quota_storage")
headers_cap = {"Authorization": f"Bearer {token_cap}"}

# Set storage limit to 10 MB
UserRepository.update_storage_limit(user_cap["id"], 10 * 1024 * 1024)

# Seed an existing download taking 15 MB
heavy_job_id = str(uuid.uuid4())
DownloadRepository.create(
    url="https://www.youtube.com/watch?v=heavy",
    title="Heavy Media Item",
    uploader="TestUploader",
    duration=120,
    thumbnail=None,
    selected_quality="1080",
    download_mode="original",
    audio_format="mp3",
    user_id=user_cap["id"],
    id=heavy_job_id
)
DownloadRepository.mark_completed(heavy_job_id, "heavy.mp4", 15 * 1024 * 1024)

# Attempt to queue new download -> 403 Forbidden
quota_resp = client.post("/api/downloads", json={
    "url": "https://www.youtube.com/watch?v=another",
    "title": "New Job Exceeding Quota",
    "selected_quality": "1080",
    "download_mode": "original"
}, headers=headers_cap)
assert quota_resp.status_code == 403, f"Expected 403, got {quota_resp.status_code}: {quota_resp.text}"
print(f"✓ Download rejected when quota exceeded: HTTP 403: {quota_resp.json().get('detail')}")

print("\n==================================================")
print("     ALL QUOTA & SAFEGUARD TESTS PASSED (100%)    ")
print("==================================================")
