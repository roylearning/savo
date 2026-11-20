# SAVO — Universal Media Downloader

<p align="center">
  <strong>Save what you love.</strong>
</p>

<p align="center">
  A high-performance, privacy-first local media downloader and stream processor engineered with <strong>React</strong>, <strong>FastAPI</strong>, <strong>yt-dlp</strong>, and <strong>FFmpeg</strong>.
</p>

---

## Highlights

- **Universal Stream Engine**: Built upon `yt-dlp` and `FFmpeg` with dynamic binary resolution and modular architecture designed for seamless platform expansion.
- **Genuine Quality Assurance**: Precise resolution detection (4K 2160p, 2K 1440p, 1080p, 720p, audio-only). Never fakes or upscales unavailable quality.
- **Dual Processing Pipelines**:
  - **Original Quality Mode**: Direct stream selection and high-speed lossless container multiplexing without re-encoding.
  - **Editing Mode (NLE)**: Optimized for video editors (DaVinci Resolve, Premiere Pro, Final Cut). Automatically transcodes to standard H.264 video with clean 48kHz stereo AAC audio to prevent missing audio tracks and codec errors.
- **Live Progress & Stage Stepper**: Non-blocking asynchronous pipe queue providing live download percentage, downloaded size, transfer speed, ETA, stage indicators, and real-time backend activity logs via WebSockets.
- **Offline Media Library**: SQLite-backed history tracking titles, resolutions, file sizes, and timestamps, with one-click folder reveal in Windows Explorer.
- **100% Private & Local**: Zero cloud tracking, no accounts, no subscriptions, and strictly local address binding (`http://127.0.0.1:8000`).

---

## Architecture & Tech Stack

```
savo/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI entry point & SPA router
│   │   ├── config.py            # Dynamic binary detection & settings manager
│   │   ├── database.py          # SQLite schema & persistence
│   │   ├── engine.py            # Asynchronous yt-dlp & FFmpeg process runner
│   │   ├── queue_manager.py     # Download queue orchestrator & WebSocket hub
│   │   ├── schemas.py           # Pydantic models & validation
│   │   └── routers/             # Modular REST API endpoints
│   └── requirements.txt
├── frontend/
│   ├── src/                     # React + TypeScript + Tailwind CSS
│   ├── package.json
│   └── vite.config.ts
├── downloads/                   # Default local media output directory
├── run.py                       # Supervised local server runner with auto-browser launch
├── start.bat                    # One-click Windows starter
└── stop.bat                     # Graceful shutdown utility
```

- **Frontend**: React 19, TypeScript, Tailwind CSS, Vite, Lucide Icons.
- **Backend**: Python 3.10+, FastAPI, SQLite, WebSockets, Uvicorn.
- **Engine Core**: yt-dlp, FFmpeg, Node.js (for signature challenge interpretation).

---

## Prerequisites

1. **Python 3.10+** (Ensure Python is added to your system `PATH`).
2. **Node.js** (Recommended for YouTube signature algorithm solving).
3. **FFmpeg** (Accessible on system `PATH` or configured in Settings / `.env`).
4. **yt-dlp** (Accessible on system `PATH` or configured in Settings / `.env`).

---

## Quick Start (Windows)

The simplest way to run SAVO on Windows is using the included batch scripts:

1. Clone the repository:
   ```cmd
   git clone https://github.com/your-username/savo.git
   cd savo
   ```
2. Double-click or run `start.bat`:
   ```cmd
   start.bat
   ```
   *The launcher will automatically configure your virtual environment, verify dependencies, build the frontend dashboard if missing, launch the server, and open your browser at `http://127.0.0.1:8000`.*

3. To safely stop SAVO:
   ```cmd
   stop.bat
   ```

---

## Manual / Cross-Platform Setup

### 1. Build Frontend Dashboard

```bash
cd frontend
npm install
npm run build
cd ..
```

### 2. Configure Backend Virtual Environment

```bash
python -m venv .venv

# On Windows:
.venv\Scripts\activate
# On Linux/macOS:
source .venv/bin/activate

pip install -r backend/requirements.txt
```

### 3. Launch SAVO

```bash
python run.py
```

Navigate to: `http://127.0.0.1:8000`

---

## Configuration & Environment Variables

SAVO includes built-in auto-detection for installed tools. You can customize binary paths and storage locations either through the **Settings** view in the web UI or by copying `.env.example` to `.env`:

```env
# Custom binary paths (optional; auto-detected if left unset)
YTDLP_PATH=C:\tools\yt-dlp.exe
FFMPEG_PATH=C:\ffmpeg\bin\ffmpeg.exe
NODE_PATH=C:\Program Files\nodejs\node.exe

# Custom media storage directory
SAVO_DOWNLOAD_DIR=C:\Media\SAVO

# Local host & port
HOST=127.0.0.1
PORT=8000
```

---

## Future Expansion & Extensibility

SAVO's underlying engine is built around a decoupled provider architecture. While YouTube is the primary validated target, the extraction pipeline is modular to allow adding platform-specific extractors and metadata parsers (such as Instagram, TikTok, Vimeo, Twitter/X, and Facebook) in future updates.

---

## Disclaimer & Fair Use

SAVO is designed for downloading videos and audio that you own or have explicit authorization to download, personal backup, and fair-use archiving. Users are responsible for complying with all applicable copyright laws, platform terms of service, and local regulations.
