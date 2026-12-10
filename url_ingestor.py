"""Smart Webpage-to-Promo Asset & Brand Kit Deconstructor (Playwright 2x Retina + HTTP/Pillow Fallback).

Extracts:
1. Brand Kit: brand_name, domain, subtitle, tagline, cta_text, selling_points, metrics, page_theme ('dark'|'light'),
   and Apple/Linear-grade HSL-harmonized brand color tokens.
2. Multi-Shot Visual Assets saved directly to uploads_dir:
   - Desktop Hero Viewport (1440x900 @ 2x DPR, with primary CTA button coordinates focus_x, focus_y)
   - Mobile Responsive Viewport (390x844 @ 2x DPR, for Desktop+Mobile Duo Showcase Scene 23)
   - Up to 3 semantic DOM section / Bento feature card close-ups
   - Full-page tall scroll canvas (for 3D Smooth Webpage Scroll Tour Scene 22)
   - Dual-theme contrast capture (Light vs Dark mode for Dual-State Laser Wipe Scene 21)
   - Brand Logo / Icon
"""

from __future__ import annotations

import colorsys
import html
import io
import ipaddress
import os
from pathlib import Path
import re
import socket
import ssl
import time
from typing import Any
from urllib.parse import urljoin, urlparse
import urllib.request
import shutil
import subprocess
import tempfile
import uuid
import agy_client

from PIL import Image, ImageDraw, ImageFilter

try:
    import httpx
except Exception:
    httpx = None  # type: ignore[assignment]

BLOCKED_PORTS = {18498, 18490, 18320, 22, 3306, 5432, 6379}
METRIC_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:[%×xX倍秒天万亿+]|fps|FPS|ms|MS|k\+|K\+)\b")


def _http_get_bytes(url: str, timeout: float = 10.0) -> tuple[int, bytes]:
    ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
    if httpx is not None:
        with httpx.Client(follow_redirects=True, timeout=timeout, verify=False, headers={"User-Agent": ua}) as cli:
            r = cli.get(url)
            return r.status_code, r.content
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req = urllib.request.Request(url, headers={"User-Agent": ua})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return int(getattr(resp, "status", 200)), resp.read()


def _hex_to_rgb(hex_col: str) -> tuple[int, int, int]:
    s = (hex_col or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return (59, 130, 246)
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except Exception:
        return (59, 130, 246)


def _rgb_to_hex(r: float, g: float, b: float) -> str:
    return "#{:02x}{:02x}{:02x}".format(
        max(0, min(255, int(round(r)))),
        max(0, min(255, int(round(g)))),
        max(0, min(255, int(round(b)))),
    )


def parse_css_color_to_hex(raw: str | None) -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip().lower()
    if s in ("transparent", "none", "inherit", "initial", "currentcolor"):
        return None
    m_hex = re.match(r"^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$", s)
    if m_hex:
        h = m_hex.group(1)
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        return f"#{h[:6]}"
    m_rgb = re.match(r"rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)(?:\s*[,/]\s*([0-9.]+))?\s*\)", s)
    if m_rgb:
        if m_rgb.group(4) is not None and float(m_rgb.group(4)) < 0.22:
            return None
        r, g, b = int(m_rgb.group(1)), int(m_rgb.group(2)), int(m_rgb.group(3))
        if max(r, g, b) - min(r, g, b) < 18:
            return None
        return _rgb_to_hex(r, g, b)
    return None


def harmonize_brand_palette(raw_hex: str | None) -> dict[str, str]:
    """Design Guardrail: calibrate any raw brand color into Apple/Linear-grade vibrant tokens."""
    r, g, b = _hex_to_rgb(raw_hex or "#3b82f6")
    h, l, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
    if s < 0.14:
        h, s, l = 0.60, 0.82, 0.56
    else:
        s = max(0.62, min(0.92, s))
        l = max(0.48, min(0.62, l))

    ar, ag, ab = colorsys.hls_to_rgb(h, l, s)
    g1r, g1g, g1b = colorsys.hls_to_rgb((h - 0.045) % 1.0, min(0.64, l + 0.03), min(0.94, s + 0.04))
    g2r, g2g, g2b = colorsys.hls_to_rgb((h + 0.085) % 1.0, min(0.62, l + 0.02), min(0.92, s + 0.02))
    g3r, g3g, g3b = colorsys.hls_to_rgb((h + 0.185) % 1.0, min(0.62, l + 0.04), min(0.92, s + 0.04))

    return {
        "raw_color": raw_hex or _rgb_to_hex(ar * 255, ag * 255, ab * 255),
        "accent": _rgb_to_hex(ar * 255, ag * 255, ab * 255),
        "grad_start": _rgb_to_hex(g1r * 255, g1g * 255, g1b * 255),
        "grad_mid": _rgb_to_hex(g2r * 255, g2g * 255, g2b * 255),
        "grad_end": _rgb_to_hex(g3r * 255, g3g * 255, g3b * 255),
    }


def validate_target_url(raw_url: str) -> tuple[str, str]:
    """Normalize URL and enforce SSRF protection against internal ports & metadata services."""
    u = (raw_url or "").strip()
    if not u:
        raise ValueError("请输入有效的网页链接（例如 https://linear.app）")
    if not re.match(r"^https?://", u, re.IGNORECASE):
        u = "https://" + u
    parsed = urlparse(u)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        raise ValueError("仅支持 HTTP / HTTPS 网页链接")
    host = parsed.hostname.lower()
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if port in BLOCKED_PORTS:
        raise ValueError("目标端口受安全策略保护，请输入公开网页地址")

    allow_local = os.environ.get("PROMO_ALLOW_LOCAL_URL", "").strip() == "1"
    if host in ("169.254.169.254", "100.100.100.200", "metadata.google.internal"):
        raise ValueError("禁止访问云元数据地址")
    if not allow_local and host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
        raise ValueError("默认禁止抓取本机回环地址（本地调试可设置 PROMO_ALLOW_LOCAL_URL=1）")

    try:
        infos = socket.getaddrinfo(host, port)
        for info in infos:
            ip_str = info[4][0]
            ip_obj = ipaddress.ip_address(ip_str)
            if ip_obj.is_link_local or ip_str in ("169.254.169.254", "100.100.100.200"):
                raise ValueError("目标地址受安全限制")
            if not allow_local and (ip_obj.is_loopback or ip_obj.is_private):
                raise ValueError("默认仅支持抓取公网可访问网页（内网调试可开启 PROMO_ALLOW_LOCAL_URL=1）")
    except socket.gaierror:
        pass

    clean_domain = re.sub(r"^www\.", "", host)
    return u, clean_domain


def _save_pil_asset(
    im: Image.Image,
    uploads_dir: Path,
    owner_id: str,
    name: str,
    caption: str,
    role: str,
    source_url: str,
    focus_x: float = 0.5,
    focus_y: float = 0.44,
    max_w: int = 1920,
) -> dict[str, Any]:
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGB")
    w, h = im.size
    if w > max_w:
        nh = max(120, int(round(h * (max_w / w))))
        im = im.resize((max_w, nh), Image.Resampling.LANCZOS)
        w, h = im.size

    aid = f"ast-{uuid.uuid4().hex[:10]}"
    ext = ".png" if role == "logo" else ".webp"
    stored = f"{aid}{ext}"
    fpath = uploads_dir / stored
    if ext == ".webp":
        im.convert("RGB").save(fpath, format="WEBP", quality=92, method=4)
    else:
        im.save(fpath, format="PNG")

    small = im.convert("RGB").resize((24, 24))
    best_rgb = (59, 130, 246)
    best_score = -1.0
    luma_sum = 0.0
    px_list = list(small.getdata())
    for r, g, b in px_list:
        mx, mn = max(r, g, b), min(r, g, b)
        sat = (mx - mn) / 255.0
        luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
        luma_sum += luma
        sc = sat * (1.0 - abs(luma - 0.52))
        if sc > best_score and sat > 0.18:
            best_score = sc
            best_rgb = (r, g, b)
    dom_hex = _rgb_to_hex(*best_rgb)
    avg_luma = luma_sum / max(1, len(px_list))
    ori = "portrait" if h > w * 1.15 else ("landscape" if w > h * 1.15 else "square")

    return {
        "id": aid,
        "owner_id": owner_id,
        "name": name,
        "caption": (caption or name).strip()[:40],
        "role": role,
        "stored_name": stored,
        "category": role,
        "kind": "image",
        "size": fpath.stat().st_size,
        "url": f"./api/assets/{aid}",
        "width": w,
        "height": h,
        "orientation": ori,
        "dominant_color": dom_hex,
        "page_theme": "dark" if avg_luma < 0.48 else "light",
        "duration": 0.0,
        "poster_url": None,
        "source_url": source_url,
        "focus_x": round(max(0.12, min(0.88, float(focus_x))), 3),
        "focus_y": round(max(0.12, min(0.88, float(focus_y))), 3),
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }


def _clean_phrase(txt: str, max_len: int = 26) -> str:
    s = html.unescape(re.sub(r"\s+", " ", txt or "")).strip()
    s = re.sub(r"[|｜—–\-·•]+$", "", s).strip()
    return s[:max_len]



def _record_live_dom_macro(
    browser: Any,
    target_url: str,
    domain: str,
    brand_name: str,
    cta_info: dict[str, Any],
    anti_popup_css: str,
    uploads_dir: Path,
    owner_id: str,
    fallback_poster_im: Image.Image,
    dominant_hex: str,
) -> dict[str, Any] | None:
    """Record a 2.8s real live DOM micro-interaction WebM clip (mouse hover ripple, input typing, smooth scroll)."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="promo_macro_"))
    rec_ctx = None
    try:
        rec_ctx = browser.new_context(
            viewport={"width": 1280, "height": 800},
            record_video_dir=str(tmp_dir),
            record_video_size={"width": 1280, "height": 800},
            user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            ignore_https_errors=True,
        )
        rec_page = rec_ctx.new_page()
        rec_page.goto(target_url, wait_until="domcontentloaded", timeout=15000)
        rec_page.add_style_tag(content=anti_popup_css)
        rec_page.wait_for_timeout(420)
        rec_page.evaluate("""() => {
            const dot = document.createElement('div');
            dot.id = '__promo_live_cursor';
            dot.style.cssText = 'position:fixed;left:220px;top:520px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:999px;background:rgba(255,255,255,0.94);border:3px solid #0f172a;box-shadow:0 6px 20px rgba(0,0,0,0.45),0 0 0 6px rgba(59,130,246,0.28);z-index:2147483647;pointer-events:none;transition:transform 0.12s ease;';
            document.body.appendChild(dot);
            window.addEventListener('mousemove', (e) => { dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'; }, { passive: true });
        }""")
        fx = max(0.18, min(0.82, float(cta_info.get("fx") or 0.52)))
        fy = max(0.18, min(0.80, float(cta_info.get("fy") or 0.46)))
        tx, ty = int(fx * 1280), int(fy * 800)
        rec_page.mouse.move(240, 540)
        rec_page.wait_for_timeout(160)
        rec_page.mouse.move(int((240 + tx) * 0.5), int((540 + ty) * 0.46), steps=14)
        rec_page.mouse.move(tx, ty, steps=16)
        rec_page.evaluate("""() => {
            const d = document.getElementById('__promo_live_cursor');
            if (d) d.style.transform = 'scale(0.76)';
            setTimeout(() => { if (d) d.style.transform = 'scale(1.0)'; }, 180);
        }""")
        rec_page.wait_for_timeout(380)
        typed = rec_page.evaluate("""() => {
            const inp = Array.from(document.querySelectorAll('input[type="text"], input[type="search"], input[type="email"], textarea'))
                .find(el => { const r = el.getBoundingClientRect(); return r.width > 120 && r.height > 24 && r.top >= 40 && r.bottom <= 720; });
            if (inp) { inp.focus(); return true; }
            return false;
        }""")
        if typed:
            rec_page.keyboard.type("Studio 60FPS", delay=40)
            rec_page.wait_for_timeout(460)
        else:
            for step_y in (90, 220, 300, 120, 0):
                rec_page.evaluate(f"window.scrollTo({{top: {step_y}, behavior: 'smooth'}})")
                rec_page.wait_for_timeout(200)

        vid_obj = rec_page.video
        rec_ctx.close()
        rec_ctx = None
        recorded_webm = Path(vid_obj.path()) if vid_obj else (list(tmp_dir.glob("*.webm")) or [None])[0]
        if not recorded_webm or not recorded_webm.exists() or recorded_webm.stat().st_size < 4000:
            return None

        aid = f"ast-{uuid.uuid4().hex[:10]}"
        stored = f"{aid}.webm"
        dest_webm = uploads_dir / stored
        shutil.move(str(recorded_webm), str(dest_webm))
        poster_path = uploads_dir / f"{aid}_poster.jpg"
        fallback_poster_im.convert("RGB").resize((1280, 800), Image.Resampling.LANCZOS).save(poster_path, format="JPEG", quality=90)
        return {
            "id": aid,
            "owner_id": owner_id,
            "name": f"{domain}-live-interaction.webm",
            "caption": f"{brand_name} 真实微交互实录",
            "role": "live_macro",
            "stored_name": stored,
            "category": "clip",
            "kind": "video",
            "size": dest_webm.stat().st_size,
            "url": f"./api/assets/{aid}",
            "width": 1280,
            "height": 800,
            "orientation": "landscape",
            "dominant_color": dominant_hex,
            "duration": 2.8,
            "poster_url": f"./api/assets/{aid}/poster",
            "source_url": target_url,
            "focus_x": round(fx, 3),
            "focus_y": round(fy, 3),
            "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
    except Exception:
        return None
    finally:
        if rec_ctx is not None:
            try:
                rec_ctx.close()
            except Exception:
                pass
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _ingest_with_playwright(target_url: str, domain: str, uploads_dir: Path, owner_id: str, record_interaction: bool = True) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    created_assets: list[dict[str, Any]] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 1440, "height": 900},
            device_scale_factor=2,
            user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            ignore_https_errors=True,
        )
        page = context.new_page()
        page.goto(target_url, wait_until="domcontentloaded", timeout=22000)
        try:
            page.wait_for_load_state("networkidle", timeout=6500)
        except Exception:
            page.wait_for_timeout(1200)

        anti_popup_css = """
            ::-webkit-scrollbar { display: none !important; }
            [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i],
            [id*="gdpr" i], [class*="intercom" i], [id*="intercom" i], [class*="crisp" i],
            [aria-label*="cookie" i] { display: none !important; opacity: 0 !important; pointer-events: none !important; }
        """
        page.add_style_tag(content=anti_popup_css)
        page.wait_for_timeout(320)

        info = page.evaluate("""() => {
            const getMeta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || '';
            const title = (document.title || '').trim();
            const siteName = getMeta('meta[property="og:site_name"]') || getMeta('meta[name="application-name"]');
            const desc = getMeta('meta[name="description"]') || getMeta('meta[property="og:description"]');
            const themeColor = getMeta('meta[name="theme-color"]');

            const h1 = Array.from(document.querySelectorAll('h1'))
                .map(el => (el.innerText || '').trim().replace(/\s+/g, ' '))
                .find(t => t.length >= 2 && t.length <= 90) || '';

            const headings = [];
            for (const el of document.querySelectorAll('h2, h3, [class*="title"], [class*="feature"] h4')) {
                const t = (el.innerText || '').trim().replace(/\s+/g, ' ');
                if (t.length >= 3 && t.length <= 36 && !headings.includes(t) && t !== h1) {
                    headings.push(t);
                    if (headings.length >= 8) break;
                }
            }

            let cta = { text: '', fx: 0.5, fy: 0.48, bg: '' };
            const candidates = Array.from(document.querySelectorAll('a, button, [role="button"], input[type="submit"]'));
            let bestScore = -1;
            for (const el of candidates) {
                const r = el.getBoundingClientRect();
                if (r.width < 64 || r.height < 26 || r.width > 520 || r.height > 110) continue;
                if (r.top < 50 || r.bottom > 860 || r.left < 0 || r.right > 1440) continue;
                const st = window.getComputedStyle(el);
                if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.2) continue;
                const bg = st.backgroundColor || '';
                const txt = (el.innerText || el.value || '').trim().replace(/\s+/g, ' ');
                if (!txt || txt.length > 26) continue;
                let score = (r.top < 680 ? 30 : 10) + (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' ? 35 : 0);
                if (/start|try|get|launch|demo|free|sign|立即|开始|免费|体验|试用|探索|下载/i.test(txt)) score += 35;
                if (score > bestScore) {
                    bestScore = score;
                    cta = { text: txt, fx: (r.left + r.width / 2) / 1440, fy: (r.top + r.height / 2) / 900, bg };
                }
            }

            const rootSt = window.getComputedStyle(document.documentElement);
            let cssVarColor = '';
            for (const vn of ['--primary', '--brand', '--accent', '--color-primary', '--theme-color']) {
                const v = (rootSt.getPropertyValue(vn) || '').trim();
                if (v.startsWith('#') || v.startsWith('rgb')) { cssVarColor = v; break; }
            }

            const iconHref = document.querySelector('link[rel="apple-touch-icon"]')?.href
                || document.querySelector('link[rel="icon"][sizes*="192"], link[rel="icon"][sizes*="128"]')?.href
                || document.querySelector('header img')?.src
                || document.querySelector('link[rel*="icon"]')?.href || '';

            const bodyText = (document.body?.innerText || '').slice(0, 5000);
            const docHeight = Math.max(document.body?.scrollHeight || 900, document.documentElement?.scrollHeight || 900);
            return { title, siteName, desc, themeColor, cssVarColor, h1, headings, cta, iconHref, bodyText, docHeight };
        }""")

        # 1. Desktop Hero Viewport
        hero_bytes = page.screenshot(type="png", full_page=False)
        hero_im = Image.open(io.BytesIO(hero_bytes))
        brand_raw_name = info.get("siteName") or re.split(r"\s*[-|｜—·:]\s*", info.get("title") or "")[0] or domain.split(".")[0].capitalize()
        brand_name = _clean_phrase(brand_raw_name, 14) or domain.split(".")[0].capitalize()
        hero_cap = _clean_phrase(info.get("h1") or info.get("title") or f"{brand_name} 官方桌面首屏", 26)
        cta_info = info.get("cta") or {}
        if not cta_info.get("text"):
            try:
                critic = agy_client.inspect_visual_asset_with_critic(hero_bytes, "image/png", hero_cap)
                cta_info["fx"] = critic.get("focus_x", 0.52)
                cta_info["fy"] = critic.get("focus_y", 0.44)
            except Exception:
                pass
        hero_asset = _save_pil_asset(
            hero_im, uploads_dir, owner_id,
            name=f"{domain}-hero.webp", caption=hero_cap, role="hero", source_url=target_url,
            focus_x=float(cta_info.get("fx") or 0.5), focus_y=float(cta_info.get("fy") or 0.46),
        )
        created_assets.append(hero_asset)

        # Trigger lazy images
        doc_h = int(info.get("docHeight") or 900)
        for sy in range(600, min(doc_h, 4200), 700):
            page.evaluate(f"window.scrollTo(0, {sy})")
            page.wait_for_timeout(160)
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(240)

        # 2. Semantic Feature Sections (up to 3 distinct blocks)
        sec_rects = page.evaluate("""() => {
            const out = [];
            const els = Array.from(document.querySelectorAll('section, article, [class*="bento" i], [class*="feature" i], main > div'));
            for (const el of els) {
                const r = el.getBoundingClientRect();
                const absTop = r.top + window.scrollY;
                if (absTop < 480 || absTop > 3800) continue;
                if (r.width < 680 || r.height < 300 || r.height > 1250) continue;
                if (out.some(prev => Math.abs(prev.top - absTop) < 340)) continue;
                const heading = el.querySelector('h2, h3, h4')?.innerText?.trim()?.replace(/\s+/g, ' ') || '';
                const btn = el.querySelector('button, a, input, img, video, canvas');
                let fx = 0.5, fy = 0.48;
                if (btn) {
                    const br = btn.getBoundingClientRect();
                    if (br.width > 24 && br.height > 20) {
                        fx = Math.max(0.18, Math.min(0.82, (br.left - r.left + br.width / 2) / r.width));
                        fy = Math.max(0.18, Math.min(0.82, (br.top - r.top + br.height / 2) / r.height));
                    }
                }
                out.push({ x: Math.max(0, r.left), top: absTop, w: Math.min(1440, r.width), h: Math.min(920, r.height), heading: heading.slice(0, 28), fx, fy });
                if (out.length >= 3) break;
            }
            return out;
        }""")

        for idx, sr in enumerate(sec_rects):
            try:
                page.evaluate(f"window.scrollTo(0, {max(0, int(sr['top']) - 60)})")
                page.wait_for_timeout(180)
                clip_y = int(sr["top"]) - int(page.evaluate("window.scrollY"))
                sec_bytes = page.screenshot(
                    type="png",
                    clip={
                        "x": max(0, float(sr["x"])),
                        "y": max(0, min(820, float(clip_y))),
                        "width": max(320, min(1440 - float(sr["x"]), float(sr["w"]))),
                        "height": max(240, min(900 - max(0, float(clip_y)), float(sr["h"]))),
                    },
                )
                sec_im = Image.open(io.BytesIO(sec_bytes))
                cap = _clean_phrase(sr.get("heading") or f"{brand_name} 核心模块 0{idx + 1}", 24)
                created_assets.append(
                    _save_pil_asset(
                        sec_im, uploads_dir, owner_id,
                        name=f"{domain}-section-{idx + 1}.webp", caption=cap, role="feature", source_url=target_url,
                        focus_x=float(sr.get("fx") or 0.5), focus_y=float(sr.get("fy") or 0.48),
                    )
                )
            except Exception:
                continue

        # 3. Tall Full-Page Scroll Canvas
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(160)
        if doc_h >= 1450:
            try:
                tall_bytes = page.screenshot(type="png", full_page=True, clip={"x": 0, "y": 0, "width": 1440, "height": min(doc_h, 3200)})
                tall_im = Image.open(io.BytesIO(tall_bytes))
                created_assets.append(
                    _save_pil_asset(
                        tall_im, uploads_dir, owner_id,
                        name=f"{domain}-fullpage.webp", caption=f"{brand_name} 全景长网页", role="tall_page", source_url=target_url, max_w=1600,
                    )
                )
            except Exception:
                pass

        # 4. Dual-Theme Variant (Light <-> Dark mode)
        try:
            hero_small = hero_im.convert("RGB").resize((48, 30))
            avg_luma = sum(0.299 * r + 0.587 * g + 0.114 * b for r, g, b in hero_small.getdata()) / (48 * 30)
            target_scheme = "light" if avg_luma < 128 else "dark"
            page.emulate_media(color_scheme=target_scheme)
            page.evaluate("""(scheme) => {
                const root = document.documentElement;
                root.classList.remove('dark', 'light'); root.classList.add(scheme);
                root.setAttribute('data-theme', scheme); root.setAttribute('data-color-mode', scheme);
                if (document.body) { document.body.classList.remove('dark', 'light'); document.body.classList.add(scheme); }
            }""", target_scheme)
            page.wait_for_timeout(280)
            alt_bytes = page.screenshot(type="png", full_page=False)
            alt_im = Image.open(io.BytesIO(alt_bytes))
            alt_small = alt_im.convert("RGB").resize((48, 30))
            diff = sum(abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2]) for a, b in zip(hero_small.getdata(), alt_small.getdata())) / (48 * 30 * 3)
            if diff >= 14.0:
                created_assets.append(
                    _save_pil_asset(
                        alt_im, uploads_dir, owner_id,
                        name=f"{domain}-{target_scheme}.webp",
                        caption=f"{brand_name} {'亮色' if target_scheme == 'light' else '暗夜'}主题",
                        role="theme_alt", source_url=target_url,
                    )
                )
        except Exception:
            pass

        # 5. Mobile Responsive Viewport (390x844 @ 2x DPR for Desktop + Mobile Duo Showcase!)
        try:
            mob_ctx = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
                is_mobile=True,
                user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
                ignore_https_errors=True,
            )
            mob_page = mob_ctx.new_page()
            mob_page.goto(target_url, wait_until="domcontentloaded", timeout=14000)
            mob_page.add_style_tag(content=anti_popup_css)
            mob_page.wait_for_timeout(700)
            mob_bytes = mob_page.screenshot(type="png", full_page=False)
            mob_im = Image.open(io.BytesIO(mob_bytes))
            created_assets.append(
                _save_pil_asset(
                    mob_im, uploads_dir, owner_id,
                    name=f"{domain}-mobile.webp", caption=f"{brand_name} 移动端自适应", role="mobile", source_url=target_url, max_w=900,
                )
            )
            mob_ctx.close()
        except Exception:
            pass

        if record_interaction:
            macro_asset = _record_live_dom_macro(
                browser, target_url, domain, brand_name, cta_info, anti_popup_css, uploads_dir, owner_id, hero_im, hero_asset.get("dominant_color") or "#3b82f6"
            )
            if macro_asset:
                created_assets.insert(1, macro_asset)
        browser.close()

    # 6. Logo discovery
    icon_href = str(info.get("iconHref") or "").strip()
    if icon_href and not icon_href.startswith("data:"):
        try:
            st_code, raw_icon = _http_get_bytes(urljoin(target_url, icon_href), timeout=5.0)
            if st_code == 200 and len(raw_icon) < 5_000_000:
                logo_im = Image.open(io.BytesIO(raw_icon))
                if logo_im.size[0] >= 48 and logo_im.size[1] >= 48:
                    created_assets.append(
                        _save_pil_asset(
                            logo_im, uploads_dir, owner_id,
                            name=f"{domain}-logo.png", caption=f"{brand_name} Logo", role="logo", source_url=target_url, max_w=512,
                        )
                    )
        except Exception:
            pass

    raw_col = (
        parse_css_color_to_hex(cta_info.get("bg"))
        or parse_css_color_to_hex(info.get("themeColor"))
        or parse_css_color_to_hex(info.get("cssVarColor"))
        or hero_asset.get("dominant_color")
    )
    palette = harmonize_brand_palette(raw_col)
    headings = [_clean_phrase(h, 22) for h in (info.get("headings") or []) if len(_clean_phrase(h, 22)) >= 3]
    metrics = list(dict.fromkeys(m.strip() for m in METRIC_RE.findall(info.get("bodyText") or "")))[:4]
    subtitle = _clean_phrase(info.get("h1") or info.get("desc") or f"{brand_name} 新一代数字体验", 18)
    tagline = _clean_phrase(info.get("desc") or (headings[0] if headings else f"访问 {domain} 即刻体验"), 22)

    return {
        "engine": "playwright-retina",
        "url": target_url,
        "domain": domain,
        "page_theme": hero_asset.get("page_theme", "dark"),
        "brand_name": brand_name,
        "brand_subtitle": subtitle,
        "tagline": tagline,
        "cta_text": _clean_phrase(cta_info.get("text") or f"访问 {domain}", 18),
        "selling_points": headings[:6] or [subtitle, "全平台响应式丝滑体验", "模块化核心能力矩阵", "一键云端高效交付"],
        "metrics": metrics,
        "palette": palette,
        "assets": created_assets,
    }


def _synthesize_fallback_card(palette: dict[str, str], dark: bool = True, portrait: bool = False) -> Image.Image:
    """Create sleek glassmorphic Retina UI mockup (desktop or mobile) when remote site blocks headless browsers."""
    W, H = (780, 1688) if portrait else (1600, 1000)
    bg = (9, 13, 24) if dark else (246, 248, 252)
    im = Image.new("RGB", (W, H), bg)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    c1 = _hex_to_rgb(palette["grad_start"])
    c2 = _hex_to_rgb(palette["grad_end"])
    gd.ellipse((int(W * 0.1), -100, int(W * 0.65), int(H * 0.6)), fill=(*c1, 88 if dark else 55))
    gd.ellipse((int(W * 0.35), int(H * 0.35), int(W * 0.95), int(H * 1.02)), fill=(*c2, 76 if dark else 48))
    glow = glow.filter(ImageFilter.GaussianBlur(85))
    im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")

    d = ImageDraw.Draw(im)
    card_fill = (17, 24, 39) if dark else (255, 255, 255)
    border_col = (56, 72, 104) if dark else (218, 226, 238)
    acc = _hex_to_rgb(palette["accent"])
    fg_bar = (238, 242, 255) if dark else (15, 23, 42)
    muted_bar = (71, 85, 105) if dark else (180, 192, 210)
    tile_bg = (26, 35, 56) if dark else (244, 247, 252)

    pad = 48 if portrait else 100
    d.rounded_rectangle((pad, pad, W - pad, H - pad), radius=36, fill=card_fill, outline=border_col, width=3)
    if portrait:
        d.rounded_rectangle((110, 150, 340, 190), radius=20, fill=acc)
        d.rounded_rectangle((110, 230, W - 110, 290), radius=14, fill=fg_bar)
        d.rounded_rectangle((110, 315, W - 180, 355), radius=10, fill=muted_bar)
        d.rounded_rectangle((110, 420, W - 110, 760), radius=26, fill=tile_bg, outline=border_col, width=2)
        d.rounded_rectangle((110, 800, W - 110, 1120), radius=26, fill=tile_bg, outline=border_col, width=2)
        d.rounded_rectangle((110, 1160, W - 110, 1480), radius=26, fill=acc)
    else:
        d.ellipse((144, 132, 162, 150), fill=(255, 95, 86))
        d.ellipse((176, 132, 194, 150), fill=(255, 189, 46))
        d.ellipse((208, 132, 226, 150), fill=(39, 201, 63))
        d.rounded_rectangle((200, 236, 480, 280), radius=22, fill=acc)
        d.rounded_rectangle((200, 322, 1140, 382), radius=14, fill=fg_bar)
        d.rounded_rectangle((200, 408, 920, 448), radius=10, fill=muted_bar)
        d.rounded_rectangle((200, 516, 760, 816), radius=24, fill=tile_bg, outline=border_col, width=2)
        d.rounded_rectangle((800, 516, 1390, 650), radius=24, fill=tile_bg, outline=border_col, width=2)
        d.rounded_rectangle((800, 680, 1390, 816), radius=24, fill=acc)
    return im


def _ingest_with_httpx_fallback(target_url: str, domain: str, uploads_dir: Path, owner_id: str) -> dict[str, Any]:
    html_txt = ""
    try:
        _, raw_html = _http_get_bytes(target_url, timeout=12.0)
        html_txt = raw_html.decode("utf-8", errors="ignore")[:180_000]
    except Exception:
        html_txt = ""

    def _meta(pattern: str) -> str:
        m = re.search(pattern, html_txt, flags=re.IGNORECASE | re.DOTALL)
        return _clean_phrase(m.group(1), 80) if m else ""

    title = _meta(r"<title[^>]*>(.*?)</title>")
    site_name = _meta(r"""<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']""")
    desc = (
        _meta(r"""<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']""")
        or _meta(r"""<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']""")
    )
    og_img = _meta(r"""<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']""")
    theme_col = _meta(r"""<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']""")

    h_matches = re.findall(r"<h[1-3][^>]*>(.*?)</h[1-3]>", html_txt, flags=re.IGNORECASE | re.DOTALL)
    clean_headings = []
    for raw_h in h_matches:
        stripped = _clean_phrase(re.sub(r"<[^>]+>", " ", raw_h), 24)
        if len(stripped) >= 3 and stripped not in clean_headings:
            clean_headings.append(stripped)
        if len(clean_headings) >= 6:
            break

    brand_name = _clean_phrase(site_name or re.split(r"\s*[-|｜—·:]\s*", title)[0] or domain.split(".")[0].capitalize(), 14)
    subtitle = _clean_phrase(clean_headings[0] if clean_headings else (desc or f"{brand_name} 官方网页体验"), 18)
    palette = harmonize_brand_palette(parse_css_color_to_hex(theme_col))

    created_assets: list[dict[str, Any]] = []
    if og_img:
        try:
            st_code, raw_og = _http_get_bytes(urljoin(target_url, og_img), timeout=7.0)
            if st_code == 200:
                im = Image.open(io.BytesIO(raw_og))
                hero_asset = _save_pil_asset(im, uploads_dir, owner_id, f"{domain}-og.webp", subtitle, "hero", target_url, 0.55, 0.48)
                created_assets.append(hero_asset)
                palette = harmonize_brand_palette(parse_css_color_to_hex(theme_col) or hero_asset["dominant_color"])
        except Exception:
            pass

    if not created_assets:
        dark_im = _synthesize_fallback_card(palette, dark=True, portrait=False)
        created_assets.append(_save_pil_asset(dark_im, uploads_dir, owner_id, f"{domain}-hero.webp", subtitle, "hero", target_url, 0.22, 0.26))

    light_im = _synthesize_fallback_card(palette, dark=False, portrait=False)
    created_assets.append(_save_pil_asset(light_im, uploads_dir, owner_id, f"{domain}-light.webp", f"{brand_name} 亮色主题", "theme_alt", target_url, 0.68, 0.75))

    mob_im = _synthesize_fallback_card(palette, dark=True, portrait=True)
    created_assets.append(_save_pil_asset(mob_im, uploads_dir, owner_id, f"{domain}-mobile.webp", f"{brand_name} 移动版", "mobile", target_url, 0.5, 0.4))

    metrics = list(dict.fromkeys(m.strip() for m in METRIC_RE.findall(re.sub(r"<[^>]+>", " ", html_txt))))[:4]
    return {
        "engine": "httpx-smart-fallback",
        "url": target_url,
        "domain": domain,
        "page_theme": created_assets[0].get("page_theme", "dark"),
        "brand_name": brand_name,
        "brand_subtitle": subtitle,
        "tagline": _clean_phrase(desc or f"即刻访问 {domain} 开启全新体验", 22),
        "cta_text": f"访问 {domain}",
        "selling_points": clean_headings[:6] or [subtitle, "跨端响应式高颜设计", "流畅交互响应", "一键云端协同"],
        "metrics": metrics,
        "palette": palette,
        "assets": created_assets,
    }


def ingest_webpage(raw_url: str, uploads_dir: Path, owner_id: str, record_interaction: bool = True) -> dict[str, Any]:
    """Deconstruct target URL into structured Brand Kit + multi-device visual assets."""
    target_url, domain = validate_target_url(raw_url)
    uploads_dir.mkdir(parents=True, exist_ok=True)
    try:
        return _ingest_with_playwright(target_url, domain, uploads_dir, owner_id, record_interaction=record_interaction)
    except Exception as pw_exc:
        res = _ingest_with_httpx_fallback(target_url, domain, uploads_dir, owner_id)
        res["fallback_reason"] = str(pw_exc)[:160]
        return res
