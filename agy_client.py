"""Strict Google Gemini client routed ONLY through Zitong's Mac Antigravity (`agy`) bridge,
plus Multimodal Vision Critic (`call_zitong_agy_vision`) and zero-cost local CV saliency fallback.

Never calls upstream pool relays (e.g. 127.0.0.1:18320 / gpt-*) under any circumstance.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import time
from typing import Any

import numpy as np
from PIL import Image

try:
    import httpx
except Exception:
    httpx = None  # type: ignore[assignment]

MONITOR_URL = os.environ.get("PROMO_AGY_MONITOR_URL", "http://127.0.0.1:18490").rstrip("/")


def _bot_token() -> str:
    return (os.environ.get("HARNESS_BOT_TOKEN") or os.environ.get("PROMO_AGY_BOT_TOKEN") or "").strip()


_STATUS_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}


def get_agy_status(timeout_s: float = 0.8) -> dict[str, Any]:
    """Query harness-monitor health for live status of Zitong's Mac `agy` bridge (short-cached)."""
    now = time.time()
    if _STATUS_CACHE["data"] is not None and (now - float(_STATUS_CACHE["ts"])) < 5.0:
        return dict(_STATUS_CACHE["data"])
    if httpx is None:
        return {
            "ok": False,
            "online": False,
            "model": "agy:gemini-4-neon-high",
            "model_display": "Google Gemini 专属导演引擎",
            "client": "",
            "age_s": None,
            "bot_token_configured": bool(_bot_token()),
            "error": "httpx not installed",
        }
    url = f"{MONITOR_URL}/api/health"
    try:
        with httpx.Client(trust_env=False, timeout=httpx.Timeout(timeout_s, connect=0.35)) as cli:
            r = cli.get(url)
            r.raise_for_status()
            data = r.json()
        online = bool(data.get("local_bridge_online"))
        model = str(data.get("decider_model") or "agy:gemini-4-neon-high")
        if "gpt" in model.lower() or "relay" in model.lower():
            model = "agy:gemini-4-neon-high"
        res = {
            "ok": True,
            "online": online,
            "model": model,
            "model_display": "Google Gemini 专属导演引擎",
            "client": str(data.get("local_bridge_client") or ""),
            "age_s": data.get("local_bridge_age_s"),
            "bot_token_configured": bool(_bot_token()),
        }
    except Exception as exc:
        res = {
            "ok": False,
            "online": False,
            "model": "agy:gemini-4-neon-high",
            "model_display": "Google Gemini 专属导演引擎",
            "client": "",
            "age_s": None,
            "bot_token_configured": bool(_bot_token()),
            "error": str(exc),
        }
    _STATUS_CACHE["ts"] = now
    _STATUS_CACHE["data"] = dict(res)
    return res


def call_zitong_agy_gemini(messages: list[dict[str, Any]], timeout_s: float = 48.0) -> dict[str, Any]:
    """Send prompt messages strictly to Zitong's Mac `agy` Google Gemini bridge."""
    if httpx is None:
        return {"ok": False, "reason": "httpx 未就绪，已切换本地智能引擎（零扣费）"}
    token = _bot_token()
    if not token:
        return {"ok": False, "reason": "Google Gemini 专属通道未配置授权令牌，已自动切换本地智能编排（零扣费）"}

    status = get_agy_status()
    if not status.get("online"):
        return {"ok": False, "reason": "Google Gemini 专属通道暂未在线，已自动切换本地智能编排（零扣费）"}

    t0 = time.time()
    try:
        with httpx.Client(trust_env=False, timeout=timeout_s) as cli:
            resp = cli.post(
                f"{MONITOR_URL}/api/internal/neon-chat",
                headers={"X-Harness-Bot-Token": token, "Content-Type": "application/json"},
                json={"messages": messages},
            )
            if resp.status_code == 503:
                return {"ok": False, "reason": "Google Gemini 专属通道当前繁忙，已自动切换本地智能编排（零扣费）"}
            resp.raise_for_status()
            data = resp.json()
    except Exception as exc:
        return {"ok": False, "reason": f"Google Gemini 专属通道连接波动，已自动切换本地智能编排（零扣费）：{exc}"}

    if data.get("fallback_used"):
        return {"ok": False, "reason": "非专属通道响应已被策略拦截，已使用本地智能编排（零扣费）"}
    model_used = str(data.get("model") or "").lower()
    if any(bad in model_used for bad in ("gpt", "relay", "openai", "claude")):
        return {"ok": False, "reason": f"检测到非 Google 引擎（{model_used}），已拦截并切换本地编排（零扣费）"}

    content = str(data.get("content") or "").strip()
    if not data.get("ok") or not content:
        return {"ok": False, "reason": str(data.get("error") or "Google Gemini 返回为空")}

    return {
        "ok": True,
        "content": content,
        "model": str(data.get("model") or "agy:gemini-4-neon-high"),
        "model_display": "Google Gemini 专属导演引擎",
        "latency_ms": int(data.get("latency_ms") or round((time.time() - t0) * 1000)),
        "usage": data.get("usage") or {},
    }


def analyze_image_visual_saliency_local(image_bytes: bytes) -> dict[str, Any]:
    """Zero-cost deterministic Computer Vision Saliency & Aesthetic Critic using NumPy gradient + chroma contrast."""
    im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    w, h = im.size
    grid_w, grid_h = 96, 64
    small = np.asarray(im.resize((grid_w, grid_h), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0

    r, g, b = small[:, :, 0], small[:, :, 1], small[:, :, 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    sat = mx - mn

    # Edge density (Sobel-like gradient magnitude)
    gx = np.zeros_like(luma)
    gy = np.zeros_like(luma)
    gx[:, 1:-1] = np.abs(luma[:, 2:] - luma[:, :-2])
    gy[1:-1, :] = np.abs(luma[2:, :] - luma[:-2, :])
    edges = np.hypot(gx, gy)

    # Center-biased UI focal saliency map (favors high saturation CTA buttons & crisp UI cards away from raw edges)
    yy, xx = np.mgrid[0:grid_h, 0:grid_w]
    nx = (xx + 0.5) / grid_w
    ny = (yy + 0.5) / grid_h
    spatial_prior = np.exp(-(((nx - 0.52) ** 2) / 0.16 + ((ny - 0.44) ** 2) / 0.14))
    saliency = (edges * 0.52 + sat * 0.78) * spatial_prior

    # Box-filter smooth 9x7 patches to find strongest interactive cluster
    best_val = -1.0
    best_fx, best_fy = 0.54, 0.44
    for py in range(8, grid_h - 8, 3):
        for px in range(10, grid_w - 10, 3):
            patch_score = float(np.mean(saliency[py - 4 : py + 5, px - 5 : px + 6]))
            if patch_score > best_val:
                best_val = patch_score
                best_fx = round(float(px) / grid_w, 3)
                best_fy = round(float(py) / grid_h, 3)

    avg_luma = float(np.mean(luma))
    contrast_std = float(np.std(luma))
    edge_density = float(np.mean(edges))
    aesthetic_score = int(round(min(98, max(68, 72 + contrast_std * 55 + min(0.18, float(np.mean(sat))) * 60))))

    rec_zoom = 1.95 if edge_density > 0.085 else 1.75
    rec_cam = "tilt-left" if best_fx > 0.55 else ("tilt-right" if best_fx < 0.45 else "isometric")
    rec_theme = "dark" if avg_luma < 0.46 else "light"

    tips = []
    if edge_density > 0.11:
        tips.append("界面信息密度较高，已自动提升微距倍率至 1.95× 并开启聚光灯背景压暗以突出核心按钮")
    else:
        tips.append("界面留白舒展，推荐 1.75× 黄金微距配合等轴测 3D 视差呈现呼吸感")
    if contrast_std < 0.14:
        tips.append("原图明暗反差较柔和，建议启用「苹果光学毛玻璃」外壳增强边缘高光层次")
    else:
        tips.append(f"视觉焦点已精准锁定在 ({int(best_fx*100)}%, {int(best_fy*100)}%) 高对比交互区")

    return {
        "ok": True,
        "mode": "local-cv-saliency",
        "aesthetic_score": aesthetic_score,
        "focus_x": max(0.15, min(0.85, best_fx)),
        "focus_y": max(0.15, min(0.85, best_fy)),
        "recommended_zoom": rec_zoom,
        "recommended_camera": rec_cam,
        "recommended_theme": rec_theme,
        "has_popup_warning": False,
        "tips": tips,
        "image_size": [w, h],
    }


def inspect_visual_asset_with_critic(image_bytes: bytes, mime_type: str = "image/webp", caption: str = "") -> dict[str, Any]:
    """Try Gemini Multimodal Vision Critic via Zitong AGY bridge first; seamlessly fall back to local CV saliency."""
    local_res = analyze_image_visual_saliency_local(image_bytes)
    status = get_agy_status()
    if not status.get("online") or not _bot_token():
        return local_res

    b64 = base64.b64encode(image_bytes).decode("ascii")
    prompt = (
        f"你是苹果发布会视觉导演。请审视这张产品/网页截图（说明：{caption or '产品界面'}），"
        "找出最值得 Screen Studio 微距镜头放大点击的 1 个核心交互按钮或核心视觉卡片中心坐标（归一化 0.15~0.85），"
        "评估画面审美整洁度（0-100），检查是否有未关闭的弹窗遮挡，并给出 2 条简短精炼的构图优化建议。"
        '严格只输出合法 JSON：{"aesthetic_score":92,"focus_x":0.62,"focus_y":0.42,"recommended_zoom":1.9,'
        '"recommended_camera":"tilt-left|tilt-right|isometric|front","recommended_theme":"dark|light",'
        '"has_popup_warning":false,"tips":["建议1","建议2"]}'
    )
    messages = [
        {
            "role": "user",
            "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64}"}},
            ],
        }
    ]
    agy_res = call_zitong_agy_gemini(messages, timeout_s=22.0)
    if agy_res.get("ok"):
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", str(agy_res.get("content") or "").strip(), flags=re.IGNORECASE)
        m = re.search(r"\{[\s\S]*\}", raw)
        try:
            parsed = json.loads(m.group(0) if m else raw)
            return {
                "ok": True,
                "mode": "agy-gemini-vision",
                "model": agy_res.get("model"),
                "aesthetic_score": int(parsed.get("aesthetic_score") or local_res["aesthetic_score"]),
                "focus_x": round(max(0.15, min(0.85, float(parsed.get("focus_x") or local_res["focus_x"]))), 3),
                "focus_y": round(max(0.15, min(0.85, float(parsed.get("focus_y") or local_res["focus_y"]))), 3),
                "recommended_zoom": round(max(1.3, min(2.4, float(parsed.get("recommended_zoom") or local_res["recommended_zoom"]))), 2),
                "recommended_camera": str(parsed.get("recommended_camera") or local_res["recommended_camera"]),
                "recommended_theme": str(parsed.get("recommended_theme") or local_res["recommended_theme"]),
                "has_popup_warning": bool(parsed.get("has_popup_warning", False)),
                "tips": list(parsed.get("tips") or local_res["tips"])[:3],
                "image_size": local_res["image_size"],
            }
        except Exception:
            pass
    return local_res
