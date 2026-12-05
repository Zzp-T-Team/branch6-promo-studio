"""Standalone Branch #6 Promo Studio Workbench server (有剧 · 视觉大片工坊)."""

from __future__ import annotations

import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import threading
import time
import uuid

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
import httpx
from pydantic import BaseModel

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
            if isinstance(p, dict) and not p.get("motion_options"):
                p["motion_options"] = dict(DEFAULT_MOTION_OPTIONS)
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

    def walk(obj: object, path: str = "") -> None:
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k == "assets":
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
        if key == "assets":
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
app = FastAPI(title="Youju Promo Studio Workbench", version="0.1.0")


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
    api_key: str | None = None
    base_url: str | None = None
    model: str | None = None


@app.get("/api/health")
def health() -> dict:
    renders = _read_json(RENDERS_FILE, [])
    active = sum(1 for r in renders if isinstance(r, dict) and r.get("status") in ("queued", "running"))  # type: ignore[arg-type]
    return {
        "ok": True,
        "service": "branch6-promo-studio",
        "styles_count": len(_all_styles()),
        "ffmpeg_ready": _check_ffmpeg(),
        "playwright_ready": _check_playwright(),
        "active_renders": active,
    }


@app.get("/api/styles")
def list_styles() -> dict:
    pack = _builtin_pack()
    return {
        "styles": _all_styles(),
        "default_storyboard": pack.get("default_storyboard", {}),
    }


@app.post("/api/styles")
@app.put("/api/styles/{style_id}")
def upsert_style(payload: StylePayload, style_id: str | None = None) -> dict:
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
def list_projects() -> list[dict]:
    with _LOCK:
        return _seed_projects()


@app.post("/api/projects")
def create_project(payload: ProjectPayload) -> dict:
    with _LOCK:
        projects = _seed_projects()
        pid = payload.id or f"proj-{uuid.uuid4().hex[:8]}"
        item = {
            "id": pid,
            "name": payload.name.strip() or "未命名宣传片",
            "style_id": payload.style_id,
            "aspect": payload.aspect,
            "fps": payload.fps,
            "custom_audio_id": payload.custom_audio_id,
            "motion_options": payload.motion_options or dict(DEFAULT_MOTION_OPTIONS),
            "storyboard": payload.storyboard,
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        projects = [p for p in projects if p.get("id") != pid]
        projects.insert(0, item)
        _write_json(PROJECTS_FILE, projects)
        return item


@app.put("/api/projects/{project_id}")
def update_project(project_id: str, payload: ProjectPayload) -> dict:
    payload.id = project_id
    return create_project(payload)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict:
    with _LOCK:
        projects = [p for p in _seed_projects() if p.get("id") != project_id]
        _write_json(PROJECTS_FILE, projects)
        return {"ok": True}


# ---------------- Assets Upload & Listing ----------------
ALLOWED_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".mp3", ".wav", ".m4a", ".ogg"}


@app.get("/api/assets")
def list_assets() -> list[dict]:
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        return [a for a in items if (UPLOADS_DIR / a["stored_name"]).exists()]


@app.post("/api/assets/upload")
async def upload_asset(file: UploadFile = File(...), category: str = Form("image")) -> dict:
    orig = Path(file.filename or "asset.png").name
    ext = Path(orig).suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise HTTPException(400, f"Unsupported file type: {ext}")
    data = await file.read()
    if len(data) > 35 * 1024 * 1024:
        raise HTTPException(413, "File exceeds 35MB limit")
    aid = f"ast-{uuid.uuid4().hex[:10]}"
    stored = f"{aid}{ext}"
    (UPLOADS_DIR / stored).write_bytes(data)

    kind = "audio" if ext in {".mp3", ".wav", ".m4a", ".ogg"} else "image"
    meta = {
        "id": aid,
        "name": orig,
        "stored_name": stored,
        "category": category,
        "kind": kind,
        "size": len(data),
        "url": f"./api/assets/{aid}",
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        items.insert(0, meta)
        _write_json(ASSETS_FILE, items)
    return meta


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
def delete_asset(asset_id: str) -> dict:
    with _LOCK:
        items = list(_read_json(ASSETS_FILE, []))  # type: ignore[arg-type]
        kept = []
        for a in items:
            if a.get("id") == asset_id:
                (UPLOADS_DIR / a["stored_name"]).unlink(missing_ok=True)
            else:
                kept.append(a)
        _write_json(ASSETS_FILE, kept)
    return {"ok": True}


# ---------------- Compliance & AI Storyboard ----------------
@app.post("/api/compliance/scan")
def compliance_scan(storyboard: dict) -> dict:
    return scan_storyboard_compliance(storyboard)


@app.post("/api/ai/storyboard")
def ai_storyboard(req: AIStoryboardRequest) -> dict:
    style = next((s for s in _all_styles() if s["id"] == req.style_id), _all_styles()[0])
    base_sb = dict(_builtin_pack().get("default_storyboard", {}))

    api_key = (req.api_key or os.environ.get("PROMO_LLM_API_KEY") or os.environ.get("OPENAI_API_KEY") or "").strip()
    base_url = (req.base_url or os.environ.get("PROMO_LLM_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    model = (req.model or os.environ.get("PROMO_LLM_MODEL") or "gpt-4o-mini").strip()

    if api_key:
        cd_brief = (style.get("prompts") or {}).get("creative_director_prompt", "")[:420]
        prompt = (
            f"你是顶级商业宣传片导演。风格：{style['name']}（{style['tagline']}）。\n"
            f"风格规范摘要：{cd_brief}\n"
            f"产品名：{req.product_name}\n产品介绍：{req.product_brief}\n\n"
            "请严格输出一个 JSON 对象，不要 markdown 代码块，键名必须完全匹配：\n"
            '{"brand_name":"2-6字","brand_subtitle":"4-10字","tagline":"6-12字",'
            '"strobe_words":["2字","2字","2字","2字"],"opener_punchline":"4-6字",'
            '"hero_title":"2-6字","hero_sub":"4-10字","real_welcome_title":"4-8字","real_welcome_sub":"6-14字",'
            '"metric_number":"如 10×","metric_label":"4-10字","deliver_pill":"8-16字",'
            '"bento_title":"4-6字","bento_sub":"2-6字","bento_items":["4字","4字","4字","4字","4字","4字"],'
            '"bento_exit":"6-10字","contrast_title":"4-6字","contrast_sub":"6-12字",'
            '"contrast_pairs":[{"from":"4-8字","to":"English 2-4 words"},{"from":"4-8字","to":"English 2-4 words"}],'
            '"fusion_title":"6-10字","fusion_sub":"6-14字","fusion_cards":["4字","4字","4字"],"fusion_result":"4-8字",'
            '"montage_beats":["4-6字","4-6字","4-6字"],"montage_ai_line":"6-12字","montage_room_pill":"6-14字"}\n'
            "要求：严禁出现任何网址、域名、手机号、微信号、第三方平台名。"
        )
        try:
            resp = httpx.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.7},
                timeout=35.0,
            )
            resp.raise_for_status()
            txt = resp.json()["choices"][0]["message"]["content"].strip()
            txt = re.sub(r"^```json\s*|\s*```$", "", txt)
            parsed = json.loads(txt)
            merged = {**base_sb, **parsed, "assets": base_sb.get("assets", {})}
            comp = scan_storyboard_compliance(merged)
            return {"mode": "llm", "storyboard": comp["sanitized_storyboard"], "compliance": comp}
        except Exception as exc:
            # Explicit structured fallback if remote LLM fails
            return _structured_plan(req, base_sb, note=f"LLM 调用失败已切换本地编排器: {exc}")

    return _structured_plan(req, base_sb, note="当前未配置大模型 Key，已使用导演结构化模板生成（可直接微调文案）")


def _structured_plan(req: AIStoryboardRequest, base_sb: dict, note: str) -> dict:
    name = req.product_name.strip()[:8] or "新产品"
    brief = req.product_brief.strip()
    phrases = [p.strip() for p in re.split(r"[，。、；\s]+", brief) if len(p.strip()) >= 2]
    bento = [(phrases[i][:6] if i < len(phrases) else d) for i, d in enumerate(base_sb.get("bento_items", []))]
    sb = {
        **base_sb,
        "brand_name": name,
        "brand_subtitle": (phrases[0][:12] if phrases else "新一代智能创作台"),
        "tagline": f"{name}，更进一步。",
        "hero_title": f"{name} 核心引擎",
        "hero_sub": (phrases[1][:14] if len(phrases) > 1 else "极简设计 · 极致效率"),
        "real_welcome_title": f"{name} · 一体化工作区",
        "bento_items": bento,
    }
    comp = scan_storyboard_compliance(sb)
    return {"mode": "structured", "note": note, "storyboard": comp["sanitized_storyboard"], "compliance": comp}


# ---------------- Async Server Render Queue ----------------
def _update_render(job_id: str, **fields: object) -> None:
    with _LOCK:
        items = list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]
        for r in items:
            if r.get("id") == job_id:
                r.update(fields)
                break
        _write_json(RENDERS_FILE, items)


def _run_render_job(job_id: str, req: RenderRequest, style: dict) -> None:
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
            fps=60 if req.fps >= 60 else 30,
            workers=2,
            custom_audio_path=custom_audio_path,
            on_progress=lambda p, m: _update_render(job_id, progress=round(p, 3), message=m),
        )
        _update_render(
            job_id,
            status="succeeded",
            progress=1.0,
            message=f"完成 · {info['width']}×{info['height']} @ {info['fps']}fps",
            info=info,
            download_url=f"./api/renders/{job_id}/download",
            poster_url=f"./api/renders/{job_id}/poster",
        )
    except Exception as exc:
        _update_render(job_id, status="failed", message=f"渲染失败: {exc}")


@app.get("/api/renders")
def list_renders() -> list[dict]:
    with _LOCK:
        return list(_read_json(RENDERS_FILE, []))  # type: ignore[arg-type]


@app.post("/api/renders")
def start_render(req: RenderRequest) -> dict:
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == req.style_id), None)
    if not style:
        raise HTTPException(400, f"Unknown style_id: {req.style_id}")

    job_id = f"ren-{uuid.uuid4().hex[:10]}"
    rec = {
        "id": job_id,
        "project_name": req.project_name,
        "style_id": style["id"],
        "style_name": style["name"],
        "aspect": req.aspect,
        "fps": 60 if req.fps >= 60 else 30,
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

    t = threading.Thread(target=_run_render_job, args=(job_id, req, style), daemon=True)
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
def delete_render(job_id: str) -> dict:
    with _LOCK:
        items = [r for r in list(_read_json(RENDERS_FILE, [])) if r.get("id") != job_id]  # type: ignore[arg-type]
        _write_json(RENDERS_FILE, items)
    (RENDERS_DIR / f"{job_id}.mp4").unlink(missing_ok=True)
    (RENDERS_DIR / f"{job_id}.jpg").unlink(missing_ok=True)
    return {"ok": True}


# Mount default assets and static web files
app.mount("/defaults", StaticFiles(directory=str(HERE / "assets" / "defaults")), name="defaults")
app.mount("/", StaticFiles(directory=str(HERE / "web"), html=True), name="web")
