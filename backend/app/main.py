"""
SAVO — Universal Media Downloader
FastAPI Application Entry Point
"""
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, HTMLResponse

from .database import init_db
from .queue_manager import queue_manager
from .routers import analyze, downloads, history, settings, system

FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Initialize SQLite DB and queue background processor
    init_db()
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

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5173",
        "http://localhost:5173"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Lightweight health probe endpoint
@app.get("/health")
def health():
    return {"status": "ok"}

# Mount API routers
app.include_router(analyze.router)
app.include_router(downloads.router)
app.include_router(history.router)
app.include_router(settings.router)
app.include_router(system.router)


@app.websocket("/api/ws")
async def websocket_endpoint(websocket: WebSocket):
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
