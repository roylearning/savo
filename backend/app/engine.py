"""
Execution engine wrapping yt-dlp and FFmpeg with safe argument handling,
real-time asynchronous progress tracking, stages, activity logs, and cancellation.
"""
import os
import sys
import re
import json
import time
import queue
import shutil
import logging
import asyncio
import threading
import subprocess
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple, Callable, Union, Set

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

from .config import settings_manager, detect_ytdlp_path, detect_ffmpeg_path, detect_node_path
from .schemas import ResolutionOption, VideoMetadataResponse

logger = logging.getLogger("savo.engine")


class WinJobObject:
    """
    Encapsulates a Windows Job Object configured with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE.
    When this job object is closed or terminated, the Windows kernel terminates
    the entire process tree (including child and grandchild processes such as ffmpeg
    spawned by yt-dlp) immediately.
    """
    def __init__(self):
        self.handle = None
        if sys.platform != "win32":
            return
        try:
            kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
            job = kernel32.CreateJobObjectW(None, None)
            if not job:
                logger.warning(f"CreateJobObjectW failed: error {ctypes.get_last_error()}")
                return
            self.handle = job

            class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
                _fields_ = [
                    ('PerProcessUserTimeLimit', wintypes.LARGE_INTEGER),
                    ('PerJobUserTimeLimit', wintypes.LARGE_INTEGER),
                    ('LimitFlags', wintypes.DWORD),
                    ('MinimumWorkingSetSize', ctypes.c_size_t),
                    ('MaximumWorkingSetSize', ctypes.c_size_t),
                    ('ActiveProcessLimit', wintypes.DWORD),
                    ('Affinity', ctypes.c_size_t),
                    ('PriorityClass', wintypes.DWORD),
                    ('SchedulingClass', wintypes.DWORD),
                ]
            class IO_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ('ReadOperationCount', ctypes.c_uint64),
                    ('WriteOperationCount', ctypes.c_uint64),
                    ('OtherOperationCount', ctypes.c_uint64),
                    ('ReadTransferCount', ctypes.c_uint64),
                    ('WriteTransferCount', ctypes.c_uint64),
                    ('OtherTransferCount', ctypes.c_uint64),
                ]
            class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
                _fields_ = [
                    ('BasicLimitInformation', JOBOBJECT_BASIC_LIMIT_INFORMATION),
                    ('IoInfo', IO_COUNTERS),
                    ('ProcessMemoryLimit', ctypes.c_size_t),
                    ('JobMemoryLimit', ctypes.c_size_t),
                    ('PeakProcessMemoryLimit', ctypes.c_size_t),
                    ('PeakJobMemoryLimit', ctypes.c_size_t),
                ]

            info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
            # 0x2000 = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            info.BasicLimitInformation.LimitFlags = 0x2000
            JobObjectExtendedLimitInformation = 9
            res = kernel32.SetInformationJobObject(
                self.handle,
                JobObjectExtendedLimitInformation,
                ctypes.byref(info),
                ctypes.sizeof(info)
            )
            if not res:
                err = ctypes.get_last_error()
                logger.warning(f"SetInformationJobObject failed: error {err}")
                kernel32.CloseHandle(self.handle)
                self.handle = None
        except Exception as e:
            logger.warning(f"Failed to initialize Windows Job Object: {e}")
            self.handle = None

    def assign_process(self, pid: int) -> bool:
        if sys.platform != "win32" or not self.handle:
            return False
        try:
            kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
            PROCESS_SET_QUOTA = 0x0100
            PROCESS_TERMINATE = 0x0001
            h_proc = kernel32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, False, pid)
            if not h_proc:
                logger.warning(f"OpenProcess({pid}) failed: error {ctypes.get_last_error()}")
                return False
            try:
                ok = bool(kernel32.AssignProcessToJobObject(self.handle, h_proc))
                if not ok:
                    logger.warning(f"AssignProcessToJobObject failed for PID {pid}: error {ctypes.get_last_error()}")
                return ok
            finally:
                kernel32.CloseHandle(h_proc)
        except Exception as e:
            logger.warning(f"Error assigning PID {pid} to Job Object: {e}")
            return False

    def terminate(self, exit_code: int = 1):
        if sys.platform == "win32" and self.handle:
            try:
                kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
                kernel32.TerminateJobObject(self.handle, exit_code)
            except Exception as e:
                logger.warning(f"Error terminating Job Object: {e}")

    def close(self):
        if sys.platform == "win32" and self.handle:
            try:
                kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
                kernel32.CloseHandle(self.handle)
            except Exception as e:
                logger.warning(f"Error closing Job Object handle: {e}")
            finally:
                self.handle = None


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

    # Extract individual stream durations for precision integrity checks
    v_duration_sec = 0.0
    a_duration_sec = 0.0
    if v_stream and v_stream.get("duration"):
        try:
            v_duration_sec = float(v_stream.get("duration"))
        except (ValueError, TypeError):
            pass
    if a_stream and a_stream.get("duration"):
        try:
            a_duration_sec = float(a_stream.get("duration"))
        except (ValueError, TypeError):
            pass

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
        "video_duration": v_duration_sec,
        "audio_duration": a_duration_sec,
        "has_audio": bool(a_stream),
        "is_hdr": is_hdr,
        "hdr_type": hdr_type,
        "color_transfer": color_transfer,
        "color_space": color_space,
        "color_primaries": color_primaries,
        "file_size": target_file.stat().st_size if target_file.exists() else 0
    }


def probe_clip_sync(file_path: Union[str, Path], ffmpeg_path_cfg: str = "ffmpeg") -> Dict[str, Any]:
    """
    Inspects video/audio stream start_time, first packet PTS/DTS/flags, and container codecs
    to detect negative pre-roll, edit-list offsets, or codecs (e.g. AV1/Opus in MP4) that
    cause A/V desync in Windows Media Player / Media Foundation.
    """
    ffprobe_bin = None
    if ffmpeg_path_cfg:
        candidate = Path(ffmpeg_path_cfg).parent / "ffprobe.exe"
        if candidate.is_file():
            ffprobe_bin = str(candidate)
    if not ffprobe_bin:
        ffprobe_bin = shutil.which("ffprobe") or shutil.which("ffprobe.exe") or "ffprobe"

    target_file = Path(file_path).resolve()
    result: Dict[str, Any] = {
        "vcodec": "none",
        "acodec": "none",
        "has_video": False,
        "has_audio": False,
        "v_start_time": None,
        "a_start_time": None,
        "v_pkt0_pts": None,
        "a_pkt0_pts": None,
        "v_pkt0_flags": "",
        "a_pkt0_flags": "",
        "av_offset_sec": 0.0,
        "has_negative_preroll": False,
        "needs_sync_fix": False,
        "reason": "ok",
    }
    if not target_file.is_file():
        return result

    cflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        res_s = subprocess.run(
            [ffprobe_bin, "-v", "error", "-show_entries", "stream=codec_type,codec_name,start_time", "-of", "json", str(target_file)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15, creationflags=cflags
        )
        if res_s.returncode == 0:
            s_data = json.loads(res_s.stdout or "{}").get("streams", [])
            vs = next((s for s in s_data if s.get("codec_type") == "video"), None)
            aus = next((s for s in s_data if s.get("codec_type") == "audio"), None)
            if vs:
                result["has_video"] = True
                result["vcodec"] = (vs.get("codec_name") or "unknown").lower()
                if vs.get("start_time") not in (None, "N/A"):
                    result["v_start_time"] = float(vs["start_time"])
            if aus:
                result["has_audio"] = True
                result["acodec"] = (aus.get("codec_name") or "unknown").lower()
                if aus.get("start_time") not in (None, "N/A"):
                    result["a_start_time"] = float(aus["start_time"])
    except Exception as e:
        logger.debug(f"probe_clip_sync stream probe error: {e}")

    def _first_packet(sel: str) -> Tuple[Optional[float], str]:
        try:
            r = subprocess.run(
                [ffprobe_bin, "-v", "error", "-select_streams", sel, "-show_entries", "packet=pts_time,flags", "-read_intervals", "%+#2", "-of", "json", str(target_file)],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15, creationflags=cflags
            )
            if r.returncode == 0:
                pkts = json.loads(r.stdout or "{}").get("packets", [])
                if pkts:
                    pts_raw = pkts[0].get("pts_time")
                    flags = str(pkts[0].get("flags") or "")
                    pts_val = float(pts_raw) if pts_raw not in (None, "N/A") else None
                    return pts_val, flags
        except Exception as exc:
            logger.debug(f"probe_clip_sync packet({sel}) probe error: {exc}")
        return None, ""

    if result["has_video"]:
        vp, vf = _first_packet("v:0")
        result["v_pkt0_pts"] = vp
        result["v_pkt0_flags"] = vf
    if result["has_audio"]:
        ap, af = _first_packet("a:0")
        result["a_pkt0_pts"] = ap
        result["a_pkt0_flags"] = af

    vp0 = result["v_pkt0_pts"]
    ap0 = result["a_pkt0_pts"]
    if ap0 is not None and ap0 < -0.08:
        result["has_negative_preroll"] = True
    if vp0 is not None and vp0 < -0.08:
        result["has_negative_preroll"] = True
    if vp0 is not None and ap0 is not None:
        result["av_offset_sec"] = round(abs(vp0 - ap0), 4)

    ext = target_file.suffix.lower()
    if ext == ".mp4" and result["has_video"] and result["has_audio"]:
        reasons = []
        if result["has_negative_preroll"]:
            reasons.append(f"negative_preroll(v={vp0},a={ap0})")
        if result["av_offset_sec"] > 0.12:
            reasons.append(f"av_offset={result['av_offset_sec']}s")
        if "D" in result["v_pkt0_flags"] or "D" in result["a_pkt0_flags"]:
            reasons.append(f"discard_flags(v={result['v_pkt0_flags']},a={result['a_pkt0_flags']})")
        if result["vcodec"] not in ("h264", "hevc") or result["acodec"] not in ("aac", "mp3", "alac"):
            reasons.append(f"wmp_compat_codecs({result['vcodec']}/{result['acodec']})")
        if reasons:
            result["needs_sync_fix"] = True
            result["reason"] = ", ".join(reasons)

    return result


def get_subprocess_creationflags() -> int:
    """Returns creation flags for Windows: no popup window and below normal priority."""
    flags = 0
    if sys.platform == "win32":
        flags |= subprocess.CREATE_NO_WINDOW
        flags |= subprocess.BELOW_NORMAL_PRIORITY_CLASS
    return flags


def get_optimal_ffmpeg_threads() -> int:
    """Computes a polite CPU thread count (max 8) so the desktop remains 100% fluid."""
    cpus = os.cpu_count() or 4
    return max(1, min(8, cpus - 2 if cpus > 4 else cpus))


class EngineService:
    def __init__(self):
        self._active_processes: Dict[str, subprocess.Popen] = {}
        self._active_jobs: Dict[str, WinJobObject] = {}
        self._active_temp_files: Dict[str, Set[Path]] = {}
        self._binary_cache: Optional[Dict[str, Any]] = None
        self._binary_cache_time: float = 0.0

    def register_job(self, download_id: str, proc: subprocess.Popen, job: Optional[WinJobObject] = None, temp_file: Optional[Path] = None):
        self._active_processes[download_id] = proc
        if job:
            self._active_jobs[download_id] = job
        if temp_file:
            if download_id not in self._active_temp_files:
                self._active_temp_files[download_id] = set()
            self._active_temp_files[download_id].add(temp_file)

    def is_running(self, download_id: str) -> bool:
        return download_id in self._active_processes

    def cancel_download(self, download_id: str) -> bool:
        proc = self._active_processes.get(download_id)
        job = self._active_jobs.get(download_id)
        if not proc and not job:
            return False

        logger.info(f"Terminating download task {download_id} (PID: {proc.pid if proc else 'N/A'})...")
        try:
            # 1. Terminate Job Object first if present (kills entire process tree including ffmpeg children)
            if job:
                job.terminate(exit_code=1)
                job.close()

            # 2. Terminate top-level process
            if proc:
                try:
                    proc.terminate()
                    try:
                        proc.wait(timeout=2.0)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=1.0)
                except Exception as e:
                    logger.debug(f"Process termination note: {e}")

            return True
        except Exception as e:
            logger.error(f"Error cancelling download {download_id}: {e}")
            return False
        finally:
            active_job = self._active_jobs.pop(download_id, None)
            if active_job:
                active_job.close()
            self._active_processes.pop(download_id, None)
            # Safely clean temporary files registered specifically for THIS cancelled job
            temp_files = self._active_temp_files.pop(download_id, set())
            for tf in temp_files:
                try:
                    if tf.exists() and tf.is_file():
                        tf.unlink()
                        logger.info(f"Cleaned job temporary file on cancellation: {tf}")
                except Exception as e:
                    logger.debug(f"Could not remove temp file {tf}: {e}")

    def test_binaries(self, ytdlp_custom: Optional[str] = None,
                      ffmpeg_custom: Optional[str] = None,
                      node_custom: Optional[str] = None,
                      force_refresh: bool = False) -> Dict[str, Any]:
        """Test the validity and versions of yt-dlp, FFmpeg, and Node.js with caching."""
        now = time.time()
        if not force_refresh and not ytdlp_custom and not ffmpeg_custom and not node_custom:
            if self._binary_cache and (now - self._binary_cache_time < 300):
                return self._binary_cache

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

        if not ytdlp_custom and not ffmpeg_custom and not node_custom:
            self._binary_cache = res
            self._binary_cache_time = now

        return res

    def _append_ytdlp_runtime_flags(self, args: List[str]) -> None:
        """Append configured Node.js runtime, EJS solver, and system CA compatibility when needed."""
        node_bin = detect_node_path()
        if node_bin:
            args.extend(["--js-runtimes", f"node:{node_bin}", "--remote-components", "ejs:github"])
        if os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE"):
            args.extend(["--compat-options", "no-certifi"])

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

        self._append_ytdlp_runtime_flags(args)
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
        source_has_audio = (
            any(f.get("acodec") and f.get("acodec") != "none" for f in raw_formats)
            if raw_formats else True
        )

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
            has_audio=source_has_audio,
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
                        has_audio=source_has_audio,
                        estimated_size=height_size_map.get(actual_h),
                        note=None
                    ))

        if source_has_audio:
            resolutions.append(ResolutionOption(
                label="Audio Only (MP3 / M4A / WAV)",
                value="audio",
                height=None,
                fps=None,
                has_audio=True,
                note="Extracted audio stream with high fidelity"
            ))

        duration = info.get("duration")
        is_live = bool(info.get("is_live"))
        was_live = bool(info.get("was_live"))
        live_status = info.get("live_status")
        duration_string = None
        if duration:
            mins, secs = divmod(int(duration), 60)
            hours, mins = divmod(mins, 60)
            if hours > 0:
                duration_string = f"{hours}:{mins:02d}:{secs:02d}"
            else:
                duration_string = f"{mins}:{secs:02d}"
        elif is_live:
            duration_string = "LIVE"

        # Extract enriched metadata for Analyzer views without breaking existing fields
        best_v = max(
            (f for f in raw_formats if f.get("vcodec") and f.get("vcodec") != "none"),
            key=lambda f: ((f.get("height") or 0), (f.get("tbr") or f.get("vbr") or 0)),
            default=None
        )
        best_a = max(
            (f for f in raw_formats if f.get("acodec") and f.get("acodec") != "none"),
            key=lambda f: (f.get("abr") or f.get("tbr") or 0),
            default=None
        )
        v_codec = best_v.get("vcodec") if best_v else info.get("vcodec")
        a_codec = best_a.get("acodec") if best_a else info.get("acodec")
        a_ch_raw = best_a.get("audio_channels") if best_a else info.get("audio_channels")
        audio_channels = None
        if a_ch_raw == 1:
            audio_channels = "Mono"
        elif a_ch_raw == 2:
            audio_channels = "Stereo"
        elif a_ch_raw:
            audio_channels = f"{a_ch_raw} ch"

        dyn_range = (best_v.get("dynamic_range") if best_v else None) or info.get("dynamic_range")
        color_space = dyn_range if dyn_range and dyn_range != "SDR" else (
            "SDR (Rec.709)" if dyn_range == "SDR" else None
        )
        w_val = best_v.get("width") if best_v else info.get("width")
        h_val = best_v.get("height") if best_v else info.get("height")
        aspect_ratio = None
        if w_val and h_val:
            import math
            g = math.gcd(int(w_val), int(h_val))
            aspect_ratio = f"{int(w_val) // g}:{int(h_val) // g}"

        subs_dict = info.get("subtitles") or {}
        subtitles = sorted([str(k).upper() for k in subs_dict.keys() if k and k != "live_chat"])[:12]

        v_bitrates_kbps = [
            float(f.get("tbr") or f.get("vbr") or 0)
            for f in raw_formats
            if f.get("vcodec") and f.get("vcodec") != "none" and (f.get("tbr") or f.get("vbr"))
        ]
        avg_bitrate_mbps = None
        peak_bitrate_mbps = None
        bitrate_curve = None
        if best_v and (best_v.get("tbr") or best_v.get("vbr")):
            avg_kbps = float(best_v.get("tbr") or best_v.get("vbr"))
            avg_bitrate_mbps = round(avg_kbps / 1000.0, 2)
            peak_kbps = max(v_bitrates_kbps) if v_bitrates_kbps else avg_kbps
            peak_bitrate_mbps = round(peak_kbps / 1000.0, 2)
            bitrate_curve = [
                {
                    "label": f"{f.get('height')}p" if f.get("height") else (f.get("format_id") or "stream"),
                    "bitrateMbps": round(float(f.get("tbr") or f.get("vbr")) / 1000.0, 2),
                }
                for f in sorted(
                    (f for f in raw_formats if f.get("vcodec") and f.get("vcodec") != "none" and (f.get("tbr") or f.get("vbr"))),
                    key=lambda x: (x.get("height") or 0)
                )[-8:]
            ]

        raw_desc = info.get("description")
        description = raw_desc.strip()[:600] if isinstance(raw_desc, str) and raw_desc.strip() else None

        return VideoMetadataResponse(
            id=info.get("id", ""),
            url=url,
            title=info.get("title", "Unknown Title"),
            uploader=info.get("uploader") or info.get("channel"),
            channel=info.get("channel"),
            duration=int(duration) if duration is not None else None,
            duration_string=duration_string,
            is_live=is_live,
            was_live=was_live,
            live_status=live_status,
            thumbnail=info.get("thumbnail"),
            view_count=info.get("view_count"),
            upload_date=info.get("upload_date"),
            available_resolutions=resolutions,
            raw_formats_count=len(raw_formats),
            codec=v_codec if v_codec and v_codec != "none" else None,
            audio_codec=a_codec if a_codec and a_codec != "none" else None,
            audio_channels=audio_channels,
            color_space=color_space,
            aspect_ratio=aspect_ratio,
            subtitles=subtitles,
            description=description,
            avg_bitrate_mbps=avg_bitrate_mbps,
            peak_bitrate_mbps=peak_bitrate_mbps,
            bitrate_curve=bitrate_curve,
        )

    async def execute_download(
        self,
        download_id: str,
        url: str,
        selected_quality: str,
        download_mode: str,
        audio_format: str,
        on_progress: Callable[[float, str, str, str, str], None],
        on_stage: Callable[[str, str], None],
        video_format: str = "mp4"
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
            "--retries", "10",
            "--fragment-retries", "10",
            "--abort-on-unavailable-fragments",
            # Standard custom progress template for 100% predictable parsing
            "--progress-template", "download-progress:%(progress._percent_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s|%(progress._speed_str)s|%(progress._eta_str)s"
        ])

        if ffmpeg_bin:
            args.extend(["--ffmpeg-location", ffmpeg_bin])

        on_stage("preparing", "Initializing download parameters and streams...")

        if download_mode == "audio" or selected_quality == "audio":
            fmt = audio_format.lower() if audio_format.lower() in ["mp3", "m4a", "wav", "flac"] else "mp3"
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

            v_fmt = (video_format or "mp4").lower().strip()
            if v_fmt not in {"mp4", "mkv", "webm"}:
                v_fmt = "mp4"
            args.extend([
                "-f", format_selector,
                "--merge-output-format", v_fmt
            ])
            on_stage("downloading_video", f"Downloading best available streams for {selected_quality} quality ({v_fmt.upper()})...")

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

        # Append configured Node.js runtime, EJS solver, and SSL CA compatibility
        self._append_ytdlp_runtime_flags(args)

        proc_env = os.environ.copy()
        proc_env["PYTHONIOENCODING"] = "utf-8"
        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=proc_env,
            creationflags=get_subprocess_creationflags()
        )
        job = WinJobObject()
        job.assign_process(proc.pid)
        self.register_job(download_id, proc, job=job)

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
            t_out.join(timeout=1.5)
            t_err.join(timeout=1.5)
            active_job = self._active_jobs.pop(download_id, None)
            if active_job:
                active_job.close()
            self._active_processes.pop(download_id, None)

        if proc.returncode != 0:
            raw_err = "".join(stderr_lines).strip()
            # Prefer the last ERROR line for concise, actionable feedback
            err_lines_only = [ln.strip() for ln in raw_err.splitlines() if ln.strip().startswith("ERROR:")]
            err_msg = err_lines_only[-1] if err_lines_only else (raw_err[-500:] or "Download process terminated with error.")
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

        # Post-download audio & video integrity verification
        final_meta = probe_media_metadata(output_path)
        if download_mode in ["video", "editing"] and final_meta.get("has_audio"):
            v_dur = final_meta.get("video_duration") or final_meta.get("duration") or 0.0
            a_dur = final_meta.get("audio_duration") or 0.0
            if v_dur > 10.0 and a_dur > 0.0:
                # If audio duration is truncated by more than 10 seconds or 20% compared to video
                if (v_dur - a_dur) > 10.0 and (a_dur / v_dur) < 0.85:
                    err = f"Incomplete audio stream detected (video: {v_dur:.1f}s, audio: {a_dur:.1f}s). Download truncated."
                    logger.error(err)
                    raise RuntimeError(err)

        file_size = output_path.stat().st_size
        return (str(output_path), file_size)

    async def _run_async_ffmpeg(
        self,
        download_id: str,
        cmd_list: List[str],
        clip_duration: float = 0.0,
        on_progress: Optional[Callable[[float, str, str, str, str], None]] = None,
    ) -> Tuple[int, str]:
        """Executes FFmpeg asynchronously with Win32 Job Object isolation and threaded pipe draining."""
        ffmpeg_time_re = re.compile(r"time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)")
        ffmpeg_speed_re = re.compile(r"speed=\s*([\d\.]+)x")
        ffmpeg_size_re = re.compile(r"size=\s*(\d+[kMGTP]?i?B)")

        def _parse_sec(ts: str) -> float:
            try:
                pts = ts.strip().split(":")
                if len(pts) == 3:
                    return float(pts[0]) * 3600 + float(pts[1]) * 60 + float(pts[2])
                if len(pts) == 2:
                    return float(pts[0]) * 60 + float(pts[1])
                return float(pts[0])
            except Exception:
                return 0.0

        p = subprocess.Popen(
            cmd_list,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            creationflags=get_subprocess_creationflags()
        )
        t_job = WinJobObject()
        t_job.assign_process(p.pid)
        self.register_job(download_id, p, job=t_job)

        err_lines: List[str] = []

        def r_err():
            try:
                for line in iter(p.stderr.readline, ""):
                    err_lines.append(line)
                    if on_progress and clip_duration > 0:
                        m_t = ffmpeg_time_re.search(line)
                        if m_t:
                            cur_sec = _parse_sec(m_t.group(1))
                            pct = round(min(99.0, (cur_sec / clip_duration) * 100), 1)
                            m_s = ffmpeg_speed_re.search(line)
                            m_sz = ffmpeg_size_re.search(line)
                            sp = f"{m_s.group(1)}x" if m_s else "1.0x"
                            sz = m_sz.group(1) if m_sz else ""
                            on_progress(pct, sp, "00:00", sz, sz)
            except Exception:
                pass
            finally:
                try:
                    p.stderr.close()
                except Exception:
                    pass

        def r_out():
            try:
                for _ in iter(p.stdout.readline, ""):
                    pass
            except Exception:
                pass
            finally:
                try:
                    p.stdout.close()
                except Exception:
                    pass

        t1 = threading.Thread(target=r_err, daemon=True)
        t2 = threading.Thread(target=r_out, daemon=True)
        t1.start()
        t2.start()

        try:
            while p.poll() is None:
                await asyncio.sleep(0.04)
            t1.join(timeout=1.0)
            t2.join(timeout=1.0)
            return p.returncode, "".join(err_lines)
        finally:
            a_job = self._active_jobs.pop(download_id, None)
            if a_job:
                a_job.close()
            self._active_processes.pop(download_id, None)

    def _has_nvenc(self, ffmpeg_bin: Optional[str]) -> bool:
        try:
            res_enc = subprocess.run(
                [ffmpeg_bin or "ffmpeg", "-encoders"],
                capture_output=True, text=True, timeout=5,
                creationflags=get_subprocess_creationflags()
            )
            return "h264_nvenc" in (res_enc.stdout or "")
        except Exception:
            return False

    async def _normalize_video_clip_av_sync(
        self,
        download_id: str,
        src_path: Path,
        dst_path: Path,
        clip_duration: float,
        source_meta: Dict[str, Any],
        ffmpeg_bin: Optional[str],
        scale_to_1080p: bool = False,
        cq_nvenc: str = "18",
        crf_x264: str = "18",
        on_stage: Optional[Callable[[str, str], None]] = None,
        on_progress: Optional[Callable[[float, str, str, str, str], None]] = None,
        input_pre_seek: Optional[float] = None,
        input_fine_seek: Optional[float] = None,
    ) -> Tuple[int, str]:
        """
        Produces a Windows Media Player + VLC synchronized MP4 (H.264 + AAC, CFR, non-negative PTS)
        using NVENC hardware acceleration when available with automatic libx264 CPU fallback.
        Never upscales lower-resolution video.
        """
        src_w = source_meta.get("width") or 1920
        src_h = source_meta.get("height") or 1080
        scale_clause = "scale='min(1920,iw)':-2:flags=lanczos," if (scale_to_1080p and (src_w > 1920 or src_h > 1080)) else ""

        if source_meta.get("is_hdr"):
            vf_filter = (
                f"{scale_clause}zscale=t=linear:npl=100,format=gbrpf32le,"
                "zscale=p=bt709,tonemap=tonemap=reinhard:param=0.8:desat=0.5,"
                "zscale=t=bt709:m=bt709:r=limited,format=yuv420p"
            )
        else:
            vf_filter = f"{scale_clause}format=yuv420p"

        if source_meta.get("has_audio"):
            audio_cmd = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", "aresample=async=1:first_pts=0"]
        else:
            audio_cmd = ["-an"]

        threads_arg = ["-threads", str(get_optimal_ffmpeg_threads())]
        if input_pre_seek is not None and input_fine_seek is not None:
            seek_args = [
                "-fflags", "+genpts",
                "-ss", f"{input_pre_seek:.3f}",
                "-i", str(src_path),
                "-ss", f"{input_fine_seek:.3f}",
                "-t", f"{clip_duration:.3f}",
            ]
        else:
            sync_info = probe_clip_sync(src_path, ffmpeg_bin or "ffmpeg")
            if sync_info.get("has_negative_preroll"):
                seek_args = [
                    "-fflags", "+genpts",
                    "-ss", "0.000",
                    "-i", str(src_path),
                    "-t", f"{clip_duration:.3f}",
                ]
            else:
                seek_args = ["-fflags", "+genpts", "-i", str(src_path)]

        common_tail = [
            "-fps_mode", "cfr",
            *threads_arg,
            *audio_cmd,
            "-avoid_negative_ts", "make_zero",
            "-movflags", "+faststart",
            str(dst_path),
        ]

        ret_code = -1
        st_err = ""
        has_nvenc = self._has_nvenc(ffmpeg_bin)

        if has_nvenc and not source_meta.get("is_hdr"):
            nvenc_cmd = [
                ffmpeg_bin or "ffmpeg", "-y", *seek_args,
                "-vf", vf_filter, "-c:v", "h264_nvenc", "-preset", "p4", "-cq", cq_nvenc,
                *common_tail,
            ]
            try:
                ret_code, st_err = await self._run_async_ffmpeg(download_id, nvenc_cmd, clip_duration, on_progress)
            except Exception as e:
                logger.warning(f"NVENC encoding attempt raised exception: {e}")
                ret_code = -1

        if ret_code != 0:
            try:
                if dst_path.exists():
                    dst_path.unlink()
            except Exception:
                pass
            cpu_cmd = [
                ffmpeg_bin or "ffmpeg", "-y", *seek_args,
                "-vf", vf_filter, "-c:v", "libx264", "-crf", crf_x264, "-preset", "medium",
                *common_tail,
            ]
            ret_code, st_err = await self._run_async_ffmpeg(download_id, cpu_cmd, clip_duration, on_progress)

            if ret_code != 0 and "zscale" in vf_filter:
                logger.warning("Zscale filter unavailable or errored; applying standard tone mapping fallback...")
                if on_stage:
                    on_stage("transcoding", "Applying standard tone mapping fallback...")
                try:
                    if dst_path.exists():
                        dst_path.unlink()
                except Exception:
                    pass
                fallback_cmd = [
                    ffmpeg_bin or "ffmpeg", "-y", *seek_args,
                    "-vf", f"{scale_clause}tonemap=clip,format=yuv420p",
                    "-c:v", "libx264", "-crf", crf_x264, "-preset", "medium",
                    *common_tail,
                ]
                ret_code, st_err = await self._run_async_ffmpeg(download_id, fallback_cmd, clip_duration, on_progress)

        return ret_code, st_err

    async def execute_clip(self, download_id: str, url: str, start_time: str, end_time: str,
                           cut_mode: str = "frame_accurate",
                           export_mode: str = "original",
                           output_format: str = "mp4",
                           selected_quality: str = "best",
                           media_type: str = "video",
                           on_progress: Optional[Callable[[float, str, str, str, str], None]] = None,
                           on_stage: Optional[Callable[[str, str], None]] = None) -> Tuple[str, int]:
        """
        Executes precision section cutting for both Video Clips and Audio-Only Clips
        using local media fast-path, yt-dlp --download-sections, and FFmpeg A/V sync normalization.
        """
        settings = settings_manager.get_all()
        ytdlp_cmd = resolve_command_prefix(settings["ytdlp_path"])
        ffmpeg_bin = resolve_ffmpeg_path(settings["ffmpeg_path"])

        base_download_dir = Path(settings["download_dir"])
        is_audio_only = (media_type or "video").lower().strip() == "audio" or (selected_quality or "").lower().strip() == "audio"
        target_dir = base_download_dir / ("Audio" if is_audio_only else "Clips")
        target_dir.mkdir(parents=True, exist_ok=True)

        is_universal = (export_mode.lower().strip() == "universal") and not is_audio_only
        if is_audio_only:
            raw_af = (output_format or "mp3").lower().strip()
            ext = raw_af if raw_af in {"mp3", "m4a", "wav", "flac"} else "mp3"
        else:
            raw_vf = (output_format or "mp4").lower().strip()
            ext = raw_vf if raw_vf in {"webm", "mkv"} and not is_universal else "mp4"

        clean_start = start_time.strip().lstrip("*")
        clean_end = end_time.strip().lstrip("*")

        def _to_seconds(t_str: str) -> float:
            try:
                parts = t_str.strip().split(":")
                if len(parts) == 3:
                    return float(parts[0]) * 3600 + float(parts[1]) * 60 + float(parts[2])
                elif len(parts) == 2:
                    return float(parts[0]) * 60 + float(parts[1])
                return float(parts[0])
            except Exception:
                return 0.0

        start_sec = _to_seconds(clean_start)
        end_sec = _to_seconds(clean_end)
        clip_duration = max(1.0, end_sec - start_sec)

        ts_start_tag = re.sub(r"[^0-9A-Za-z_-]", "-", clean_start)
        ts_end_tag = re.sub(r"[^0-9A-Za-z_-]", "-", clean_end)
        unique_tag = re.sub(r"[^0-9A-Za-z]", "", str(download_id or ""))[:8] or f"{int(time.time() * 1000) % 1000000:06d}"

        # Find full-length local source on disk (never reuse prior short [clip-] outputs)
        local_source_file: Optional[Path] = None
        vid = ""
        video_id_match = re.search(r"(?:v=|youtu\.be/|shorts/|embed/|live/)([a-zA-Z0-9_-]{11})", url)
        if video_id_match:
            vid = video_id_match.group(1)
            search_folders = ["Original", "Editing", "Audio"] if is_audio_only else ["Original", "Editing"]
            allowed_exts = {".mp4", ".mkv", ".webm", ".mov", ".m4a", ".mp3", ".opus", ".aac", ".wav"} if is_audio_only else {".mp4", ".mkv", ".webm", ".mov"}
            for search_folder in search_folders:
                cand_dir = base_download_dir / search_folder
                if cand_dir.exists():
                    for cand_file in cand_dir.glob(f"*{vid}*"):
                        if (
                            cand_file.is_file()
                            and "[clip-" not in cand_file.name
                            and cand_file.suffix.lower() in allowed_exts
                            and not cand_file.name.endswith((".part", ".ytdl", ".temp"))
                        ):
                            try:
                                cand_meta = probe_media_metadata(cand_file)
                                if is_audio_only:
                                    if cand_meta.get("has_audio"):
                                        local_source_file = cand_file
                                        break
                                else:
                                    cand_h = cand_meta.get("height") or 0
                                    if selected_quality != "best":
                                        try:
                                            req_h = int(selected_quality)
                                            if cand_h < req_h * 0.85:
                                                continue
                                        except ValueError:
                                            pass
                                    if cand_h > 0:
                                        if not is_universal and ext == "webm":
                                            v_ok = cand_meta.get("vcodec") in ("vp8", "vp9", "av1")
                                            a_ok = cand_meta.get("acodec") in ("opus", "vorbis", "none")
                                            if not (v_ok and a_ok):
                                                continue
                                        local_source_file = cand_file
                                        break
                            except Exception:
                                continue
                if local_source_file:
                    break

        # -------------------------------------------------------------
        # AUDIO-ONLY CLIP EXPORT BRANCH
        # -------------------------------------------------------------
        if is_audio_only:
            if not ffmpeg_bin:
                raise RuntimeError("FFmpeg is required for Audio-Only clip extraction.")

            def _audio_codec_args(src_acodec: str, target_fmt: str, allow_copy: bool = True) -> List[str]:
                if target_fmt == "mp3":
                    return ["-c:a", "libmp3lame", "-q:a", "0", "-ar", "44100", "-af", "aresample=async=1:first_pts=0"]
                if target_fmt == "wav":
                    return ["-c:a", "pcm_s16le", "-ar", "48000", "-af", "aresample=async=1:first_pts=0"]
                if target_fmt == "flac":
                    return ["-c:a", "flac", "-ar", "48000", "-af", "aresample=async=1:first_pts=0"]
                # M4A / AAC
                if allow_copy and (src_acodec or "").lower() == "aac":
                    return ["-c:a", "copy", "-movflags", "+faststart"]
                return ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", "aresample=async=1:first_pts=0", "-movflags", "+faststart"]

            audio_output_path: Optional[Path] = None
            section_spec = f"*{clean_start}-{clean_end}"

            if local_source_file and local_source_file.exists():
                if on_stage:
                    on_stage("preparing", f"Reusing local media source ({local_source_file.name}) for audio extraction...")
                clean_stem = re.sub(r"\s*\[(?:universal|compat-tmp)\]", "", local_source_file.stem)
                audio_output_path = target_dir / f"{clean_stem} [{ts_start_tag}_to_{ts_end_tag}] [clip-{vid}-{unique_tag}].{ext}"
                if download_id not in self._active_temp_files:
                    self._active_temp_files[download_id] = set()
                self._active_temp_files[download_id].add(audio_output_path)

                src_meta = probe_media_metadata(local_source_file)
                if not src_meta.get("has_audio"):
                    raise RuntimeError("The selected source media does not contain an audio track.")

                if on_stage:
                    on_stage("cutting", f"Extracting {ext.upper()} audio segment ({clean_start} to {clean_end})...")

                codec_args = _audio_codec_args(src_meta.get("acodec", ""), ext, allow_copy=(cut_mode == "stream_copy"))
                cmd = [
                    ffmpeg_bin, "-y", "-fflags", "+genpts",
                    "-ss", f"{start_sec:.3f}", "-i", str(local_source_file), "-t", f"{clip_duration:.3f}",
                    "-vn", "-sn", "-dn", *codec_args, "-avoid_negative_ts", "make_zero", str(audio_output_path)
                ]
                rc, err_txt = await self._run_async_ffmpeg(download_id, cmd, clip_duration, on_progress)
                if rc != 0 and "-c:a" in codec_args and "copy" in codec_args:
                    try:
                        if audio_output_path.exists():
                            audio_output_path.unlink()
                    except Exception:
                        pass
                    codec_args = _audio_codec_args("", ext, allow_copy=False)
                    cmd = [
                        ffmpeg_bin, "-y", "-fflags", "+genpts",
                        "-ss", f"{start_sec:.3f}", "-i", str(local_source_file), "-t", f"{clip_duration:.3f}",
                        "-vn", "-sn", "-dn", *codec_args, "-avoid_negative_ts", "make_zero", str(audio_output_path)
                    ]
                    rc, err_txt = await self._run_async_ffmpeg(download_id, cmd, clip_duration, on_progress)
                if rc != 0 or not audio_output_path.exists() or audio_output_path.stat().st_size == 0:
                    raise RuntimeError(f"Audio clip extraction failed: {(err_txt or '')[-300:]}")
            else:
                # Download strictly audio stream for the requested range via yt-dlp
                if on_stage:
                    on_stage("preparing", f"Fetching audio-only range ({clean_start} to {clean_end})...")
                raw_audio_tpl = str(target_dir / f"tmp_clip_audio_{download_id}_%(title).100B.%(ext)s")
                args = list(ytdlp_cmd) + [
                    "--newline", "--no-playlist", "-o", raw_audio_tpl, "--no-mtime",
                    "--max-filesize", "2G", "--retries", "10", "--fragment-retries", "10",
                    "--abort-on-unavailable-fragments", "--download-sections", section_spec,
                    "--print", "after_move:filepath",
                    "-f", "bestaudio[acodec!*=iamf]/bestaudio/best",
                    "--ffmpeg-location", ffmpeg_bin,
                ]
                optimal_threads = get_optimal_ffmpeg_threads()
                ca_env = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
                ca_flag = f'-ca_file "{ca_env.replace(chr(92), "/")}" ' if ca_env and os.path.isfile(ca_env) else ""
                args.extend(["--downloader-args", f"ffmpeg_i:{ca_flag}-threads {optimal_threads} -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5"])
                self._append_ytdlp_runtime_flags(args)
                args.append(url)

                proc_env = os.environ.copy()
                proc_env["PYTHONIOENCODING"] = "utf-8"
                proc = subprocess.Popen(
                    args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    text=True, encoding="utf-8", errors="replace", bufsize=1,
                    env=proc_env, creationflags=get_subprocess_creationflags()
                )
                job = WinJobObject()
                job.assign_process(proc.pid)
                self.register_job(download_id, proc, job=job)
                stderr_lines_a: List[str] = []
                stdout_lines_a: List[str] = []

                def _ra_out():
                    try:
                        for ln in iter(proc.stdout.readline, ""):
                            stdout_lines_a.append(ln.strip())
                    except Exception:
                        pass
                    finally:
                        proc.stdout.close()

                def _ra_err():
                    try:
                        for ln in iter(proc.stderr.readline, ""):
                            stderr_lines_a.append(ln)
                    except Exception:
                        pass
                    finally:
                        proc.stderr.close()

                t_ao = threading.Thread(target=_ra_out, daemon=True)
                t_ae = threading.Thread(target=_ra_err, daemon=True)
                t_ao.start()
                t_ae.start()
                try:
                    while proc.poll() is None:
                        await asyncio.sleep(0.05)
                    t_ao.join(timeout=1.5)
                    t_ae.join(timeout=1.5)
                finally:
                    aj = self._active_jobs.pop(download_id, None)
                    if aj:
                        aj.close()
                    self._active_processes.pop(download_id, None)

                if proc.returncode != 0:
                    raise RuntimeError("".join(stderr_lines_a).strip()[-400:] or "Audio section download failed.")

                raw_audio_file: Optional[Path] = None
                for ln in reversed(stdout_lines_a):
                    if ln and Path(ln).is_file():
                        raw_audio_file = Path(ln)
                        break
                if not raw_audio_file:
                    cands = [f for f in target_dir.glob(f"tmp_clip_audio_{download_id}_*") if f.is_file() and not f.name.endswith((".part", ".ytdl"))]
                    if cands:
                        raw_audio_file = max(cands, key=lambda f: f.stat().st_mtime)
                if not raw_audio_file or not raw_audio_file.exists():
                    raise RuntimeError("Audio download completed but temporary audio file was not found.")

                try:
                    prefix = f"tmp_clip_audio_{download_id}_"
                    raw_title = raw_audio_file.stem[len(prefix):] if raw_audio_file.stem.startswith(prefix) else raw_audio_file.stem
                    raw_title = raw_title or "Audio Clip"
                    id_part = vid or "clip"
                    audio_output_path = target_dir / f"{raw_title} [{ts_start_tag}_to_{ts_end_tag}] [clip-{id_part}-{unique_tag}].{ext}"
                    if download_id not in self._active_temp_files:
                        self._active_temp_files[download_id] = set()
                    self._active_temp_files[download_id].add(audio_output_path)

                    if on_stage:
                        on_stage("transcoding", f"Finalizing {ext.upper()} audio clip (zero video track)...")

                    raw_meta = probe_media_metadata(raw_audio_file)
                    raw_sync = probe_clip_sync(raw_audio_file, ffmpeg_bin)
                    has_neg = bool(raw_sync.get("has_negative_preroll"))
                    allow_direct_copy = (ext == "m4a" and raw_meta.get("acodec") == "aac" and not has_neg)
                    codec_args = _audio_codec_args(raw_meta.get("acodec", ""), ext, allow_copy=allow_direct_copy)
                    seek_in = ["-fflags", "+genpts", "-ss", "0.000", "-i", str(raw_audio_file), "-t", f"{clip_duration:.3f}"] if has_neg else ["-fflags", "+genpts", "-i", str(raw_audio_file), "-t", f"{clip_duration:.3f}"]

                    cmd = [ffmpeg_bin, "-y", *seek_in, "-vn", "-sn", "-dn", *codec_args, "-avoid_negative_ts", "make_zero", str(audio_output_path)]
                    rc, err_txt = await self._run_async_ffmpeg(download_id, cmd, clip_duration, on_progress)
                    if rc != 0 and "copy" in codec_args:
                        try:
                            if audio_output_path.exists():
                                audio_output_path.unlink()
                        except Exception:
                            pass
                        codec_args = _audio_codec_args("", ext, allow_copy=False)
                        cmd = [ffmpeg_bin, "-y", *seek_in, "-vn", "-sn", "-dn", *codec_args, "-avoid_negative_ts", "make_zero", str(audio_output_path)]
                        rc, err_txt = await self._run_async_ffmpeg(download_id, cmd, clip_duration, on_progress)
                    if rc != 0 or not audio_output_path.exists() or audio_output_path.stat().st_size == 0:
                        raise RuntimeError(f"Audio clip conversion failed: {(err_txt or '')[-300:]}")
                finally:
                    try:
                        raw_audio_file.unlink(missing_ok=True)
                    except Exception:
                        pass

            # Validate audio-only output: audio stream present, zero video stream, non-truncated duration
            final_a_meta = probe_media_metadata(audio_output_path)
            if final_a_meta.get("width") is not None or final_a_meta.get("vcodec") not in ("none", "unknown", None):
                raise RuntimeError(f"Audio-only validation failed: unexpected video stream detected ({final_a_meta.get('vcodec')}).")
            if not final_a_meta.get("has_audio"):
                raise RuntimeError("Audio-only validation failed: output file contains no audio stream.")
            actual_a_dur = final_a_meta.get("audio_duration") or final_a_meta.get("duration") or 0.0
            if clip_duration > 5.0 and actual_a_dur < clip_duration * 0.75:
                raise RuntimeError(f"Audio-only clip duration mismatch: expected ~{clip_duration:.1f}s, got {actual_a_dur:.1f}s.")

            if on_progress:
                on_progress(100.0, "done", "00:00", "", "")
            if on_stage:
                on_stage("verified", f"Audio-Only clip verified: {ext.upper()} ({final_a_meta.get('acodec')}), {actual_a_dur:.1f}s, no video stream")
            return (str(audio_output_path), audio_output_path.stat().st_size)

        # Regex aliases for local video cut progress
        ffmpeg_time_re = re.compile(r"time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)")
        ffmpeg_speed_re = re.compile(r"speed=\s*([\d\.]+)x")
        ffmpeg_size_re = re.compile(r"size=\s*(\d+[kMGTP]?i?B)")

        # -------------------------------------------------------------
        # STEP 1: Fast Local Media Detection (Video Clips)
        # -------------------------------------------------------------
        local_cut_ok = False
        output_path: Optional[Path] = None

        if local_source_file and local_source_file.exists() and ffmpeg_bin:
            logger.info(f"Local source file detected for clip ({local_source_file.name}). Performing fast local FFmpeg cut.")
            if on_stage:
                on_stage("preparing", f"Using existing downloaded video on disk ({local_source_file.name})...")

            clean_stem = local_source_file.stem
            clean_stem = re.sub(r"\s*\[(?:universal|compat-tmp)\]", "", clean_stem)
            clip_filename = f"{clean_stem} [{ts_start_tag}_to_{ts_end_tag}] [clip-{vid}-{unique_tag}].{ext}"
            clip_output_path = target_dir / clip_filename

            if on_stage:
                on_stage("cutting", f"Extracting {clean_start} to {clean_end} directly from local media...")

            output_path = clip_output_path

            # For Universal Compatibility, transcode directly in a single synchronized pass from local source
            if is_universal:
                final_universal_path = target_dir / f"{clean_stem} [{ts_start_tag}_to_{ts_end_tag}] [clip-{vid}-{unique_tag}] [universal].mp4"
                if download_id not in self._active_temp_files:
                    self._active_temp_files[download_id] = set()
                self._active_temp_files[download_id].add(final_universal_path)

                source_meta = probe_media_metadata(local_source_file)
                if source_meta.get("is_hdr") and on_stage:
                    hdr_t = source_meta.get("hdr_type", "HDR")
                    ct = source_meta.get("color_transfer") or "PQ/HLG"
                    on_stage("transcoding", f"HDR source detected ({hdr_t}, {ct}). Tone mapping to compatible 8-bit SDR BT.709 H.264...")
                elif on_stage:
                    on_stage("transcoding", "Transcoding frame-accurate clip to Universal MP4 (H.264/AAC, CFR, yuv420p, +faststart)...")

                pre_seek = max(0.0, start_sec - 5.0)
                fine_seek = max(0.0, start_sec - pre_seek)
                ret_code, st_err = await self._normalize_video_clip_av_sync(
                    download_id=download_id,
                    src_path=local_source_file,
                    dst_path=final_universal_path,
                    clip_duration=clip_duration,
                    source_meta=source_meta,
                    ffmpeg_bin=ffmpeg_bin,
                    scale_to_1080p=True,
                    cq_nvenc="21",
                    crf_x264="19",
                    on_stage=on_stage,
                    on_progress=on_progress,
                    input_pre_seek=pre_seek,
                    input_fine_seek=fine_seek,
                )

                if ret_code == 0 and final_universal_path.exists() and final_universal_path.stat().st_size > 0:
                    output_path = final_universal_path
                    local_cut_ok = True
                else:
                    logger.warning(f"Local universal transcode failed ({(st_err or '')[-250:]}). Falling back to remote stream cut.")
            else:
                local_cut_cmd = [
                    ffmpeg_bin,
                    "-y",
                    "-fflags", "+genpts",
                    "-ss", clean_start,
                    "-i", str(local_source_file),
                    "-t", str(clip_duration),
                    "-c", "copy",
                    "-avoid_negative_ts", "make_zero",
                    "-movflags", "+faststart",
                    str(clip_output_path)
                ]
                rc_loc, err_loc = await self._run_async_ffmpeg(download_id, local_cut_cmd, clip_duration, on_progress)

                if rc_loc != 0 or not clip_output_path.exists() or clip_output_path.stat().st_size == 0:
                    err_msg = (err_loc or "").strip() or "Local FFmpeg cut failed."
                    logger.warning(f"Local cut failed ({err_msg}). Falling back to remote stream cut.")
                    try:
                        if clip_output_path.exists():
                            clip_output_path.unlink()
                    except Exception:
                        pass
                else:
                    # Check A/V sync compatibility for MP4 Original Quality clips
                    sync_info = probe_clip_sync(clip_output_path, ffmpeg_bin)
                    if ext == "mp4" and sync_info.get("needs_sync_fix"):
                        logger.info(f"Local original clip sync check triggered compatibility pass: {sync_info.get('reason')}")
                        if on_stage:
                            on_stage("transcoding", "Aligning A/V timestamps at native resolution for Windows Media Player compatibility...")
                        src_meta = probe_media_metadata(local_source_file)
                        synced_path = clip_output_path.with_name(f"{clip_output_path.stem}_synced.mp4")
                        pre_seek = max(0.0, start_sec - 5.0)
                        fine_seek = max(0.0, start_sec - pre_seek)
                        rc_fix, err_fix = await self._normalize_video_clip_av_sync(
                            download_id=download_id,
                            src_path=local_source_file,
                            dst_path=synced_path,
                            clip_duration=clip_duration,
                            source_meta=src_meta,
                            ffmpeg_bin=ffmpeg_bin,
                            scale_to_1080p=False,
                            cq_nvenc="18",
                            crf_x264="18",
                            on_stage=on_stage,
                            on_progress=on_progress,
                            input_pre_seek=pre_seek,
                            input_fine_seek=fine_seek,
                        )
                        if rc_fix == 0 and synced_path.exists() and synced_path.stat().st_size > 0:
                            clip_output_path.unlink(missing_ok=True)
                            synced_path.replace(clip_output_path)
                        else:
                            synced_path.unlink(missing_ok=True)
                            logger.warning(f"Local A/V sync normalization failed ({(err_fix or '')[-200:]}), keeping raw stream copy.")
                    local_cut_ok = True
                    output_path = clip_output_path

            if local_cut_ok:
                if on_stage:
                    on_stage("saving", "Verifying clip integrity and finalizing output...")
                if on_progress:
                    on_progress(100.0, "done", "00:00", "", "")

                final_meta = probe_media_metadata(output_path)
                if final_meta.get("has_audio"):
                    v_dur = final_meta.get("video_duration") or final_meta.get("duration") or 0.0
                    a_dur = final_meta.get("audio_duration") or 0.0
                    if v_dur > 10.0 and a_dur > 0.0 and (v_dur - a_dur) > 10.0 and (a_dur / v_dur) < 0.85:
                        err = f"Incomplete audio stream detected in clip (video: {v_dur:.1f}s, audio: {a_dur:.1f}s)."
                        logger.error(err)
                        raise RuntimeError(err)

                if on_stage:
                    mode_desc = "Universal Compatibility" if is_universal else "Original Quality"
                    on_stage("verified", f"{mode_desc} clip verified: {final_meta['resolution']} @ {final_meta['fps']}fps | Codec: {final_meta['vcodec']}/{final_meta['acodec']} | Container: {final_meta['container']}")

                file_size = output_path.stat().st_size
                return (str(output_path), file_size)

        # -------------------------------------------------------------
        # STEP 2: Remote Stream Section Cut via yt-dlp
        # -------------------------------------------------------------
        compat_part = " [compat-tmp]" if is_universal else ""
        suffix_tag = f" [{ts_start_tag}_to_{ts_end_tag}] [clip-%(id)s-{unique_tag}]{compat_part}.%(ext)s"
        output_template = str(target_dir / f"%(title).130B{suffix_tag}")
        section_spec = f"*{clean_start}-{clean_end}"

        args = list(ytdlp_cmd)
        args.extend([
            "--newline",
            "--no-playlist",
            "-o", output_template,
            "--no-mtime",
            "--max-filesize", "4G",
            "--retries", "10",
            "--fragment-retries", "10",
            "--abort-on-unavailable-fragments",
            "--download-sections", section_spec,
            "--print", "after_move:filepath",
            "--progress-template", "download-progress:%(progress._percent_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s|%(progress._speed_str)s|%(progress._eta_str)s"
        ])

        if ffmpeg_bin:
            args.extend(["--ffmpeg-location", ffmpeg_bin])

        if on_stage:
            on_stage("preparing", f"Configuring precision section cutter for {clean_start} to {clean_end}...")

        # Select stream resolution (prefer standard AAC/Opus audio over experimental IAMF)
        if selected_quality == "best":
            format_selector = "bestvideo+bestaudio[acodec!*=iamf]/bestvideo+bestaudio/best"
        else:
            try:
                h = int(selected_quality)
                format_selector = f"bestvideo[height<={h}]+bestaudio[acodec!*=iamf]/bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
            except ValueError:
                format_selector = "bestvideo+bestaudio[acodec!*=iamf]/bestvideo+bestaudio/best"

        args.extend(["-f", format_selector])

        # Processing Mode Selection
        if cut_mode == "stream_copy":
            if on_stage:
                on_stage("cutting", "Extracting stream segment using pure stream-copy (zero re-encoding)...")
            merge_fmt = ext if ext in {"webm", "mkv"} else "mp4"
            args.extend(["--merge-output-format", merge_fmt])
        else:
            if on_stage:
                on_stage("cutting", "Extracting frame-accurate section with keyframe boundary correction...")
            # For remote section downloads, avoid forcing software re-encoding across remote DASH streams
            # when Universal mode is selected (since Universal mode already transcodes frame-accurately locally)
            # or in high-resolution original mode to prevent remote audio connection timeouts and CPU starvation.
            if not is_universal and cut_mode == "frame_accurate" and selected_quality not in ["best", "2160", "1440"]:
                args.append("--force-keyframes-at-cuts")
            merge_fmt = ext if ext in {"webm", "mkv"} else "mp4"
            args.extend(["--merge-output-format", merge_fmt])

        # Limit threads for downloader ffmpeg and enable automatic network reconnection to prevent stalls
        optimal_threads = get_optimal_ffmpeg_threads()
        ca_env = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
        ca_flag = f'-ca_file "{ca_env.replace(chr(92), "/")}" ' if ca_env and os.path.isfile(ca_env) else ""
        args.extend(["--downloader-args", f"ffmpeg_i:{ca_flag}-threads {optimal_threads} -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5"])

        # Check Node.js runtime and SSL proxy CA handling
        self._append_ytdlp_runtime_flags(args)

        args.append(url)

        # Execute subprocess with UTF-8 encoding so Unicode video titles never break stdout/stderr reading
        proc_env = os.environ.copy()
        proc_env["PYTHONIOENCODING"] = "utf-8"
        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=proc_env,
            creationflags=get_subprocess_creationflags()
        )
        job = WinJobObject()
        job.assign_process(proc.pid)
        self.register_job(download_id, proc, job=job)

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
                    # Also queue stderr lines so FFmpeg progress emitted on stderr is parsed
                    line_queue.put(line)
            except Exception:
                pass
            finally:
                proc.stderr.close()

        t_out = threading.Thread(target=stdout_reader, daemon=True)
        t_err = threading.Thread(target=stderr_reader, daemon=True)
        t_out.start()
        t_err.start()

        final_dest: Optional[str] = None
        printed_dest: Optional[str] = None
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

                        # Check --print after_move:filepath exact filesystem output
                        if not line.startswith("[") and not line.startswith("download-progress:") and unique_tag in line:
                            try:
                                cand_p = Path(line)
                                if cand_p.is_file():
                                    printed_dest = str(cand_p)
                            except Exception:
                                pass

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
                            continue

                        # FFmpeg progress parsing during writing_clip or merging
                        m_t = ffmpeg_time_re.search(line)
                        if m_t and on_progress:
                            cur_sec = _to_seconds(m_t.group(1))
                            pct = round(min(99.0, (cur_sec / clip_duration) * 100), 1)
                            m_s = ffmpeg_speed_re.search(line)
                            m_sz = ffmpeg_size_re.search(line)
                            sp = f"{m_s.group(1)}x" if m_s else "1.0x"
                            sz = m_sz.group(1) if m_sz else ""
                            on_progress(pct, sp, "00:00", sz, sz)

                except queue.Empty:
                    await asyncio.sleep(0.04)

            t_out.join(timeout=1.5)
            t_err.join(timeout=1.5)
            while not line_queue.empty():
                raw_line = line_queue.get_nowait()
                line = raw_line.strip()
                if not line:
                    continue
                if not line.startswith("[") and not line.startswith("download-progress:") and unique_tag in line:
                    try:
                        cand_p = Path(line)
                        if cand_p.is_file():
                            printed_dest = str(cand_p)
                    except Exception:
                        pass

        finally:
            active_job = self._active_jobs.pop(download_id, None)
            if active_job:
                active_job.close()
            self._active_processes.pop(download_id, None)

        if proc.returncode != 0:
            err_msg = "".join(stderr_lines).strip() or "Clip cutter process exited with error."
            raise RuntimeError(err_msg)

        if on_stage:
            on_stage("saving", "Verifying clip integrity and finalizing output...")

        output_path: Optional[Path] = None
        if printed_dest and Path(printed_dest).is_file():
            output_path = Path(printed_dest)
        elif final_dest and Path(final_dest).is_file():
            output_path = Path(final_dest)
        else:
            # Restrict fallback strictly to files tagged with this exact job's unique_tag
            files = [
                f for f in target_dir.glob(f"*{unique_tag}*")
                if f.is_file() and not f.name.endswith((".part", ".ytdl", ".temp"))
            ]
            if files:
                output_path = max(files, key=lambda f: f.stat().st_mtime)

        if not output_path or not output_path.exists():
            raise RuntimeError("Clip cutter finished but output file could not be verified on disk.")

        # Audio stream integrity check and automated healing for remote section download
        initial_meta = probe_media_metadata(output_path)
        v_dur = initial_meta.get("video_duration") or initial_meta.get("duration") or 0.0
        a_dur = initial_meta.get("audio_duration") or 0.0
        if initial_meta.get("has_audio") and v_dur > 10.0 and (a_dur == 0.0 or ((v_dur - a_dur) > 5.0 and (a_dur / v_dur) < 0.85)):
            logger.warning(
                f"Audio stream truncation detected in clip ({a_dur:.1f}s audio vs {v_dur:.1f}s video). "
                f"Initiating automatic audio healing..."
            )
            if on_stage:
                on_stage("recovering_audio", "Healing truncated audio stream with synchronized direct audio fetch...")

            try:
                temp_audio_template = str(target_dir / f"heal_audio_{download_id}.%(ext)s")
                audio_fetch_cmd = list(ytdlp_cmd) + [
                    "--newline",
                    "--no-playlist",
                    "--no-mtime",
                    "--retries", "10",
                    "--fragment-retries", "10",
                    "--download-sections", section_spec,
                    "-f", "bestaudio[acodec!*=iamf]/bestaudio/best",
                    "-o", temp_audio_template,
                    url
                ]
                if ca_flag:
                    audio_fetch_cmd.extend(["--downloader-args", f"ffmpeg_i:{ca_flag}-reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5"])
                if ffmpeg_bin:
                    audio_fetch_cmd.extend(["--ffmpeg-location", ffmpeg_bin])
                self._append_ytdlp_runtime_flags(audio_fetch_cmd)

                async def _run_async_heal_cmd(cmd_list: List[str]) -> Tuple[int, str]:
                    p = subprocess.Popen(
                        cmd_list,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        bufsize=1,
                        creationflags=get_subprocess_creationflags()
                    )
                    t_job = WinJobObject()
                    t_job.assign_process(p.pid)
                    self.register_job(download_id, p, job=t_job)

                    err_lines = []
                    def drain_err():
                        try:
                            for l in iter(p.stderr.readline, ''):
                                err_lines.append(l)
                        except Exception:
                            pass
                        finally:
                            p.stderr.close()

                    def drain_out():
                        try:
                            for _ in iter(p.stdout.readline, ''):
                                pass
                        except Exception:
                            pass
                        finally:
                            p.stdout.close()

                    t1 = threading.Thread(target=drain_err, daemon=True)
                    t2 = threading.Thread(target=drain_out, daemon=True)
                    t1.start()
                    t2.start()

                    try:
                        while p.poll() is None:
                            await asyncio.sleep(0.04)
                        t1.join(timeout=1.0)
                        t2.join(timeout=1.0)
                        return p.returncode, "".join(err_lines)
                    finally:
                        aj = self._active_jobs.pop(download_id, None)
                        if aj:
                            aj.close()
                        self._active_processes.pop(download_id, None)

                ret_audio, err_audio = await _run_async_heal_cmd(audio_fetch_cmd)

                downloaded_audio_files = list(target_dir.glob(f"heal_audio_{download_id}.*"))
                if downloaded_audio_files:
                    clean_audio_file = downloaded_audio_files[0]
                    healed_output = output_path.with_name(f"{output_path.stem}_healed{output_path.suffix}")

                    remux_cmd = [
                        ffmpeg_bin or "ffmpeg",
                        "-y",
                        "-fflags", "+genpts",
                        "-i", str(output_path),
                        "-i", str(clean_audio_file),
                        "-map", "0:v:0",
                        "-map", "1:a:0",
                        "-c:v", "copy",
                        "-c:a", "copy",
                        "-avoid_negative_ts", "make_zero",
                        "-shortest",
                        "-movflags", "+faststart",
                        str(healed_output)
                    ]
                    ret_remux, err_remux = await _run_async_heal_cmd(remux_cmd)

                    try:
                        clean_audio_file.unlink(missing_ok=True)
                    except Exception:
                        pass

                    if ret_remux == 0 and healed_output.exists() and healed_output.stat().st_size > 0:
                        output_path.unlink(missing_ok=True)
                        healed_output.replace(output_path)
                        logger.info("Automatic audio healing successfully repaired the media clip.")
            except Exception as heal_err:
                logger.warning(f"Audio healing attempt encountered an issue: {heal_err}")

        if is_universal:
            intermediate_file = output_path
            clean_stem = intermediate_file.stem.replace(" [compat-tmp]", "")
            final_universal_path = target_dir / f"{clean_stem} [universal].mp4"
            if final_universal_path == intermediate_file:
                final_universal_path = target_dir / f"{clean_stem}_universal.mp4"

            # Register temporary files with EngineService for safe cancellation cleanup
            if download_id not in self._active_temp_files:
                self._active_temp_files[download_id] = set()
            self._active_temp_files[download_id].add(intermediate_file)
            self._active_temp_files[download_id].add(final_universal_path)

            try:
                if on_stage:
                    on_stage("inspecting", "Inspecting downloaded streams and color space with FFprobe...")
                source_meta = probe_media_metadata(intermediate_file)

                if source_meta.get("is_hdr") and on_stage:
                    hdr_t = source_meta.get("hdr_type", "HDR")
                    ct = source_meta.get("color_transfer") or "PQ/HLG"
                    on_stage("transcoding", f"HDR source detected ({hdr_t}, {ct}). Tone mapping to compatible 8-bit SDR BT.709 H.264...")
                elif on_stage:
                    on_stage("transcoding", "Transcoding clip to Universal MP4 (H.264/AAC, CFR, yuv420p, +faststart)...")

                ret_code, st_err = await self._normalize_video_clip_av_sync(
                    download_id=download_id,
                    src_path=intermediate_file,
                    dst_path=final_universal_path,
                    clip_duration=clip_duration,
                    source_meta=source_meta,
                    ffmpeg_bin=ffmpeg_bin,
                    scale_to_1080p=True,
                    cq_nvenc="21",
                    crf_x264="19",
                    on_stage=on_stage,
                    on_progress=on_progress,
                )

                if ret_code != 0:
                    err_msg = (st_err or "").strip()[-400:] or "FFmpeg transcode failed."
                    raise RuntimeError(f"Universal Compatibility transcode error: {err_msg}")

                output_path = final_universal_path

            finally:
                self._active_processes.pop(download_id, None)
                self._active_jobs.pop(download_id, None)
                try:
                    if intermediate_file.exists():
                        intermediate_file.unlink()
                except Exception as e:
                    logger.warning(f"Could not delete temporary clip {intermediate_file}: {e}")

            file_size = output_path.stat().st_size
            final_meta = probe_media_metadata(output_path)
            if final_meta.get("has_audio"):
                v_dur = final_meta.get("video_duration") or final_meta.get("duration") or 0.0
                a_dur = final_meta.get("audio_duration") or 0.0
                if v_dur > 10.0 and a_dur > 0.0:
                    if (v_dur - a_dur) > 10.0 and (a_dur / v_dur) < 0.85:
                        err = f"Incomplete audio stream detected in clip (video: {v_dur:.1f}s, audio: {a_dur:.1f}s)."
                        logger.error(err)
                        raise RuntimeError(err)

            if on_stage:
                on_stage("verified", f"Universal Compatibility verified: {final_meta['resolution']} @ {final_meta['fps']}fps | H.264/{final_meta['acodec']} | pix_fmt: {final_meta['pix_fmt']} | MP4 (+faststart)")

        else:
            # Verify A/V packet alignment & Windows Media Player compatibility for MP4 Original Quality clips
            if ext == "mp4" and ffmpeg_bin:
                sync_info = probe_clip_sync(output_path, ffmpeg_bin)
                if sync_info.get("needs_sync_fix"):
                    logger.info(f"Original Quality clip A/V sync compatibility fix triggered: {sync_info.get('reason')}")
                    # First try fast lossless remux if codecs are already H.264/HEVC+AAC and pre-roll is clean
                    codecs_wmp_ok = sync_info.get("vcodec") in ("h264", "hevc") and sync_info.get("acodec") in ("aac", "mp3", "alac")
                    remux_done = False
                    if codecs_wmp_ok and not sync_info.get("has_negative_preroll") and sync_info.get("av_offset_sec", 0.0) <= 0.12:
                        remuxed_tmp = output_path.with_name(f"{output_path.stem}_remux_sync.mp4")
                        remux_sync_cmd = [
                            ffmpeg_bin, "-y", "-fflags", "+genpts", "-i", str(output_path),
                            "-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", str(remuxed_tmp)
                        ]
                        rc_rm, _ = await self._run_async_ffmpeg(download_id, remux_sync_cmd)
                        if rc_rm == 0 and remuxed_tmp.exists() and remuxed_tmp.stat().st_size > 0:
                            post_rm_sync = probe_clip_sync(remuxed_tmp, ffmpeg_bin)
                            if not post_rm_sync.get("needs_sync_fix"):
                                output_path.unlink(missing_ok=True)
                                remuxed_tmp.replace(output_path)
                                remux_done = True
                            else:
                                remuxed_tmp.unlink(missing_ok=True)
                        else:
                            remuxed_tmp.unlink(missing_ok=True)

                    if not remux_done:
                        if on_stage:
                            on_stage("transcoding", f"Normalizing A/V timestamps at native resolution ({sync_info.get('reason')}) for Windows Media Player + VLC...")
                        orig_src_meta = probe_media_metadata(output_path)
                        synced_path = output_path.with_name(f"{output_path.stem}_avsync.mp4")
                        if download_id not in self._active_temp_files:
                            self._active_temp_files[download_id] = set()
                        self._active_temp_files[download_id].add(synced_path)

                        rc_sync, err_sync = await self._normalize_video_clip_av_sync(
                            download_id=download_id,
                            src_path=output_path,
                            dst_path=synced_path,
                            clip_duration=clip_duration,
                            source_meta=orig_src_meta,
                            ffmpeg_bin=ffmpeg_bin,
                            scale_to_1080p=False,
                            cq_nvenc="18",
                            crf_x264="18",
                            on_stage=on_stage,
                            on_progress=on_progress,
                        )
                        if rc_sync == 0 and synced_path.exists() and synced_path.stat().st_size > 0:
                            output_path.unlink(missing_ok=True)
                            synced_path.replace(output_path)
                        else:
                            synced_path.unlink(missing_ok=True)
                            logger.warning(f"Original A/V sync compatibility normalization failed ({(err_sync or '')[-250:]}), keeping raw stream copy.")

            file_size = output_path.stat().st_size
            orig_meta = probe_media_metadata(output_path)
            if orig_meta.get("has_audio"):
                v_dur = orig_meta.get("video_duration") or orig_meta.get("duration") or 0.0
                a_dur = orig_meta.get("audio_duration") or 0.0
                if v_dur > 10.0 and a_dur > 0.0:
                    if (v_dur - a_dur) > 10.0 and (a_dur / v_dur) < 0.85:
                        err = f"Incomplete audio stream detected in clip (video: {v_dur:.1f}s, audio: {a_dur:.1f}s)."
                        logger.error(err)
                        raise RuntimeError(err)

            if on_stage:
                on_stage("verified", f"Original Quality clip verified: {orig_meta['resolution']} @ {orig_meta['fps']}fps | Codec: {orig_meta['vcodec']}/{orig_meta['acodec']} | Container: {orig_meta['container']} | HDR: {orig_meta['hdr_type']}")

        return (str(output_path), file_size)


engine_service = EngineService()
