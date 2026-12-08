"""Server-safe headless Playwright + FFmpeg MP4 render engine with progress callbacks."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import threading
import time
from typing import Callable

from playwright.sync_api import sync_playwright

from audio_engine import prepare_custom_audio, synthesize_audio

RENDER_SEMAPHORE = threading.Semaphore(1)


def _aspect_dims(aspect: str) -> tuple[int, int]:
    if aspect == "16:9":
        return 1920, 1080
    if aspect == "1:1":
        return 1080, 1080
    return 1080, 1920


def _render_chunk(
    worker_id: int,
    start_f: int,
    end_f: int,
    fps: int,
    width: int,
    height: int,
    player_url: str,
    config_json: str,
    seg_path: Path,
    progress_cb: Callable[[int], None],
) -> Path:
    ff_cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "image2pipe", "-vcodec", "mjpeg", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-crf", "16", "-preset", "fast",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        str(seg_path),
    ]
    proc = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
        page.goto(player_url, wait_until="load")
        page.evaluate("() => window.readyPromise")
        page.evaluate(f"(cfg) => window.loadProject(cfg)", json.loads(config_json))

        for f in range(start_f, end_f):
            page.evaluate(f"() => window.renderFrameReady ? window.renderFrameReady({f}, {fps}) : window.renderAt({f}, {fps})")
            jpg = page.screenshot(type="jpeg", quality=96)
            proc.stdin.write(jpg)
            progress_cb(1)

        browser.close()

    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg worker {worker_id} exited with code {rc}")
    return seg_path


def render_promo_video(
    job_id: str,
    base_url: str,
    config: dict,
    out_mp4: Path,
    out_poster: Path,
    work_dir: Path,
    fps: int = 30,
    workers: int = 2,
    custom_audio_path: Path | None = None,
    on_progress: Callable[[float, str], None] | None = None,
) -> dict:
    """Render a promo video deterministically under global memory guard semaphore."""
    aspect = config.get("aspect", "9:16")
    width, height = _aspect_dims(aspect)
    style = config.get("style", {})
    duration_sec = float(style.get("duration_sec") or 26.25)
    total_frames = max(60, int(round(duration_sec * fps)))

    work_dir.mkdir(parents=True, exist_ok=True)
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    def report(pct: float, msg: str) -> None:
        if on_progress:
            on_progress(max(0.0, min(1.0, pct)), msg)

    with RENDER_SEMAPHORE:
        t0 = time.time()
        report(0.04, "正在合成节奏音轨与交互音效…")
        audio_wav = work_dir / f"{job_id}_audio.wav"
        if custom_audio_path and custom_audio_path.exists():
            prepare_custom_audio(custom_audio_path, audio_wav, duration_sec)
        else:
            synthesize_audio(
                audio_wav,
                audio_profile=str(style.get("audio_profile", "minimal_tech")),
                bpm=float(style.get("bpm", 128)),
                duration_sec=duration_sec,
            )

        player_url = f"{base_url.rstrip('/')}/player.html"
        config_json = json.dumps(config, ensure_ascii=False)

        # Capture crisp poster frame at ~86% (Brand finale / Hero) or ~38%
        poster_frame = min(total_frames - 1, int(total_frames * 0.90))
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
            page.goto(player_url, wait_until="load")
            page.evaluate("() => window.readyPromise")
            page.evaluate("(cfg) => window.loadProject(cfg)", config)
            page.evaluate(f"() => window.renderFrameReady ? window.renderFrameReady({poster_frame}, {fps}) : window.renderAt({poster_frame}, {fps})")
            page.screenshot(path=str(out_poster), type="jpeg", quality=92)
            browser.close()

        report(0.10, f"正在渲染 {total_frames} 帧画面（{width}×{height} @ {fps}fps）…")
        done_lock = threading.Lock()
        done_count = [0]

        def bump(delta: int) -> None:
            with done_lock:
                done_count[0] += delta
                if done_count[0] % max(1, total_frames // 25) == 0 or done_count[0] == total_frames:
                    report(0.10 + 0.80 * (done_count[0] / total_frames), f"正在逐帧渲染 {done_count[0]}/{total_frames} 帧…")

        w = max(1, min(workers, 2))
        chunk = (total_frames + w - 1) // w
        tasks: list[tuple[int, int, int, Path]] = []
        for idx in range(w):
            s = idx * chunk
            e = min(total_frames, (idx + 1) * chunk)
            if s < e:
                tasks.append((idx, s, e, work_dir / f"{job_id}_seg_{idx}.mp4"))

        seg_paths: list[Path] = []
        with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
            futures = [
                pool.submit(
                    _render_chunk,
                    wid, s, e, fps, width, height,
                    player_url, config_json, sp, bump,
                )
                for wid, s, e, sp in tasks
            ]
            for fut in futures:
                seg_paths.append(fut.result())

        report(0.92, "正在合成高清 MP4 与立体声音轨…")
        concat_txt = work_dir / f"{job_id}_concat.txt"
        concat_txt.write_text("\n".join(f"file '{p.name}'" for p in seg_paths), encoding="utf-8")
        video_only = work_dir / f"{job_id}_video.mp4"

        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(concat_txt), "-c", "copy", str(video_only)],
            check=True,
        )
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(video_only), "-i", str(audio_wav),
                "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
                "-shortest", "-movflags", "+faststart",
                str(out_mp4),
            ],
            check=True,
        )

        # Clean intermediate temp artifacts
        for sp in seg_paths:
            sp.unlink(missing_ok=True)
        concat_txt.unlink(missing_ok=True)
        video_only.unlink(missing_ok=True)
        audio_wav.unlink(missing_ok=True)

        elapsed = round(time.time() - t0, 1)
        report(1.0, f"渲染完成（耗时 {elapsed}s）")
        return {
            "width": width,
            "height": height,
            "fps": fps,
            "duration_sec": duration_sec,
            "size_bytes": out_mp4.stat().st_size,
            "elapsed_sec": elapsed,
        }
