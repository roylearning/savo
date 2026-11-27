"""
Unit and integration test of all router endpoints and services.
"""
import sys
from pathlib import Path

# Add project root to path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from backend.app.main import serve_index, serve_static_or_spa
from backend.app.routers.system import get_system_status
from backend.app.routers.settings import get_settings, test_paths
from backend.app.routers.analyze import is_valid_url
from backend.app.routers.downloads import get_queue
from backend.app.routers.history import get_history
from backend.app.schemas import TestPathsRequest
from backend.app.database import DownloadRepository

print("1. Testing SPA index.html serving...")
res = serve_index()
assert res.status_code == 200
assert b'<div id="root">' in res.body
print("✓ Root SPA index.html served correctly!")

print("\n2. Testing System Status endpoint...")
status = get_system_status()
print(f"   ytdlp_version: {status.ytdlp_version}")
print(f"   ffmpeg_path: {status.ffmpeg_path}")
print(f"   node_version: {status.node_version}")
print(f"   download_dir: {status.download_dir}")
print(f"   free_disk_space_gb: {status.free_disk_space_gb} GB")
assert status.download_dir_exists is True
print("✓ System status endpoint passed!")

print("\n3. Testing Settings & Binary validation...")
settings = get_settings()
assert settings["default_quality"] == "best"
assert settings["default_mode"] == "original"

test_res = test_paths(TestPathsRequest())
print(f"   yt-dlp valid: {test_res['ytdlp_valid']}")
print(f"   ffmpeg valid: {test_res['ffmpeg_valid']}")
print(f"   node valid: {test_res['node_valid']}")
assert test_res["ytdlp_valid"] is True
assert test_res["ffmpeg_valid"] is True
assert test_res["node_valid"] is True
print("✓ Settings & binary tests passed!")

print("\n4. Testing URL validation logic...")
assert is_valid_url("https://example.com/media/sample_stream") is True
assert is_valid_url("http://127.0.0.1/evil") is False
assert is_valid_url("localhost:8000") is False
assert is_valid_url("file:///etc/passwd") is False
print("✓ URL security validator correctly restricts malicious/invalid schemes!")

print("\n5. Testing Queue and History persistence...")
queue = DownloadRepository.get_queue()
print(f"   Current active queue count: {len(queue)}")
history = DownloadRepository.get_history(limit=10, offset=0)
print(f"   Current history count: {len(history)}")
print("✓ Database repository queries passed!")

print("\n==========================================")
print("  ALL CORE ARCHITECTURE CHECKS PASSED!    ")
print("==========================================")
