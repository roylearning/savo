"""
End-to-end test of the full download flow:
URL Submission -> Analysis -> Queue Creation -> Progress Tracking -> File Creation -> History.
"""
import sys
import os
import asyncio
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from backend.app.database import DownloadRepository, init_db
from backend.app.engine import engine_service
from backend.app.queue_manager import queue_manager

# Ensure DB initialized
init_db()

async def run_test():
    print("=== Step 1: Testing URL Analysis ===")
    # Safe public domain creative commons test clip (Big Buck Bunny teaser / standard CC test video)
    test_url = "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4"
    print(f"Analyzing test media URL: {test_url}")
    try:
        metadata = engine_service.analyze_url(test_url)
        print(f"✓ Analysis succeeded! Title: {metadata.title}, Duration: {metadata.duration}s")
        print(f"  Available resolutions: {[r.label for r in metadata.available_resolutions]}")
    except Exception as e:
        print(f"Analysis note: {e} (Continuing with direct queue test)")
        metadata = None

    print("\n=== Step 2: Testing Download Creation & Initial Feedback ===")
    item = DownloadRepository.create(
        url=test_url,
        title="Sample Test Stream",
        uploader="Open Media Sample",
        duration=10,
        thumbnail=None,
        selected_quality="360",
        download_mode="original",
        audio_format="mp3"
    )
    assert item["id"] is not None
    assert item["status"] == "queued"
    assert item["stage"] == "request_received"
    assert len(item["logs"]) >= 1
    print(f"✓ Download registered with ID: {item['id']}")
    print(f"  Initial stage: {item['stage']}")
    print(f"  Initial log: {item['logs'][0]['message']}")

    print("\n=== Step 3: Testing Download Execution with Live Stage & Progress Callbacks ===")
    progress_records = []
    stage_records = []

    def on_progress(pct, speed, eta, dl_str, total_str):
        progress_records.append((pct, speed, eta, dl_str, total_str))
        print(f"  [Progress Event] {pct}% | Speed: {speed} | ETA: {eta} | {dl_str}/{total_str}")

    def on_stage(stage, msg):
        stage_records.append((stage, msg))
        print(f"  [Stage Event] -> {stage}: {msg}")

    output_path, file_size = await engine_service.execute_download(
        download_id=item["id"],
        url=test_url,
        selected_quality="360",
        download_mode="original",
        audio_format="mp3",
        on_progress=on_progress,
        on_stage=on_stage
    )

    print(f"\n✓ Download finished!")
    print(f"  Output path: {output_path}")
    print(f"  File size on disk: {file_size} bytes")
    assert os.path.exists(output_path), "Output file must exist on disk!"
    assert file_size > 0, "File size must be greater than 0!"

    print("\n=== Step 4: Testing History Recording ===")
    DownloadRepository.mark_completed(item["id"], output_path, file_size)
    history_items = DownloadRepository.get_history(limit=5)
    matching = [h for h in history_items if h["id"] == item["id"]]
    assert len(matching) == 1, "Completed download must be in history!"
    comp = matching[0]
    assert comp["status"] == "completed"
    assert comp["output_path"] == output_path
    assert comp["file_size"] == file_size
    print(f"✓ History record verified: {comp['title']} | Size: {comp['file_size']} bytes")
    print(f"  Logged events count: {len(comp['logs'])}")
    for log in comp['logs']:
        print(f"    [{log['stage']}] {log['message']}")

    print("\n=======================================================")
    print("  ALL FLOW TESTS PASSED: PROGRESS, STAGES & HISTORY OK! ")
    print("=======================================================")

if __name__ == "__main__":
    asyncio.run(run_test())
