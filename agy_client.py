"""Strict Google Gemini client routed ONLY through Zitong's Mac Antigravity (`agy`) bridge.

Never calls upstream pool relays (e.g. 127.0.0.1:18320 / gpt-*) under any circumstance.
If Zitong's Mac `agy` is offline or unavailable, reports offline cleanly so callers can use
the zero-cost local structured director instead.
"""

from __future__ import annotations

import os
import time
from typing import Any

import httpx

MONITOR_URL = os.environ.get("PROMO_AGY_MONITOR_URL", "http://127.0.0.1:18490").rstrip("/")


def _bot_token() -> str:
    return (os.environ.get("HARNESS_BOT_TOKEN") or os.environ.get("PROMO_AGY_BOT_TOKEN") or "").strip()


_STATUS_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}


def get_agy_status(timeout_s: float = 0.8) -> dict[str, Any]:
    """Query harness-monitor health for live status of Zitong's Mac `agy` bridge (short-cached)."""
    now = time.time()
    if _STATUS_CACHE["data"] is not None and (now - float(_STATUS_CACHE["ts"])) < 5.0:
        return dict(_STATUS_CACHE["data"])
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
            "model_display": "Google Gemini (Zitong Mac · Antigravity)",
            "client": str(data.get("local_bridge_client") or ""),
            "age_s": data.get("local_bridge_age_s"),
            "bot_token_configured": bool(_bot_token()),
        }
    except Exception as exc:
        res = {
            "ok": False,
            "online": False,
            "model": "agy:gemini-4-neon-high",
            "model_display": "Google Gemini (Zitong Mac · Antigravity)",
            "client": "",
            "age_s": None,
            "bot_token_configured": bool(_bot_token()),
            "error": str(exc),
        }
    _STATUS_CACHE["ts"] = now
    _STATUS_CACHE["data"] = dict(res)
    return res


def call_zitong_agy_gemini(messages: list[dict[str, str]], timeout_s: float = 48.0) -> dict[str, Any]:
    """Send prompt messages strictly to Zitong's Mac `agy` Google Gemini bridge.

    Returns `{ok, content, model, model_display, latency_ms}` on success, or
    `{ok: False, reason}` without ever touching pool relay models.
    """
    token = _bot_token()
    if not token:
        return {"ok": False, "reason": "未配置 HARNESS_BOT_TOKEN，暂无法连接 Zitong Mac agy 通道（不走号池）"}

    status = get_agy_status()
    if not status.get("online"):
        return {"ok": False, "reason": "Zitong 的 Mac Antigravity (agy) 通道当前离线，已自动切换本地结构化编排（零扣费，不走号池）"}

    t0 = time.time()
    try:
        with httpx.Client(trust_env=False, timeout=timeout_s) as cli:
            resp = cli.post(
                f"{MONITOR_URL}/api/internal/neon-chat",
                headers={"X-Harness-Bot-Token": token, "Content-Type": "application/json"},
                json={"messages": messages},
            )
            if resp.status_code == 503:
                return {"ok": False, "reason": "Zitong 的 Mac agy 忙碌或刚离线，已使用本地编排器（零扣费）"}
            resp.raise_for_status()
            data = resp.json()
    except Exception as exc:
        return {"ok": False, "reason": f"Mac agy 通道请求失败（已保护不走号池）：{exc}"}

    # Strict anti-pool assertion: reject any relay fallback response
    if data.get("fallback_used"):
        return {"ok": False, "reason": "检测到兜底号池路由，已按策略拦截；当前使用本地结构化编排（零扣费）"}
    model_used = str(data.get("model") or "").lower()
    if any(bad in model_used for bad in ("gpt", "relay", "openai", "claude")):
        return {"ok": False, "reason": f"非 Google AGY 模型（{model_used}），已拒绝使用"}

    content = str(data.get("content") or "").strip()
    if not data.get("ok") or not content:
        return {"ok": False, "reason": str(data.get("error") or "Google Gemini 返回为空")}

    return {
        "ok": True,
        "content": content,
        "model": str(data.get("model") or "agy:gemini-4-neon-high"),
        "model_display": str(data.get("model_display") or "Gemini 4 Neon High · Zitong Mac (agy)"),
        "latency_ms": int(data.get("latency_ms") or round((time.time() - t0) * 1000)),
        "usage": data.get("usage") or {},
    }
