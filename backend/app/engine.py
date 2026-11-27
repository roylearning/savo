"""
Execution engine wrapping yt-dlp and FFmpeg with safe argument handling,
real-time asynchronous progress tracking, stages, activity logs, and cancellation.
"""
import os
import sys
import re
import json
import queue
import shutil
import logging
import asyncio
import threading
import subprocess
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple, Callable

from .config import settings_manager, detect_ytdlp_path, detect_ffmpeg_path, detect_node_path
from .schemas import ResolutionOption, VideoMetadataResponse

logger = logging.getLogger("savo.engine")


def resolve_command_prefix(ytdlp_path: str) -> List[str]:
    """Resolve the executable command prefix safely without shell strings."""
    if " -m yt_dlp" in ytdlp_path or "-m yt_dlp" in ytdlp_path:
        return [sys.executable, "-m", "yt_dlp"]

    try:
        p = Path(ytdlp_path)
        if p.is_file():
            return [str(p)]
    except Exception:
        pass

    which_path = shutil.which(ytdlp_path)
    if which_path:
        return [which_path]

    detected = detect_ytdlp_path()
    if detected:
        if " -m yt_dlp" in detected or "-m yt_dlp" in detected:
            return [sys.executable, "-m", "yt_dlp"]
        try:
            p = Path(detected)
            if p.is_file():
                return [str(p)]
        except Exception:
            pass
        which_detected = shutil.which(detected)
        if which_detected:
            return [which_detected]

    return [sys.executable, "-m", "yt_dlp"]


def resolve_ffmpeg_path(ffmpeg_path: str) -> Optional[str]:
    """Resolve FFmpeg binary location."""
    try:
        p = Path(ffmpeg_path)
        if p.is_file():
            return str(p)
    except Exception:
        pass
    found = shutil.which(ffmpeg_path)
    if found:
        return found
    detected = detect_ffmpeg_path()
    if detected:
        return detected
    return None


def probe_media_metadata(file_path: Union[str, Path]) -> Dict[str, Any]:
    """
    Extracts deep media metadata using ffprobe:
    Container, video/audio codecs, width, height, fps, pix_fmt, duration,
    and HDR / Dolby Vision characteristics.
    """
    settings = settings_manager.get_all()
    ffmpeg_bin = resolve_ffmpeg_path(settings.get("ffmpeg_path"))
    ffprobe_bin = None
    if ffmpeg_bin:
        candidate = Path(ffmpeg_bin).parent / ("ffprobe.exe" if sys.platform == "win32" else "ffprobe")
        if candidate.is_file():
            ffprobe_bin = str(candidate)
    if not ffprobe_bin:
        ffprobe_bin = shutil.which("ffprobe") or shutil.which("ffprobe.exe") or "ffprobe"

    target_file = Path(file_path).resolve()
    if not target_file.exists():
        raise FileNotFoundError(f"Media file not found for inspection: {target_file}")

    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-show_format",
        "-show_streams",
        "-print_format", "json",
        str(target_file)
    ]

    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        )
        if res.returncode != 0:
            raise RuntimeError(f"FFprobe inspection failed: {res.stderr.strip()}")
        data = json.loads(res.stdout)
    except Exception as e:
        logger.error(f"Error probing media metadata on {target_file}: {e}")
        return {
            "container": target_file.suffix.lstrip(".").lower(),
            "width": None,
            "height": None,
            "resolution": "Unknown",
            "vcodec": "unknown",
            "acodec": "none",
            "fps": None,
            "pix_fmt": "unknown",
            "duration": 0.0,
            "has_audio": False,
            "is_hdr": False,
            "hdr_type": "SDR",
            "color_transfer": "unknown",
            "color_space": "unknown",
            "color_primaries": "unknown",
            "file_size": target_file.stat().st_size if target_file.exists() else 0
        }

    fmt = data.get("format", {})
    streams = data.get("streams", [])

    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    width = v_stream.get("width") if v_stream else None
    height = v_stream.get("height") if v_stream else None
    resolution = f"{width}x{height}" if width and height else "Unknown"

    fps_val = None
    if v_stream and v_stream.get("r_frame_rate"):
        r_fr = v_stream.get("r_frame_rate")
        try:
            if "/" in r_fr:
                num, den = r_fr.split("/")
                fps_val = round(float(num) / float(den), 2)
            else:
                fps_val = round(float(r_fr), 2)
        except Exception:
            fps_val = None

    vcodec = v_stream.get("codec_name", "unknown") if v_stream else "none"
    acodec = a_stream.get("codec_name", "none") if a_stream else "none"
    pix_fmt = v_stream.get("pix_fmt", "unknown") if v_stream else "unknown"

    try:
        duration_sec = float(fmt.get("duration") or (v_stream.get("duration") if v_stream else 0) or 0.0)
    except (ValueError, TypeError):
        duration_sec = 0.0

    color_transfer = v_stream.get("color_transfer", "") if v_stream else ""
    color_space = v_stream.get("color_space", "") if v_stream else ""
    color_primaries = v_stream.get("color_primaries", "") if v_stream else ""
    side_data_list = v_stream.get("side_data_list", []) if v_stream else []

    is_dovi = any("DOVI" in str(sd.get("side_data_type", "")) for sd in side_data_list)
    is_hdr10 = color_transfer == "smpte2084" or any("Mastering display" in str(sd.get("side_data_type", "")) for sd in side_data_list)
    is_hlg = color_transfer == "arib-std-b67"
    is_bt2020 = "bt2020" in color_primaries.lower() or "bt2020" in color_space.lower()

    if is_dovi:
        hdr_type = "Dolby Vision"
        is_hdr = True
    elif is_hdr10:
        hdr_type = "HDR10"
        is_hdr = True
    elif is_hlg:
        hdr_type = "HLG"
        is_hdr = True
    elif is_bt2020 or ("10" in pix_fmt):
        hdr_type = "Wide Gamut / 10-bit HDR"
        is_hdr = True
    else:
        hdr_type = "SDR"
        is_hdr = False

    container = fmt.get("format_name", target_file.suffix.lstrip(".").lower())

    return {
        "container": container,
        "width": width,
        "height": height,
        "resolution": resolution,
        "vcodec": vcodec,
        "acodec": acodec,
        "fps": fps_val,
        "pix_fmt": pix_fmt,
        "duration": duration_sec,
        "has_audio": bool(a_stream),
        "is_hdr": is_hdr,
        "hdr_type": hdr_type,
        "color_transfer": color_transfer,
        "color_space": color_space,
        "color_primaries": color_primaries,
        "file_size": target_file.stat().st_size if target_file.exists() else 0
    }


class EngineService:
    def __init__(self):
        self._active_processes: Dict[str, subprocess.Popen] = {}

    def is_running(self, download_id: str) -> bool:
        return download_id in self._active_processes

    def cancel_download(self, download_id: str) -> bool:
        proc = self._active_processes.get(download_id)
        if not proc:
            return False
        try:
            proc.terminate()
            try:
                proc.wait(timeout=2.0)
            except subprocess.TimeoutExpired:
                proc.kill()
            return True
        except Exception:
            return False
        finally:
            self._active_processes.pop(download_id, None)

    def test_binaries(self, ytdlp_custom: Optional[str] = None,
                      ffmpeg_custom: Optional[str] = None,
                      node_custom: Optional[str] = None) -> Dict[str, Any]:
        """Test the validity and versions of yt-dlp, FFmpeg, and Node.js synchronously."""
        settings = settings_manager.get_all()
        ytdlp_target = ytdlp_custom or settings["ytdlp_path"]
        ffmpeg_target = ffmpeg_custom or settings["ffmpeg_path"]
        node_target = node_custom or settings["node_path"]

        res = {
            "ytdlp_valid": False, "ytdlp_version": None, "ytdlp_error": None,
            "ffmpeg_valid": False, "ffmpeg_version": None, "ffmpeg_error": None,
            "node_valid": False, "node_version": None, "node_error": None
        }

        # 1. Test yt-dlp
        try:
            cmd = resolve_command_prefix(ytdlp_target) + ["--version"]
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
            if out.returncode == 0:
                res["ytdlp_valid"] = True
                res["ytdlp_version"] = out.stdout.strip()
            else:
                res["ytdlp_error"] = out.stderr.strip() or "Process exited with non-zero code."
        except Exception as e:
            res["ytdlp_error"] = str(e)

        # 2. Test FFmpeg
        try:
            ff_exe = resolve_ffmpeg_path(ffmpeg_target) or "ffmpeg"
            out = subprocess.run([ff_exe, "-version"], capture_output=True, text=True, timeout=5)
            if out.returncode == 0:
                first_line = out.stdout.splitlines()[0] if out.stdout else "FFmpeg OK"
                res["ffmpeg_valid"] = True
                res["ffmpeg_version"] = first_line
            else:
                res["ffmpeg_error"] = out.stderr.strip() or "FFmpeg exited with error."
        except Exception as e:
            res["ffmpeg_error"] = str(e)

        # 3. Test Node.js
        try:
            node_exe = shutil.which(node_target) or (node_target if Path(node_target).is_file() else None)
            if not node_exe:
                node_exe = detect_node_path() or "node"
            out = subprocess.run([node_exe, "--version"], capture_output=True, text=True, timeout=5)
            if out.returncode == 0:
                res["node_valid"] = True
                res["node_version"] = out.stdout.strip()
            else:
                res["node_error"] = out.stderr.strip() or "Node exited with error."
        except Exception as e:
            res["node_error"] = str(e)

        return res

    def analyze_url(self, url: str) -> VideoMetadataResponse:
        """Analyze a video URL and extract accurate format and metadata."""
        settings = settings_manager.get_all()
        ytdlp_cmd = resolve_command_prefix(settings["ytdlp_path"])
        ffmpeg_bin = resolve_ffmpeg_path(settings["ffmpeg_path"])

        args = ytdlp_cmd + [
            "--dump-single-json",
            "--no-playlist",
            "--skip-download",
            "--no-warnings"
        ]

        if ffmpeg_bin:
            args.extend(["--ffmpeg-location", ffmpeg_bin])

        args.append(url)

        try:
            result = subprocess.run(
                args,
                capture_output=True,
                text=True,
                timeout=45,
                encoding="utf-8",
                errors="replace"
            )
        except subprocess.TimeoutExpired:
            raise RuntimeError("URL analysis timed out after 45 seconds.")
        except Exception as e:
            raise RuntimeError(f"Failed to launch yt-dlp analyzer: {str(e)}")

        if result.returncode != 0:
            err = result.stderr.strip()
            raise RuntimeError(err or "Failed to analyze URL with yt-dlp")

        try:
            info = json.loads(result.stdout)
        except json.JSONDecodeError as e:
            raise RuntimeError(f"Invalid JSON returned from analyzer: {str(e)}")

        raw_formats = info.get("formats", [])
        available_heights = set()
        height_fps_map = {}
        height_size_map = {}

        for f in raw_formats:
            vcodec = f.get("vcodec")
            h = f.get("height")
            if h and vcodec and vcodec != "none":
                available_heights.add(h)
                fps = f.get("fps")
                if fps and (h not in height_fps_map or fps > height_fps_map[h]):
                    height_fps_map[h] = fps
                size = f.get("filesize") or f.get("filesize_approx")
                if size and (h not in height_size_map or size > height_size_map[h]):
                    height_size_map[h] = size

        resolutions: List[ResolutionOption] = []
        max_h = max(available_heights) if available_heights else None

        resolutions.append(ResolutionOption(
            label=f"Best Available ({max_h}p)" if max_h else "Best Available",
            value="best",
            height=max_h,
            fps=height_fps_map.get(max_h) if max_h else None,
            has_audio=True,
            estimated_size=height_size_map.get(max_h) if max_h else None,
            note="Original streams merged without unnecessary re-encoding"
        ))

        targets = [
            (2160, "4K (2160p)"),
            (1440, "2K (1440p)"),
            (1080, "1080p FHD"),
            (720, "720p HD"),
            (480, "480p SD"),
            (360, "360p Low")
        ]

        for target_h, label in targets:
            if any(h >= target_h for h in available_heights):
                actual_h = max((h for h in available_heights if h <= target_h), default=None)
                if actual_h:
                    resolutions.append(ResolutionOption(
                        label=label if actual_h == target_h else f"{label} (actual: {actual_h}p)",
                        value=str(target_h),
                        height=actual_h,
                        fps=height_fps_map.get(actual_h),
                        has_audio=True,
                        estimated_size=height_size_map.get(actual_h),
                        note=None
                    ))

        resolutions.append(ResolutionOption(
            label="Audio Only (MP3 / M4A / WAV)",
            value="audio",
            height=None,
            fps=None,
            has_audio=True,
            note="Extracted audio stream with high fidelity"
        ))

        duration = info.get("duration")
        duration_string = None
        if duration:
            mins, secs = divmod(int(duration), 60)
            hours, mins = divmod(mins, 60)
            if hours > 0:
                duration_string = f"{hours}:{mins:02d}:{secs:02d}"
            else:
                duration_string = f"{mins}:{secs:02d}"

        return VideoMetadataResponse(
            id=info.get("id", ""),
            url=url,
            title=info.get("title", "Unknown Title"),
            uploader=info.get("uploader") or info.get("channel"),
            channel=info.get("channel"),
            duration=duration,
            duration_string=duration_string,
            thumbnail=info.get("thumbnail"),
            view_count=info.get("view_count"),
            upload_date=info.get("upload_date"),
            available_resolutions=resolutions,
            raw_formats_count=len(raw_formats)
        )

    async def execute_download(
        self,
        download_id: str,
        url: str,
        selected_quality: str,
        download_mode: str,
        audio_format: str,
        on_progress: Callable[[float, str, str, str, str], None],
        on_stage: Callable[[str, str], None]
    ) -> Tuple[str, int]:
        """
        Asynchronously executes yt-dlp with real-time pipe reading, yielding
        control to the asyncio event loop so WebSocket messages are broadcasted instantly.
        """
        settings = settings_manager.get_all()
        base_download_dir = Path(settings["download_dir"])
        ytdlp_cmd = resolve_command_prefix(settings["ytdlp_path"])
        ffmpeg_bin = resolve_ffmpeg_path(settings["ffmpeg_path"])

        if download_mode == "editing":
            target_dir = base_download_dir / "Editing"
        elif download_mode == "audio" or selected_quality == "audio":
            target_dir = base_download_dir / "Audio"
        else:
            target_dir = base_download_dir / "Original"

        target_dir.mkdir(parents=True, exist_ok=True)
        output_template = str(target_dir / "%(title).200B [%(id)s].%(ext)s")

        args = list(ytdlp_cmd)
        args.extend([
            "--newline",
            "--no-playlist",
            "-o", output_template,
            "--no-mtime",
            "--max-filesize", "4G",
            "--match-filters", "!is_live",
            # Standard custom progress template for 100% predictable parsing
            "--progress-template", "download-progress:%(progress._percent_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s|%(progress._speed_str)s|%(progress._eta_str)s"
        ])

        if ffmpeg_bin:
            args.extend(["--ffmpeg-location", ffmpeg_bin])

        on_stage("preparing", "Initializing download parameters and streams...")

        if download_mode == "audio" or selected_quality == "audio":
            fmt = audio_format.lower() if audio_format in ["mp3", "m4a", "wav"] else "mp3"
            args.extend([
                "-x",
                "--audio-format", fmt,
                "--audio-quality", "0"
            ])
            on_stage("downloading_audio", f"Starting audio stream extraction in {fmt.upper()} format...")
        elif download_mode == "editing":
            if selected_quality == "best":
                format_selector = "bestvideo+bestaudio/best"
            else:
                try:
                    h = int(selected_quality)
                    format_selector = f"bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
                except ValueError:
                    format_selector = "bestvideo+bestaudio/best"

            args.extend([
                "-f", format_selector,
                "--recode-video", "mp4",
                "--postprocessor-args", "VideoConvertor:-c:v libx264 -pix_fmt yuv420p -preset fast -crf 18 -c:a aac -b:a 192k -ar 48000"
            ])
            on_stage("downloading_video", f"Downloading video and audio streams for DaVinci Resolve editing ({selected_quality})...")
        else:
            if selected_quality == "best":
                format_selector = "bestvideo+bestaudio/best"
            else:
                try:
                    h = int(selected_quality)
                    format_selector = f"bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
                except ValueError:
                    format_selector = "bestvideo+bestaudio/best"

            args.extend([
                "-f", format_selector,
                "--merge-output-format", "mp4"
            ])
            on_stage("downloading_video", f"Downloading best available streams for {selected_quality} quality...")

        args.append(url)

        # Regex fallback for standard progress
        progress_re = re.compile(
            r"\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*(\d+(?:\.\d+)?[kMGTP]?i?B)\s+at\s+(\d+(?:\.\d+)?[kMGTP]?i?B/s)\s+ETA\s+(\S+)"
        )
        custom_progress_re = re.compile(
            r"download-progress:\s*(\d+(?:\.\d+)?)%\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*(\S+)"
        )
        dest_re = re.compile(r"\[(?:download|Merger|ExtractAudio|VideoConvertor)\]\s+Destination:\s+(.+)")
        already_re = re.compile(r"\[download\]\s+(.+)\s+has already been downloaded")
        merge_re = re.compile(r"\[Merger\]\s+Merging formats into\s+(.+)")
        convert_re = re.compile(r"\[(?:VideoConvertor|ExtractAudio)\]")

        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1
        )
        self._active_processes[download_id] = proc

        # Thread queue for non-blocking pipe consumption
        line_queue = queue.Queue()
        stderr_lines = []

        def stdout_reader():
            try:
                for line in iter(proc.stdout.readline, ''):
                    line_queue.put(line)
            except Exception:
                pass
            finally:
                proc.stdout.close()

        def stderr_reader():
            try:
                for line in iter(proc.stderr.readline, ''):
                    stderr_lines.append(line)
            except Exception:
                pass
            finally:
                proc.stderr.close()

        t_out = threading.Thread(target=stdout_reader, daemon=True)
        t_err = threading.Thread(target=stderr_reader, daemon=True)
        t_out.start()
        t_err.start()

        final_dest: Optional[str] = None
        has_started_merging = False
        has_started_processing = False

        try:
            while proc.poll() is None or not line_queue.empty():
                try:
                    while True:
                        raw_line = line_queue.get_nowait()
                        line = raw_line.strip()
                        if not line:
                            continue

                        # Check destination
                        m_dest = dest_re.search(line)
                        if m_dest:
                            final_dest = m_dest.group(1).strip()
                            filename = Path(final_dest).name
                            if any(ext in filename.lower() for ext in [".m4a", ".webm", ".opus", ".mp3", ".wav"]) and not any(ext in filename.lower() for ext in [".mp4"]):
                                on_stage("downloading_audio", f"Downloading audio component: {filename}")
                            else:
                                on_stage("downloading_video", f"Writing stream target: {filename}")

                        m_already = already_re.search(line)
                        if m_already:
                            final_dest = m_already.group(1).strip()
                            on_stage("saving", f"File already present: {Path(final_dest).name}")

                        # Check Merger
                        m_merge = merge_re.search(line)
                        if m_merge and not has_started_merging:
                            has_started_merging = True
                            on_stage("merging", "Merging separate video and audio tracks with FFmpeg...")

                        # Check Video Convertor / Post-Processing
                        if convert_re.search(line) and not has_started_processing:
                            has_started_processing = True
                            on_stage("processing", "Running FFmpeg compatibility transcoding (H.264/AAC)...")

                        # Parse Custom Progress Template
                        m_cp = custom_progress_re.search(line)
                        if m_cp:
                            pct = float(m_cp.group(1))
                            dl_size = m_cp.group(2).strip()
                            total_size = m_cp.group(3).strip()
                            speed = m_cp.group(4).strip()
                            eta = m_cp.group(5).strip()
                            on_progress(pct, speed, eta, dl_size, total_size)
                            continue

                        # Parse Standard Progress Fallback
                        m_prog = progress_re.search(line)
                        if m_prog:
                            pct = float(m_prog.group(1))
                            total_size = m_prog.group(2).strip()
                            speed = m_prog.group(3).strip()
                            eta = m_prog.group(4).strip()
                            on_progress(pct, speed, eta, "", total_size)

                except queue.Empty:
                    # Yield to asyncio event loop so WebSockets and HTTP requests flow freely!
                    await asyncio.sleep(0.04)

        finally:
            self._active_processes.pop(download_id, None)

        if proc.returncode != 0:
            err_msg = "".join(stderr_lines).strip() or "Download process terminated with error."
            raise RuntimeError(err_msg)

        on_stage("saving", "Verifying output file integrity and finalizing metadata...")

        output_path: Optional[Path] = None
        if final_dest and Path(final_dest).exists():
            output_path = Path(final_dest)
        else:
            files = [f for f in target_dir.glob("*") if not f.name.endswith(".part") and not f.name.endswith(".ytdl")]
            if files:
                output_path = max(files, key=lambda f: f.stat().st_mtime)

        if not output_path or not output_path.exists():
            raise RuntimeError("Download finished but final output media file could not be verified on disk.")

        file_size = output_path.stat().st_size
        return (str(output_path), file_size)

    async def execute_clip(self, download_id: str, url: str, start_time: str, end_time: str,
                           cut_mode: str = "frame_accurate",
                           export_mode: str = "original",
                           output_format: str = "mp4",
                           selected_quality: str = "best",
                           on_progress: Optional[Callable[[float, str, str, str, str], None]] = None,
                           on_stage: Optional[Callable[[str, str], None]] = None) -> Tuple[str, int]:
        """
        Executes precision section cutting using yt-dlp --download-sections and FFmpeg.
        Supports:
          - Mode 1: Pure Stream Copy (Original Quality, zero re-encoding, maximum speed).
          - Mode 2: Frame-Accurate Cutting (Forces keyframes at cut boundaries).
          - Dual Export: Original Quality (stream preservation) vs Universal Compatibility (H.264/AAC MP4).
        """
        settings = settings_manager.get_all()
        ytdlp_cmd = resolve_command_prefix(settings["ytdlp_path"])
        ffmpeg_bin = resolve_ffmpeg_path(settings["ffmpeg_path"])

        base_download_dir = Path(settings["download_dir"])
        target_dir = base_download_dir / "Clips"
        target_dir.mkdir(parents=True, exist_ok=True)

        is_universal = (export_mode.lower().strip() == "universal")
        ext = "webm" if output_format.lower() == "webm" and not is_universal else "mp4"
        suffix_tag = " [clip-%(id)s] [compat-tmp].%(ext)s" if is_universal else " [clip-%(id)s].%(ext)s"
        output_template = str(target_dir / f"%(title).150B{suffix_tag}")

        # Format download-sections parameter: e.g. "*00:01:30-00:02:45"
        clean_start = start_time.strip().lstrip("*")
        clean_end = end_time.strip().lstrip("*")
        section_spec = f"*{clean_start}-{clean_end}"

        args = list(ytdlp_cmd)
        args.extend([
            "--newline",
            "--no-playlist",
            "-o", output_template,
            "--no-mtime",
            "--max-filesize", "4G",
            "--download-sections", section_spec,
            "--progress-template", "download-progress:%(progress._percent_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s|%(progress._speed_str)s|%(progress._eta_str)s"
        ])

        if ffmpeg_bin:
            args.extend(["--ffmpeg-location", ffmpeg_bin])

        if on_stage:
            on_stage("preparing", f"Configuring precision section cutter for {clean_start} to {clean_end}...")

        # Select stream resolution
        if selected_quality == "best":
            format_selector = "bestvideo+bestaudio/best"
        else:
            try:
                h = int(selected_quality)
                format_selector = f"bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
            except ValueError:
                format_selector = "bestvideo+bestaudio/best"

        args.extend(["-f", format_selector])

        # Processing Mode Selection
        if cut_mode == "stream_copy":
            # Mode 1: Original Quality / Stream Copy (Keyframe-aligned, 0 re-encoding, maximum speed)
            if on_stage:
                on_stage("cutting", "Extracting stream segment using pure stream-copy (zero re-encoding)...")
            if ext == "webm":
                args.extend(["--merge-output-format", "webm"])
            else:
                args.extend(["--merge-output-format", "mp4"])
        else:
            # Mode 2: Frame-Accurate Cutting (Forces keyframes at cut boundaries with FFmpeg)
            if on_stage:
                on_stage("cutting", "Extracting frame-accurate section with keyframe boundary correction...")
            args.append("--force-keyframes-at-cuts")
            if ext == "webm":
                args.extend(["--merge-output-format", "webm"])
            else:
                args.extend(["--merge-output-format", "mp4"])

        args.append(url)

        # Execute subprocess
        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        )
        self._active_processes[download_id] = proc

        line_queue: queue.Queue = queue.Queue()
        stderr_lines: List[str] = []

        def stdout_reader():
            try:
                for line in iter(proc.stdout.readline, ''):
                    line_queue.put(line)
            except Exception:
                pass
            finally:
                proc.stdout.close()

        def stderr_reader():
            try:
                for line in iter(proc.stderr.readline, ''):
                    stderr_lines.append(line)
            except Exception:
                pass
            finally:
                proc.stderr.close()

        t_out = threading.Thread(target=stdout_reader, daemon=True)
        t_err = threading.Thread(target=stderr_reader, daemon=True)
        t_out.start()
        t_err.start()

        final_dest: Optional[str] = None
        has_started_merging = False

        dest_re = re.compile(r"\[(?:download|Merger|ExtractAudio|VideoConvertor)\]\s+Destination:\s+(.+)")
        already_re = re.compile(r"\[download\]\s+(.+)\s+has already been downloaded")
        merge_re = re.compile(r"\[Merger\]\s+Merging formats into\s+(.+)")
        custom_progress_re = re.compile(
            r"download-progress:\s*(\d+(?:\.\d+)?)%\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*(\S+)"
        )
        progress_re = re.compile(
            r"\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*(\d+(?:\.\d+)?[kMGTP]?i?B)\s+at\s+(\d+(?:\.\d+)?[kMGTP]?i?B/s)\s+ETA\s+(\S+)"
        )

        try:
            while proc.poll() is None or not line_queue.empty():
                try:
                    while True:
                        raw_line = line_queue.get_nowait()
                        line = raw_line.strip()
                        if not line:
                            continue

                        m_dest = dest_re.search(line)
                        if m_dest:
                            final_dest = m_dest.group(1).strip()
                            if on_stage:
                                on_stage("writing_clip", f"Writing clip file: {Path(final_dest).name}")

                        m_already = already_re.search(line)
                        if m_already:
                            final_dest = m_already.group(1).strip()
                            if on_stage:
                                on_stage("saving", f"Clip file already present: {Path(final_dest).name}")

                        m_merge = merge_re.search(line)
                        if m_merge and not has_started_merging:
                            has_started_merging = True
                            if on_stage:
                                on_stage("merging", "Merging trimmed audio/video streams with FFmpeg...")

                        m_cp = custom_progress_re.search(line)
                        if m_cp and on_progress:
                            pct = float(m_cp.group(1))
                            dl_size = m_cp.group(2).strip()
                            total_size = m_cp.group(3).strip()
                            speed = m_cp.group(4).strip()
                            eta = m_cp.group(5).strip()
                            on_progress(pct, speed, eta, dl_size, total_size)
                            continue

                        m_prog = progress_re.search(line)
                        if m_prog and on_progress:
                            pct = float(m_prog.group(1))
                            total_size = m_prog.group(2).strip()
                            speed = m_prog.group(3).strip()
                            eta = m_prog.group(4).strip()
                            on_progress(pct, speed, eta, "", total_size)

                except queue.Empty:
                    await asyncio.sleep(0.04)

        finally:
            self._active_processes.pop(download_id, None)

        if proc.returncode != 0:
            err_msg = "".join(stderr_lines).strip() or "Clip cutter process exited with error."
            raise RuntimeError(err_msg)

        if on_stage:
            on_stage("saving", "Verifying clip integrity and finalizing output...")

        output_path: Optional[Path] = None
        if final_dest and Path(final_dest).exists():
            output_path = Path(final_dest)
        else:
            files = [f for f in target_dir.glob("*") if not f.name.endswith(".part") and not f.name.endswith(".ytdl")]
            if files:
                output_path = max(files, key=lambda f: f.stat().st_mtime)

        if not output_path or not output_path.exists():
            raise RuntimeError("Clip cutter finished but output file could not be verified on disk.")

        if is_universal:
            intermediate_file = output_path
            clean_stem = intermediate_file.stem.replace(" [compat-tmp]", "")
            final_universal_path = target_dir / f"{clean_stem} [universal].mp4"
            if final_universal_path == intermediate_file:
                final_universal_path = target_dir / f"{clean_stem}_universal.mp4"

            try:
                if on_stage:
                    on_stage("inspecting", "Inspecting downloaded streams and color space with FFprobe...")
                source_meta = probe_media_metadata(intermediate_file)

                # Determine Tone Mapping vs SDR
                if source_meta.get("is_hdr"):
                    hdr_t = source_meta.get("hdr_type", "HDR")
                    ct = source_meta.get("color_transfer") or "PQ/HLG"
                    if on_stage:
                        on_stage("transcoding", f"HDR source detected ({hdr_t}, {ct}). Tone mapping to compatible 8-bit SDR BT.709 H.264 (CRF 19)...")
                    vf_filter = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=reinhard:param=0.8:desat=0.5,zscale=t=bt709:m=bt709:r=limited,format=yuv420p"
                else:
                    if on_stage:
                        on_stage("transcoding", "Transcoding clip to Universal MP4 (H.264/AAC, yuv420p, +faststart)...")
                    vf_filter = "format=yuv420p"

                # Audio Stream handling
                if source_meta.get("has_audio"):
                    if source_meta.get("acodec") == "aac":
                        audio_cmd = ["-c:a", "copy"]
                    else:
                        audio_cmd = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
                else:
                    audio_cmd = ["-an"]

                transcode_cmd = [
                    ffmpeg_bin or "ffmpeg",
                    "-y",
                    "-i", str(intermediate_file),
                    "-vf", vf_filter,
                    "-c:v", "libx264",
                    "-crf", "19",
                    "-preset", "medium",
                    *audio_cmd,
                    "-movflags", "+faststart",
                    str(final_universal_path)
                ]

                proc_transcode = subprocess.Popen(
                    transcode_cmd,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
                )
                self._active_processes[download_id] = proc_transcode
                st_out, st_err = proc_transcode.communicate()

                # Fallback if zscale filter fails
                if proc_transcode.returncode != 0 and "zscale" in vf_filter:
                    logger.warning("Zscale filter unavailable or errored; applying standard tone mapping fallback...")
                    if on_stage:
                        on_stage("transcoding", "Applying standard tone mapping fallback...")
                    fallback_cmd = [
                        ffmpeg_bin or "ffmpeg",
                        "-y",
                        "-i", str(intermediate_file),
                        "-vf", "tonemap=clip,format=yuv420p",
                        "-c:v", "libx264",
                        "-crf", "19",
                        "-preset", "medium",
                        *audio_cmd,
                        "-movflags", "+faststart",
                        str(final_universal_path)
                    ]
                    proc_fallback = subprocess.Popen(
                        fallback_cmd,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
                    )
                    self._active_processes[download_id] = proc_fallback
                    st_out, st_err = proc_fallback.communicate()
                    proc_transcode = proc_fallback

                if proc_transcode.returncode != 0:
                    err_msg = (st_err or "").strip()[-400:] or "FFmpeg transcode failed."
                    raise RuntimeError(f"Universal Compatibility transcode error: {err_msg}")

                output_path = final_universal_path

            finally:
                self._active_processes.pop(download_id, None)
                try:
                    if intermediate_file.exists():
                        intermediate_file.unlink()
                except Exception as e:
                    logger.warning(f"Could not delete temporary clip {intermediate_file}: {e}")

            file_size = output_path.stat().st_size
            final_meta = probe_media_metadata(output_path)
            if on_stage:
                on_stage("verified", f"Universal Compatibility verified: {final_meta['resolution']} @ {final_meta['fps']}fps | H.264/{final_meta['acodec']} | pix_fmt: {final_meta['pix_fmt']} | MP4 (+faststart)")

        else:
            file_size = output_path.stat().st_size
            orig_meta = probe_media_metadata(output_path)
            if on_stage:
                on_stage("verified", f"Original Quality clip verified: {orig_meta['resolution']} @ {orig_meta['fps']}fps | Codec: {orig_meta['vcodec']}/{orig_meta['acodec']} | Container: {orig_meta['container']} | HDR: {orig_meta['hdr_type']}")

        return (str(output_path), file_size)


engine_service = EngineService()
