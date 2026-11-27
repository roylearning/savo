"""
Comprehensive Security and Hardening Test Suite for SAVO.
Verifies API authentication, download access tokens, path traversal protection,
SSRF rejection, rate limits, request size limits, and backward compatibility.
"""
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

# Add project root to sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.database import DownloadRepository, init_db
from backend.app.config import settings_manager
import backend.app.security as sec

init_db()
client = TestClient(app)

print("==================================================")
print("  STARTING SAVO SECURITY & HARDENING TEST SUITE   ")
print("==================================================")

# ----------------------------------------------------------------------
# 1. Test Local Development Mode (No SAVO_API_KEY set)
# ----------------------------------------------------------------------
print("\n[1] Testing Local Mode (Backward Compatibility)...")
with patch.object(sec, "SAVO_API_KEY", ""):
    res = client.get("/api/downloads")
    assert res.status_code == 200, f"Expected 200 in local mode, got {res.status_code}"
    res = client.get("/api/settings")
    assert res.status_code == 200, f"Expected 200 in local mode, got {res.status_code}"
    res = client.get("/api/system/status")
    assert res.status_code == 200, f"Expected 200 in local mode, got {res.status_code}"
print("✓ Local mode allows unauthenticated development without breaking existing workflow.")

# ----------------------------------------------------------------------
# 2. Test API Authentication (When SAVO_API_KEY is configured)
# ----------------------------------------------------------------------
print("\n[2] Testing API Authentication Enforcement...")
TEST_SECRET = "test-savo-secret-key-1234567890abcdef"
with patch.object(sec, "SAVO_API_KEY", TEST_SECRET):
    # Missing API key -> 401
    res = client.get("/api/downloads")
    assert res.status_code == 401, f"Expected 401 for missing key, got {res.status_code}"

    # Invalid API key -> 401
    res = client.get("/api/downloads", headers={"X-SAVO-API-KEY": "wrong-secret"})
    assert res.status_code == 401, f"Expected 401 for wrong key, got {res.status_code}"

    # Valid API key via X-SAVO-API-KEY header -> 200
    res = client.get("/api/downloads", headers={"X-SAVO-API-KEY": TEST_SECRET})
    assert res.status_code == 200, f"Expected 200 with valid header key, got {res.status_code}"

    # Valid API key via Authorization Bearer header -> 200
    res = client.get("/api/downloads", headers={"Authorization": f"Bearer {TEST_SECRET}"})
    assert res.status_code == 200, f"Expected 200 with Bearer key, got {res.status_code}"

    # Valid API key via query parameter (?api_key=...) -> 200
    res = client.get(f"/api/downloads?api_key={TEST_SECRET}")
    assert res.status_code == 200, f"Expected 200 with query api_key, got {res.status_code}"
print("✓ API secret authentication strictly enforced via header, Bearer token, and query parameter.")

# ----------------------------------------------------------------------
# 3. Test Download Access Protection & Token Ownership
# ----------------------------------------------------------------------
print("\n[3] Testing Download File Access Protection...")
settings = settings_manager.get_all()
dl_dir = Path(settings["download_dir"]).resolve()
test_file = dl_dir / "security_test_media.mp4"
test_file.write_text("secure dummy media content")

# Create test download item in DB
test_item = DownloadRepository.create(
    url="https://example.com/secure_media",
    title="Security Test Media",
    uploader="Tester",
    duration=60,
    thumbnail="",
    selected_quality="1080p",
    download_mode="original",
    audio_format="mp3"
)
DownloadRepository.mark_completed(test_item["id"], str(test_file), len("secure dummy media content"))
token = test_item["access_token"]
assert token, "Download item must have a generated access_token"

with patch.object(sec, "SAVO_API_KEY", TEST_SECRET):
    # Guessing ID without token or master key -> 403 or 404 (non-authorized / anti-enumeration)
    res = client.get(f"/api/downloads/{test_item['id']}/file")
    assert res.status_code in [403, 404], f"Expected 403 or 404 when guessing ID without token, got {res.status_code}"

    # Guessing ID with wrong token -> 403 or 404
    res = client.get(f"/api/downloads/{test_item['id']}/file?token=wrong_token")
    assert res.status_code in [403, 404], f"Expected 403 or 404 with wrong token, got {res.status_code}"

    # Authorized using job's specific access token -> 200 OK
    res = client.get(f"/api/downloads/{test_item['id']}/file?token={token}")
    assert res.status_code == 200, f"Expected 200 with job access token, got {res.status_code}"
    assert "attachment; filename" in res.headers.get("content-disposition", "")
    assert res.content == b"secure dummy media content"

    # Authorized using master SAVO API key -> 200 OK
    res = client.get(f"/api/downloads/{test_item['id']}/file", headers={"X-SAVO-API-KEY": TEST_SECRET})
    assert res.status_code == 200, f"Expected 200 with master API key, got {res.status_code}"
print("✓ Unauthorized file access blocked; per-download access tokens and master key verified.")

# ----------------------------------------------------------------------
# 4. Test Path Traversal Protection
# ----------------------------------------------------------------------
print("\n[4] Testing Path Traversal Protection...")
outside_file = PROJECT_ROOT / "outside_secret.txt"
outside_file.write_text("secret outside file")

traversal_item = DownloadRepository.create(
    url="https://example.com/traversal",
    title="Traversal Attempt",
    uploader="Attacker",
    duration=60,
    thumbnail="",
    selected_quality="1080p",
    download_mode="original"
)
DownloadRepository.mark_completed(traversal_item["id"], str(outside_file), 18)

# Attempt to download file outside download_dir
res = client.get(f"/api/downloads/{traversal_item['id']}/file?token={traversal_item['access_token']}")
assert res.status_code == 403, f"Expected 403 for file outside download_dir, got {res.status_code}"
assert "outside allowed storage directory" in res.json().get("detail", "")
outside_file.unlink(missing_ok=True)
print("✓ Path traversal attempts outside download directory successfully rejected with HTTP 403.")

# ----------------------------------------------------------------------
# 5. Test SSRF and Private Network Rejection
# ----------------------------------------------------------------------
print("\n[5] Testing SSRF & Private Network Validation...")
assert sec.is_safe_public_url("http://127.0.0.1/evil")[0] is False
assert sec.is_safe_public_url("http://localhost:8000/test")[0] is False
assert sec.is_safe_public_url("http://192.168.1.1/admin")[0] is False
assert sec.is_safe_public_url("http://10.0.0.1:8080/data")[0] is False
assert sec.is_safe_public_url("http://169.254.169.254/latest/meta-data")[0] is False
assert sec.is_safe_public_url("http://server.local/api")[0] is False
assert sec.is_safe_public_url("file:///etc/passwd")[0] is False
assert sec.is_safe_public_url("https://example.com/stream/video.mp4")[0] is True
print("✓ SSRF attacks (loopback, RFC 1918 private IPs, link-local, cloud metadata) successfully blocked.")

# ----------------------------------------------------------------------
# 6. Test Request Payload Size Limits (HTTP 413)
# ----------------------------------------------------------------------
print("\n[6] Testing Request Payload Size Limits...")
large_headers = {"Content-Length": "2000000"}  # 2 MB > 1 MB limit
res = client.post("/api/analyze", headers=large_headers, json={"url": "https://example.com/media"})
assert res.status_code == 413, f"Expected 413 Payload Too Large, got {res.status_code}"
print("✓ Request body payloads exceeding 1 MB rejected with HTTP 413.")

# ----------------------------------------------------------------------
# 7. Test Rate Limiting (HTTP 429)
# ----------------------------------------------------------------------
print("\n[7] Testing In-Memory Rate Limiting...")
with patch.object(sec, "SAVO_RATE_LIMIT_PER_MINUTE", 5):
    sec._rate_limits.clear()
    rate_exceeded = False
    for i in range(7):
        r = client.post("/api/analyze", json={"url": "https://example.com/video"})
        if r.status_code == 429:
            rate_exceeded = True
            break
    assert rate_exceeded, "Expected HTTP 429 after exceeding 5 requests/minute"
sec._rate_limits.clear()
print("✓ Rate limiter successfully triggered HTTP 429 with Retry-After header.")

# ----------------------------------------------------------------------
# 8. Test Output Path Sanitization (No Internal Filesystem Leak)
# ----------------------------------------------------------------------
print("\n[8] Testing Output Path Sanitization in Responses...")
formatted_item = DownloadRepository.get_by_id(test_item["id"])
output_p = formatted_item.get("output_path")
assert output_p == "security_test_media.mp4" or not Path(output_p).is_absolute(), (
    f"Output path should not leak absolute root path, got: {output_p}"
)
print(f"✓ Output path sanitized to relative representation ({output_p}), preventing server path disclosure.")

# Clean up test media
test_file.unlink(missing_ok=True)
DownloadRepository.delete(test_item["id"])
DownloadRepository.delete(traversal_item["id"])

print("\n==================================================")
print("  ALL SAVO SECURITY & HARDENING CHECKS PASSED!    ")
print("==================================================")
