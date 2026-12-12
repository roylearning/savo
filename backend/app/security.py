"""
SAVO — Security, Authentication, Rate Limiting, and SSRF Protection.
"""
import os
import time
import hmac
import socket
import ipaddress
from urllib.parse import urlparse
from typing import Optional, Tuple, Dict, List
from fastapi import Request, Header, Query, HTTPException

# Configurable server-side master API key
SAVO_API_KEY = os.environ.get("SAVO_API_KEY", "").strip()

# Rate limiting and threshold configurations
SAVO_RATE_LIMIT_PER_MINUTE = int(os.environ.get("SAVO_RATE_LIMIT_PER_MINUTE", "60"))
SAVO_MAX_DURATION_SECONDS = int(os.environ.get("SAVO_MAX_DURATION_SECONDS", "86400"))  # 24 hours max source duration
SAVO_MAX_CLIP_DURATION_SECONDS = int(os.environ.get("SAVO_MAX_CLIP_DURATION_SECONDS", "14400"))  # 4 hours max single clip
SAVO_MAX_QUEUE_ITEMS = int(os.environ.get("SAVO_MAX_QUEUE_ITEMS", "50"))
SAVO_MAX_BODY_BYTES = int(os.environ.get("SAVO_MAX_BODY_BYTES", "1048576"))  # 1 MB

# In-memory sliding window rate limiter: { client_ip: [timestamp, ...] }
_rate_limits: Dict[str, List[float]] = {}


def is_auth_enabled() -> bool:
    """Returns True if a server-side API secret is configured."""
    return bool(SAVO_API_KEY)


def verify_api_key(provided_key: Optional[str]) -> bool:
    """Constant-time comparison against configured server master secret."""
    if not is_auth_enabled():
        # Local development / single-user desktop mode without key configured
        return True
    if not provided_key or not isinstance(provided_key, str):
        return False
    return hmac.compare_digest(provided_key.strip(), SAVO_API_KEY)


def verify_token(provided_token: Optional[str], expected_token: Optional[str]) -> bool:
    """Constant-time comparison of two tokens."""
    if not provided_token or not expected_token:
        return False
    return hmac.compare_digest(provided_token.strip(), expected_token.strip())


def extract_credential(
    x_savo_api_key: Optional[str] = None,
    authorization: Optional[str] = None,
    api_key: Optional[str] = None,
    token: Optional[str] = None
) -> Optional[str]:
    """Extracts authentication credential from headers or query parameters."""
    if x_savo_api_key and x_savo_api_key.strip():
        return x_savo_api_key.strip()
    if authorization and authorization.strip():
        auth = authorization.strip()
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return auth
    if api_key and api_key.strip():
        return api_key.strip()
    if token and token.strip():
        return token.strip()
    return None


def require_api_key(
    x_savo_api_key: Optional[str] = Header(None, alias="X-SAVO-API-KEY"),
    authorization: Optional[str] = Header(None),
    api_key: Optional[str] = Query(None),
    token: Optional[str] = Query(None)
) -> bool:
    """
    FastAPI dependency enforcing API secret authentication when SAVO_API_KEY is configured.
    Allows backward-compatible unauthenticated access when SAVO_API_KEY is unset (local mode).
    """
    if not is_auth_enabled():
        return True

    cred = extract_credential(x_savo_api_key, authorization, api_key, token)
    if not cred or not verify_api_key(cred):
        raise HTTPException(
            status_code=401,
            detail="Unauthorized: Missing or invalid SAVO API secret.",
            headers={"WWW-Authenticate": "Bearer"}
        )
    return True


def check_rate_limit(request: Request) -> bool:
    """
    In-memory rate limiter per client IP.
    """
    client_ip = request.client.host if request.client else "unknown"
    now = time.time()
    cutoff = now - 60.0

    # Prune expired timestamps
    history = _rate_limits.get(client_ip, [])
    history = [t for t in history if t > cutoff]

    if len(history) >= SAVO_RATE_LIMIT_PER_MINUTE:
        _rate_limits[client_ip] = history
        raise HTTPException(
            status_code=429,
            detail="Too Many Requests: Rate limit exceeded. Please wait a moment before trying again.",
            headers={"Retry-After": "60"}
        )

    history.append(now)
    _rate_limits[client_ip] = history
    return True


def is_safe_public_url(url_str: str) -> Tuple[bool, str]:
    """
    Strict URL validator preventing SSRF (Server-Side Request Forgery) attacks.
    Restricts to HTTP/HTTPS and rejects loopback, private, link-local, multicast,
    and reserved IP ranges as well as internal network hostnames.
    """
    if not url_str or not isinstance(url_str, str):
        return False, "URL cannot be empty."

    try:
        parsed = urlparse(url_str.strip())
        if parsed.scheme not in {"http", "https"}:
            return False, f"Unsupported URL scheme: {parsed.scheme}. Only HTTP and HTTPS are permitted."

        if not parsed.netloc:
            return False, "URL netloc is missing or invalid."

        host = (parsed.hostname or "").strip().lower()
        if not host:
            return False, "URL hostname is missing."

        # Block explicit local/loopback and cloud internal domains
        blocked_names = {
            "localhost", "127.0.0.1", "0.0.0.0", "::1", "broadcasthost",
            "metadata.google.internal", "instance-data"
        }
        if host in blocked_names or host.endswith((".local", ".internal", ".localhost", ".lan")):
            return False, "Access to local or internal network destinations is prohibited."

        # Check IP literal directly
        try:
            ip = ipaddress.ip_address(host)
            if (
                ip.is_private or ip.is_loopback or ip.is_link_local
                or ip.is_multicast or ip.is_reserved
                or str(ip) in {"169.254.169.254", "100.100.100.200"}
            ):
                return False, f"Access to private or reserved IP address {ip} is prohibited."
        except ValueError:
            # Not an IP literal; hostname will be checked via DNS if resolvable
            pass

        # Check DNS resolution if available
        try:
            addr_info = socket.getaddrinfo(host, None)
            for res in addr_info:
                ip_str = res[4][0]
                try:
                    ip = ipaddress.ip_address(ip_str)
                    if (
                        ip.is_private or ip.is_loopback or ip.is_link_local
                        or ip.is_multicast or ip.is_reserved
                        or str(ip) in {"169.254.169.254", "100.100.100.200"}
                    ):
                        return False, f"Resolved destination IP {ip} is within a prohibited private range."
                except ValueError:
                    pass
        except (socket.gaierror, socket.error):
            # Offline or unresolvable in isolated test environment; proceed to yt-dlp validation
            pass

        return True, ""
    except Exception as e:
        return False, f"Invalid URL format: {str(e)}"


def sanitize_filename(name: str) -> str:
    """Removes path separators, null bytes, and dangerous characters from filenames."""
    if not name:
        return "download"
    clean = name.replace("\x00", "").replace("/", "_").replace("\\", "_")
    clean = "".join(c for c in clean if c.isprintable()).strip()
    return clean or "download"
