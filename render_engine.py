"""Server-safe headless Playwright + FFmpeg MP4 & Omni-Channel 3-Aspect Campaign Pack render engine."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import shutil
from pathlib import Path
import subprocess
import threading
import time
from typing import Callable
import zipfile

from audio_engine import prepare_custom_audio, synthesize_audio
import tts_engine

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
    from playwright.sync_api import sync_playwright

    ff_cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "image2pipe", "-vcodec", "mjpeg", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-crf", "15", "-preset", "fast",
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
        page.evaluate("(cfg) => window.loadProject(cfg)", json.loads(config_json))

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


def _render_single_aspect_unlocked(
    job_id: str,
    base_url: str,
    config: dict,
    out_mp4: Path,
    out_poster: Path,
    work_dir: Path,
    audio_wav: Path,
    fps: int,
    workers: int,
    report_cb: Callable[[float, str], None],
) -> dict:
    from playwright.sync_api import sync_playwright

    aspect = config.get("aspect", "9:16")
    width, height = _aspect_dims(aspect)
    style = config.get("style", {})
    duration_sec = float(style.get("duration_sec") or 26.25)
    total_frames = max(60, int(round(duration_sec * fps)))

    player_url = f"{base_url.rstrip('/')}/player.html"
    config_json = json.dumps(config, ensure_ascii=False)

    poster_frame = min(total_frames - 1, int(total_frames * 0.90))
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
        page.goto(player_url, wait_until="load")
        page.evaluate("() => window.readyPromise")
        page.evaluate("(cfg) => window.loadProject(cfg)", config)
        page.evaluate(f"() => window.renderFrameReady ? window.renderFrameReady({poster_frame}, {fps}) : window.renderAt({poster_frame}, {fps})")
        page.screenshot(path=str(out_poster), type="jpeg", quality=93)
        browser.close()

    done_lock = threading.Lock()
    done_count = [0]

    def bump(delta: int) -> None:
        with done_lock:
            done_count[0] += delta
            if done_count[0] % max(1, total_frames // 20) == 0 or done_count[0] == total_frames:
                report_cb(done_count[0] / total_frames, f"[{aspect}] 逐帧渲染 {done_count[0]}/{total_frames} 帧…")

    w = max(1, min(workers, 2))
    chunk = (total_frames + w - 1) // w
    tasks: list[tuple[int, int, int, Path]] = []
    for idx in range(w):
        s = idx * chunk
        e = min(total_frames, (idx + 1) * chunk)
        if s < e:
            tasks.append((idx, s, e, work_dir / f"{job_id}_{aspect.replace(':','x')}_seg_{idx}.mp4"))

    seg_paths: list[Path] = []
    with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
        futures = [
            pool.submit(_render_chunk, wid, s, e, fps, width, height, player_url, config_json, sp, bump)
            for wid, s, e, sp in tasks
        ]
        for fut in futures:
            seg_paths.append(fut.result())

    concat_txt = work_dir / f"{job_id}_{aspect.replace(':','x')}_concat.txt"
    concat_txt.write_text("\n".join(f"file '{p.name}'" for p in seg_paths), encoding="utf-8")
    video_only = work_dir / f"{job_id}_{aspect.replace(':','x')}_video.mp4"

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

    for sp in seg_paths:
        sp.unlink(missing_ok=True)
    concat_txt.unlink(missing_ok=True)
    video_only.unlink(missing_ok=True)
    return {"width": width, "height": height, "fps": fps, "duration_sec": duration_sec, "size_bytes": out_mp4.stat().st_size}


def _prepare_shared_master_audio(
    job_id: str,
    config: dict,
    work_dir: Path,
    custom_audio_path: Path | None,
    report: Callable[[float, str], None],
) -> tuple[Path, dict, float]:
    style = dict(config.get("style", {}) or {})
    storyboard = config.get("storyboard", {}) or {}
    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else None
    duration_sec = float(style.get("duration_sec") or 26.25)

    vo_cfg = storyboard.get("voiceover") if isinstance(storyboard.get("voiceover"), dict) else {}
    vo_wav_path: Path | None = None
    if vo_cfg.get("enabled"):
        report(0.02, "正在合成 AI 发布会人声旁白与字幕时间轴…")
        vo_res = tts_engine.synthesize_storyboard_voiceover(
            storyboard=storyboard,
            work_dir=work_dir,
            voice_id=str(vo_cfg.get("voice_id") or "zh-CN-YunxiNeural"),
            rate_pct=int(vo_cfg.get("rate_pct") or 5),
            base_duration_sec=duration_sec,
            sync_timeline=bool(vo_cfg.get("sync_timeline", True)),
        )
        if vo_res.get("recommended_duration_sec"):
            duration_sec = float(vo_res["recommended_duration_sec"])
            style["duration_sec"] = duration_sec
            config = {**config, "style": style, "storyboard": storyboard}
        if vo_res.get("wav_path") and Path(vo_res["wav_path"]).exists():
            vo_wav_path = Path(vo_res["wav_path"])

    report(0.05, "正在合成广播级闪避配乐与分镜交互微音效…")
    audio_wav = work_dir / f"{job_id}_audio.wav"
    if custom_audio_path and custom_audio_path.exists():
        prepare_custom_audio(custom_audio_path, audio_wav, duration_sec, voiceover_wav=vo_wav_path)
    else:
        synthesize_audio(
            audio_wav,
            audio_profile=str(style.get("audio_profile", "minimal_tech")),
            bpm=float(style.get("bpm", 128)),
            duration_sec=duration_sec,
            scenes=scenes,
            voiceover_wav=vo_wav_path,
        )
    return audio_wav, config, duration_sec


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
    """Render a single-aspect HD MP4 promo video deterministically."""
    work_dir.mkdir(parents=True, exist_ok=True)
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    def report(pct: float, msg: str) -> None:
        if on_progress:
            on_progress(max(0.0, min(1.0, pct)), msg)

    with RENDER_SEMAPHORE:
        t0 = time.time()
        audio_wav, updated_cfg, duration_sec = _prepare_shared_master_audio(job_id, config, work_dir, custom_audio_path, report)
        try:
            info = _render_single_aspect_unlocked(
                job_id=job_id,
                base_url=base_url,
                config=updated_cfg,
                out_mp4=out_mp4,
                out_poster=out_poster,
                work_dir=work_dir,
                audio_wav=audio_wav,
                fps=fps,
                workers=workers,
                report_cb=lambda r, m: report(0.08 + 0.88 * r, m),
            )
        finally:
            audio_wav.unlink(missing_ok=True)

        elapsed = round(time.time() - t0, 1)
        report(1.0, f"渲染完成（耗时 {elapsed}s）")
        return {**info, "duration_sec": duration_sec, "elapsed_sec": elapsed}


def _build_campaign_copy_guide(project_name: str, storyboard: dict) -> str:
    bn = str(storyboard.get("brand_name") or project_name or "新品").strip()
    sub = str(storyboard.get("brand_subtitle") or "新一代智能体验").strip()
    tag = str(storyboard.get("tagline") or "即刻开启高效工作流").strip()
    dom = str(storyboard.get("website_domain") or (storyboard.get("brand_kit") or {}).get("domain") or "").strip()
    narrations = [str(s.get("narration") or s.get("title") or "").strip() for s in (storyboard.get("scenes") or []) if isinstance(s, dict)]
    joined_pts = "\n".join(f"  - {line}" for line in narrations if line)

    return f"""============================================================
{bn} · 全渠道三画幅营销发布套件（Omni-Channel Campaign Pack）
============================================================

【包内文件清单】
1. {bn}_16x9_官网发布会横屏.mp4   (1920×1080 · 适合官网首屏、B站、YouTube、发布会大屏)
2. {bn}_9x16_短视频竖屏种草.mp4   (1080×1920 · 适合抖音、视频号、TikTok、Reels)
3. {bn}_1x1_社媒方屏画报.mp4      (1080×1080 · 适合小红书、Twitter/X、Product Hunt)
4. posters/                       (三画幅高清首焦封面图 .jpg)

------------------------------------------------------------
【一、官网 / B站 / Product Hunt 旗舰发布文案（搭配 16:9 横屏）】
标题：{bn} 正式发布：{sub}
正文：{tag}
核心看点：
{joined_pts}
{f"体验地址：https://{dom}" if dom else ""}

------------------------------------------------------------
【二、抖音 / 视频号 高完播短视频文案（搭配 9:16 竖屏）】
黄金前3秒钩子：为什么顶尖团队都在悄悄切换 {bn}？看完这 25 秒你就懂了！
正文：{sub}，{tag}
推荐话题：#{bn} #生产力工具 #黑科技软件 #产品设计 #效率神器

------------------------------------------------------------
【三、小红书 / 社交媒体 高颜值种草文案（搭配 1:1 方屏或 9:16 竖屏）】
标题：挖到一个神仙级高颜值宝藏：{bn} ✨ 质感直接拉满！
正文：不仅颜值在线，交互更是丝滑到停不下来 —— {sub}。
{joined_pts}
标签：#{bn} #审美积累 #独立开发 #宝藏网站 #UI设计
"""


def render_campaign_pack(
    job_id: str,
    project_name: str,
    base_url: str,
    config: dict,
    out_zip: Path,
    out_primary_mp4: Path,
    out_poster: Path,
    work_dir: Path,
    fps: int = 30,
    workers: int = 2,
    custom_audio_path: Path | None = None,
    on_progress: Callable[[float, str], None] | None = None,
) -> dict:
    """Render 16:9 + 9:16 + 1:1 adaptive HD MP4s + posters + social copy guide into a single Campaign Pack ZIP."""
    work_dir.mkdir(parents=True, exist_ok=True)
    out_zip.parent.mkdir(parents=True, exist_ok=True)

    def report(pct: float, msg: str) -> None:
        if on_progress:
            on_progress(max(0.0, min(1.0, pct)), msg)

    aspects = [
        ("16:9", "16x9_官网发布会横屏"),
        ("9:16", "9x16_短视频竖屏种草"),
        ("1:1", "1x1_社媒方屏画报"),
    ]

    with RENDER_SEMAPHORE:
        t0 = time.time()
        audio_wav, base_cfg, duration_sec = _prepare_shared_master_audio(job_id, config, work_dir, custom_audio_path, report)
        rendered_files: list[tuple[str, Path, Path]] = []
        try:
            for idx, (asp, label_slug) in enumerate(aspects):
                base_pct = 0.08 + idx * 0.29
                asp_cfg = {**base_cfg, "aspect": asp}
                mp4_p = work_dir / f"{job_id}_{label_slug}.mp4"
                jpg_p = work_dir / f"{job_id}_{label_slug}.jpg"
                _render_single_aspect_unlocked(
                    job_id=job_id,
                    base_url=base_url,
                    config=asp_cfg,
                    out_mp4=mp4_p,
                    out_poster=jpg_p,
                    work_dir=work_dir,
                    audio_wav=audio_wav,
                    fps=fps,
                    workers=workers,
                    report_cb=lambda r, m, bp=base_pct: report(bp + 0.28 * r, m),
                )
                rendered_files.append((label_slug, mp4_p, jpg_p))

            report(0.96, "正在封装三画幅全渠道营销矩阵包 (.zip)…")
            # Copy 16:9 (or primary aspect) to out_primary_mp4 & out_poster for inline video preview in Renders tab!
            shutil.copy2(rendered_files[0][1], out_primary_mp4)
            shutil.copy2(rendered_files[0][2], out_poster)

            bn_clean = str((base_cfg.get("storyboard") or {}).get("brand_name") or project_name or "promo").strip()[:18]
            bn_clean = "".join(c for c in bn_clean if c.isalnum() or c in ("-", "_")) or "promo"
            copy_txt = _build_campaign_copy_guide(project_name, base_cfg.get("storyboard") or {})

            with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=5) as zf:
                zf.writestr("00_全渠道发布文案与投放指南.txt", copy_txt.encode("utf-8"))
                for label_slug, mp4_p, jpg_p in rendered_files:
                    zf.write(mp4_p, arcname=f"{bn_clean}_{label_slug}.mp4")
                    zf.write(jpg_p, arcname=f"posters/{bn_clean}_{label_slug}.jpg")
        finally:
            audio_wav.unlink(missing_ok=True)
            for _, mp4_p, jpg_p in rendered_files:
                mp4_p.unlink(missing_ok=True)
                jpg_p.unlink(missing_ok=True)

        elapsed = round(time.time() - t0, 1)
        report(1.0, f"全渠道三画幅矩阵包渲染完成（耗时 {elapsed}s）")
        return {
            "width": 1920,
            "height": 1080,
            "aspects": ["16:9", "9:16", "1:1"],
            "fps": fps,
            "duration_sec": duration_sec,
            "size_bytes": out_zip.stat().st_size,
            "elapsed_sec": elapsed,
        }
