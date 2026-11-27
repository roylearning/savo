"""
Authentication, Session Management, and User Settings Test Suite for SAVO.
Can be executed directly via Python.
"""
import sys
from pathlib import Path
import uuid

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.database import UserRepository, SessionRepository, init_db

init_db()
client = TestClient(app)

print("==================================================")
print("  SAVO AUTHENTICATION & USER SETTINGS TEST SUITE  ")
print("==================================================")

# 1. Registration & Session creation
print("\n[1] Testing user registration...")
unique_email = f"user_{uuid.uuid4().hex[:8]}@example.com"
password = "SecurePassword123!"

reg_resp = client.post("/api/auth/register", json={
    "email": unique_email,
    "password": password
})
assert reg_resp.status_code == 200, f"Registration failed: {reg_resp.text}"
reg_data = reg_resp.json()
assert reg_data["user"]["email"] == unique_email.lower()
assert "token" in reg_data
token = reg_data["token"]
assert token
assert "savo_session" in reg_resp.cookies
print(f"✓ Registered user {unique_email} and received session token!")

# 2. Duplicate registration rejection
print("\n[2] Testing duplicate email rejection...")
dup_resp = client.post("/api/auth/register", json={
    "email": unique_email,
    "password": password
})
assert dup_resp.status_code == 409, f"Expected 409, got {dup_resp.status_code}"
print("✓ Duplicate email registration rejected with HTTP 409 Conflict!")

# 3. /api/auth/me verification
print("\n[3] Testing /api/auth/me endpoint...")
me_resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
assert me_resp.status_code == 200, f"Expected 200, got {me_resp.status_code}"
me_data = me_resp.json()
assert me_data["email"] == unique_email.lower()
print(f"✓ /api/auth/me verified user email: {me_data['email']}, role: {me_data['role']}")

# 4. Storage quota endpoint
print("\n[4] Testing /api/auth/storage...")
storage_resp = client.get("/api/auth/storage", headers={"Authorization": f"Bearer {token}"})
assert storage_resp.status_code == 200, f"Expected 200, got {storage_resp.status_code}"
s_data = storage_resp.json()
assert s_data["storage_limit_gb"] >= 10.0
assert "storage_used_bytes" in s_data
print(f"✓ Storage quota verified: limit={s_data['storage_limit_gb']} GB, used={s_data['storage_used_gb']} GB")

# 5. Invalid login rejection
print("\n[5] Testing invalid login credentials...")
bad_login = client.post("/api/auth/login", json={
    "email": unique_email,
    "password": "WrongPassword!"
})
assert bad_login.status_code == 401, f"Expected 401, got {bad_login.status_code}"
print("✓ Invalid login rejected with HTTP 401 Unauthorized!")

# 6. Valid login
print("\n[6] Testing valid login...")
good_login = client.post("/api/auth/login", json={
    "email": unique_email,
    "password": password
})
assert good_login.status_code == 200, f"Expected 200, got {good_login.status_code}"
new_token = good_login.json()["token"]
print("✓ Valid login successful, new session token generated!")

# 7. User preferences get & update
print("\n[7] Testing user personal preferences...")
pref_headers = {"Authorization": f"Bearer {new_token}"}
get_pref = client.get("/api/user/settings", headers=pref_headers)
assert get_pref.status_code == 200, f"Expected 200, got {get_pref.status_code}"

update_pref = client.put("/api/user/settings", json={
    "default_quality": "2160",
    "default_mode": "editing",
    "default_audio_format": "m4a"
}, headers=pref_headers)
assert update_pref.status_code == 200
up_data = update_pref.json()
assert up_data["default_quality"] == "2160"
assert up_data["default_mode"] == "editing"

fresh_pref = client.get("/api/user/settings", headers=pref_headers)
assert fresh_pref.json()["default_quality"] == "2160"
print("✓ User preferences persistent across updates!")

# 8. Logout
print("\n[8] Testing logout...")
logout_resp = client.post("/api/auth/logout", headers=pref_headers)
assert logout_resp.status_code == 200
print("✓ Logout successfully terminated session!")

print("\n==================================================")
print("     ALL AUTHENTICATION TESTS PASSED (100%)       ")
print("==================================================")
