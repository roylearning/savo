"""
SAVO — Universal Media Downloader
FastAPI Application Entry Point
"""
from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse

from .database import init_db, SessionRepository, GoogleDriveRepository
from .google_drive import google_drive_service
from .queue_manager import queue_manager
from .routers import analyze, downloads, history, settings, system, auth, admin, clips, google_drive
from .security import SAVO_MAX_BODY_BYTES, is_auth_enabled, verify_api_key

_env_frontend_dist = os.environ.get("SAVO_FRONTEND_DIST", "").strip()
FRONTEND_DIST = Path(_env_frontend_dist).resolve() if _env_frontend_dist else Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Initialize SQLite DB and queue background processor
    init_db()
    GoogleDriveRepository.recover_interrupted_uploads()
    google_drive_service.set_broadcaster(queue_manager.broadcast)
    await queue_manager.start()
    yield
    # Shutdown: Stop queue processor and running tasks
    await queue_manager.stop()


app = FastAPI(
    title="SAVO",
    description="Universal Media Downloader — Save what you love.",
    version="1.0.0",
    lifespan=lifespan
)

# Dynamic CORS configuration
default_origins = [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "https://roylearning.github.io",
]
env_origins = os.environ.get("CORS_ORIGINS", "")
if env_origins:
    if env_origins.strip() == "*":
        allowed_origins = ["*"]
    else:
        for orig in env_origins.split(","):
            cleaned = orig.strip()
            if cleaned and cleaned not in default_origins:
                default_origins.append(cleaned)
        allowed_origins = default_origins
else:
    allowed_origins = default_origins

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Enforce request payload size limit to prevent Denial of Service
@app.middleware("http")
async def limit_request_size(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > SAVO_MAX_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Payload Too Large: Request body exceeds 1 MB limit."}
                )
        except ValueError:
            pass
    return await call_next(request)


# Lightweight health probe endpoint
@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "app": "SAVO"}

# Mount API routers
app.include_router(auth.router)
app.include_router(analyze.router)
app.include_router(downloads.router)
app.include_router(history.router)
app.include_router(settings.router)
app.include_router(system.router)
app.include_router(admin.router)
app.include_router(clips.router)
app.include_router(google_drive.router)


@app.websocket("/api/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    api_key: Optional[str] = None,
    token: Optional[str] = None,
    session_token: Optional[str] = None
):
    if is_auth_enabled():
        header_key = websocket.headers.get("x-savo-api-key")
        auth_header = websocket.headers.get("authorization", "")
        bearer_tok = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else None
        cookie_session = websocket.cookies.get("savo_session")
        t = token or session_token or bearer_tok or cookie_session
        is_valid_session = bool(t and SessionRepository.get(t))
        cred = api_key or header_key or bearer_tok
        is_master = bool(os.environ.get("SAVO_API_KEY", "").strip() and verify_api_key(cred))

        if not is_master and not is_valid_session:
            await websocket.close(code=4401, reason="Unauthorized: Valid account session or API secret required")
            return

    await queue_manager.register_ws(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        queue_manager.unregister_ws(websocket)
    except Exception:
        queue_manager.unregister_ws(websocket)


# Serve built frontend assets and SPA routes
if FRONTEND_DIST.exists() and (FRONTEND_DIST / "index.html").exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/")
    def serve_index():
        index_file = FRONTEND_DIST / "index.html"
        return HTMLResponse(content=index_file.read_text(encoding="utf-8"))

    @app.get("/{full_path:path}")
    def serve_static_or_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        target_file = FRONTEND_DIST / full_path
        if full_path and target_file.is_file():
            return FileResponse(target_file)
        index_file = FRONTEND_DIST / "index.html"
        return HTMLResponse(content=index_file.read_text(encoding="utf-8"))
else:
    @app.get("/")
    def root_dev_fallback():
        return {
            "name": "SAVO",
            "category": "Universal Media Downloader",
            "tagline": "Save what you love.",
            "version": "1.0.0",
            "status": "Running",
            "notice": "Frontend ready or can be built via 'npm run build' inside frontend/."
        }
