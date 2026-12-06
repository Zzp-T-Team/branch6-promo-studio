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

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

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

    SKIP_ASSET_KEYS = {"assets", "asset_key", "asset_start", "asset_room", "sat_left_key", "sat_right_key"}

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


# ---------------- Assets Upload & Listing ----------------
ALLOWED_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".mp3", ".wav", ".m4a", ".ogg"}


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
        "owner_id": member["id"],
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


@app.post("/api/ai/storyboard")
def ai_storyboard(req: AIStoryboardRequest, request: Request) -> dict:
    member = auth_billing.require_member(request)
    auth_billing.ensure_can_spend(member, auth_billing.PRICE_AI_GEMINI_MICRO)

    pack = _builtin_pack()
    bp, rec_style, reason = _classify_blueprint(req, pack)
    chosen_style_id = rec_style if req.auto_style else req.style_id
    styles = _all_styles()
    style = next((s for s in styles if s["id"] == chosen_style_id), styles[0])
    base_sb = json.loads(json.dumps(bp.get("storyboard") or pack.get("default_storyboard", {}), ensure_ascii=False))

    style_ids = ", ".join(s["id"] for s in styles)
    arch_desc = ", ".join(a["type"] for a in pack.get("scene_archetypes", []))
    cd_brief = (style.get("prompts") or {}).get("creative_director_prompt", "")[:320]
    sample_scenes = json.dumps(base_sb.get("scenes", [])[:3], ensure_ascii=False)
    prompt = (
        f"你是顶级商业视频导演。请根据内容自动选择最契合的视觉风格（{len(styles)} 选 1：{style_ids}）与组合式分镜页面。\n"
        f"产品名：{req.product_name}\n产品介绍：{req.product_brief}\n参考风格摘要：{cd_brief}\n"
        f"可用分镜布局类型（14 种任选组合 5-7 页）：{arch_desc}\n参考 scenes 片段：{sample_scenes}\n\n"
        '严格输出一个合法 JSON 对象，不要使用 markdown 代码块：{"recommended_style":"style_id","blueprint_id":"...","reason":"一句话理由","brand_name":"2-8字","brand_subtitle":"4-12字","tagline":"6-14字","scenes":[...]}\n'
        "要求：不同页尽量使用不同的 type（如 before_after_split / metric_trio / timeline_steps / testimonial_wall / quote_manifesto / gallery_carousel / spatial_showcase / macro_spotlight / bento_matrix），严禁出现网址、域名、手机号、微信号、第三方平台名。"
    )

    agy_res = agy_client.call_zitong_agy_gemini([{"role": "user", "content": prompt}])
    if agy_res.get("ok"):
        raw_txt = str(agy_res.get("content") or "").strip()
        raw_txt = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_txt, flags=re.IGNORECASE)
        m_json = re.search(r"\{[\s\S]*\}", raw_txt)
        try:
            parsed = json.loads(m_json.group(0) if m_json else raw_txt)
            if isinstance(parsed, dict) and isinstance(parsed.get("scenes"), list) and parsed["scenes"]:
                merged = {**base_sb, **parsed, "assets": base_sb.get("assets", {})}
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
                    "blueprint_id": parsed.get("blueprint_id") or bp.get("id", "saas_launch"),
                    "reason": parsed.get("reason") or reason,
                    "note": f"已由 Google Gemini（Zitong Mac agy）生成 · 实扣 0.5 积分（{agy_res.get('latency_ms')}ms）",
                    "storyboard": comp["sanitized_storyboard"],
                    "compliance": comp,
                }
        except Exception as exc:
            note = f"Google Gemini 返回解析异常（已零扣费并切换本地编排器）: {exc}"
    else:
        note = str(agy_res.get("reason") or "Google Gemini 通道暂不可用，已使用本地结构化编排（零扣费）")

    res = _structured_plan(req, base_sb, style["id"], bp.get("id", "saas_launch"), reason, note=note)
    res["cost_points"] = 0.0
    res["credits"] = _member_credit_payload(member)
    return res


def _structured_plan(req: AIStoryboardRequest, base_sb: dict, style_id: str, blueprint_id: str, reason: str, note: str) -> dict:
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
            qs = list(d.get("quotes", []))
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
