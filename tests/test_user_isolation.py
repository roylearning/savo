"""
Multi-User Data Isolation Test Suite for SAVO.
Verifies that User A cannot see, query, stream, or delete User B's resources.
"""
import sys
from pathlib import Path
import uuid

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.database import DownloadRepository, init_db

init_db()
client = TestClient(app)

print("==================================================")
print("   SAVO MULTI-USER DATA ISOLATION TEST SUITE      ")
print("==================================================")

def create_user(name: str):
    email = f"{name}_{uuid.uuid4().hex[:8]}@example.com"
    pwd = "UserSecret12345!"
    resp = client.post("/api/auth/register", json={"email": email, "password": pwd})
    assert resp.status_code == 200
    data = resp.json()
    return data["user"], data["token"]

# Create User A and User B
user_a, token_a = create_user("isolation_a")
user_b, token_b = create_user("isolation_b")

headers_a = {"Authorization": f"Bearer {token_a}"}
headers_b = {"Authorization": f"Bearer {token_b}"}

print(f"✓ Created test users: User A ({user_a['id'][:8]}), User B ({user_b['id'][:8]})")

# Seed a download for User A
item_a_id = str(uuid.uuid4())
DownloadRepository.create(
    url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    title="User A Private Media",
    uploader="TestUploader",
    duration=120,
    thumbnail=None,
    selected_quality="1080",
    download_mode="original",
    audio_format="mp3",
    user_id=user_a["id"],
    id=item_a_id
)
DownloadRepository.mark_completed(item_a_id, "savo_test_a.mp4", 1024 * 1024 * 5)
print(f"✓ Created private download item for User A ({item_a_id[:8]})")

# 1. User A history contains item
hist_a = client.get("/api/history", headers=headers_a)
assert hist_a.status_code == 200
ids_a = [item["id"] for item in hist_a.json()]
assert item_a_id in ids_a
print("✓ User A can see their own download in history.")

# 2. User B history must NOT contain item
hist_b = client.get("/api/history", headers=headers_b)
assert hist_b.status_code == 200
ids_b = [item["id"] for item in hist_b.json()]
assert item_a_id not in ids_b
print("✓ User B CANNOT see User A's download in history.")

# 3. User B querying item status -> 404 Not Found
stat_b = client.get(f"/api/downloads/{item_a_id}", headers=headers_b)
assert stat_b.status_code == 404, f"Expected 404 for User B, got {stat_b.status_code}"
print("✓ User B querying User A's download status returns 404 Not Found (anti-enumeration).")

# 4. User B deleting item A -> 404 Not Found
del_b = client.delete(f"/api/history/{item_a_id}", headers=headers_b)
assert del_b.status_code == 404, f"Expected 404 for User B delete, got {del_b.status_code}"
print("✓ User B attempting to delete User A's media returns 404 Not Found.")

# 5. User B streaming item A -> 404 Not Found
stream_b = client.get(f"/api/downloads/{item_a_id}/media", headers=headers_b)
assert stream_b.status_code == 404, f"Expected 404 for User B stream, got {stream_b.status_code}"
print("✓ User B attempting to stream User A's media file returns 404 Not Found.")

# 6. User A CAN delete their own item
del_a = client.delete(f"/api/history/{item_a_id}?delete_file=false", headers=headers_a)
assert del_a.status_code == 200, f"Expected 200 for User A delete, got {del_a.status_code}"
print("✓ User A successfully deleted their own history item.")

print("\n==================================================")
print("     ALL USER ISOLATION TESTS PASSED (100%)       ")
print("==================================================")
