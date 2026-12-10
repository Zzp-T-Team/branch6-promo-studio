"""Standalone Branch #6 Promo Studio Workbench server (有剧 · 视觉大片工坊)."""

from __future__ import annotations

import io
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
from urllib.parse import quote as urllib_quote
import uuid

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
import base64
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field

import agy_client
import auth_billing
from render_engine import render_campaign_pack, render_promo_video
import tts_engine
import url_ingestor

HERE = Path(__file__).resolve().parent
DATA_DIR = HERE / "data"
UPLOADS_DIR = DATA_DIR / "uploads"
RENDERS_DIR = DATA_DIR / "renders"
WORK_DIR = DATA_DIR / "work"
PROMPTS_FILE = HERE / "prompts" / "styles.json"
CUSTOM_STYLES_FILE = DATA_DIR / "styles_custom.json"
PROJECTS_FILE = DATA_DIR / "projects.json"
ASSETS_FILE = DATA_DIR / "assets.json"
RENDERS_FILE = DATA_DIR / "renders.json"
SHARES_FILE = DATA_DIR / "shares.json"
PRICE_PACK_30_MICRO = 2_500_000
PRICE_PACK_60_MICRO = 4_500_000

for d in (DATA_DIR, UPLOADS_DIR, RENDERS_DIR, WORK_DIR):
    d.mkdir(parents=True, exist_ok=True)

auth_billing.init_db(DATA_DIR)

HOST = os.environ.get("PROMO_HOST", "127.0.0.1")
PORT = int(os.environ.get("PROMO_PORT", "18498"))

_LOCK = threading.RLock()


def _read_json(path: Path, default: object) -> object:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _write_json(path: Path, data: object) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _builtin_pack() -> dict:
    return _read_json(PROMPTS_FILE, {"styles": [], "default_storyboard": {}})  # type: ignore[return-value]


def _all_styles() -> list[dict]:
    pack = _builtin_pack()
    base = list(pack.get("styles", []))
    custom = list(_read_json(CUSTOM_STYLES_FILE, []))  # type: ignore[arg-type]
    by_id = {s["id"]: {**s, "builtin": True} for s in base}
    for c in custom:
        sid = c.get("id")
        if sid:
            by_id[sid] = {**c, "builtin": sid in by_id}
    return list(by_id.values())


DEFAULT_MOTION_OPTIONS = {
    "transition_override": "auto",
    "particle_preset": "auto",
    "entrance_fx": "auto",
    "fx_intensity": 1.0,
    "spatial_satellites": True,
    "window_chrome_mode": "auto",
    "brand_palette_mode": "auto",
    "custom_accent": "",
    "text_reveal_mode": "auto",
    "camera_relay": True,
    "stage_framing": "full",
    "subtitle_mode": "off",
    "font_preset": "auto",
    "custom_font_asset_id": "",
    "bezel_3d": True,
    "show_trial_watermark": False,
}


def _seed_projects() -> list[dict]:
    projects = list(_read_json(PROJECTS_FILE, []))  # type: ignore[arg-type]
    if not projects:
        pack = _builtin_pack()
        default_sb = pack.get("default_storyboard", {})
        demo = {
            "id": "youju-demo",
            "name": "有剧工作台 · 官方演示大片",
            "style_id": "apple-keynote",
            "aspect": "9:16",
            "fps": 30,
            "custom_audio_id": None,
            "motion_options": dict(DEFAULT_MOTION_OPTIONS),
            "storyboard": default_sb,
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        projects = [demo]
        _write_json(PROJECTS_FILE, projects)
    else:
        for p in projects:
            if isinstance(p, dict):
                mo = p.get("motion_options") if isinstance(p.get("motion_options"), dict) else {}
                p["motion_options"] = {**DEFAULT_MOTION_OPTIONS, **mo}
    return projects


def _check_ffmpeg() -> bool:
    return shutil.which("ffmpeg") is not None


def _check_playwright() -> bool:
    try:
        import playwright.sync_api  # noqa: F401
        return True
    except Exception:
        return False


# ---------------- Compliance Scanner ----------------
URL_RE = re.compile(r"(https?://\S+|www\.\S+|\b[a-z0-9-]+\.(com|top|cn|io|ai|net|org|app)\b)", re.IGNORECASE)
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
WECHAT_RE = re.compile(r"(微信|vx|wechat|加v|联系)[:：\s]*[a-zA-Z0-9_-]{4,}", re.IGNORECASE)
SENSITIVE_PLATFORMS = ["reelshort", "dramabox", "goodshort", "moboreels", "stardusttv", "tiktok", "douyin", "小红书", "抖音"]


def scan_storyboard_compliance(sb: dict, strict: bool = False) -> dict:
    findings: list[dict] = []
    own_domain = ""
    if not strict and isinstance(sb, dict):
        own_domain = str(sb.get("website_domain") or (sb.get("brand_kit") or {}).get("domain") or "").strip().lower()

    SKIP_ASSET_KEYS = {
        "assets", "asset_meta", "brand_kit", "voiceover", "narration_tokens", "vo_word_boundaries", "custom_font_url", "website_domain", "website_url",
        "asset_key", "asset_start", "asset_room", "desktop_key", "mobile_key",
        "asset_left", "asset_right", "sat_left_key", "sat_right_key",
        "poster_url", "source_url", "kind", "orientation", "dominant_color", "role",
    }

    def walk(obj: object, path: str = "") -> None:
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k in SKIP_ASSET_KEYS:
                    continue
                walk(v, f"{path}.{k}" if path else str(k))
        elif isinstance(obj, list):
            for i, v in enumerate(obj):
                walk(v, f"{path}[{i}]")
        elif isinstance(obj, str):
            for m in URL_RE.finditer(obj):
                matched = m.group(0)
                if own_domain and own_domain in matched.lower():
                    continue
                findings.append({"field": path, "kind": "url_domain", "match": matched, "tip": "建议移除第三方网址/域名以防短视频平台限流"})
            for m in PHONE_RE.finditer(obj):
                findings.append({"field": path, "kind": "phone", "match": m.group(0), "tip": "建议移除手机号"})
            for m in WECHAT_RE.finditer(obj):
                findings.append({"field": path, "kind": "wechat", "match": m.group(0), "tip": "建议移除微信号/引流词"})
            low = obj.lower()
            for kw in SENSITIVE_PLATFORMS:
                if kw in low:
                    findings.append({"field": path, "kind": "platform_ref", "match": kw, "tip": f"建议泛化第三方平台名「{kw}」"})

    walk(sb)

    def clean_str(s: str) -> str:
        def _url_repl(m: re.Match) -> str:
            val = m.group(0)
            if own_domain and own_domain in val.lower():
                return val
            return ""
        s = URL_RE.sub(_url_repl, s)
        s = PHONE_RE.sub("", s)
        s = WECHAT_RE.sub("", s)
        for kw in SENSITIVE_PLATFORMS:
            s = re.sub(re.escape(kw), "主流平台", s, flags=re.IGNORECASE)
        return re.sub(r"\s{2,}", " ", s).strip()

    def sanitize(obj: object, key: str = "") -> object:
        if key in SKIP_ASSET_KEYS:
            return obj
        if isinstance(obj, dict):
            return {k: sanitize(v, k) for k, v in obj.items()}
        if isinstance(obj, list):
            return [sanitize(v) for v in obj]
        if isinstance(obj, str):
            return clean_str(obj)
        return obj

    return {
        "clean": len(findings) == 0,
        "count": len(findings),
        "findings": findings,
        "sanitized_storyboard": sanitize(sb),
    }


# ---------------- App & Schemas ----------------
app = FastAPI(title="Youju Promo Studio Workbench", version="7.0.0")
auth_billing.register_routes(app)


def _member_credit_payload(member: dict) -> dict:
    data = auth_billing.credit_summary(member["id"])
    data["trial"] = auth_billing.trial_status(member)
    return data


class StylePayload(BaseModel):
    id: str
    name: str
    english_name: str = ""
    tagline: str = ""
    transition_label: str = ""
    bpm: float = 128.0
    duration_sec: float = 26.25
    audio_profile: str = "minimal_tech"
    tokens: dict
    prompts: dict


class ProjectPayload(BaseModel):
    id: str | None = None
    name: str
    style_id: str = "apple-keynote"
    aspect: str = "9:16"
    fps: int = 30
    custom_audio_id: str | None = None
    motion_options: dict | None = None
    storyboard: dict


class RenderRequest(BaseModel):
    project_id: str | None = None
    project_name: str = "未命名大片"
    style_id: str = "apple-keynote"
    aspect: str = "9:16"
    fps: int = 30
    custom_audio_id: str | None = None
    motion_options: dict | None = None
    storyboard: dict


class AIStoryboardRequest(BaseModel):
    product_name: str
    product_brief: str
    style_id: str = "apple-keynote"
    content_type: str = "auto"
    auto_style: bool = True
    asset_ids: list[str] = Field(default_factory=list)
    video_goal: str = "auto"


class AssetUpdatePayload(BaseModel):
    caption: str | None = None
    role: str | None = None
    focus_x: float | None = None
    focus_y: float | None = None


class UrlIngestRequest(BaseModel):
    url: str
    auto_storyboard: bool = True
    apply_brand_color: bool = True
    record_interaction: bool = True
    auto_voiceover: bool = False
    voice_id: str = "zh-CN-YunxiNeural"
    style_id: str = "auto"


class VoiceoverScriptRequest(BaseModel):
    storyboard: dict
    overwrite: bool = True


class VoiceoverSynthesizeRequest(BaseModel):
    storyboard: dict
    voice_id: str = "zh-CN-YunxiNeural"
    rate_pct: int = 5
    base_duration_sec: float = 26.25
    sync_timeline: bool = True


class VisualCriticRequest(BaseModel):
    asset_id: str | None = None
    asset_key: str | None = None
    storyboard: dict | None = None


class ShareCreateRequest(BaseModel):
    project_id: str | None = None
    project_name: str = "未命名宣传片"
    style_id: str = "apple-keynote"
    aspect: str = "16:9"
    motion_options: dict | None = None
    storyboard: dict
    render_job_id: str | None = None


class ShareCommentRequest(BaseModel):
    author: str = "审片嘉宾"
    time_sec: float = 0.0
    text: str


class HtmlExportRequest(BaseModel):
    project_name: str = "网页宣传大片"
    style_id: str = "apple-keynote"
    aspect: str = "16:9"
    motion_options: dict | None = None
    storyboard: dict


@app.get("/api/health")
def health() -> dict:
    renders = _read_json(RENDERS_FILE, [])
    active = sum(1 for r in renders if isinstance(r, dict) and r.get("status") in ("queued", "running"))  # type: ignore[arg-type]
    return {
        "ok": True,
        "version": "7.0.0",
        "edge_tts_ready": tts_engine.has_edge_tts(),
        "service": "branch6-promo-studio",
        "styles_count": len(_all_styles()),
        "ffmpeg_ready": _check_ffmpeg(),
        "playwright_ready": _check_playwright(),
        "active_renders": active,
        "agy": agy_client.get_agy_status(),
    }


@app.get("/api/ai/status")
def ai_status() -> dict:
    return agy_client.get_agy_status()


@app.get("/api/styles")
def list_styles() -> dict:
    pack = _builtin_pack()
    return {
        "styles": _all_styles(),
        "default_storyboard": pack.get("default_storyboard", {}),
        "content_blueprints": pack.get("content_blueprints", []),
        "scene_archetypes": pack.get("scene_archetypes", []),
        "particle_presets": pack.get("particle_presets", []),
        "transition_presets": pack.get("transition_presets", []),
        "entrance_fx_presets": pack.get("entrance_fx_presets", []),
        "window_chrome_presets": pack.get("window_chrome_presets", []),
        "brand_palette_presets": pack.get("brand_palette_presets", []),
        "text_reveal_presets": pack.get("text_reveal_presets", []),
        "subtitle_presets": pack.get("subtitle_presets", []),
        "font_presets": pack.get("font_presets", []),
        "voice_presets": tts_engine.VOICE_PRESETS,
    }


@app.get("/api/blueprints")
def list_blueprints() -> dict:
    pack = _builtin_pack()
    return {
        "content_blueprints": pack.get("content_blueprints", []),
        "scene_archetypes": pack.get("scene_archetypes", []),
    }


@app.post("/api/styles")
@app.put("/api/styles/{style_id}")
def upsert_style(payload: StylePayload, request: Request, style_id: str | None = None) -> dict:
    auth_billing.require_member(request)
    sid = re.sub(r"[^a-zA-Z0-9_-]+", "-", (style_id or payload.id).strip().lower()).strip("-")
    if not sid:
        raise HTTPException(400, "Invalid style id")
    item = payload.model_dump()
    item["id"] = sid
    with _LOCK:
        custom = list(_read_json(CUSTOM_STYLES_FILE, []))  # type: ignore[arg-type]
        custom = [c for c in custom if c.get("id") != sid]
        custom.append(item)
        _write_json(CUSTOM_STYLES_FILE, custom)
    return {"ok": True, "style": item}


@app.get("/api/projects")
def list_projects(request: Request) -> list[dict]:
    member = auth_billing.current_member(request)
    with _LOCK:
        projects = _seed_projects()
    if auth_billing.is_admin(member):
        return projects
    uid = member["id"] if member else None
    out = []
    for p in projects:
        owner = p.get("owner_id")
        if p.get("id") == "youju-demo" or not owner or (uid and owner == uid):
            out.append(p)
    return out


@app.post("/api/projects")
def create_project(payload: ProjectPayload, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    admin = auth_billing.is_admin(member)
    with _LOCK:
        projects = _seed_projects()
        pid = (payload.id or "").strip() or f"proj-{uuid.uuid4().hex[:8]}"
        existing = next((p for p in projects if p.get("id") == pid), None)
        if pid == "youju-demo" and not admin:
            pid = f"proj-{uuid.uuid4().hex[:8]}"
            existing = None
        elif existing and existing.get("owner_id") and existing.get("owner_id") != uid and not admin:
            raise HTTPException(403, "无权修改其他成员的项目")
        mo = payload.motion_options if isinstance(payload.motion_options, dict) else {}
        item = {
            "id": pid,
            "owner_id": existing.get("owner_id") if (existing and admin and existing.get("owner_id")) else uid,
            "name": payload.name.strip() or "未命名宣传片",
            "style_id": payload.style_id,
            "aspect": payload.aspect,
            "fps": payload.fps,
            "custom_audio_id": payload.custom_audio_id,
            "motion_options": {**DEFAULT_MOTION_OPTIONS, **mo},
            "storyboard": payload.storyboard,
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        projects = [p for p in projects if p.get("id") != pid]
        projects.insert(0, item)
        _write_json(PROJECTS_FILE, projects)
        return item


@app.put("/api/projects/{project_id}")
def update_project(project_id: str, payload: ProjectPayload, request: Request) -> dict:
    payload.id = project_id
    return create_project(payload, request)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    admin = auth_billing.is_admin(member)
    if project_id == "youju-demo" and not admin:
        raise HTTPException(403, "官方演示模板不可删除")
    with _LOCK:
        projects = _seed_projects()
        target = next((p for p in projects if p.get("id") == project_id), None)
        if not target:
            return {"ok": True}
        if target.get("owner_id") and target.get("owner_id") != uid and not admin:
            raise HTTPException(403, "无权删除其他成员的项目")
        kept = [p for p in projects if p.get("id") != project_id]
        _write_json(PROJECTS_FILE, kept)
        return {"ok": True}


# ---------------- Assets Upload, Media Analysis & Listing ----------------
VIDEO_EXTS = {".mp4", ".mov", ".webm"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".ogg"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}
FONT_EXTS = {".woff2", ".woff", ".ttf", ".otf"}
ALLOWED_EXTS = IMAGE_EXTS | VIDEO_EXTS | AUDIO_EXTS | FONT_EXTS


def _orientation_from_dims(w: int, h: int) -> str:
    if w <= 0 or h <= 0:
        return "square"
    if h > w * 1.12:
        return "portrait"
    if w > h * 1.12:
        return "landscape"
    return "square"


def _analyze_image_bytes(data: bytes) -> dict:
    try:
        im = Image.open(io.BytesIO(data))
        w, h = im.size
        small = im.convert("RGB").resize((24, 24))
        pixels = list(small.getdata())
        best = None
        best_score = -1.0
        r_sum = g_sum = b_sum = 0
        for r, g, b in pixels:
            r_sum += r
            g_sum += g
            b_sum += b
            mx, mn = max(r, g, b), min(r, g, b)
            sat = (mx - mn) / 255.0
            luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            score = sat * (1.0 - abs(luma - 0.52))
            if score > best_score and sat > 0.18:
                best_score = score
                best = (r, g, b)
        if best is None and pixels:
            n = len(pixels)
            best = (r_sum // n, g_sum // n, b_sum // n)
        hex_col = "#{:02x}{:02x}{:02x}".format(*(best or (59, 130, 246)))
        return {"width": w, "height": h, "orientation": _orientation_from_dims(w, h), "dominant_color": hex_col}
    except Exception:
        return {"width": 0, "height": 0, "orientation": "landscape", "dominant_color": "#3b82f6"}


def _probe_and_poster_video(fpath: Path, poster_path: Path) -> dict:
    w, h, dur = 0, 0, 0.0
    try:
        out = subprocess.check_output(
            [
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=width,height:format=duration",
                "-of", "json", str(fpath),
            ],
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
        info = json.loads(out.decode("utf-8", errors="ignore"))
        streams = info.get("streams") or []
        if streams:
            w = int(streams[0].get("width") or 0)
            h = int(streams[0].get("height") or 0)
        fmt = info.get("format") or {}
        dur = round(float(fmt.get("duration") or 0.0), 2)
    except Exception:
        pass

    for ss in ("0.4", "0.0"):
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", ss, "-i", str(fpath), "-frames:v", "1", "-q:v", "2", str(poster_path)],
                check=True,
                timeout=12,
            )
            if poster_path.exists() and poster_path.stat().st_size > 0:
                break
        except Exception:
            continue

    dom = "#3b82f6"
    if poster_path.exists():
        try:
            meta_p = _analyze_image_bytes(poster_path.read_bytes())
            dom = meta_p.get("dominant_color") or dom
            if not w or not h:
                w, h = meta_p.get("width", 0), meta_p.get("height", 0)
        except Exception:
            pass

    return {
        "width": w,
        "height": h,
        "duration": dur,
        "orientation": _orientation_from_dims(w, h),
        "dominant_color": dom,
        "has_poster": poster_path.exists(),
    }


@app.get("/api/assets")
def list_assets(request: Request) -> list[dict]:
    member = auth_billing.current_member(request)
    uid = member["id"] if member else None
    admin = auth_billing.is_admin(member)
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
    out = []
    for a in items:
        if not isinstance(a, dict) or not (UPLOADS_DIR / a["stored_name"]).exists():
            continue
        owner = a.get("owner_id")
        if admin or not owner or (uid and owner == uid):
            out.append(a)
    return out


@app.post("/api/assets/upload")
async def upload_asset(request: Request, file: UploadFile = File(...), category: str = Form("image")) -> dict:
    member = auth_billing.require_member(request)
    orig = Path(file.filename or "asset.png").name
    ext = Path(orig).suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(400, f"暂不支持的文件格式: {ext}")
    data = await file.read()
    max_bytes = 60 * 1024 * 1024 if ext in VIDEO_EXTS else 35 * 1024 * 1024
    if len(data) > max_bytes:
        raise HTTPException(413, f"文件大小超出限制（{'60MB' if ext in VIDEO_EXTS else '35MB'}）")

    aid = f"ast-{uuid.uuid4().hex[:10]}"
    stored = f"{aid}{ext}"
    fpath = UPLOADS_DIR / stored
    fpath.write_bytes(data)

    kind = "font" if ext in FONT_EXTS else ("audio" if ext in AUDIO_EXTS else ("video" if ext in VIDEO_EXTS else "image"))
    stem_clean = re.sub(r"[_-]+", " ", Path(orig).stem).strip()[:40] or orig[:40]
    role = "font" if kind == "font" else (category if category in {"hero", "feature", "logo", "clip", "mobile", "tall_page", "live_macro"} else ("clip" if kind == "video" else "auto"))

    extra: dict = {"width": 0, "height": 0, "orientation": "landscape", "dominant_color": "#3b82f6", "duration": 0.0, "poster_url": None}
    if kind == "image":
        extra.update(_analyze_image_bytes(data))
    elif kind == "video":
        poster_path = UPLOADS_DIR / f"{aid}_poster.jpg"
        vmeta = _probe_and_poster_video(fpath, poster_path)
        extra.update({
            "width": vmeta["width"],
            "height": vmeta["height"],
            "duration": vmeta["duration"],
            "orientation": vmeta["orientation"],
            "dominant_color": vmeta["dominant_color"],
            "poster_url": f"./api/assets/{aid}/poster" if vmeta["has_poster"] else None,
        })

    meta = {
        "id": aid,
        "owner_id": member["id"],
        "name": orig,
        "caption": stem_clean,
        "role": role,
        "stored_name": stored,
        "category": category,
        "kind": kind,
        "size": len(data),
        "url": f"./api/assets/{aid}",
        **extra,
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        items.insert(0, meta)
        _write_json(ASSETS_FILE, items)
    return meta


@app.patch("/api/assets/{asset_id}")
def update_asset_meta(asset_id: str, payload: AssetUpdatePayload, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    admin = auth_billing.is_admin(member)
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        updated = None
        for a in items:
            if a.get("id") == asset_id:
                if a.get("owner_id") and a.get("owner_id") != uid and not admin:
                    raise HTTPException(403, "无权编辑其他成员的素材")
                if payload.caption is not None:
                    a["caption"] = payload.caption.strip()[:40] or a.get("name", "")[:40]
                if payload.role in {"auto", "hero", "feature", "logo", "clip", "mobile", "tall_page", "theme_alt", "live_macro", "font"}:
                    a["role"] = payload.role
                if payload.focus_x is not None:
                    a["focus_x"] = round(max(0.08, min(0.92, float(payload.focus_x))), 3)
                if payload.focus_y is not None:
                    a["focus_y"] = round(max(0.08, min(0.92, float(payload.focus_y))), 3)
                updated = a
                break
        if not updated:
            raise HTTPException(404, "素材不存在")
        _write_json(ASSETS_FILE, items)
    return updated


@app.get("/api/assets/{asset_id}/poster")
def get_asset_poster(asset_id: str) -> FileResponse:
    poster_path = UPLOADS_DIR / f"{asset_id}_poster.jpg"
    if not poster_path.exists():
        raise HTTPException(404, "Poster not found")
    return FileResponse(poster_path, media_type="image/jpeg")


@app.get("/api/assets/{asset_id}")
def get_asset(asset_id: str) -> FileResponse:
    items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
    match = next((a for a in items if a.get("id") == asset_id), None)
    if not match:
        raise HTTPException(404, "Asset not found")
    fpath = UPLOADS_DIR / match["stored_name"]
    if not fpath.exists():
        raise HTTPException(404, "Asset file missing")
    ctype = mimetypes.guess_type(str(fpath))[0] or "application/octet-stream"
    return FileResponse(fpath, media_type=ctype)


@app.delete("/api/assets/{asset_id}")
def delete_asset(asset_id: str, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    admin = auth_billing.is_admin(member)
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        kept = []
        for a in items:
            if a.get("id") == asset_id:
                if a.get("owner_id") and a.get("owner_id") != uid and not admin:
                    raise HTTPException(403, "无权删除其他成员的素材")
                (UPLOADS_DIR / a["stored_name"]).unlink(missing_ok=True)
                (UPLOADS_DIR / f"{asset_id}_poster.jpg").unlink(missing_ok=True)
            else:
                kept.append(a)
        _write_json(ASSETS_FILE, kept)
    return {"ok": True}


# ---------------- Compliance & AI Storyboard ----------------
@app.post("/api/compliance/scan")
def compliance_scan(storyboard: dict, strict: bool = False) -> dict:
    return scan_storyboard_compliance(storyboard, strict=strict)


def _classify_blueprint(req: AIStoryboardRequest, pack: dict) -> tuple[dict, str, str]:
    blueprints = list(pack.get("content_blueprints", []))
    by_id = {b["id"]: b for b in blueprints if isinstance(b, dict) and b.get("id")}
    text = f"{req.product_name} {req.product_brief}".lower()

    if req.content_type and req.content_type != "auto" and req.content_type in by_id:
        bp = by_id[req.content_type]
        return bp, bp.get("recommended_style", req.style_id), f"按指定内容方向「{bp['name']}」生成结构化分镜"

    rules = [
        ("web_product_promo", ["官网", "网页", "网站", "浏览器", "落地页", "landing", "website", "webapp", "域名", "跨端"], "检测到官网/网页产品宣传场景，匹配「官网旗舰宣传片」多端样机与微距光标结构"),
        ("kawaii_social", ["可爱", "软萌", "萌系", "糖果", "二次元", "樱花", "少女", "甜美", "手账", "萌宠", "打卡", "种草日常", "kawaii", "pastel", "cute"], "检测到软萌种草/社交氛围，匹配「糖果软萌气泡」风格与樱花粒子动效"),
        ("cyber_scifi", ["赛博", "全息", "量子", "科幻", "算力", "神经", "芯片", "机甲", "未来", "智能体", "cyber", "holo", "neon", "matrix", "quantum"], "检测到硬核科幻/全息智能语境，匹配「赛博全息空间」与脉冲粒子动效"),
        ("brand_cinema", ["电影", "预告", "剧情", "短剧", "纪录", "故事", "品牌片", "电影感", "cinema", "trailer", "film"], "检测到影视/品牌叙事语境，匹配电影级预告风格与宣言画廊结构"),
        ("pain_to_wow", ["痛点", "对比", "前后", "熬夜", "低效", "爆款", "转化", "电商", "带货", "翻倍", "省时", "痛击"], "检测到痛点反转/高转化卖点，匹配高饱和撞色对比 + 数据暴击结构"),
        ("design_portfolio", ["设计", "作品集", "摄影", "建筑", "画廊", "审美", "品牌视觉", "ui", "海报", "展览", "portfolio", "swiss"], "检测到设计/视觉展示需求，匹配瑞士国际主义画廊 + 模块网格结构"),
        ("feature_deepdive", ["代码", "api", "引擎", "架构", "系统", "部署", "并发", "延迟", "毫秒", "工程", "开发", "saas", "cli", "sdk", "pipeline"], "检测到硬核系统/开发工具属性，匹配 Linear 深空 ⌘K + 性能对比结构"),
    ]
    for bp_id, kws, reason in rules:
        if bp_id in by_id and any(k in text for k in kws):
            bp = by_id[bp_id]
            return bp, bp.get("recommended_style", req.style_id), reason

    bp = by_id.get("saas_launch") or (blueprints[0] if blueprints else {"id": "saas_launch", "name": "旗舰发布", "storyboard": pack.get("default_storyboard", {})})
    return bp, bp.get("recommended_style", "apple-keynote"), "匹配旗舰产品发布会节奏（开场破题 → 微距特写 → Bento → 落版）"


def _resolve_user_materials(asset_ids: list[str], member_id: str, is_admin: bool) -> tuple[dict[str, str], dict[str, dict], list[str], str]:
    if not asset_ids:
        return {}, {}, [], ""
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
    by_id = {a.get("id"): a for a in items if isinstance(a, dict) and a.get("id")}
    selected: list[dict] = []
    for aid in asset_ids:
        a = by_id.get(aid)
        if not a or a.get("kind") in ("audio", "font"):
            continue
        owner = a.get("owner_id")
        if not is_admin and owner and owner != member_id:
            continue
        if not (UPLOADS_DIR / str(a.get("stored_name", ""))).exists():
            continue
        selected.append(a)
    if not selected:
        return {}, {}, [], ""

    user_assets: dict[str, str] = {}
    user_meta: dict[str, dict] = {}
    m_keys: list[str] = []
    inv_lines: list[str] = []
    logo_url: str | None = None
    hero_key: str | None = None

    for idx, a in enumerate(selected):
        key = f"m_{idx}"
        m_keys.append(key)
        user_assets[key] = str(a["url"])
        meta = {
            "id": a["id"],
            "kind": a.get("kind", "image"),
            "width": int(a.get("width") or 0),
            "height": int(a.get("height") or 0),
            "orientation": a.get("orientation") or "landscape",
            "duration": float(a.get("duration") or 0.0),
            "caption": str(a.get("caption") or a.get("name") or key)[:40],
            "role": a.get("role") or "auto",
            "dominant_color": a.get("dominant_color") or "#3b82f6",
            "poster_url": a.get("poster_url"),
            "focus_x": float(a.get("focus_x") if a.get("focus_x") is not None else 0.5),
            "focus_y": float(a.get("focus_y") if a.get("focus_y") is not None else 0.46),
            "source_url": a.get("source_url"),
            "name": a.get("name") or key,
        }
        user_meta[key] = meta
        if meta["role"] == "logo" and logo_url is None:
            logo_url = user_assets[key]
        if meta["role"] == "hero" and hero_key is None:
            hero_key = key
        dim_txt = f"{meta['width']}x{meta['height']}" if meta["width"] and meta["height"] else "unknown"
        dur_txt = f", {meta['duration']}s视频" if meta["kind"] == "video" else ""
        inv_lines.append(f"- {key}: {meta['kind']} ({meta['orientation']}, {dim_txt}{dur_txt}), 说明=「{meta['caption']}」")

    if hero_key is None:
        first_img = next((k for k in m_keys if user_meta[k]["kind"] == "image"), m_keys[0])
        hero_key = first_img
    user_assets["hero_image"] = user_assets[hero_key]
    user_meta["hero_image"] = user_meta[hero_key]
    user_assets["brand_logo"] = logo_url or "./defaults/brand-icon.webp"
    return user_assets, user_meta, m_keys, "\n".join(inv_lines)


def _validate_scene_media(scenes: list[dict], m_keys: list[str], user_meta: dict[str, dict]) -> list[dict]:
    if not m_keys:
        return scenes
    first_key = m_keys[0]
    default_frame = lambda k: "phone" if user_meta.get(k, {}).get("orientation") == "portrait" else ("window" if user_meta.get(k, {}).get("role") == "feature" else "gallery")  # noqa: E731
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        d = sc.setdefault("data", {})
        if isinstance(d.get("asset_key"), str) and d["asset_key"] not in m_keys and d["asset_key"] != "hero_image":
            d["asset_key"] = m_keys[idx % len(m_keys)]
        elif d.get("asset_key") is None and sc.get("type") in {"hero_reveal", "spatial_showcase", "macro_spotlight", "bento_matrix", "media_spotlight", "media_split_story", "browser_url_launch", "interactive_focus_zoom", "webpage_scroll_tour"}:
            d["asset_key"] = m_keys[idx % len(m_keys)]
        for sat_k in ("sat_left_key", "sat_right_key", "asset_start", "asset_room", "asset_left", "asset_right", "desktop_key", "mobile_key"):
            if sat_k in d and d[sat_k] not in m_keys:
                d[sat_k] = m_keys[(idx + (1 if "left" in sat_k or "start" in sat_k else 2)) % len(m_keys)]
        if sc.get("type") == "media_split_story" and d.get("frame_mode", "auto") == "auto":
            ak = d.get("asset_key", first_key)
            d["frame_mode"] = default_frame(ak)
        if isinstance(d.get("slides"), list):
            for s_i, sl in enumerate(d["slides"]):
                if isinstance(sl, dict) and sl.get("asset_key") not in m_keys:
                    sl["asset_key"] = m_keys[s_i % len(m_keys)]
        if isinstance(d.get("items"), list) and sc.get("type") == "media_collage_grid":
            for i_i, it in enumerate(d["items"]):
                if isinstance(it, dict) and it.get("asset_key") not in m_keys:
                    it["asset_key"] = m_keys[i_i % len(m_keys)]
        if isinstance(d.get("frames"), list) and sc.get("type") == "media_filmstrip":
            for f_i, fr in enumerate(d["frames"]):
                if isinstance(fr, dict) and fr.get("asset_key") not in m_keys:
                    fr["asset_key"] = m_keys[f_i % len(m_keys)]
    return scenes


def _infer_goal(req: AIStoryboardRequest, m_keys: list[str], user_meta: dict[str, dict]) -> str:
    if req.video_goal and req.video_goal != "auto":
        return req.video_goal
    text = f"{req.product_name} {req.product_brief}".lower()
    if any(k in text for k in ("官网", "网页", "网站", "web", "landing", "http", ".com", ".ai", ".io", ".app")):
        return "web_promo"
    if any(k in text for k in ("app", "ui", "saas", "软件", "平台", "工作台", "工具", "系统", "小程序")):
        return "software_demo"
    if any(k in text for k in ("电影", "品牌", "故事", "态度", "理念", "大片")):
        return "brand_film"
    if any(k in text for k in ("快剪", "爆款", "种草", "打卡", "活动", "促销", "节奏")):
        return "social_sizzle"
    v_cnt = sum(1 for k in m_keys if user_meta.get(k, {}).get("kind") == "video")
    p_cnt = sum(1 for k in m_keys if user_meta.get(k, {}).get("orientation") == "portrait")
    if v_cnt >= 2 or (v_cnt >= 1 and len(m_keys) >= 3):
        return "social_sizzle"
    if m_keys and p_cnt >= len(m_keys) * 0.7:
        return "software_demo"
    return "product_showcase"


def _build_material_scenes(
    name: str,
    subtitle: str,
    phrases: list[str],
    short_tags: list[str],
    nums: list[str],
    m_keys: list[str],
    user_meta: dict[str, dict],
    goal: str,
    tagline: str,
) -> list[dict]:
    n = len(m_keys)
    mk = lambda idx: m_keys[idx % n]  # noqa: E731
    cap = lambda k, fb="核心亮点": str(user_meta.get(k, {}).get("caption") or fb)[:22]  # noqa: E731
    fmode = lambda k: "phone" if user_meta.get(k, {}).get("orientation") == "portrait" else ("gallery" if user_meta.get(k, {}).get("kind") == "video" else "window")  # noqa: E731
    p = lambda i, fb: (phrases[i][:24] if i < len(phrases) else fb)  # noqa: E731
    t = lambda i, fb: (short_tags[i][:12] if i < len(short_tags) else fb)  # noqa: E731

    opener_words = short_tags[:4] if len(short_tags) >= 4 else [
        t(0, name[:6]),
        cap(mk(0))[:6],
        t(1, "质感升级"),
        "大片直出",
    ]
    opener = {
        "id": "sc-1",
        "title": "01 高能开场",
        "type": "kinetic_opener",
        "theme": "dark",
        "duration_weight": 0.9,
        "transition_out": "auto",
        "data": {"words": opener_words, "punchline": p(-1, "一见倾心。")[:10], "badge_text": f"{name} · {subtitle[:14]}"},
    }
    finale = {
        "id": "sc-last",
        "title": "终幕 品牌落版",
        "type": "brand_finale",
        "theme": "dark",
        "duration_weight": 0.95,
        "transition_out": "auto",
        "data": {"brand_name": name, "brand_subtitle": subtitle, "tagline": tagline},
    }

    if goal == "web_promo":
        hero_k = next((k for k in m_keys if user_meta.get(k, {}).get("role") == "hero"), mk(0))
        mob_k = next((k for k in m_keys if user_meta.get(k, {}).get("role") == "mobile" or user_meta.get(k, {}).get("orientation") == "portrait"), None)
        tall_k = next((k for k in m_keys if user_meta.get(k, {}).get("role") == "tall_page"), None)
        alt_k = next((k for k in m_keys if user_meta.get(k, {}).get("role") == "theme_alt"), None)
        feat_keys = [k for k in m_keys if user_meta.get(k, {}).get("role") == "feature"] or [mk(i) for i in range(min(3, n))]
        domain_str = "studio.app"
        src_u = str(user_meta.get(hero_k, {}).get("source_url") or "")
        if src_u:
            domain_str = re.sub(r"^https?://(?:www\.)?", "", src_u).split("/")[0] or domain_str

        scenes = [
            {
                "id": "sc-1", "title": "01 地址栏输入破题", "type": "browser_url_launch", "theme": "dark", "duration_weight": 1.05, "transition_out": "optical-glass",
                "data": {"url_text": domain_str, "title": f"{name} · {subtitle[:14]}", "subtitle": p(0, tagline), "asset_key": hero_k, "camera_angle": "auto"},
            },
        ]
        if mob_k:
            scenes.append({
                "id": "sc-2", "title": "02 桌面+移动跨端同台", "type": "device_duo_showcase", "theme": "dark", "duration_weight": 1.05, "transition_out": "optical-glass",
                "data": {"badge": "DESKTOP + MOBILE // 60FPS", "title": f"{name} 全端无缝协同", "subtitle": p(1, "桌面宽屏与掌上移动视图同步自适应"), "desktop_key": hero_k, "mobile_key": mob_k, "url_bar": domain_str, "camera_angle": "auto"},
            })
        else:
            scenes.append({
                "id": "sc-2", "title": "02 3D 空间全景首屏", "type": "spatial_showcase", "theme": "dark", "duration_weight": 1.05, "transition_out": "optical-glass",
                "data": {"title": f"{name} 旗舰视觉体验", "subtitle": p(1, subtitle), "asset_key": hero_k, "sat_left_key": feat_keys[0], "sat_right_key": feat_keys[-1], "badge": "RETINA 60FPS", "window_tag": "LIVE // WEB"},
            })
        macro_vid_k = next((k for k in m_keys if user_meta.get(k, {}).get("role") == "live_macro" or user_meta.get(k, {}).get("kind") == "video"), None)
        focus_target_k = macro_vid_k or (feat_keys[0] if feat_keys else hero_k)
        scenes.append({
            "id": "sc-3", "title": f"03 微距交互 · {cap(focus_target_k)[:8]}", "type": "interactive_focus_zoom", "theme": "light", "duration_weight": 1.15, "transition_out": "zoom-morph",
            "data": {"eyebrow": "INTERACTIVE // FOCUS", "title": cap(focus_target_k, t(0, "核心交互直达")), "callout_pill": f"✦ {p(0, '丝滑响应 · 一键开启高效体验')[:18]}", "asset_key": focus_target_k, "focus_preset": "auto", "zoom_scale": 1.88, "show_cursor": True},
        })
        if alt_k:
            scenes.append({
                "id": "sc-4", "title": "04 昼夜双态流光对比", "type": "theme_flip_compare", "theme": "dark", "duration_weight": 1.0, "transition_out": "optical-glass",
                "data": {"title": f"{name} · 全天候视觉质感", "subtitle": "像素级色彩调校，明暗双态丝滑切换", "asset_left": alt_k, "asset_right": hero_k, "label_left": "ALTERNATE UI", "label_right": "PRIMARY UI"},
            })
        scenes.append({
            "id": "sc-5", "title": "05 长网页丝滑漫游", "type": "webpage_scroll_tour", "theme": "light", "duration_weight": 1.1, "transition_out": "optical-glass",
            "data": {"eyebrow": "FULLPAGE // TOUR", "title": f"{name} 核心脉络一览", "subtitle": p(2, "模块化清晰结构，每一屏皆为精品设计"), "asset_key": tall_k or feat_keys[-1], "url_bar": f"{domain_str}/features", "chapters": (short_tags[:3] if len(short_tags) >= 3 else ["首屏核心主张", "模块化能力矩阵", "一键极速交付"]), "camera_angle": "tilt-left"},
        })
        finale["data"]["cta_text"] = f"立即访问 {domain_str} →"
        finale["data"]["website_url"] = src_u or f"https://{domain_str}"
        scenes.append(finale)

    elif goal == "brand_film":
        scenes = [
            opener,
            {
                "id": "sc-2", "title": f"02 影院运镜 · {cap(mk(0))[:8]}", "type": "media_spotlight", "theme": "dark", "duration_weight": 1.15, "transition_out": "cinema-anamorphic",
                "data": {"asset_key": mk(0), "eyebrow": "FEATURE FILM // 01", "title": cap(mk(0), name), "subtitle": p(0, subtitle), "tags": opener_words[:3], "ken_burns": "zoom-in", "frame_mode": "editorial"},
            },
            {
                "id": "sc-3", "title": "03 品牌主张", "type": "quote_manifesto", "theme": "dark", "duration_weight": 1.0, "transition_out": "aurora-liquid",
                "data": {"eyebrow": "MANIFESTO // 创作与美学", "lines": [f"当「{name}」遇上极致秩序", p(0, "每一帧皆经过精雕细琢"), p(1, "不止好看，更见态度")], "highlight_line": t(0, name), "attribution": f"—— {name} 呈献"},
            },
            {
                "id": "sc-4", "title": f"04 深度叙事 · {cap(mk(1))[:8]}", "type": "media_split_story", "theme": "light", "duration_weight": 1.1, "transition_out": "prism-fold",
                "data": {"asset_key": mk(1), "layout": "media-left", "frame_mode": fmode(mk(1)), "eyebrow": "SPOTLIGHT // 02", "title": cap(mk(1), t(1, "匠心细节")), "body": p(1, "真实素材直接注入三维光影舞台，呈现电影级质地。"), "bullets": [t(0, "高对比质感"), t(1, "丝滑物理运镜"), t(2, "全画幅自适应")]},
            },
        ]
        if n >= 2:
            scenes.append({
                "id": "sc-5", "title": "05 视觉矩阵拼贴", "type": "media_collage_grid", "theme": "dark", "duration_weight": 1.15, "transition_out": "apple-sculpt",
                "data": {"title": f"{name} · 多维实景", "subtitle": p(2, "多角度实拍与产品画面协同呈现"), "items": [{"asset_key": mk(i), "caption": cap(mk(i))} for i in range(min(4, max(2, n))) ]},
            })
        scenes.append(finale)

    elif goal == "social_sizzle":
        scenes = [
            opener,
            {
                "id": "sc-2", "title": "02 高燃画卷快剪", "type": "media_filmstrip", "theme": "dark", "duration_weight": 1.25, "transition_out": "jitter-slash",
                "data": {"title": f"{name} · 高能时刻", "frames": [{"asset_key": mk(i), "headline": cap(mk(i)), "tag": f"BEAT 0{i+1}"} for i in range(min(5, max(3, n))) ]},
            },
            {
                "id": "sc-3", "title": f"03 焦点亮眼 · {cap(mk(0))[:8]}", "type": "media_split_story", "theme": "light", "duration_weight": 1.05, "transition_out": "starburst-iris",
                "data": {"asset_key": mk(0), "layout": "media-right", "frame_mode": fmode(mk(0)), "eyebrow": "HIGHLIGHT // REEL", "title": t(0, cap(mk(0))), "body": p(0, "一秒抓住观众视线，高能卡点停不下来。"), "bullets": short_tags[:3] or ["开场即高潮", "颜值与实力并存", "所见即所得"]},
            },
            {
                "id": "sc-4", "title": "04 实测数据背书", "type": "metric_trio", "theme": "dark", "duration_weight": 0.95, "transition_out": "apple-sculpt",
                "data": {
                    "title": f"{name} 核心实力", "subtitle": p(1, "全维度性能与体验表现"),
                    "metrics": [
                        {"value": nums[0][:6] if len(nums) > 0 else "10×", "label": t(0, "传播点击跃迁"), "pct": 96},
                        {"value": nums[1][:6] if len(nums) > 1 else "60FPS", "label": t(1, "丝滑物理动效"), "pct": 100},
                        {"value": nums[2][:6] if len(nums) > 2 else "99%", "label": t(2, "好评留存推荐"), "pct": 99},
                    ],
                },
            },
            finale,
        ]

    elif goal == "software_demo":
        scenes = [
            opener,
            {
                "id": "sc-2", "title": "02 三维空间产品秀", "type": "spatial_showcase", "theme": "dark", "duration_weight": 1.1, "transition_out": "linear-laser",
                "data": {"title": f"{name} 真实工作台", "subtitle": p(0, subtitle), "asset_key": mk(0), "sat_left_key": mk(1), "sat_right_key": mk(2), "badge": "60FPS WORKSPACE", "window_tag": "LIVE // PRODUCT"},
            },
            {
                "id": "sc-3", "title": f"03 交互特写 · {cap(mk(1))[:8]}", "type": "media_split_story", "theme": "light", "duration_weight": 1.1, "transition_out": "prism-fold",
                "data": {"asset_key": mk(1), "layout": "media-left", "frame_mode": fmode(mk(1)), "eyebrow": "WORKFLOW // 02", "title": cap(mk(1), t(0, "核心交互")), "body": p(1, "极简流程与智能算力融合，复杂操作一步直达。"), "bullets": short_tags[:3] or ["零门槛上手", "极速响应", "一键导出交付"]},
            },
            {
                "id": "sc-4", "title": "04 全场景全景画廊", "type": "gallery_carousel", "theme": "dark", "duration_weight": 1.15, "transition_out": "apple-sculpt",
                "data": {"title": f"{name} 全景能力一览", "subtitle": p(2, "每一页界面都为效率而生"), "slides": [{"asset_key": mk(i), "caption": cap(mk(i))} for i in range(min(4, max(2, n))) ]},
            },
            {
                "id": "sc-5", "title": "05 标准流程交付", "type": "timeline_steps", "theme": "light", "duration_weight": 1.0, "transition_out": "apple-sculpt",
                "data": {
                    "title": f"{name} 三步高效闭环", "subtitle": "标准化流程直出专业结果",
                    "steps": [
                        {"tag": "STEP 01", "title": t(0, "导入需求素材"), "desc": p(0, "自动识别结构并搭建工程")},
                        {"tag": "STEP 02", "title": t(1, "智能协同处理"), "desc": p(1, "核心引擎毫秒级并发编排")},
                        {"tag": "STEP 03", "title": t(2, "高清一键交付"), "desc": p(2, "成品即刻可用，全面提效")},
                    ],
                },
            },
            finale,
        ]

    else:  # product_showcase
        scenes = [
            opener,
            {
                "id": "sc-2", "title": f"02 电影特写 · {cap(mk(0))[:8]}", "type": "media_spotlight", "theme": "dark", "duration_weight": 1.1, "transition_out": "apple-sculpt",
                "data": {"asset_key": mk(0), "eyebrow": "SHOWCASE // 01", "title": cap(mk(0), name), "subtitle": p(0, subtitle), "tags": opener_words[:3], "ken_burns": "pan-right", "frame_mode": "editorial"},
            },
            {
                "id": "sc-3", "title": f"03 卖点详析 · {cap(mk(1))[:8]}", "type": "media_split_story", "theme": "light", "duration_weight": 1.1, "transition_out": "prism-fold",
                "data": {"asset_key": mk(1), "layout": "media-left", "frame_mode": fmode(mk(1)), "eyebrow": "DETAIL // 02", "title": cap(mk(1), t(0, "旗舰工艺")), "body": p(1, "从构图光影到使用体验，每一处细节皆经得起推敲。"), "bullets": short_tags[:3] or ["真实素材呈现", "黄金比例排版", "商业级交付标准"]},
            },
        ]
        if n >= 3:
            scenes.append({
                "id": "sc-4", "title": f"04 深度体验 · {cap(mk(2))[:8]}", "type": "media_split_story", "theme": "dark", "duration_weight": 1.05, "transition_out": "aurora-liquid",
                "data": {"asset_key": mk(2), "layout": "media-right", "frame_mode": fmode(mk(2)), "eyebrow": "EXPERIENCE // 03", "title": cap(mk(2), t(1, "出众表现")), "body": p(2, "动态运镜搭配专属粒子氛围，轻松塑造令人过目难忘的品牌感。"), "bullets": short_tags[2:5] or ["动态推拉运镜", "多风格随心切换", "音画同步卡点"]},
            })
        if n >= 2:
            scenes.append({
                "id": "sc-5", "title": "05 多素材杂志拼贴", "type": "media_collage_grid", "theme": "light", "duration_weight": 1.1, "transition_out": "apple-sculpt",
                "data": {"title": f"{name} · 全景精彩", "subtitle": p(-1, "多元视角汇聚成片"), "items": [{"asset_key": mk(i), "caption": cap(mk(i))} for i in range(min(4, n)) ]},
            })
        scenes.append(finale)

    for idx, s in enumerate(scenes):
        s["id"] = f"sc-{idx + 1}"
    return scenes


@app.post("/api/ai/storyboard")
def ai_storyboard(req: AIStoryboardRequest, request: Request) -> dict:
    member = auth_billing.require_member(request)
    auth_billing.ensure_can_spend(member, auth_billing.PRICE_AI_GEMINI_MICRO)

    pack = _builtin_pack()
    user_assets, user_meta, m_keys, inventory_text = _resolve_user_materials(
        req.asset_ids, member["id"], auth_billing.is_admin(member)
    )
    goal = _infer_goal(req, m_keys, user_meta)

    bp, rec_style, reason = _classify_blueprint(req, pack)
    if m_keys and req.auto_style:
        if goal == "brand_film" and rec_style == "apple-keynote":
            rec_style = "cinema-teaser"
        elif goal == "social_sizzle" and rec_style == "apple-keynote":
            rec_style = "jitter-pop"
        elif goal == "software_demo" and rec_style == "apple-keynote":
            rec_style = "linear-obsidian"

    chosen_style_id = rec_style if req.auto_style else req.style_id
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == chosen_style_id), styles[0])
    base_sb = json.loads(json.dumps(bp.get("storyboard") or pack.get("default_storyboard", {}), ensure_ascii=False))

    style_ids = ", ".join(s["id"] for s in styles)
    arch_desc = ", ".join(a["type"] for a in pack.get("scene_archetypes", []))
    cd_brief = (style.get("prompts") or {}).get("creative_director_prompt", "")[:300]

    material_block = ""
    if m_keys:
        material_block = (
            f"\n【用户真实上传素材清单（务必优先全部绑定使用，叙事目标={goal}）】\n{inventory_text}\n"
            "素材绑定铁律：\n"
            "1. 有用户素材时，所有展示图片的场景（media_spotlight / media_split_story / media_collage_grid / media_filmstrip / spatial_showcase / gallery_carousel）必须使用清单里的 m_0..m_N 作为 asset_key，严禁编造 ui_welcome 等旧默认键。\n"
            "2. 对竖图(portrait)的 media_split_story 推荐 frame_mode='phone'；对视频/实拍照片推荐 frame_mode='gallery' 或 'editorial'；对横图软件截图推荐 frame_mode='window'。\n"
            "3. 优先选用新版专属素材布局：`media_spotlight` / `media_split_story` / `media_collage_grid` / `media_filmstrip`，并与 `kinetic_opener` / `metric_trio` / `quote_manifesto` / `brand_finale` 混搭出 5–7 页节奏分明的成片。\n"
        )

    prompt = (
        f"你是顶级商业视频导演。请根据内容与真实素材自动选择最契合的视觉风格（{len(styles)} 选 1：{style_ids}）并编排 5-7 页差异化分镜。\n"
        f"产品名：{req.product_name}\n产品介绍：{req.product_brief}\n参考风格摘要：{cd_brief}\n"
        f"可用分镜布局类型：{arch_desc}\n{material_block}\n"
        '严格输出一个合法 JSON 对象，不要使用 markdown 代码块：{"recommended_style":"style_id","blueprint_id":"...","reason":"一句话理由","brand_name":"2-8字","brand_subtitle":"4-12字","tagline":"6-14字","scenes":[...]}\n'
        "每个 scene 格式：{\"id\":\"sc-1\",\"title\":\"...\",\"type\":\"...\",\"theme\":\"dark|light|auto\",\"duration_weight\":1.0,\"transition_out\":\"auto\",\"data\":{...}}。\n"
        "严禁出现网址、域名、手机号、微信号、第三方平台名。"
    )

    agy_res = agy_client.call_zitong_agy_gemini([{"role": "user", "content": prompt}])
    if agy_res.get("ok"):
        raw_txt = str(agy_res.get("content") or "").strip()
        raw_txt = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_txt, flags=re.IGNORECASE)
        m_json = re.search(r"\{[\s\S]*\}", raw_txt)
        try:
            parsed = json.loads(m_json.group(0) if m_json else raw_txt)
            if isinstance(parsed, dict) and isinstance(parsed.get("scenes"), list) and parsed["scenes"]:
                final_scenes = _validate_scene_media(parsed["scenes"], m_keys, user_meta)
                merged = {
                    **base_sb,
                    **parsed,
                    "scenes": final_scenes,
                    "assets": user_assets if user_assets else base_sb.get("assets", {}),
                    "asset_meta": user_meta if user_meta else {},
                }
                comp = scan_storyboard_compliance(merged)
                auth_billing.record_usage(
                    member["id"],
                    "ai_storyboard",
                    str(agy_res.get("model") or "agy:gemini"),
                    auth_billing.PRICE_AI_GEMINI_MICRO,
                    f"AI分镜: {req.product_name[:28]}",
                )
                return {
                    "mode": "agy-gemini",
                    "model": agy_res.get("model"),
                    "model_display": agy_res.get("model_display"),
                    "latency_ms": agy_res.get("latency_ms"),
                    "cost_points": auth_billing.PRICE_AI_GEMINI_MICRO / 1_000_000,
                    "credits": _member_credit_payload(member),
                    "recommended_style": parsed.get("recommended_style") or style["id"],
                    "blueprint_id": parsed.get("blueprint_id") or (f"material_{goal}" if m_keys else bp.get("id", "saas_launch")),
                    "reason": parsed.get("reason") or reason,
                    "note": f"已由 Google Gemini 专属导演结合 {len(m_keys)} 个素材生成 · 实扣 0.5 积分（{agy_res.get('latency_ms')}ms）" if m_keys else f"已由 Google Gemini 专属导演生成 · 实扣 0.5 积分（{agy_res.get('latency_ms')}ms）",
                    "storyboard": comp["sanitized_storyboard"],
                    "compliance": comp,
                }
        except Exception as exc:
            note = f"Google Gemini 返回解析异常，已切换本地智能编排（零扣费）: {exc}"
    else:
        note = str(agy_res.get("reason") or "Google Gemini 专属通道暂未在线，已使用本地智能编排（零扣费）")

    res = _structured_plan(
        req,
        base_sb,
        style["id"],
        f"material_{goal}" if m_keys else bp.get("id", "saas_launch"),
        reason,
        note=note,
        user_assets=user_assets,
        user_meta=user_meta,
        m_keys=m_keys,
        goal=goal,
    )
    res["cost_points"] = 0.0
    res["credits"] = _member_credit_payload(member)
    return res


def _structured_plan(
    req: AIStoryboardRequest,
    base_sb: dict,
    style_id: str,
    blueprint_id: str,
    reason: str,
    note: str,
    user_assets: dict[str, str] | None = None,
    user_meta: dict[str, dict] | None = None,
    m_keys: list[str] | None = None,
    goal: str = "product_showcase",
) -> dict:
    name = req.product_name.strip()[:10] or "新产品"
    brief = req.product_brief.strip()
    phrases = [p.strip() for p in re.split(r"[，。、；\n]+", brief) if len(p.strip()) >= 2]
    nums = re.findall(r"\d+(?:\.\d+)?[%×倍秒天路个种万+ms]+", brief)
    short_tags = [re.sub(r"^(支持|实现|拥有|提供|一键)", "", p)[:10] for p in phrases]
    short_tags = [t for t in short_tags if len(t) >= 2]

    sb = json.loads(json.dumps(base_sb, ensure_ascii=False))
    sb["blueprint_id"] = blueprint_id
    sb["brand_name"] = name
    sb["brand_subtitle"] = (phrases[0][:14] if phrases else sb.get("brand_subtitle", "新一代智能创作台"))
    sb["tagline"] = f"{name}，{phrases[-1][:14]}" if phrases else f"{name}，更进一步。"

    if m_keys and user_assets:
        meta = user_meta or {}
        sb["assets"] = user_assets
        sb["asset_meta"] = meta
        sb["scenes"] = _build_material_scenes(
            name=name,
            subtitle=sb["brand_subtitle"],
            phrases=phrases,
            short_tags=short_tags,
            nums=nums,
            m_keys=m_keys,
            user_meta=meta,
            goal=goal,
            tagline=sb["tagline"],
        )
        goal_label = {
            "brand_film": "品牌质感大片",
            "product_showcase": "产品卖点展示",
            "social_sizzle": "社媒高燃快剪",
            "software_demo": "软件与界面演示",
            "web_promo": "官网与网页发布会大片",
        }.get(goal, "专属素材大片")
        reason = f"已结合上传的 {len(m_keys)} 份真实素材，按「{goal_label}」叙事结构定制专属分镜"
    else:
        for sc in sb.get("scenes", []):
            stype = sc.get("type")
            d = sc.setdefault("data", {})
            if stype == "kinetic_opener":
                if len(short_tags) >= 4:
                    d["words"] = short_tags[:4]
                elif len(short_tags) >= 2:
                    d["words"] = [short_tags[0], short_tags[1], name[:4], "一步到位"]
                d["badge_text"] = f"{name} · {sb['brand_subtitle']}"
            elif stype == "hero_reveal":
                d["hero_title"] = f"{name} · 核心引擎"
                d["hero_sub"] = phrases[0][:16] if phrases else d.get("hero_sub", "")
                d["welcome_title"] = f"{name} 一体化工作台"
                d["welcome_sub"] = phrases[1][:18] if len(phrases) > 1 else d.get("welcome_sub", "")
            elif stype == "spatial_showcase":
                d["title"] = phrases[1][:10] if len(phrases) > 1 else f"{name} 全景空间"
                d["subtitle"] = " · ".join(phrases[:2])[:28] if phrases else d.get("subtitle", "")
            elif stype == "macro_spotlight":
                if nums:
                    d["metric_number"] = nums[0][:6]
                if phrases:
                    d["metric_label"] = phrases[0][:14]
                d["deliver_pill"] = f"{name} · 标准化成品一键交付 ✓"
            elif stype == "bento_matrix":
                orig = list(d.get("items", []))
                if len(short_tags) >= 3:
                    d["items"] = [(short_tags[i] if i < len(short_tags) else (orig[i] if i < len(orig) else f"能力 {i + 1}")) for i in range(6)]
                d["title"] = f"项{name[:4]}核心能力"
            elif stype == "timeline_steps":
                d["title"] = f"{name[:6]} 三步直出"
                steps = list(d.get("steps", []))
                for idx, st in enumerate(steps[:3]):
                    if idx < len(short_tags):
                        st["title"] = short_tags[idx][:10]
                    if idx < len(phrases):
                        st["desc"] = phrases[idx][:22]
            elif stype == "testimonial_wall":
                d["title"] = f"{name[:6]} 口碑推荐"
                qs = list(d.get("quotes", []) or d.get("cards", []))
                if qs and phrases:
                    qs[0]["quote"] = f"使用 {name} 后，{phrases[0][:24]}。"
            elif stype == "before_after_split":
                if len(phrases) >= 2:
                    d["after_title"] = f"{name}：效率重塑"
                    d["after_points"] = [p[:16] + " ✓" for p in phrases[:3]]
            elif stype == "metric_trio":
                ms = list(d.get("metrics", []))
                for idx, m in enumerate(ms[:3]):
                    if idx < len(nums):
                        m["value"] = nums[idx][:6]
                    if idx < len(short_tags):
                        m["label"] = short_tags[idx][:10]
            elif stype == "quote_manifesto":
                if len(phrases) >= 2:
                    d["lines"] = [f"关于 {name}", phrases[0][:14], phrases[1][:14]]
                    d["highlight_line"] = phrases[1][:8]
                    d["attribution"] = f"—— {name} 品牌呈献"
            elif stype == "feature_montage":
                if len(short_tags) >= 3:
                    d["beats"] = short_tags[:3]
                if len(phrases) > 1:
                    d["ai_line"] = phrases[-1][:14]
            elif stype == "brand_finale":
                d["brand_name"] = name
                d["brand_subtitle"] = sb["brand_subtitle"]
                d["tagline"] = sb["tagline"]
            elif stype == "browser_url_launch":
                slug = re.sub(r"[^a-z0-9]+", "", name.lower()) or "product"
                d["url_text"] = f"{slug}.studio"
                d["title"] = f"{name} · {sb['brand_subtitle'][:12]}"
                d["subtitle"] = phrases[0][:22] if phrases else d.get("subtitle", "")
            elif stype == "device_duo_showcase":
                d["title"] = f"{name} 全端无缝协同"
                d["subtitle"] = phrases[1][:24] if len(phrases) > 1 else "桌面宽屏与掌上移动视图同步自适应"
            elif stype == "interactive_focus_zoom":
                d["title"] = short_tags[0][:14] if short_tags else f"{name} 核心交互"
                d["callout_pill"] = f"✦ {(phrases[0][:18] if phrases else '毫秒级响应 · 所见即所得')}"
            elif stype == "theme_flip_compare":
                d["title"] = f"{name} · 全天候双态视觉"
                d["subtitle"] = phrases[2][:24] if len(phrases) > 2 else "像素级色彩调校 · 昼夜切换皆出众"
            elif stype == "webpage_scroll_tour":
                d["title"] = f"{name} 完整脉络一览"
                if len(short_tags) >= 3:
                    d["chapters"] = short_tags[:3]

    tts_engine.populate_storyboard_narration(sb, overwrite=False)
    comp = scan_storyboard_compliance(sb)
    return {
        "mode": "structured",
        "recommended_style": style_id,
        "blueprint_id": blueprint_id,
        "reason": reason,
        "note": note,
        "storyboard": comp["sanitized_storyboard"],
        "compliance": comp,
    }



# ---------------- Webpage URL Deconstructor & Standalone Interactive HTML Exporter ----------------
@app.post("/api/url/ingest")
def ingest_url_to_promo(req: UrlIngestRequest, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    try:
        ing = url_ingestor.ingest_webpage(req.url, UPLOADS_DIR, uid, record_interaction=req.record_interaction)
    except ValueError as ve:
        raise HTTPException(400, str(ve))
    except Exception as exc:
        raise HTTPException(502, f"网页解析失败：{exc}")

    created_assets: list[dict] = ing.get("assets") or []
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        for a in reversed(created_assets):
            items.insert(0, a)
        _write_json(ASSETS_FILE, items)

    brand_kit = {
        "url": ing["url"],
        "domain": ing["domain"],
        "page_theme": ing.get("page_theme", "dark"),
        "brand_name": ing["brand_name"],
        "brand_subtitle": ing["brand_subtitle"],
        "tagline": ing["tagline"],
        "cta_text": ing.get("cta_text") or f"访问 {ing['domain']}",
        "selling_points": ing.get("selling_points") or [],
        "metrics": ing.get("metrics") or [],
        "palette": ing["palette"],
        "engine": ing.get("engine", "playwright-retina"),
    }

    # Recommend ideal style based on detected webpage luminance & aesthetic
    if req.style_id and req.style_id != "auto":
        rec_style = req.style_id
    else:
        rec_style = "linear-obsidian" if brand_kit["page_theme"] == "dark" else "apple-keynote"

    if not req.auto_storyboard:
        return {
            "ok": True,
            "brand_kit": brand_kit,
            "assets": created_assets,
            "recommended_style": rec_style,
            "storyboard": None,
        }

    asset_ids = [a["id"] for a in created_assets if a.get("kind") in ("image", "video")]
    brief_joined = "，".join([brand_kit["brand_subtitle"], *brand_kit["selling_points"], *brand_kit["metrics"]])
    ai_req = AIStoryboardRequest(
        product_name=brand_kit["brand_name"],
        product_brief=brief_joined,
        style_id=rec_style,
        content_type="web_product_promo",
        auto_style=(req.style_id == "auto"),
        asset_ids=asset_ids,
        video_goal="web_promo",
    )
    pack = _builtin_pack()
    user_assets, user_meta, m_keys, _ = _resolve_user_materials(asset_ids, uid, auth_billing.is_admin(member))
    base_sb = json.loads(json.dumps(pack.get("default_storyboard", {}), ensure_ascii=False))
    plan = _structured_plan(
        ai_req,
        base_sb,
        rec_style,
        "web_product_promo",
        reason=f"已自动拆解网页 {ing['domain']}（提取品牌色 {ing['palette']['accent']} 与 {len(created_assets)} 份多端视图）生成发布会分镜",
        note=f"🌐 已拆解 {ing['domain']} · 生成 {len(created_assets)} 份视网膜素材与专属网页大片（零扣费）",
        user_assets=user_assets,
        user_meta=user_meta,
        m_keys=m_keys,
        goal="web_promo",
    )
    sb = plan["storyboard"]
    sb["brand_kit"] = brand_kit
    sb["website_domain"] = ing["domain"]
    sb["website_url"] = ing["url"]
    tts_engine.populate_storyboard_narration(sb, overwrite=True)

    sub_mode = "off"
    rec_dur = None
    if req.auto_voiceover:
        vo_res = tts_engine.synthesize_storyboard_voiceover(
            storyboard=sb,
            work_dir=WORK_DIR,
            voice_id=req.voice_id,
            rate_pct=5,
            base_duration_sec=26.25,
            sync_timeline=True,
        )
        rec_dur = vo_res.get("recommended_duration_sec")
        sub_mode = "apple-glass"

    return {
        "ok": True,
        "recommended_duration_sec": rec_dur,
        "brand_kit": brand_kit,
        "assets": created_assets,
        "recommended_style": rec_style,
        "motion_options": {
            **DEFAULT_MOTION_OPTIONS,
            "brand_palette_mode": "extracted" if req.apply_brand_color else "auto",
            "window_chrome_mode": "macos-glass",
            "text_reveal_mode": "optical-blur",
            "camera_relay": True,
            "bezel_3d": True,
            "subtitle_mode": sub_mode,
        },
        "note": plan["note"],
        "storyboard": sb,
    }


def _inline_asset_to_data_uri(url_str: str) -> str:
    if not url_str or not isinstance(url_str, str) or url_str.startswith("data:") or url_str.startswith("http"):
        return url_str
    clean = url_str.lstrip("./")
    fpath: Path | None = None
    if clean.startswith("defaults/"):
        fpath = HERE / "assets" / clean
    elif clean.startswith("api/assets/"):
        aid = clean.split("/")[2]
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        match = next((a for a in items if isinstance(a, dict) and a.get("id") == aid), None)
        if match:
            fpath = UPLOADS_DIR / str(match.get("stored_name", ""))
    if fpath and fpath.exists() and fpath.is_file() and fpath.stat().st_size <= 15 * 1024 * 1024:
        mime = mimetypes.guess_type(str(fpath))[0] or "image/webp"
        b64 = base64.b64encode(fpath.read_bytes()).decode("ascii")
        return f"data:{mime};base64,{b64}"
    return url_str


@app.post("/api/export/html")
def export_interactive_web_promo(req: HtmlExportRequest, request: Request) -> HTMLResponse:
    """Zero-credit export: bundle player + engine + Base64 assets into a single interactive 60fps HTML promo."""
    auth_billing.require_member(request)
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == req.style_id), styles[0])
    sb = json.loads(json.dumps(req.storyboard or {}, ensure_ascii=False))
    assets_map = sb.get("assets") if isinstance(sb.get("assets"), dict) else {}
    for k, v in list(assets_map.items()):
        if isinstance(v, str):
            assets_map[k] = _inline_asset_to_data_uri(v)
    for def_k, def_p in [
        ("brand_logo", "./defaults/brand-icon.webp"),
        ("hero_image", "./defaults/ai-director-bust.webp"),
        ("ui_welcome", "./defaults/ui_welcome_dark.png"),
        ("ui_docs", "./defaults/ui_docs_light.png"),
        ("ui_breakdown", "./defaults/ui_breakdown_light.png"),
        ("ui_start", "./defaults/ui_start_light.png"),
        ("ui_room", "./defaults/ui_room_dark.png"),
    ]:
        if def_k not in assets_map:
            assets_map[def_k] = _inline_asset_to_data_uri(def_p)
    sb["assets"] = assets_map
    meta_map = sb.get("asset_meta") if isinstance(sb.get("asset_meta"), dict) else {}
    for _mk, mv in meta_map.items():
        if isinstance(mv, dict) and isinstance(mv.get("poster_url"), str):
            mv["poster_url"] = _inline_asset_to_data_uri(mv["poster_url"])
    mo_export = {**DEFAULT_MOTION_OPTIONS, **(req.motion_options or {})}
    if mo_export.get("custom_font_asset_id"):
        mo_export["custom_font_url"] = _inline_asset_to_data_uri(f"./api/assets/{mo_export['custom_font_asset_id']}")
    req.motion_options = mo_export

    cfg_obj = {
        "aspect": req.aspect,
        "motion_options": {**DEFAULT_MOTION_OPTIONS, **(req.motion_options or {})},
        "style": style,
        "storyboard": sb,
    }
    web_dir = HERE / "web"
    html_tpl = (web_dir / "player.html").read_text(encoding="utf-8")
    shaders_js = (web_dir / "modules" / "shaders.js").read_text(encoding="utf-8")
    particles_js = (web_dir / "modules" / "particles.js").read_text(encoding="utf-8")
    transitions_js = (web_dir / "modules" / "transitions.js").read_text(encoding="utf-8")
    engine_js = (web_dir / "engine.js").read_text(encoding="utf-8")

    # Replace relative default image attributes in static HTML with inlined URIs
    for def_rel in ("./defaults/brand-icon.webp", "./defaults/ui_welcome_dark.png", "./defaults/ui_docs_light.png", "./defaults/ui_breakdown_light.png", "./defaults/ui_start_light.png", "./defaults/ui_room_dark.png"):
        html_tpl = html_tpl.replace(def_rel, _inline_asset_to_data_uri(def_rel))

    safe_cfg_json = json.dumps(cfg_obj, ensure_ascii=False).replace("</", "<\\/")
    runner_js = f"""
<div id="standalone-hud" style="position:fixed; bottom:18px; left:50%; transform:translateX(-50%); z-index:9999; display:flex; align-items:center; gap:10px; padding:8px 16px; border-radius:999px; background:rgba(10,14,24,0.82); border:1px solid rgba(255,255,255,0.18); backdrop-filter:blur(16px); color:#f8fafc; font:600 12.5px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif; box-shadow:0 16px 40px rgba(0,0,0,0.5);">
  <button id="sh-play" style="border:0; background:rgba(255,255,255,0.14); color:#fff; padding:5px 12px; border-radius:999px; cursor:pointer; font-weight:700;">⏸ 暂停</button>
  <input id="sh-scrub" type="range" min="0" max="1575" value="0" style="width:180px; accent-color:#3b82f6; cursor:pointer;" />
  <span id="sh-time" style="font-family:monospace; font-size:11.5px; opacity:0.82; min-width:74px;">0.0s</span>
</div>
<script>{shaders_js}</script>
<script>{particles_js}</script>
<script>{transitions_js}</script>
<script>{engine_js}</script>
<script>
(() => {{
  const PROJECT_CFG = {safe_cfg_json};
  const dur = Number(PROJECT_CFG.style?.duration_sec || 26.25);
  const totalF = Math.max(60, Math.round(dur * 60));
  const scrub = document.getElementById("sh-scrub");
  const btn = document.getElementById("sh-play");
  const tm = document.getElementById("sh-time");
  scrub.max = totalF;
  let playing = true, frame = 0, last = 0;
  btn.onclick = () => {{ playing = !playing; btn.textContent = playing ? "⏸ 暂停" : "▶ 播放"; }};
  scrub.oninput = (e) => {{ playing = false; btn.textContent = "▶ 播放"; frame = Number(e.target.value); window.renderAt(frame, 60); tm.textContent = (frame/60).toFixed(1) + "s / " + dur.toFixed(1) + "s"; }};
  window.loadProject(PROJECT_CFG).then(() => {{
    function loop(now) {{
      if (playing) {{
        if (!last) last = now;
        frame += Math.min(0.1, (now - last) / 1000) * 60;
        if (frame >= totalF) frame = 0;
        window.renderAt(Math.round(frame), 60);
        scrub.value = Math.round(frame);
        tm.textContent = (frame/60).toFixed(1) + "s / " + dur.toFixed(1) + "s";
      }}
      last = now;
      requestAnimationFrame(loop);
    }}
    requestAnimationFrame(loop);
  }});
}})();
</script>
"""
    bundled = re.sub(
        r'<script src="\./modules/shaders\.js"></script>[\s\S]*?<script src="\./engine\.js"></script>',
        lambda _: runner_js,
        html_tpl,
    )
    bundled = bundled.replace("<title>Promo Studio Motion Player v4</title>", f"<title>{req.project_name} · Interactive Web Promo</title>")
    safe_slug = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fa5]+", "-", req.project_name).strip("-") or "web-promo"
    return HTMLResponse(
        content=bundled,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{urllib_quote(safe_slug)}.html"},
    )


# ---------------- v6/v7 AI Keynote Voiceover, Visual Critic & Cloud Review Share APIs ----------------
@app.get("/api/tts/voices")
def list_tts_voices() -> dict:
    return {"ok": True, "edge_tts_ready": tts_engine.has_edge_tts(), "voices": tts_engine.VOICE_PRESETS}


@app.post("/api/tts/script")
def generate_tts_script(req: VoiceoverScriptRequest, request: Request) -> dict:
    auth_billing.require_member(request)
    sb = json.loads(json.dumps(req.storyboard or {}, ensure_ascii=False))
    lines = tts_engine.populate_storyboard_narration(sb, overwrite=req.overwrite)
    return {"ok": True, "lines": lines, "storyboard": sb}


@app.post("/api/tts/synthesize")
def synthesize_tts_voiceover(req: VoiceoverSynthesizeRequest, request: Request) -> dict:
    auth_billing.require_member(request)
    sb = json.loads(json.dumps(req.storyboard or {}, ensure_ascii=False))
    return tts_engine.synthesize_storyboard_voiceover(
        storyboard=sb,
        work_dir=WORK_DIR,
        voice_id=req.voice_id,
        rate_pct=req.rate_pct,
        base_duration_sec=req.base_duration_sec,
        sync_timeline=req.sync_timeline,
    )


@app.get("/api/tts/audio/{vo_id}")
def get_tts_audio(vo_id: str) -> FileResponse:
    safe_id = re.sub(r"[^a-f0-9]", "", (vo_id or "").lower())[:20]
    wav_path = WORK_DIR / f"vo_{safe_id}.wav"
    if not safe_id or not wav_path.exists():
        raise HTTPException(404, "Voiceover audio not found")
    return FileResponse(wav_path, media_type="audio/wav")


@app.post("/api/ai/visual-critic")
def visual_critic_inspect(req: VisualCriticRequest, request: Request) -> dict:
    """Inspect screenshot or video poster via Gemini Vision (or local CV saliency fallback) to pinpoint focal button & camera setup."""
    auth_billing.require_member(request)
    fpath: Path | None = None
    caption = ""
    target_aid = (req.asset_id or "").strip()

    if not target_aid and req.asset_key and isinstance(req.storyboard, dict):
        am = (req.storyboard.get("asset_meta") or {}).get(req.asset_key) or {}
        target_aid = str(am.get("id") or "")
        url_ref = str((req.storyboard.get("assets") or {}).get(req.asset_key) or "")
        if not target_aid and "api/assets/" in url_ref:
            target_aid = url_ref.split("api/assets/")[-1].split("/")[0]
        elif not target_aid and "defaults/" in url_ref:
            def_name = url_ref.split("defaults/")[-1]
            cand = HERE / "assets" / "defaults" / def_name
            if cand.exists():
                fpath = cand

    if target_aid:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        match = next((a for a in items if isinstance(a, dict) and a.get("id") == target_aid), None)
        if match:
            caption = str(match.get("caption") or match.get("name") or "")
            if match.get("kind") == "video":
                poster = UPLOADS_DIR / f"{target_aid}_poster.jpg"
                if poster.exists():
                    fpath = poster
            else:
                cand = UPLOADS_DIR / str(match.get("stored_name", ""))
                if cand.exists():
                    fpath = cand

    if fpath is None:
        fpath = HERE / "assets" / "defaults" / "ui_docs_light.png"

    mime = mimetypes.guess_type(str(fpath))[0] or "image/png"
    res = agy_client.inspect_visual_asset_with_critic(fpath.read_bytes(), mime_type=mime, caption=caption)

    if target_aid:
        with _LOCK:
            items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
            for a in items:
                if isinstance(a, dict) and a.get("id") == target_aid:
                    a["focus_x"] = res["focus_x"]
                    a["focus_y"] = res["focus_y"]
                    break
            _write_json(ASSETS_FILE, items)

    return res


@app.post("/api/shares")
def create_or_update_share(req: ShareCreateRequest, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == req.style_id), styles[0])

    with _LOCK:
        shares = list(_read_json(SHARES_FILE, []))  # type: ignore[arg-type]
        existing = next(
            (s for s in shares if isinstance(s, dict) and s.get("owner_id") == uid and req.project_id and s.get("project_id") == req.project_id),
            None,
        )
        share_id = existing["id"] if existing else f"sh-{uuid.uuid4().hex[:10]}"
        comments = existing.get("comments", []) if existing else []
        mo = {**DEFAULT_MOTION_OPTIONS, **(req.motion_options or {})}
        if mo.get("custom_font_asset_id"):
            mo["custom_font_url"] = f"/api/assets/{mo['custom_font_asset_id']}"
        rec = {
            "id": share_id,
            "owner_id": uid,
            "owner_name": member.get("username") or "创作者",
            "project_id": req.project_id,
            "project_name": req.project_name.strip() or "未命名宣传片",
            "style_id": style["id"],
            "style": style,
            "aspect": req.aspect,
            "motion_options": mo,
            "storyboard": req.storyboard,
            "render_job_id": req.render_job_id,
            "comments": comments,
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        shares = [s for s in shares if isinstance(s, dict) and s.get("id") != share_id]
        shares.insert(0, rec)
        _write_json(SHARES_FILE, shares[:200])

    base_origin = str(request.base_url).rstrip("/")
    share_url = f"{base_origin}/share/{share_id}"
    embed_html = f'<iframe src="{share_url}?embed=1" style="width:100%;max-width:960px;aspect-ratio:{req.aspect.replace(":","/")};border:0;border-radius:18px;box-shadow:0 24px 64px rgba(0,0,0,0.35);" allow="autoplay; fullscreen" loading="lazy"></iframe>'
    return {"ok": True, "share_id": share_id, "share_url": share_url, "embed_html": embed_html, "share": rec}


@app.get("/api/shares/{share_id}")
def get_share_data(share_id: str) -> dict:
    shares = list(_read_json(SHARES_FILE, []))  # type: ignore[arg-type]
    match = next((s for s in shares if isinstance(s, dict) and s.get("id") == share_id), None)
    if not match:
        raise HTTPException(404, "分享链接不存在或已失效")
    return match


@app.post("/api/shares/{share_id}/comments")
def add_share_comment(share_id: str, payload: ShareCommentRequest) -> dict:
    txt = (payload.text or "").strip()[:280]
    if not txt:
        raise HTTPException(400, "请输入审片批注内容")
    author = (payload.author or "审片嘉宾").strip()[:24] or "审片嘉宾"
    t_sec = round(max(0.0, min(600.0, float(payload.time_sec or 0.0))), 1)
    item = {
        "id": f"cmt-{uuid.uuid4().hex[:8]}",
        "author": author,
        "time_sec": t_sec,
        "text": txt,
        "created_at": time.strftime("%m-%d %H:%M"),
    }
    with _LOCK:
        shares = list(_read_json(SHARES_FILE, []))  # type: ignore[arg-type]
        match = next((s for s in shares if isinstance(s, dict) and s.get("id") == share_id), None)
        if not match:
            raise HTTPException(404, "分享项目不存在")
        cmts = list(match.get("comments") or [])
        cmts.append(item)
        cmts.sort(key=lambda c: float(c.get("time_sec") or 0.0))
        match["comments"] = cmts[-80:]
        _write_json(SHARES_FILE, shares)
    return {"ok": True, "comment": item, "comments": match["comments"]}


@app.delete("/api/shares/{share_id}/comments/{comment_id}")
def delete_share_comment(share_id: str, comment_id: str, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    admin = auth_billing.is_admin(member)
    with _LOCK:
        shares = list(_read_json(SHARES_FILE, []))  # type: ignore[arg-type]
        match = next((s for s in shares if isinstance(s, dict) and s.get("id") == share_id), None)
        if not match:
            raise HTTPException(404, "分享项目不存在")
        if match.get("owner_id") != uid and not admin:
            raise HTTPException(403, "仅创建者可清理批注")
        match["comments"] = [c for c in (match.get("comments") or []) if c.get("id") != comment_id]
        _write_json(SHARES_FILE, shares)
    return {"ok": True, "comments": match["comments"]}


@app.get("/share/{share_id}")
def view_cloud_review_page(share_id: str, embed: int = 0) -> HTMLResponse:
    shares = list(_read_json(SHARES_FILE, []))  # type: ignore[arg-type]
    match = next((s for s in shares if isinstance(s, dict) and s.get("id") == share_id), None)
    if not match:
        raise HTTPException(404, "该宣传片分享页不存在或已被移除")

    # Normalize relative `./api/...` or `./defaults/...` URLs inside storyboard to root-relative `/api/...` & `/defaults/...`
    sb = json.loads(json.dumps(match.get("storyboard") or {}, ensure_ascii=False))
    assets_map = sb.get("assets") if isinstance(sb.get("assets"), dict) else {}
    for k, v in list(assets_map.items()):
        if isinstance(v, str) and v.startswith("./"):
            assets_map[k] = "/" + v[2:]
    vo_url = str((sb.get("voiceover") or {}).get("audio_url") or "")
    if vo_url.startswith("./"):
        vo_url = "/" + vo_url[2:]

    cfg_payload = {
        "aspect": match.get("aspect", "16:9"),
        "motion_options": match.get("motion_options") or DEFAULT_MOTION_OPTIONS,
        "style": match.get("style"),
        "storyboard": sb,
    }
    safe_json = json.dumps(cfg_payload, ensure_ascii=False).replace("</", "<\\/")
    safe_cmts = json.dumps(match.get("comments") or [], ensure_ascii=False).replace("</", "<\\/")
    proj_title = re.sub(r"[<>]", "", str(match.get("project_name") or "宣传片审片页"))

    page_html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{proj_title} · 在线交互预览与审片中心</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{ height: 100%; background: #06080f; color: #f4f6fb; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC', sans-serif; }}
    .wrap {{ display: grid; grid-template-columns: {'1fr' if embed else '1fr 340px'}; height: 100vh; overflow: hidden; }}
    .stage-col {{ display: flex; flex-direction: column; align-items: center; justify-content: space-between; padding: {'0' if embed else '16px 20px'}; background: radial-gradient(circle at 50% 40%, #151e34 0%, #06080f 75%); min-height: 0; }}
    .player-box {{ flex: 1; width: 100%; display: flex; align-items: center; justify-content: center; min-height: 0; }}
    .frame-shell {{ border-radius: {'0' if embed else '18px'}; overflow: hidden; border: {'0' if embed else '1px solid rgba(255,255,255,0.16)'}; box-shadow: 0 28px 80px rgba(0,0,0,0.7); background: #000; }}
    iframe {{ width: 100%; height: 100%; border: 0; display: block; }}
    .bar {{ width: 100%; max-width: 780px; display: flex; align-items: center; gap: 10px; padding: 10px 16px; background: rgba(13,18,30,0.92); border: 1px solid rgba(255,255,255,0.12); border-radius: 999px; margin-top: 10px; {'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);width:calc(100% - 28px);z-index:40;' if embed else ''} }}
    .btn {{ border: 1px solid rgba(255,255,255,0.2); background: #151d2e; color: #fff; padding: 6px 13px; border-radius: 999px; font-size: 12px; font-weight: 700; cursor: pointer; text-decoration: none; white-space: nowrap; }}
    .btn-pri {{ background: linear-gradient(135deg, #2563eb, #7c3aed); border-color: transparent; }}
    .side {{ background: #0c101a; border-left: 1px solid rgba(255,255,255,0.1); display: {'none' if embed else 'flex'}; flex-direction: column; overflow: hidden; }}
    .side-hd {{ padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,0.09); font-weight: 800; font-size: 14px; display: flex; justify-content: space-between; align-items: center; }}
    .cmt-list {{ flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }}
    .cmt {{ padding: 10px 12px; border-radius: 11px; background: #131927; border: 1px solid rgba(255,255,255,0.08); cursor: pointer; transition: .14s; }}
    .cmt:hover {{ border-color: #60a5fa; }}
    .cmt-form {{ padding: 12px; border-top: 1px solid rgba(255,255,255,0.09); display: flex; flex-direction: column; gap: 8px; background: #0a0e17; }}
    input, textarea {{ width: 100%; background: #060911; border: 1px solid rgba(255,255,255,0.14); color: #fff; border-radius: 9px; padding: 7px 10px; font-size: 12px; font-family: inherit; }}
    @media (max-width: 900px) {{ .wrap {{ grid-template-columns: 1fr; height: auto; overflow: auto; }} .stage-col {{ height: 70vh; }} .side {{ height: 60vh; }} }}
  </style>
</head>
<body>
<div class="wrap">
  <div class="stage-col">
    {'<div style="width:100%;display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><strong style="font-size:15px;">🎬 ' + proj_title + '</strong><a class="btn" href="/" target="_blank">✨ 用有剧大片工坊免费制作同款 ↗</a></div>' if not embed else ''}
    <div class="player-box" id="pbox"><div class="frame-shell" id="fshell"><iframe id="pframe" src="/player.html"></iframe></div></div>
    <div class="bar">
      <button class="btn" id="b-play">⏸ 暂停</button>
      <input type="range" id="scrub" min="0" max="1575" value="0" style="flex:1;accent-color:#3b82f6;cursor:pointer;border:0;padding:0;" />
      <span id="t-lbl" style="font-family:monospace;font-size:12px;color:#cbd5e1;min-width:86px;text-align:right;">0.0s</span>
    </div>
  </div>
  <aside class="side">
    <div class="side-hd"><span>💬 时间轴审片批注</span><span id="c-cnt" style="font-size:11px;color:#93c5fd;">0 条</span></div>
    <div class="cmt-list" id="c-list"></div>
    <div class="cmt-form">
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#93c5fd;"><span>将在当前画面时间点打标：</span><strong id="pin-t">@ 0.0s</strong></div>
      <input type="text" id="c-author" placeholder="你的称呼（如：产品经理 / 王总）" maxlength="24" />
      <textarea id="c-text" rows="2" placeholder="输入对该镜头的修改建议，点击批注可直接跳帧…" maxlength="260"></textarea>
      <button class="btn btn-pri" id="c-send" style="justify-content:center;">📌 提交当前帧批注</button>
    </div>
  </aside>
</div>
<audio id="vo-audio" preload="auto" src="{vo_url}"></audio>
<script>
(() => {{
  const CFG = {safe_json};
  let comments = {safe_cmts};
  const dur = Number(CFG.style?.duration_sec || 26.25);
  const totalF = Math.max(60, Math.round(dur * 60));
  const pf = document.getElementById("pframe");
  const scrub = document.getElementById("scrub");
  const voEl = document.getElementById("vo-audio");
  const hasVo = Boolean("{vo_url}" && CFG.storyboard?.voiceover?.enabled);
  scrub.max = totalF;
  let playing = true, frame = 0, last = 0;

  function fit() {{
    const box = document.getElementById("pbox"), sh = document.getElementById("fshell");
    const r = CFG.aspect === "16:9" ? 16/9 : CFG.aspect === "1:1" ? 1 : 9/16;
    let w = box.clientWidth, h = w / r;
    if (h > box.clientHeight) {{ h = box.clientHeight; w = h * r; }}
    sh.style.width = Math.max(180, Math.floor(w)) + "px";
    sh.style.height = Math.max(180, Math.floor(h)) + "px";
  }}
  window.addEventListener("resize", fit); fit();

  function sync(load = false) {{
    if (pf.contentWindow) pf.contentWindow.postMessage({{ type: load ? "loadProject" : "renderFrame", payload: CFG, frame: Math.round(frame), fps: 60 }}, "*");
    scrub.value = Math.round(frame);
    const s = (frame / 60).toFixed(1);
    document.getElementById("t-lbl").textContent = s + "s / " + dur.toFixed(1) + "s";
    const pt = document.getElementById("pin-t"); if (pt) pt.textContent = "@ " + s + "s";
  }}
  pf.addEventListener("load", () => sync(true));
  setTimeout(() => sync(true), 250);

  document.getElementById("b-play").onclick = (e) => {{
    playing = !playing;
    e.target.textContent = playing ? "⏸ 暂停" : "▶ 播放";
    if (hasVo) {{ if (playing) {{ voEl.currentTime = frame / 60; voEl.play().catch(()=>{{}}); }} else voEl.pause(); }}
  }};
  scrub.oninput = (e) => {{
    playing = false; document.getElementById("b-play").textContent = "▶ 播放";
    if (hasVo) voEl.pause();
    frame = Number(e.target.value); sync(false);
  }};

  function drawComments() {{
    const box = document.getElementById("c-list"), cnt = document.getElementById("c-cnt");
    if (!box) return;
    cnt.textContent = comments.length + " 条";
    if (!comments.length) {{ box.innerHTML = '<div style="color:#64748b;font-size:12px;text-align:center;padding:24px 8px;">暂无审片意见，拖动进度条可在任意秒数打点批注。</div>'; return; }}
    box.innerHTML = comments.map(c => `<div class="cmt" data-sec="${{c.time_sec}}"><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px;"><strong style="color:#93c5fd;">@ ${{Number(c.time_sec).toFixed(1)}}s · ${{c.author}}</strong><span style="color:#64748b;">${{c.created_at || ""}}</span></div><div style="font-size:12.5px;line-height:1.45;color:#e2e8f0;">${{c.text.replace(/</g,"&lt;")}}</div></div>`).join("");
    box.querySelectorAll(".cmt").forEach(el => el.onclick = () => {{
      playing = false; document.getElementById("b-play").textContent = "▶ 播放";
      if (hasVo) voEl.pause();
      frame = Math.min(totalF, Math.round(Number(el.dataset.sec) * 60));
      sync(false);
    }});
  }}
  drawComments();

  document.getElementById("c-send")?.addEventListener("click", async () => {{
    const txt = document.getElementById("c-text").value.trim();
    if (!txt) return;
    const author = document.getElementById("c-author").value.trim() || "审片嘉宾";
    const r = await fetch("/api/shares/{share_id}/comments", {{
      method: "POST", headers: {{"Content-Type": "application/json"}},
      body: JSON.stringify({{ author, time_sec: Number((frame / 60).toFixed(1)), text: txt }})
    }});
    if (r.ok) {{
      const d = await r.json();
      comments = d.comments || [];
      document.getElementById("c-text").value = "";
      drawComments();
    }}
  }});

  function loop(now) {{
    if (playing) {{
      if (!last) last = now;
      frame += Math.min(0.1, (now - last) / 1000) * 60;
      if (frame >= totalF) {{ frame = 0; if (hasVo) {{ voEl.currentTime = 0; voEl.play().catch(()=>{{}}); }} }}
      sync(false);
    }}
    last = now;
    requestAnimationFrame(loop);
  }}
  requestAnimationFrame(loop);
}})();
</script>
</body>
</html>"""
    return HTMLResponse(content=page_html)

# ---------------- Async Server Render Queue ----------------
def _update_render(job_id: str, **fields: object) -> None:
    with _LOCK:
        items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
        for r in items:
            if r.get("id") == job_id:
                r.update(fields)
                break
        _write_json(RENDERS_FILE, items)


def _run_render_job(job_id: str, req: RenderRequest, style: dict, owner_id: str, cost_micro: int) -> None:
    try:
        _update_render(job_id, status="running", progress=0.02, message="排队就绪，正在初始化渲染管线…")
        out_mp4 = RENDERS_DIR / f"{job_id}.mp4"
        out_poster = RENDERS_DIR / f"{job_id}.jpg"

        custom_audio_path: Path | None = None
        if req.custom_audio_id:
            assets = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
            match = next((a for a in assets if a.get("id") == req.custom_audio_id), None)
            if match:
                custom_audio_path = UPLOADS_DIR / match["stored_name"]

        fps = 60 if req.fps >= 60 else 30
        mo_job = {**DEFAULT_MOTION_OPTIONS, **(req.motion_options or {})}
        if mo_job.get("custom_font_asset_id"):
            mo_job["custom_font_url"] = f"./api/assets/{mo_job['custom_font_asset_id']}"
        cfg = {
            "aspect": req.aspect,
            "motion_options": mo_job,
            "style": style,
            "storyboard": req.storyboard,
        }
        # Local loopback base URL so Playwright inside server reaches FastAPI static & uploaded assets cleanly
        local_base = f"http://127.0.0.1:{PORT}"
        info = render_promo_video(
            job_id=job_id,
            base_url=local_base,
            config=cfg,
            out_mp4=out_mp4,
            out_poster=out_poster,
            work_dir=WORK_DIR,
            fps=fps,
            workers=2,
            custom_audio_path=custom_audio_path,
            on_progress=lambda p, m: _update_render(job_id, progress=round(p, 3), message=m),
        )
        # Deduct credits ONLY after render succeeds cleanly
        auth_billing.record_usage(
            owner_id,
            f"render_{fps}fps",
            f"promo-render-{fps}fps",
            cost_micro,
            f"{req.project_name[:28]} ({style['id']} {req.aspect} {fps}fps)",
        )
        _update_render(
            job_id,
            status="succeeded",
            progress=1.0,
            charged=True,
            message=f"完成 · {info['width']}×{info['height']} @ {info['fps']}fps",
            info=info,
            download_url=f"./api/renders/{job_id}/download",
            poster_url=f"./api/renders/{job_id}/poster",
        )
    except Exception as exc:
        _update_render(job_id, status="failed", charged=False, message=f"渲染失败（零扣费）: {exc}")


@app.get("/api/renders")
def list_renders(request: Request) -> list[dict]:
    member = auth_billing.current_member(request)
    if not member:
        return []
    admin = auth_billing.is_admin(member)
    uid = member["id"]
    with _LOCK:
        items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
    if admin:
        return items
    return [r for r in items if isinstance(r, dict) and r.get("owner_id") == uid]


@app.post("/api/renders")
def start_render(req: RenderRequest, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == req.style_id), None)
    if not style:
        raise HTTPException(400, f"Unknown style_id: {req.style_id}")

    fps = 60 if req.fps >= 60 else 30
    if fps >= 60 and not auth_billing.is_admin(member):
        tr = auth_billing.trial_status(member)
        if tr.get("active"):
            raise HTTPException(402, f"累计充值满 {auth_billing.TRIAL_UNLOCK_POINTS} 积分即可解锁 60FPS 旗舰导出版")

    cost_micro = auth_billing.PRICE_RENDER_60_MICRO if fps >= 60 else auth_billing.PRICE_RENDER_30_MICRO
    auth_billing.ensure_can_spend(member, cost_micro)

    job_id = f"ren-{uuid.uuid4().hex[:10]}"
    rec = {
        "id": job_id,
        "owner_id": uid,
        "project_name": req.project_name,
        "style_id": style["id"],
        "style_name": style["name"],
        "aspect": req.aspect,
        "fps": fps,
        "cost_micro": cost_micro,
        "cost_points": cost_micro / 1_000_000,
        "charged": False,
        "status": "queued",
        "progress": 0.0,
        "message": "任务已入队，等待渲染线程…",
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "download_url": None,
        "poster_url": None,
    }
    with _LOCK:
        items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
        items.insert(0, rec)
        _write_json(RENDERS_FILE, items[:40])

    t = threading.Thread(target=_run_render_job, args=(job_id, req, style, uid, cost_micro), daemon=True)
    t.start()
    return rec



def _run_campaign_pack_job(job_id: str, req: RenderRequest, style: dict, owner_id: str, cost_micro: int) -> None:
    try:
        _update_render(job_id, status="running", progress=0.02, message="正在初始化三画幅全渠道渲染矩阵…")
        out_zip = RENDERS_DIR / f"{job_id}_pack.zip"
        out_mp4 = RENDERS_DIR / f"{job_id}.mp4"
        out_poster = RENDERS_DIR / f"{job_id}.jpg"

        custom_audio_path: Path | None = None
        if req.custom_audio_id:
            assets = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
            match = next((a for a in assets if a.get("id") == req.custom_audio_id), None)
            if match:
                custom_audio_path = UPLOADS_DIR / match["stored_name"]

        fps = 60 if req.fps >= 60 else 30
        mo_job = {**DEFAULT_MOTION_OPTIONS, **(req.motion_options or {})}
        if mo_job.get("custom_font_asset_id"):
            mo_job["custom_font_url"] = f"./api/assets/{mo_job['custom_font_asset_id']}"
        cfg = {
            "aspect": "16:9",
            "motion_options": mo_job,
            "style": style,
            "storyboard": req.storyboard,
        }
        local_base = f"http://127.0.0.1:{PORT}"
        info = render_campaign_pack(
            job_id=job_id,
            project_name=req.project_name,
            base_url=local_base,
            config=cfg,
            out_zip=out_zip,
            out_primary_mp4=out_mp4,
            out_poster=out_poster,
            work_dir=WORK_DIR,
            fps=fps,
            workers=2,
            custom_audio_path=custom_audio_path,
            on_progress=lambda p, m: _update_render(job_id, progress=round(p, 3), message=m),
        )
        auth_billing.record_usage(
            owner_id,
            "render_campaign_pack",
            f"promo-pack-{fps}fps",
            cost_micro,
            f"全渠道三画幅包: {req.project_name[:22]} ({fps}fps)",
        )
        _update_render(
            job_id,
            status="succeeded",
            progress=1.0,
            charged=True,
            is_pack=True,
            message=f"三画幅矩阵包完成 · 16:9 + 9:16 + 1:1 @ {fps}fps + 发布文案",
            info=info,
            download_url=f"./api/renders/{job_id}/download",
            pack_url=f"./api/renders/{job_id}/pack",
            poster_url=f"./api/renders/{job_id}/poster",
        )
    except Exception as exc:
        _update_render(job_id, status="failed", charged=False, message=f"矩阵包渲染失败（零扣费）: {exc}")


@app.post("/api/renders/campaign-pack")
def start_campaign_pack_render(req: RenderRequest, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == req.style_id), None)
    if not style:
        raise HTTPException(400, f"Unknown style_id: {req.style_id}")

    fps = 60 if req.fps >= 60 else 30
    if fps >= 60 and not auth_billing.is_admin(member):
        tr = auth_billing.trial_status(member)
        if tr.get("active"):
            raise HTTPException(402, f"累计充值满 {auth_billing.TRIAL_UNLOCK_POINTS} 积分即可解锁 60FPS 旗舰矩阵包")

    cost_micro = PRICE_PACK_60_MICRO if fps >= 60 else PRICE_PACK_30_MICRO
    auth_billing.ensure_can_spend(member, cost_micro)

    job_id = f"pak-{uuid.uuid4().hex[:10]}"
    rec = {
        "id": job_id,
        "owner_id": uid,
        "project_name": f"{req.project_name} [三画幅全渠道包]",
        "style_id": style["id"],
        "style_name": style["name"],
        "aspect": "16:9+9:16+1:1",
        "fps": fps,
        "is_pack": True,
        "cost_micro": cost_micro,
        "cost_points": cost_micro / 1_000_000,
        "charged": False,
        "status": "queued",
        "progress": 0.0,
        "message": "全渠道三画幅任务已入队…",
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "download_url": None,
        "pack_url": None,
        "poster_url": None,
    }
    with _LOCK:
        items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
        items.insert(0, rec)
        _write_json(RENDERS_FILE, items[:40])

    t = threading.Thread(target=_run_campaign_pack_job, args=(job_id, req, style, uid, cost_micro), daemon=True)
    t.start()
    return rec


@app.get("/api/renders/{job_id}/pack")
def download_campaign_pack_zip(job_id: str) -> FileResponse:
    zp = RENDERS_DIR / f"{job_id}_pack.zip"
    if not zp.exists():
        raise HTTPException(404, "Campaign pack ZIP not found")
    return FileResponse(zp, media_type="application/zip", filename=f"youju-campaign-pack-{job_id}.zip")

@app.get("/api/renders/{job_id}")
def get_render(job_id: str) -> dict:
    items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
    match = next((r for r in items if r.get("id") == job_id), None)
    if not match:
        raise HTTPException(404, "Render job not found")
    return match


@app.get("/api/renders/{job_id}/download")
def download_render(job_id: str) -> FileResponse:
    mp4 = RENDERS_DIR / f"{job_id}.mp4"
    if not mp4.exists():
        raise HTTPException(404, "Rendered video not found")
    return FileResponse(mp4, media_type="video/mp4", filename=f"youju-promo-{job_id}.mp4")


@app.get("/api/renders/{job_id}/poster")
def get_poster(job_id: str) -> FileResponse:
    jpg = RENDERS_DIR / f"{job_id}.jpg"
    if not jpg.exists():
        raise HTTPException(404, "Poster not found")
    return FileResponse(jpg, media_type="image/jpeg")


@app.delete("/api/renders/{job_id}")
def delete_render(job_id: str, request: Request) -> dict:
    member = auth_billing.require_member(request)
    uid = member["id"]
    admin = auth_billing.is_admin(member)
    with _LOCK:
        items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
        target = next((r for r in items if r.get("id") == job_id), None)
        if target and target.get("owner_id") and target.get("owner_id") != uid and not admin:
            raise HTTPException(403, "无权删除其他成员的渲染记录")
        items = [r for r in items if r.get("id") != job_id]
        _write_json(RENDERS_FILE, items)
    (RENDERS_DIR / f"{job_id}.mp4").unlink(missing_ok=True)
    (RENDERS_DIR / f"{job_id}_pack.zip").unlink(missing_ok=True)
    (RENDERS_DIR / f"{job_id}.jpg").unlink(missing_ok=True)
    return {"ok": True}


# Mount default assets and static web files
app.mount("/defaults", StaticFiles(directory=str(HERE / "assets" / "defaults")), name="defaults")
app.mount("/", StaticFiles(directory=str(HERE / "web"), html=True), name="web")
