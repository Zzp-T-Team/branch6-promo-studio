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
import uuid

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field

import agy_client
import auth_billing
from render_engine import render_promo_video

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


def scan_storyboard_compliance(sb: dict) -> dict:
    findings: list[dict] = []

    SKIP_ASSET_KEYS = {
        "assets", "asset_meta", "asset_key", "asset_start", "asset_room",
        "sat_left_key", "sat_right_key", "poster_url", "kind", "orientation",
        "dominant_color", "role",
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
                findings.append({"field": path, "kind": "url_domain", "match": m.group(0), "tip": "建议移除网址/域名以防平台限流"})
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
        s = URL_RE.sub("", s)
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
app = FastAPI(title="Youju Promo Studio Workbench", version="4.0.0")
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


@app.get("/api/health")
def health() -> dict:
    renders = _read_json(RENDERS_FILE, [])
    active = sum(1 for r in renders if isinstance(r, dict) and r.get("status") in ("queued", "running"))  # type: ignore[arg-type]
    return {
        "ok": True,
        "version": "4.0.0",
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
ALLOWED_EXTS = IMAGE_EXTS | VIDEO_EXTS | AUDIO_EXTS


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

    kind = "audio" if ext in AUDIO_EXTS else ("video" if ext in VIDEO_EXTS else "image")
    stem_clean = re.sub(r"[_-]+", " ", Path(orig).stem).strip()[:40] or orig[:40]
    role = category if category in {"hero", "feature", "logo", "clip"} else ("clip" if kind == "video" else "auto")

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
                if payload.role in {"auto", "hero", "feature", "logo", "clip"}:
                    a["role"] = payload.role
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
def compliance_scan(storyboard: dict) -> dict:
    return scan_storyboard_compliance(storyboard)


def _classify_blueprint(req: AIStoryboardRequest, pack: dict) -> tuple[dict, str, str]:
    blueprints = list(pack.get("content_blueprints", []))
    by_id = {b["id"]: b for b in blueprints if isinstance(b, dict) and b.get("id")}
    text = f"{req.product_name} {req.product_brief}".lower()

    if req.content_type and req.content_type != "auto" and req.content_type in by_id:
        bp = by_id[req.content_type]
        return bp, bp.get("recommended_style", req.style_id), f"按指定内容方向「{bp['name']}」生成结构化分镜"

    rules = [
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
        if not a or a.get("kind") == "audio":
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
        elif d.get("asset_key") is None and sc.get("type") in {"hero_reveal", "spatial_showcase", "macro_spotlight", "bento_matrix", "media_spotlight", "media_split_story"}:
            d["asset_key"] = m_keys[idx % len(m_keys)]
        for sat_k in ("sat_left_key", "sat_right_key", "asset_start", "asset_room"):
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

    if goal == "brand_film":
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
        cfg = {
            "aspect": req.aspect,
            "motion_options": req.motion_options or dict(DEFAULT_MOTION_OPTIONS),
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
    (RENDERS_DIR / f"{job_id}.jpg").unlink(missing_ok=True)
    return {"ok": True}


# Mount default assets and static web files
app.mount("/defaults", StaticFiles(directory=str(HERE / "assets" / "defaults")), name="defaults")
app.mount("/", StaticFiles(directory=str(HERE / "web"), html=True), name="web")
