"""Zero-cost AI Keynote Voiceover & Word-Highlight Subtitle Engine (v7.0).

Primary engine: `edge-tts` (Microsoft Neural Voices — free, no API key required).
Fallback: Deterministic CJK/English syllable cadence estimator + browser WebSpeech preview,
guaranteeing 100% zero-crash operation even in offline environments.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import time
from typing import Any
import wave
import numpy as np

SR = 48000

VOICE_PRESETS: list[dict[str, str]] = [
    {"id": "zh-CN-YunxiNeural", "name": "云希 · 科技发布会男声", "lang": "zh-CN", "desc": "清澈克制，适合 Apple / Linear 极简科技风"},
    {"id": "zh-CN-XiaoxiaoNeural", "name": "晓晓 · 旗舰亲和女声", "lang": "zh-CN", "desc": "自然温暖，适合产品发布与品牌故事"},
    {"id": "zh-CN-YunjianNeural", "name": "云健 · 电影预告沉稳男声", "lang": "zh-CN", "desc": "浑厚大气，适合宽银幕大片与宣言"},
    {"id": "zh-CN-XiaoyiNeural", "name": "晓伊 · 元气轻快种草女声", "lang": "zh-CN", "desc": "灵动活泼，适合社媒快剪与萌系风格"},
    {"id": "en-US-AndrewMultilingualNeural", "name": "Andrew · Keynote 双语男声", "lang": "en-US", "desc": "硅谷发布会质感，中英混排自然发音"},
    {"id": "en-US-AvaMultilingualNeural", "name": "Ava · 国际旗舰双语女声", "lang": "en-US", "desc": "现代国际化语感，适合出海 SaaS 官网"},
]


def has_edge_tts() -> bool:
    try:
        import edge_tts  # noqa: F401
        return True
    except Exception:
        return False


def tokenize_for_karaoke(text: str) -> list[str]:
    s = re.sub(r"\s+", " ", (text or "").strip())
    if not s:
        return []
    raw_tokens = re.findall(r"[A-Za-z0-9._+-]+|[\u4e00-\u9fff]{1,2}|[^\sA-Za-z0-9\u4e00-\u9fff]", s)
    merged: list[str] = []
    for tok in raw_tokens:
        if re.match(r"^[，。！？、；：,.!?;:·—…）》」』\]]+$", tok) and merged:
            merged[-1] += tok
        else:
            merged.append(tok)
    return merged


def estimate_speech_duration(text: str, rate_pct: int = 0) -> float:
    clean = re.sub(r"\s+", " ", (text or "").strip())
    if not clean:
        return 0.0
    cjk_chars = len(re.findall(r"[\u4e00-\u9fff]", clean))
    en_words = len(re.findall(r"[A-Za-z0-9._+-]+", clean))
    pauses = len(re.findall(r"[，。！？、；：,.!?;:—]", clean))
    base_sec = cjk_chars * 0.235 + en_words * 0.38 + pauses * 0.18 + 0.28
    speed_mult = max(0.65, min(1.5, 1.0 + (rate_pct / 100.0)))
    return round(max(1.1, base_sec / speed_mult), 2)


def derive_scene_narration(sc: dict[str, Any], brand_name: str = "产品") -> str:
    existing = str(sc.get("narration") or (sc.get("data") or {}).get("narration") or "").strip()
    if existing:
        return existing[:90]

    stype = str(sc.get("type") or "")
    d = sc.get("data") or {}
    bn = (brand_name or "我们").strip()

    if stype == "kinetic_opener":
        words = [str(w).strip() for w in (d.get("words") or []) if str(w).strip()][:4]
        punch = str(d.get("punchline") or "一步到位").strip("。！")
        return f"{'、'.join(words)}，{bn}，让创作{punch}。" if words else f"欢迎体验 {bn}，{punch}。"
    if stype == "browser_url_launch":
        t = str(d.get("title") or bn).strip()
        sub = str(d.get("subtitle") or "打开浏览器即可开启高效体验").strip()
        return f"打开浏览器，即刻进入 {t}，{sub}。"
    if stype == "device_duo_showcase":
        t = str(d.get("title") or "跨端无缝协同").strip()
        return f"{t}，无论桌面宽屏还是移动掌上视图，同样丝滑出众。"
    if stype == "interactive_focus_zoom":
        t = str(d.get("title") or "核心交互直达").strip()
        pill = re.sub(r"^[✦★✓●\s]+", "", str(d.get("callout_pill") or "所见即所得")).strip()
        return f"聚焦{t}，指尖轻点，{pill}。"
    if stype == "theme_flip_compare":
        t = str(d.get("title") or "全天候双态视觉").strip()
        return f"{t}，像素级色彩调校，昼夜切换皆优雅。"
    if stype == "webpage_scroll_tour":
        chs = [str(c).strip() for c in (d.get("chapters") or []) if str(c).strip()][:3]
        if chs:
            return f"纵览完整页面脉络，从{'、'.join(chs[:2])}到{chs[-1]}，一气呵成。"
        return f"{str(d.get('title') or '沉浸式长页排版')}，每一屏细节都经得起审视。"
    if stype == "hero_reveal":
        return f"{str(d.get('hero_title') or bn)}，{str(d.get('welcome_title') or '全流程能力一站直达')}。"
    if stype == "spatial_showcase":
        return f"{str(d.get('title') or bn)}，{str(d.get('subtitle') or '三维空间视野，细节纤毫毕现')}。"
    if stype == "macro_spotlight":
        num = str(d.get("metric_number") or "").strip()
        lbl = str(d.get("metric_label") or "效率跃迁").strip()
        return f"高达 {num} 的{lbl}，标准成品一键交付。" if num else f"{lbl}，一键极速交付。"
    if stype == "bento_matrix":
        items = [str(x).strip() for x in (d.get("items") or []) if str(x).strip()][:3]
        return f"内置{'、'.join(items)}等核心模块，结构清晰直出。" if items else "多维核心能力矩阵，一站式集成。"
    if stype == "before_after_split":
        return f"{str(d.get('title') or '告别繁琐流程')}，升级为{str(d.get('after_title') or '智能高效工作流')}。"
    if stype == "quote_manifesto":
        lines = [str(x).strip() for x in (d.get("lines") or []) if str(x).strip()]
        return "，".join(lines[:3]) + "。" if lines else f"{bn}，致敬极致审美与效率。"
    if stype == "metric_trio":
        ms = d.get("metrics") or []
        parts = [f"{m.get('label', '')}{m.get('value', '')}" for m in ms[:2] if isinstance(m, dict)]
        return f"实测表现硬核跃迁，{'，'.join(parts)}。" if parts else "全链路性能指标，实力看得见。"
    if stype == "timeline_steps":
        steps = [str(s.get("title") or "") for s in (d.get("steps") or []) if isinstance(s, dict) and s.get("title")][:3]
        return f"只需{'、'.join(steps)}，标准闭环极速交付。" if steps else "简单三步，从灵感到成片极速落地。"
    if stype == "testimonial_wall":
        return f"{str(d.get('title') or '备受创作者好评')}，来自一线团队的真实口碑背书。"
    if stype == "card_fusion":
        return f"{str(d.get('contrast_title') or '深度重构')}，多维方案融合锁定最佳成稿。"
    if stype == "gallery_carousel":
        return f"{str(d.get('title') or '全景画廊预览')}，每一帧皆为旗舰设计质感。"
    if stype in ("feature_montage", "media_filmstrip"):
        return f"{str(d.get('title') or '高能节奏快剪')}，亮点密集绽放。"
    if stype in ("media_spotlight", "media_split_story", "media_collage_grid"):
        t = str(d.get("title") or bn).strip()
        sub = str(d.get("subtitle") or d.get("body") or "质感一眼可见").strip()[:24]
        return f"{t}，{sub}。"
    if stype == "brand_finale":
        tag = str(d.get("tagline") or "立即开启全新体验").strip("。！")
        cta = re.sub(r"[→↗>\s]+$", "", str(d.get("cta_text") or "")).strip()
        return f"{bn}，{tag}。{cta}。" if cta else f"{bn}，{tag}。"
    return f"{str(sc.get('title') or bn)}，重塑新一代体验。"


def populate_storyboard_narration(storyboard: dict[str, Any], overwrite: bool = False) -> list[str]:
    brand = str(storyboard.get("brand_name") or "产品")
    lines: list[str] = []
    for sc in storyboard.get("scenes") or []:
        if not isinstance(sc, dict):
            continue
        if overwrite or not str(sc.get("narration") or "").strip():
            sc["narration"] = derive_scene_narration(sc, brand)
        sc["narration_tokens"] = tokenize_for_karaoke(str(sc.get("narration") or ""))
        lines.append(str(sc["narration"]))
    return lines


async def _edge_tts_to_file(text: str, voice_id: str, rate_str: str, out_mp3: Path) -> list[dict[str, Any]]:
    import edge_tts

    comm = edge_tts.Communicate(text=text, voice=voice_id, rate=rate_str)
    boundaries: list[dict[str, Any]] = []
    with open(out_mp3, "wb") as f:
        async for chunk in comm.stream():
            ctype = chunk.get("type")
            if ctype == "audio":
                f.write(chunk["data"])
            elif ctype == "WordBoundary":
                offset_s = float(chunk.get("offset", 0)) / 10_000_000.0
                dur_s = float(chunk.get("duration", 0)) / 10_000_000.0
                boundaries.append({"text": chunk.get("text", ""), "offset": round(offset_s, 3), "duration": round(dur_s, 3)})
    return boundaries


def _decode_audio_to_stereo_48k(src_audio: Path) -> np.ndarray | None:
    if not src_audio.exists() or src_audio.stat().st_size < 120 or shutil.which("ffmpeg") is None:
        return None
    tmp_wav = src_audio.with_suffix(".dec48.wav")
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src_audio), "-ar", str(SR), "-ac", "2", "-f", "wav", str(tmp_wav)],
            check=True,
            timeout=15,
        )
        with wave.open(str(tmp_wav), "rb") as wf:
            raw = wf.readframes(wf.getnframes())
        return (np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0).reshape(-1, 2)
    except Exception:
        return None
    finally:
        tmp_wav.unlink(missing_ok=True)


def synthesize_storyboard_voiceover(
    storyboard: dict[str, Any],
    work_dir: Path,
    voice_id: str = "zh-CN-YunxiNeural",
    rate_pct: int = 5,
    base_duration_sec: float = 26.25,
    sync_timeline: bool = True,
) -> dict[str, Any]:
    cache_dir = work_dir / "tts_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    scenes = [s for s in (storyboard.get("scenes") or []) if isinstance(s, dict)]
    if not scenes:
        return {"ok": False, "engine": "none", "reason": "分镜为空"}

    populate_storyboard_narration(storyboard, overwrite=False)
    valid_voices = {v["id"] for v in VOICE_PRESETS}
    if voice_id not in valid_voices:
        voice_id = "zh-CN-YunxiNeural"
    rate_clamped = max(-25, min(35, int(rate_pct)))
    rate_str = f"{rate_clamped:+d}%"

    scene_clips: list[np.ndarray | None] = []
    scene_durs: list[float] = []
    scene_boundaries: list[list[dict[str, Any]]] = []
    used_neural = False
    can_neural = has_edge_tts() and shutil.which("ffmpeg") is not None

    for sc in scenes:
        txt = str(sc.get("narration") or "").strip()
        if not txt:
            scene_clips.append(None)
            scene_durs.append(1.8)
            scene_boundaries.append([])
            continue

        key_hash = hashlib.sha256(f"{voice_id}|{rate_str}|{txt}".encode("utf-8")).hexdigest()[:16]
        mp3_path = cache_dir / f"{key_hash}.mp3"
        meta_path = cache_dir / f"{key_hash}.json"
        pcm: np.ndarray | None = None
        bnds: list[dict[str, Any]] = []

        if can_neural:
            try:
                if not mp3_path.exists() or mp3_path.stat().st_size < 120:
                    bnds = asyncio.run(_edge_tts_to_file(txt, voice_id, rate_str, mp3_path))
                    meta_path.write_text(json.dumps(bnds, ensure_ascii=False), encoding="utf-8")
                elif meta_path.exists():
                    bnds = json.loads(meta_path.read_text(encoding="utf-8"))
                pcm = _decode_audio_to_stereo_48k(mp3_path)
            except Exception:
                pcm = None

        if pcm is not None and len(pcm) > int(0.2 * SR):
            used_neural = True
            scene_clips.append(pcm)
            scene_durs.append(round(len(pcm) / float(SR), 3))
            scene_boundaries.append(bnds)
        else:
            scene_clips.append(None)
            scene_durs.append(estimate_speech_duration(txt, rate_clamped))
            scene_boundaries.append([])

    lead_pad, tail_pad = 0.22, 0.42
    needed_secs = [max(2.4, d + lead_pad + tail_pad) for d in scene_durs]
    if sync_timeline:
        recommended_total = round(max(base_duration_sec, sum(needed_secs)), 2)
        avg_need = sum(needed_secs) / len(needed_secs)
        for idx, sc in enumerate(scenes):
            sc["duration_weight"] = round(max(0.45, min(2.4, needed_secs[idx] / max(0.5, avg_need))), 2)
    else:
        recommended_total = float(base_duration_sec)

    weights = [max(0.25, float(sc.get("duration_weight") or 1.0)) for sc in scenes]
    w_sum = sum(weights) or 1.0
    total_samples = int(round(recommended_total * SR))

    vo_url: str | None = None
    vo_wav_path: Path | None = None
    vo_id = hashlib.sha256(
        f"{voice_id}|{rate_str}|{recommended_total}|{'|'.join(str(s.get('narration','')) for s in scenes)}".encode("utf-8")
    ).hexdigest()[:14]

    if used_neural:
        master = np.zeros((total_samples, 2), dtype=np.float64)
        cur_u = 0.0
        for idx, sc in enumerate(scenes):
            seg_u = weights[idx] / w_sum
            seg_start_s = cur_u * recommended_total
            seg_len_s = seg_u * recommended_total
            cur_u += seg_u
            pcm = scene_clips[idx]
            if pcm is None:
                continue
            start_i = int(round((seg_start_s + lead_pad) * SR))
            max_len = max(0, min(len(pcm), int(round((seg_len_s - lead_pad - 0.08) * SR)), total_samples - start_i))
            if max_len > 100 and start_i < total_samples:
                clip = pcm[:max_len].copy()
                fade_len = min(int(0.04 * SR), max_len // 4)
                if fade_len > 0:
                    clip[-fade_len:] *= np.linspace(1.0, 0.0, fade_len)[:, None]
                master[start_i : start_i + max_len] += clip

        peak = float(np.max(np.abs(master)))
        if peak > 1e-5:
            master *= min(2.2, 0.88 / peak)
        pcm16 = np.clip(master * 32767.0, -32768, 32767).astype(np.int16)
        vo_wav_path = work_dir / f"vo_{vo_id}.wav"
        with wave.open(str(vo_wav_path), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm16.tobytes())
        vo_url = f"./api/tts/audio/{vo_id}"

    for idx, sc in enumerate(scenes):
        seg_u = weights[idx] / w_sum
        seg_len_s = max(0.6, seg_u * recommended_total)
        speech_ratio = min(0.86, max(0.35, scene_durs[idx] / seg_len_s))
        sc["vo_start_su"] = round(min(0.18, lead_pad / seg_len_s), 3)
        sc["vo_end_su"] = round(min(0.94, sc["vo_start_su"] + speech_ratio), 3)
        if scene_boundaries[idx]:
            sc["vo_word_boundaries"] = scene_boundaries[idx]

    vo_cfg = {
        "enabled": True,
        "voice_id": voice_id,
        "rate_pct": rate_clamped,
        "vo_id": vo_id if used_neural else None,
        "audio_url": vo_url,
        "engine": "edge-tts-neural" if used_neural else "webspeech-cadence-fallback",
        "recommended_duration_sec": recommended_total,
        "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    storyboard["voiceover"] = vo_cfg

    return {
        "ok": True,
        "engine": vo_cfg["engine"],
        "vo_id": vo_cfg["vo_id"],
        "audio_url": vo_url,
        "wav_path": str(vo_wav_path) if vo_wav_path else None,
        "recommended_duration_sec": recommended_total,
        "scene_durations": scene_durs,
        "storyboard": storyboard,
    }
