(() => {
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => clamp((v - a) / (b - a));
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
  const easeInCubic = (t) => Math.pow(clamp(t), 3);
  const easeInOutCubic = (t) => {
    const x = clamp(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
  const springOut = (t) => {
    const x = clamp(t);
    if (x === 0 || x === 1) return x;
    return 1 - Math.exp(-9.0 * x) * Math.cos(11.5 * x);
  };
  const squash = (t) => {
    const x = clamp(t);
    if (x >= 1) return [1, 1];
    const amp = Math.exp(-7.5 * x) * Math.sin(13.0 * x) * 0.16;
    return [1 + amp, 1 - amp * 0.85];
  };

  function hexToRgba(hex, alpha = 1) {
    if (!hex || typeof hex !== "string") return `rgba(255,255,255,${alpha})`;
    let h = hex.replace("#", "").trim();
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6) return `rgba(255,255,255,${alpha})`;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${clamp(alpha)})`;
  }

  function isColorDark(col) {
    if (!col || typeof col !== "string") return true;
    const s = col.trim();
    let r = 0, g = 0, b = 0;
    const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) {
      r = Number(m[1]); g = Number(m[2]); b = Number(m[3]);
      return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
    }
    let h = s.replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (h.length >= 6) {
      r = parseInt(h.slice(0, 2), 16);
      g = parseInt(h.slice(2, 4), 16);
      b = parseInt(h.slice(4, 6), 16);
      return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
    }
    return true;
  }

  // ---------------- State ----------------
  let CFG = {
    aspect: "9:16",
    motion_options: { transition_override: "auto", particle_preset: "auto", entrance_fx: "auto", fx_intensity: 1.0, spatial_satellites: true, window_chrome_mode: "auto", brand_palette_mode: "auto", custom_accent: "", text_reveal_mode: "auto", camera_relay: true, stage_framing: "full", subtitle_mode: "off", font_preset: "auto", custom_font_asset_id: "", custom_font_url: "", bezel_3d: true, show_trial_watermark: false },
    style: {
      id: "apple-keynote",
      bpm: 128,
      duration_sec: 26.25,
      tokens: {
        bg_dark: "#000000",
        bg_light: "#ffffff",
        text_dark: "#ffffff",
        text_light: "#09090b",
        accent: "#d94e2a",
        grad_start: "#3b82f6",
        grad_mid: "#a855f7",
        grad_end: "#ec4899",
        font_mode: "sans",
        chrome: "apple-glass",
        bg_shader: "apple-halo",
        particle_preset: "none",
        transition_pack: "apple-sculpt",
        opener_mode: "strobe-bloom",
        entrance_fx: "spring-pop",
        fx_intensity: 1.0,
      },
    },
    storyboard: {
      brand_name: "有剧",
      brand_subtitle: "AI 短剧创作台",
      tagline: "好剧本，更进一步。",
      assets: {
        brand_logo: "./defaults/brand-icon.webp",
        hero_image: "./defaults/ai-director-bust.webp",
        ui_welcome: "./defaults/ui_welcome_dark.png",
        ui_docs: "./defaults/ui_docs_light.png",
        ui_breakdown: "./defaults/ui_breakdown_light.png",
        ui_start: "./defaults/ui_start_light.png",
        ui_room: "./defaults/ui_room_dark.png",
      },
    },
  };

  let STAGE_W = 1080;
  let STAGE_H = 1920;
  let TIMELINE = { segments: [], boundaries: [], hw: 0.019 };
  let LAST_BOUND_KEY = "";

  const offCanvas = document.createElement("canvas");
  offCanvas.width = 580;
  offCanvas.height = 580;
  const offCtx = offCanvas.getContext("2d");
  const tmpCanvas = document.createElement("canvas");
  const tmpCtx = tmpCanvas.getContext("2d");
  const heroImgObj = new Image();
  heroImgObj.crossOrigin = "anonymous";

  const bgCanvas = document.getElementById("bg-canvas");
  const bgCtx = bgCanvas.getContext("2d");
  const pCanvas = document.getElementById("particle-canvas");
  const pCtx = pCanvas.getContext("2d");
  const fxCanvas = document.getElementById("fx-transition");
  const fxCtx = fxCanvas.getContext("2d");

  const ARCH_TO_SCENE_NUM = {
    kinetic_opener: 1,
    hero_reveal: 2,
    macro_spotlight: 3,
    bento_matrix: 4,
    card_fusion: 5,
    feature_montage: 6,
    brand_finale: 7,
    spatial_showcase: 8,
    before_after_split: 9,
    quote_manifesto: 10,
    metric_trio: 11,
    gallery_carousel: 12,
    timeline_steps: 13,
    testimonial_wall: 14,
    media_spotlight: 15,
    media_split_story: 16,
    media_collage_grid: 17,
    media_filmstrip: 18,
    browser_url_launch: 19,
    interactive_focus_zoom: 20,
    theme_flip_compare: 21,
    webpage_scroll_tour: 22,
    device_duo_showcase: 23,
  };

  const scenes = {};
  for (let k = 1; k <= 23; k++) scenes[k] = document.getElementById(`scene${k}`);

  function showOnly(num) {
    for (let k = 1; k <= 23; k++) {
      if (scenes[k]) scenes[k].style.display = k === num ? "block" : "none";
    }
  }

  function getAssetMeta(key) {
    const m = CFG.storyboard?.asset_meta || {};
    return m[key] || null;
  }

  function getAssetUrl(key, fallbackKey = "ui_welcome") {
    const a = CFG.storyboard?.assets || {};
    const fallbacks = {
      brand_logo: "./defaults/brand-icon.webp",
      hero_image: "./defaults/ai-director-bust.webp",
      ui_welcome: "./defaults/ui_welcome_dark.png",
      ui_docs: "./defaults/ui_docs_light.png",
      ui_breakdown: "./defaults/ui_breakdown_light.png",
      ui_start: "./defaults/ui_start_light.png",
      ui_room: "./defaults/ui_room_dark.png",
    };
    if (a[key]) return a[key];
    if (a[fallbackKey]) return a[fallbackKey];
    const firstUserKey = Object.keys(a).find((k) => k.startsWith("m_"));
    if (firstUserKey) return a[firstUserKey];
    return fallbacks[key] || fallbacks[fallbackKey] || "./defaults/ui_welcome_dark.png";
  }

  function createMediaEl(key, cls = "", styleCss = "") {
    const meta = getAssetMeta(key);
    const url = getAssetUrl(key);
    if (meta && meta.kind === "video") {
      const v = document.createElement("video");
      v.src = url;
      if (meta.poster_url) v.poster = meta.poster_url;
      v.muted = true;
      v.playsInline = true;
      v.loop = true;
      v.preload = "auto";
      v.dataset.duration = String(meta.duration || 3);
      if (cls) v.className = cls;
      if (styleCss) v.style.cssText = styleCss;
      return v;
    }
    const im = document.createElement("img");
    im.src = url;
    if (cls) im.className = cls;
    if (styleCss) im.style.cssText = styleCss;
    return im;
  }



  const FONT_PRESET_FAMILIES = {
    "sf-display": "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Helvetica Neue', 'PingFang SC', 'Noto Sans CJK SC', sans-serif",
    "inter-geist": "'Inter', 'Geist', ui-sans-serif, system-ui, 'PingFang SC', 'Noto Sans SC', sans-serif",
    "jakarta-modern": "'Plus Jakarta Sans', 'Avenir Next', 'Montserrat', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    "editorial-serif": "'Playfair Display', 'Georgia', 'Noto Serif CJK SC', 'Noto Serif SC', 'Songti SC', serif",
    "jetbrains-tech": "'JetBrains Mono', 'Cascadia Mono', 'SFMono-Regular', Menlo, 'PingFang SC', monospace",
    "rounded-candy": "'Nunito', 'Quicksand', 'Hiragino Maru Gothic ProN', 'YouYuan', 'PingFang SC', sans-serif",
    "custom-brand": "'PromoCustomBrandFont', -apple-system, 'PingFang SC', sans-serif",
  };

  let LOADED_CUSTOM_FONT_URL = "";
  async function ensureCustomBrandFontLoaded() {
    const mo = CFG.motion_options || {};
    const fontUrl = mo.custom_font_url || (mo.custom_font_asset_id ? `./api/assets/${mo.custom_font_asset_id}` : "");
    if (!fontUrl || fontUrl === LOADED_CUSTOM_FONT_URL || !window.FontFace) return;
    try {
      const ff = new FontFace("PromoCustomBrandFont", `url(${fontUrl})`);
      const loaded = await ff.load();
      document.fonts.add(loaded);
      LOADED_CUSTOM_FONT_URL = fontUrl;
    } catch {}
  }

  function autoFitTextSize(el, basePx, thresholdChars = 10) {
    if (!el) return;
    const len = (el.textContent || "").trim().length;
    if (len <= thresholdChars) {
      el.style.fontSize = `${basePx}px`;
      return;
    }
    const ratio = clamp(1 - (len - thresholdChars) * 0.032, 0.68, 1.0);
    el.style.fontSize = `${Math.round(basePx * ratio)}px`;
  }

  function tokenizeFallbackJS(text) {
    const s = String(text || "").trim();
    if (!s) return [];
    const m = s.match(/[A-Za-z0-9._+-]+|[\u4e00-\u9fff]{1,2}|[^\sA-Za-z0-9\u4e00-\u9fff]/g) || [s];
    const out = [];
    for (const tok of m) {
      if (/^[，。！？、；：,.!?;:·—…）》」』\]]+$/.test(tok) && out.length) out[out.length - 1] += tok;
      else out.push(tok);
    }
    return out;
  }

  function renderSubtitleOverlay(seg, su, tk) {
    const subLayer = document.getElementById("subtitle-layer");
    const subBox = document.getElementById("sub-box");
    const subText = document.getElementById("sub-text");
    if (!subLayer || !subBox || !subText) return;

    const mo = CFG.motion_options || {};
    const subMode = mo.subtitle_mode || (CFG.storyboard?.voiceover?.enabled ? "apple-glass" : "off");
    const rawLine = String(seg.scene?.narration || "").trim();
    if (subMode === "off" || !rawLine) {
      subLayer.style.display = "none";
      return;
    }

    const isLand = CFG.aspect === "16:9", isSq = CFG.aspect === "1:1";
    subLayer.style.bottom = isLand ? "46px" : isSq ? "52px" : "88px";
    subBox.style.fontSize = isLand ? "29px" : isSq ? "26px" : "33px";
    subBox.className = `mode-${subMode}`;
    subBox.style.setProperty("--sub-acc", tk.accent || "#38bdf8");

    const v0 = typeof seg.scene.vo_start_su === "number" ? seg.scene.vo_start_su : 0.06;
    const v1 = typeof seg.scene.vo_end_su === "number" ? seg.scene.vo_end_su : 0.88;
    if (su < v0 * 0.5 || su > Math.min(0.98, v1 + 0.08)) {
      subLayer.style.display = "none";
      return;
    }
    subLayer.style.display = "flex";
    const enterOp = easeOutCubic(invLerp(v0 * 0.5, v0 + 0.06, su));
    const exitOp = 1 - easeInCubic(invLerp(v1, Math.min(0.98, v1 + 0.08), su));
    subBox.style.opacity = String(clamp(enterOp * exitOp));

    const tokens = Array.isArray(seg.scene.narration_tokens) && seg.scene.narration_tokens.length
      ? seg.scene.narration_tokens
      : tokenizeFallbackJS(rawLine);
    const prog = clamp((su - v0) / Math.max(0.1, v1 - v0));
    const activeIdx = Math.min(tokens.length - 1, Math.floor(prog * tokens.length));

    subText.innerHTML = tokens.map((tok, idx) => {
      const cls = idx === activeIdx ? "sub-tok active" : (idx < activeIdx ? "sub-tok past" : "sub-tok");
      const safe = String(tok).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return `<span class="${cls}">${safe}</span>`;
    }).join("");
  }

  const BRAND_PALETTE_PRESETS = {
    "cupertino-blue": { accent: "#0071e3", grad_start: "#38bdf8", grad_mid: "#3b82f6", grad_end: "#8b5cf6" },
    "linear-violet": { accent: "#8b5cf6", grad_start: "#6366f1", grad_mid: "#a855f7", grad_end: "#ec4899" },
    "vercel-emerald": { accent: "#10b981", grad_start: "#34d399", grad_mid: "#06b6d4", grad_end: "#3b82f6" },
    "stripe-indigo": { accent: "#635bff", grad_start: "#38bdf8", grad_mid: "#818cf8", grad_end: "#f43f5e" },
    "amber-cinema": { accent: "#f59e0b", grad_start: "#fbbf24", grad_mid: "#f97316", grad_end: "#ec4899" },
  };

  function harmonizeHexJS(hex) {
    if (!hex || typeof hex !== "string") return null;
    let hStr = hex.replace("#", "").trim();
    if (hStr.length === 3) hStr = hStr.split("").map((c) => c + c).join("");
    if (hStr.length !== 6) return null;
    const r = parseInt(hStr.slice(0, 2), 16) / 255;
    const g = parseInt(hStr.slice(2, 4), 16) / 255;
    const b = parseInt(hStr.slice(4, 6), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let h = 0, s = 0, l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      switch (mx) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    if (s < 0.14) { h = 0.60; s = 0.82; l = 0.56; }
    else { s = clamp(s, 0.62, 0.92); l = clamp(l, 0.48, 0.62); }
    const hlsToHex = (hh, ll, ss) => {
      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1; if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
      const p = 2 * ll - q;
      const rr = Math.round(hue2rgb(p, q, hh + 1 / 3) * 255);
      const gg = Math.round(hue2rgb(p, q, hh) * 255);
      const bb = Math.round(hue2rgb(p, q, hh - 1 / 3) * 255);
      return "#" + [rr, gg, bb].map((v) => clamp(v, 0, 255).toString(16).padStart(2, "0")).join("");
    };
    return {
      accent: hlsToHex(h, l, s),
      grad_start: hlsToHex((h - 0.045 + 1) % 1, Math.min(0.64, l + 0.03), Math.min(0.94, s + 0.04)),
      grad_mid: hlsToHex((h + 0.085) % 1, Math.min(0.62, l + 0.02), Math.min(0.92, s + 0.02)),
      grad_end: hlsToHex((h + 0.185) % 1, Math.min(0.62, l + 0.04), Math.min(0.92, s + 0.04)),
    };
  }

  function resolveActiveTokens() {
    const base = CFG.style?.tokens || {};
    const mo = CFG.motion_options || {};
    const mode = mo.brand_palette_mode || "auto";
    if (mode === "auto") return base;
    if (BRAND_PALETTE_PRESETS[mode]) return { ...base, ...BRAND_PALETTE_PRESETS[mode] };
    if (mode === "custom" && mo.custom_accent) {
      const pal = harmonizeHexJS(mo.custom_accent);
      if (pal) return { ...base, ...pal };
    }
    if (mode === "extracted") {
      const bkPal = CFG.storyboard?.brand_kit?.palette;
      if (bkPal && bkPal.accent) {
        return {
          ...base,
          accent: bkPal.accent,
          grad_start: bkPal.grad_start || base.grad_start,
          grad_mid: bkPal.grad_mid || base.grad_mid,
          grad_end: bkPal.grad_end || base.grad_end,
        };
      }
      const metas = Object.values(CFG.storyboard?.asset_meta || {});
      const dom = metas.find((m) => m && m.dominant_color)?.dominant_color;
      const pal = harmonizeHexJS(dom);
      if (pal) return { ...base, ...pal };
    }
    return base;
  }

  const FOCUS_ANCHORS = {
    "auto": [0.58, 0.44],
    "top-left": [0.26, 0.26],
    "top-center": [0.50, 0.24],
    "top-right": [0.74, 0.26],
    "center-left": [0.26, 0.50],
    "center": [0.50, 0.48],
    "center-right": [0.74, 0.50],
    "bottom-left": [0.26, 0.74],
    "bottom-center": [0.50, 0.74],
    "bottom-right": [0.74, 0.74],
  };

  function resolveFocusPoint(d, meta) {
    if (typeof d.focus_x === "number" && typeof d.focus_y === "number" && (d.focus_preset === "custom" || !d.focus_preset || d.focus_preset === "auto")) {
      return [clamp(d.focus_x, 0.12, 0.88), clamp(d.focus_y, 0.12, 0.88)];
    }
    if (d.focus_preset && d.focus_preset !== "auto" && FOCUS_ANCHORS[d.focus_preset]) {
      return FOCUS_ANCHORS[d.focus_preset];
    }
    if (meta && typeof meta.focus_x === "number" && typeof meta.focus_y === "number") {
      return [clamp(meta.focus_x, 0.14, 0.86), clamp(meta.focus_y, 0.14, 0.86)];
    }
    return FOCUS_ANCHORS["auto"];
  }

  function resolveCameraAngles(angleMode, orbitP) {
    if (angleMode === "front") return [lerp(5, 0, orbitP), 0];
    if (angleMode === "tilt-left") return [lerp(10, 2, orbitP), lerp(14, 5, orbitP)];
    if (angleMode === "tilt-right") return [lerp(10, 2, orbitP), lerp(-14, -5, orbitP)];
    if (angleMode === "isometric") return [lerp(16, 7, orbitP), lerp(-16, -7, orbitP)];
    return [lerp(12, 2, easeOutCubic(orbitP)), lerp(-10, 4, easeInOutCubic(orbitP))];
  }

  function bezierCursorPos(x0, y0, x1, y1, p) {
    const t = easeInOutCubic(clamp(p));
    const cx = (x0 + x1) * 0.5 + (y1 - y0) * 0.20;
    const cy = Math.min(y0, y1) - Math.abs(x1 - x0) * 0.15;
    const u = 1 - t;
    return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
  }

  function normalizeScenes(sb) {
    if (Array.isArray(sb.scenes) && sb.scenes.length > 0) {
      return sb.scenes;
    }
    return [
      { id: "sc-1", title: "01 开场破题", type: "kinetic_opener", theme: "dark", duration_weight: 1.0, transition_out: "auto", data: { words: sb.strobe_words || ["看片", "拆剧", "改写", "仿写"], punchline: sb.opener_punchline || "一步到位。" } },
      { id: "sc-2", title: "02 主视觉", type: "hero_reveal", theme: "dark", duration_weight: 1.0, transition_out: "auto", data: { hero_title: sb.hero_title || "AI 导演", hero_sub: sb.hero_sub || "为短剧编剧而生", welcome_title: sb.real_welcome_title || "协同创作工作台", welcome_sub: sb.real_welcome_sub || "像素显影 · 八大能力一站直达", asset_key: "ui_welcome" } },
      { id: "sc-3", title: "03 指标微距", type: "macro_spotlight", theme: "light", duration_weight: 1.0, transition_out: "auto", data: { metric_number: sb.metric_number || "12×", metric_label: sb.metric_label || "并行看片 · 自动成稿", deliver_pill: sb.deliver_pill || "标准分场剧本 · Word 一键交付 ✓", asset_key: "ui_docs" } },
      { id: "sc-4", title: "04 Bento 矩阵", type: "bento_matrix", theme: "light", duration_weight: 1.0, transition_out: "auto", data: { count_badge: "7", title: sb.bento_title || "项剧本拆解", subtitle: sb.bento_sub || "结构直出", items: sb.bento_items || ["故事大纲", "爆款卖点", "分集钩子", "人物小传", "核心事件", "节奏曲线"], exit_text: sb.bento_exit || "直通出海改编 →", asset_key: "ui_breakdown" } },
      { id: "sc-5", title: "05 对照与融合", type: "card_fusion", theme: "dark", duration_weight: 1.25, transition_out: "auto", data: { contrast_title: sb.contrast_title || "本土化重构", contrast_sub: sb.contrast_sub || "地道出海，拒绝机翻", contrast_pairs: sb.contrast_pairs || [{ from: "豪门退婚", to: "Prenup Fallout" }, { from: "隐姓继承人", to: "Undercover Heir" }], fusion_title: sb.fusion_title || "三版抽卡 · 合一成稿", fusion_sub: sb.fusion_sub || "锁定精华脉络 · 自动融合出稿", fusion_cards: sb.fusion_cards || ["高能复仇", "双强拉扯", "悬疑迷局"], fusion_result: sb.fusion_result || "爆款仿写正文" } },
      { id: "sc-6", title: "06 三拍快剪", type: "feature_montage", theme: "auto", duration_weight: 0.8, transition_out: "auto", data: { beats: sb.montage_beats || ["全链路工作台", "AI 润色", "团队共创"], ai_line: sb.montage_ai_line || "台词张力，瞬间拉满", room_pill: sb.montage_room_pill || "实时协作 · 全团队同步", asset_start: "ui_start", asset_room: "ui_room" } },
      { id: "sc-7", title: "07 品牌落版", type: "brand_finale", theme: "dark", duration_weight: 1.0, transition_out: "auto", data: { brand_name: sb.brand_name || "有剧", brand_subtitle: sb.brand_subtitle || "AI 短剧创作台", tagline: sb.tagline || "好剧本，更进一步。" } },
    ];
  }

  function computeTimeline(sceneList) {
    const weights = sceneList.map((s) => Math.max(0.25, Number(s.duration_weight) || 1.0));
    const total = weights.reduce((acc, w) => acc + w, 0) || 1;
    let cur = 0;
    const segments = sceneList.map((sc, i) => {
      const len = weights[i] / total;
      const seg = { idx: i, startU: cur, endU: i === sceneList.length - 1 ? 1.0 : cur + len, scene: sc };
      cur = seg.endU;
      return seg;
    });
    const minLen = segments.reduce((m, s) => Math.min(m, s.endU - s.startU), 1);
    const boundaries = segments.slice(0, -1).map((s) => ({
      u: s.endU,
      cutIdx: s.idx,
      transitionOut: s.scene?.transition_out || "auto",
    }));
    return { segments, boundaries, hw: Math.min(0.019, minLen * 0.28) };
  }

  // ---------------- Responsive Aspect Layout ----------------
  function applyAspectLayout() {
    const stage = document.getElementById("stage");
    if (CFG.aspect === "16:9") {
      STAGE_W = 1920;
      STAGE_H = 1080;
    } else if (CFG.aspect === "1:1") {
      STAGE_W = 1080;
      STAGE_H = 1080;
    } else {
      STAGE_W = 1080;
      STAGE_H = 1920;
    }
    stage.style.width = `${STAGE_W}px`;
    stage.style.height = `${STAGE_H}px`;
    bgCanvas.width = STAGE_W;
    bgCanvas.height = STAGE_H;
    pCanvas.width = STAGE_W;
    pCanvas.height = STAGE_H;
    fxCanvas.width = STAGE_W;
    fxCanvas.height = STAGE_H;

    const vw = window.innerWidth || STAGE_W;
    const vh = window.innerHeight || STAGE_H;
    if (vw !== STAGE_W || vh !== STAGE_H) {
      const s = Math.min(vw / STAGE_W, vh / STAGE_H);
      stage.style.transform = `translate(${(vw - STAGE_W * s) / 2}px, ${(vh - STAGE_H * s) / 2}px) scale(${s})`;
    } else {
      stage.style.transform = "none";
    }

    const isLand = CFG.aspect === "16:9";
    const isSq = CFG.aspect === "1:1";

    const pWrap = document.getElementById("s2-portrait-wrap");
    const pSize = isLand ? 390 : isSq ? 400 : 580;
    pWrap.style.width = `${pSize}px`;
    pWrap.style.height = `${pSize}px`;
    const pCan = document.getElementById("s2-director-canvas");
    pCan.width = pSize;
    pCan.height = pSize;
    pCan.style.width = `${pSize}px`;
    pCan.style.height = `${pSize}px`;
    offCanvas.width = pSize;
    offCanvas.height = pSize;

    document.getElementById("s2-hero-title").style.fontSize = isLand ? "82px" : isSq ? "78px" : "108px";
    document.getElementById("s2-hero-sub").style.fontSize = isLand ? "26px" : "34px";
    document.getElementById("s2-rw-title").style.fontSize = isLand ? "58px" : isSq ? "56px" : "74px";
    document.getElementById("s2-real-head").style.marginBottom = isLand ? "22px" : "36px";

    const winW = isLand ? 840 : isSq ? 660 : 880;
    const winH = Math.round((winW * 2) / 3);
    ["s2-win", "s3-win", "s4-real-win", "s6-start-win", "s6-room-win", "s8-win", "s19-win", "s20-win", "s21-win", "s22-win"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.style.width = `${winW}px`;
        el.style.height = `${winH}px`;
      }
    });

    const satW = Math.round(winW * 0.68);
    const satH = Math.round(winH * 0.68);
    document.querySelectorAll(".sat-win").forEach((el) => {
      el.style.width = `${satW}px`;
      el.style.height = `${satH}px`;
    });

    document.getElementById("s3-win-wrap").style.top = isLand ? "25%" : isSq ? "25%" : "31%";
    document.getElementById("s3-num").style.fontSize = isLand ? "196px" : isSq ? "188px" : "260px";
    document.getElementById("s1-giant-word").style.fontSize = isLand ? "196px" : isSq ? "172px" : "220px";
    const punchEl = document.getElementById("s1-punch");
    const basePunch = isLand ? 124 : isSq ? 106 : 146;
    punchEl.style.fontSize = `${(punchEl.textContent || "").length > 5 ? Math.round(basePunch * 0.78) : basePunch}px`;
    document.getElementById("s1-jit-word").style.fontSize = isLand ? "148px" : isSq ? "132px" : "172px";
    const kawEl = document.getElementById("s1-kaw-word");
    if (kawEl) kawEl.style.fontSize = isLand ? "136px" : isSq ? "122px" : "158px";
    const cybEl = document.getElementById("s1-cyb-word");
    if (cybEl) cybEl.style.fontSize = isLand ? "140px" : isSq ? "126px" : "164px";
    document.getElementById("s1-cin-line").style.fontSize = isLand ? "92px" : isSq ? "82px" : "104px";
    document.getElementById("s6-title").style.fontSize = isLand ? "66px" : isSq ? "64px" : "98px";
    document.getElementById("s7-brand").style.fontSize = isLand ? "116px" : isSq ? "112px" : "148px";
    document.getElementById("s8-title").style.fontSize = isLand ? "66px" : isSq ? "62px" : "82px";

    // Bento & Headers
    const bento = document.getElementById("s4-bento");
    if (isLand) {
      bento.style.top = "250px";
      bento.style.bottom = "86px";
      bento.style.gridTemplateColumns = "repeat(6, 1fr)";
      bento.style.gridTemplateRows = "210px 210px 160px";
    } else if (isSq) {
      bento.style.top = "254px";
      bento.style.bottom = "86px";
      bento.style.gridTemplateColumns = "repeat(6, 1fr)";
      bento.style.gridTemplateRows = "185px 185px 148px";
    } else {
      bento.style.top = "340px";
      bento.style.bottom = "160px";
      bento.style.gridTemplateColumns = "repeat(6, 1fr)";
      bento.style.gridTemplateRows = "320px 320px 320px 220px";
    }
    const hdrTop = isLand || isSq ? "112px" : "148px";
    document.getElementById("s4-header").style.top = hdrTop;
    document.getElementById("s5-header").style.top = hdrTop;
    document.getElementById("s9-header").style.top = hdrTop;
    document.getElementById("s11-header").style.top = hdrTop;
    document.getElementById("s12-header").style.top = hdrTop;
    document.getElementById("s13-header").style.top = hdrTop;
    document.getElementById("s14-header").style.top = hdrTop;

    document.getElementById("s5-loc-stage").style.inset = isLand || isSq ? "230px 96px 100px" : "280px 72px 140px";
    document.getElementById("s5-rew-stage").style.inset = isLand || isSq ? "230px 64px 96px" : "310px 64px 120px";

    // Scene 9 Before/After grid layout
    const s9Grid = document.getElementById("s9-grid");
    if (isLand) {
      s9Grid.style.inset = "250px 84px 96px";
      s9Grid.style.gridTemplateColumns = "1fr auto 1fr";
      s9Grid.style.gap = "28px";
    } else if (isSq) {
      s9Grid.style.inset = "250px 60px 96px";
      s9Grid.style.gridTemplateColumns = "1fr auto 1fr";
      s9Grid.style.gap = "18px";
    } else {
      s9Grid.style.inset = "315px 64px 135px";
      s9Grid.style.gridTemplateColumns = "1fr";
      s9Grid.style.gap = "26px";
    }
    document.getElementById("s9-title").style.fontSize = isLand ? "64px" : isSq ? "58px" : "76px";

    // Scene 11 Metric Trio grid layout
    const s11Cards = document.getElementById("s11-cards");
    if (isLand || isSq) {
      s11Cards.style.inset = isLand ? "265px 84px 96px" : "265px 56px 96px";
      s11Cards.style.gridTemplateColumns = "repeat(3, 1fr)";
      s11Cards.style.gap = isLand ? "28px" : "18px";
    } else {
      s11Cards.style.inset = "320px 64px 135px";
      s11Cards.style.gridTemplateColumns = "1fr";
      s11Cards.style.gap = "24px";
    }
    document.getElementById("s11-title").style.fontSize = isLand ? "66px" : isSq ? "60px" : "78px";

    // Scene 12 Gallery layout
    document.getElementById("s12-track").style.inset = isLand || isSq ? "235px 0 140px" : "280px 0 185px";
    document.getElementById("s12-footer").style.bottom = isLand || isSq ? "74px" : "116px";
    document.getElementById("s12-title").style.fontSize = isLand ? "64px" : isSq ? "58px" : "76px";

    // Scene 13 Timeline Steps layout
    const s13Steps = document.getElementById("s13-steps");
    const s13Rail = document.getElementById("s13-rail");
    if (isLand || isSq) {
      s13Steps.style.inset = isLand ? "265px 88px 96px" : "265px 60px 96px";
      s13Steps.style.flexDirection = "row";
      s13Steps.style.alignItems = "stretch";
      s13Steps.style.gap = isLand ? "26px" : "18px";
      s13Rail.style.display = "none";
    } else {
      s13Steps.style.inset = "330px 64px 150px";
      s13Steps.style.flexDirection = "column";
      s13Steps.style.alignItems = "stretch";
      s13Steps.style.gap = "28px";
      s13Rail.style.display = "block";
    }
    document.getElementById("s13-title").style.fontSize = isLand ? "64px" : isSq ? "58px" : "78px";

    // Scene 14 Testimonial Wall layout
    const s14Cards = document.getElementById("s14-cards");
    if (isLand) {
      s14Cards.style.inset = "265px 84px 96px";
      s14Cards.style.flexDirection = "row";
      s14Cards.style.alignItems = "stretch";
      s14Cards.style.gap = "24px";
    } else if (isSq) {
      s14Cards.style.inset = "265px 56px 96px";
      s14Cards.style.flexDirection = "column";
      s14Cards.style.gap = "18px";
    } else {
      s14Cards.style.inset = "320px 64px 140px";
      s14Cards.style.flexDirection = "column";
      s14Cards.style.gap = "26px";
    }
    document.getElementById("s14-title").style.fontSize = isLand ? "64px" : isSq ? "58px" : "78px";

    const swL = document.getElementById("s1-sw-left");
    const swR = document.getElementById("s1-sw-right");
    swL.style.top = isLand || isSq ? "96px" : "104px";
    swL.style.bottom = isLand || isSq ? "96px" : "104px";
    swR.style.top = isLand || isSq ? "96px" : "104px";
    swR.style.bottom = isLand || isSq ? "96px" : "104px";
    document.getElementById("s1-sw-word").style.fontSize = isLand ? "150px" : isSq ? "116px" : "136px";
    document.getElementById("s1-sw-num").style.fontSize = isLand ? "180px" : isSq ? "140px" : "172px";

    const barH = isLand ? 68 : isSq ? 72 : 118;
    document.getElementById("cin-bar-top").style.height = `${barH}px`;
    document.getElementById("cin-bar-bot").style.height = `${barH}px`;
    document.getElementById("cin-cap-bot").style.bottom = `${Math.max(18, Math.round(barH * 0.34))}px`;

    // Scenes 15-18 Material-First Adaptive Layouts
    const s15Card = document.getElementById("s15-card");
    if (s15Card) {
      s15Card.style.width = isLand ? "1160px" : isSq ? "880px" : "920px";
      s15Card.style.height = isLand ? "610px" : isSq ? "540px" : "760px";
      document.getElementById("s15-card-wrap").style.padding = isLand ? "70px 80px 250px" : isSq ? "70px 64px 230px" : "120px 64px 360px";
      document.getElementById("s15-title").style.fontSize = isLand ? "66px" : isSq ? "58px" : "78px";
      document.getElementById("s15-copy").style.bottom = isLand ? "64px" : "112px";
    }
    const s16Grid = document.getElementById("s16-grid");
    if (s16Grid) {
      if (isLand) {
        s16Grid.style.inset = "96px 88px";
        s16Grid.style.gridTemplateColumns = "1fr 1fr";
        s16Grid.style.gap = "56px";
      } else if (isSq) {
        s16Grid.style.inset = "90px 56px";
        s16Grid.style.gridTemplateColumns = "1.05fr 0.95fr";
        s16Grid.style.gap = "32px";
      } else {
        s16Grid.style.inset = "128px 64px 120px";
        s16Grid.style.gridTemplateColumns = "1fr";
        s16Grid.style.gap = "38px";
      }
      document.getElementById("s16-title").style.fontSize = isLand ? "58px" : isSq ? "48px" : "66px";
    }
    const s17Hdr = document.getElementById("s17-header");
    if (s17Hdr) {
      s17Hdr.style.top = hdrTop;
      document.getElementById("s17-title").style.fontSize = isLand ? "64px" : isSq ? "56px" : "74px";
      document.getElementById("s17-grid").style.inset = isLand || isSq ? "245px 80px 86px" : "305px 64px 120px";
    }
    const s18Head = document.getElementById("s18-headline");
    if (s18Head) {
      s18Head.style.fontSize = isLand ? "72px" : isSq ? "64px" : "82px";
    }
    ["s19-title", "s20-title", "s21-title", "s22-title", "s23-title"].forEach((tid) => {
      const el = document.getElementById(tid);
      if (el) el.style.fontSize = isLand ? "62px" : isSq ? "56px" : "74px";
    });
    const dDesk = document.getElementById("s23-desk-win");
    const dPhone = document.getElementById("s23-phone-win");
    if (dDesk && dPhone) {
      const dw = isLand ? 860 : isSq ? 650 : 840;
      const dh = Math.round(dw * 0.65);
      dDesk.style.width = `${dw}px`;
      dDesk.style.height = `${dh}px`;
      dDesk.style.marginRight = isLand ? "120px" : isSq ? "80px" : "0px";
      const pw = isLand ? 250 : isSq ? 210 : 285;
      const ph = Math.round(pw * 2.02);
      dPhone.style.width = `${pw}px`;
      dPhone.style.height = `${ph}px`;
      dPhone.style.right = isLand ? "210px" : isSq ? "64px" : "46px";
      dPhone.style.bottom = isLand ? "-28px" : isSq ? "-26px" : "-110px";
    }
  }

  // ---------------- Cached Per-Scene DOM Builders ----------------
  let s4Cards = [];
  let s5CardEls = [];
  let s1PillsEls = [];
  let s1CmdRows = [];
  let s10LineEls = [];
  let s11MetricEls = [];
  let s12SlideEls = [];
  let s13StepEls = [];
  let s14CardEls = [];
  let s15MediaEl = null;
  let s16MediaWrap = null;
  let s16BulletEls = [];
  let s17TileEls = [];
  let s18FrameEls = [];
  let s18DotEls = [];
  let s19MediaEl = null;
  let s20MediaEl = null;
  let s22MediaEl = null;
  let s22ChapterEls = [];
  let s23DeskEl = null;
  let s23PhoneEl = null;
  const s3BarFills = [];

  function resolveEntranceFx() {
    const mo = CFG.motion_options || {};
    if (mo.entrance_fx && mo.entrance_fx !== "auto") return mo.entrance_fx;
    return CFG.style?.tokens?.entrance_fx || "spring-pop";
  }

  function evalEntranceCurve(u, fxMode) {
    const t = clamp(u);
    if (fxMode === "kawaii-bounce") {
      if (t === 0 || t === 1) return t;
      return 1 - Math.exp(-6.4 * t) * Math.cos(14.5 * t);
    }
    if (fxMode === "swiss-snap") {
      return 1 - Math.pow(1 - t, 5);
    }
    if (fxMode === "cinematic-drift") {
      return easeInOutCubic(t);
    }
    if (fxMode === "cyber-glitch") {
      if (t < 0.35) return Math.round((t / 0.35) * 4) / 4 * 0.72;
      return lerp(0.72, 1.0, easeOutCubic(invLerp(0.35, 1.0, t)));
    }
    return springOut(t);
  }

  function entranceTransform(p, fxMode, baseOffsetY = 42, idx = 0) {
    const c = evalEntranceCurve(p, fxMode);
    if (fxMode === "kawaii-bounce") {
      const tilt = (1 - clamp(p * 1.4)) * (idx % 2 === 0 ? -5 : 5);
      return `translateY(${lerp(baseOffsetY * 1.2, 0, c)}px) rotate(${tilt}deg) scale(${lerp(0.78, 1.0, c)})`;
    }
    if (fxMode === "cyber-glitch") {
      const jit = p > 0.02 && p < 0.45 ? Math.sin(p * 95 + idx * 3) * 14 : 0;
      return `translate(${jit}px, ${lerp(baseOffsetY * 0.65, 0, c)}px) scale(${lerp(0.92, 1.0, c)})`;
    }
    if (fxMode === "cinematic-drift") {
      return `translateY(${lerp(baseOffsetY * 0.55, 0, c)}px) scale(${lerp(0.96, 1.0, c)})`;
    }
    if (fxMode === "swiss-snap") {
      return `translateX(${lerp(idx % 2 === 0 ? -48 : 48, 0, c)}px)`;
    }
    return `translateY(${lerp(baseOffsetY, 0, c)}px) scale(${lerp(0.88, 1.0, c)})`;
  }

  function buildStaticBars() {
    const s3BarsEl = document.getElementById("s3-bars");
    s3BarsEl.innerHTML = "";
    s3BarFills.length = 0;
    for (let i = 0; i < 12; i++) {
      const track = document.createElement("div");
      track.style.cssText = "height:22px; border-radius:999px; background:rgba(128,128,128,0.18); overflow:hidden;";
      const fill = document.createElement("div");
      fill.style.cssText = "height:100%; width:0%; border-radius:999px;";
      track.appendChild(fill);
      s3BarsEl.appendChild(track);
      s3BarFills.push(fill);
    }
  }
  buildStaticBars();

  function applyGlobalStyleChrome() {
    const tk = resolveActiveTokens();
    const sb = CFG.storyboard;
    const stage = document.getElementById("stage");
    stage.style.setProperty("--g1", tk.grad_start);
    stage.style.setProperty("--g2", tk.grad_mid);
    stage.style.setProperty("--g3", tk.grad_end);

    const fPreset = CFG.motion_options?.font_preset || "auto";
    if (fPreset !== "auto" && FONT_PRESET_FAMILIES[fPreset]) {
      document.body.style.fontFamily = FONT_PRESET_FAMILIES[fPreset];
    } else if (tk.font_mode === "serif") {
      document.body.style.fontFamily = "'Noto Serif CJK SC', 'Noto Serif SC', 'SimSun', serif";
    } else {
      document.body.style.fontFamily = "'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif";
    }

    const chrome = tk.chrome || "apple-glass";
    document.getElementById("overlay-hud").style.display = chrome === "linear-beam" || chrome === "cyber-hud" ? "flex" : "none";
    document.getElementById("overlay-swiss").style.display = chrome === "swiss-grid" ? "block" : "none";
    document.getElementById("overlay-cinema").style.display = chrome === "cinema-scope" ? "block" : "none";

    const isSwiss = chrome === "swiss-grid";
    const isBeam = chrome === "linear-beam";
    const isJitter = chrome === "jitter-pop";
    const isAurora = chrome === "aurora-glass";
    const isCinema = chrome === "cinema-scope";
    const isKawaii = chrome === "kawaii-pillow";
    const isCyber = chrome === "cyber-hud";
    const rad = isSwiss ? "4px" : isCyber ? "14px" : isKawaii ? "40px" : isJitter ? "32px" : isAurora ? "36px" : "28px";
    const innerRad = isSwiss ? "2px" : isCyber ? "12px" : isKawaii ? "34px" : isJitter ? "26px" : isAurora ? "32px" : "26px";

    document.querySelectorAll(".beam-shell").forEach((el) => {
      el.style.borderRadius = rad;
      el.style.background = isBeam
        ? "rgba(56,189,248,0.22)"
        : isCyber
          ? "rgba(34,211,238,0.34)"
          : isKawaii
            ? "linear-gradient(135deg, rgba(244,114,182,0.72), rgba(192,132,252,0.72), rgba(96,165,250,0.65))"
            : isSwiss
              ? "#0c0c0c"
              : isJitter
                ? "#09090b"
                : isCinema
                  ? "rgba(224,159,62,0.26)"
                  : "rgba(255,255,255,0.16)";
      el.style.padding = isSwiss ? "4px" : isJitter || isKawaii ? "5px" : isCinema ? "1.5px" : "2.5px";
      el.style.boxShadow = isSwiss
        ? "14px 14px 0px #0c0c0c"
        : isJitter
          ? "14px 14px 0px #09090b"
          : isKawaii
            ? "0 28px 68px rgba(244,114,182,0.24), 0 0 0 6px rgba(255,255,255,0.75)"
            : isCyber
              ? "0 0 64px rgba(34,211,238,0.24), 0 28px 80px rgba(0,0,0,0.72)"
              : isCinema
                ? "0 42px 110px rgba(0,0,0,0.85), 0 0 64px rgba(224,159,62,0.16)"
                : "0 38px 100px rgba(0,0,0,0.38)";
    });
    document.querySelectorAll(".win-inner").forEach((el) => { el.style.borderRadius = innerRad; });
    document.querySelectorAll(".sat-win").forEach((el) => {
      el.style.borderRadius = isSwiss ? "4px" : isCyber ? "12px" : isKawaii ? "30px" : isJitter ? "24px" : "22px";
      el.style.border = isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : isKawaii ? "3px solid rgba(255,255,255,0.9)" : isCyber ? "1.5px solid rgba(34,211,238,0.48)" : isBeam ? "1.5px solid rgba(56,189,248,0.34)" : isCinema ? "1px solid rgba(224,159,62,0.28)" : "1.5px solid rgba(255,255,255,0.18)";
      el.style.boxShadow = isSwiss ? "10px 10px 0px rgba(12,12,12,0.75)" : isJitter ? "10px 10px 0px #09090b" : isKawaii ? "0 20px 50px rgba(244,114,182,0.2)" : "0 24px 60px rgba(0,0,0,0.45)";
    });
    document.querySelectorAll(".beam-spin").forEach((el) => {
      el.style.display = isBeam || isAurora || isCyber ? "block" : "none";
      el.style.background = isBeam || isCyber
        ? `conic-gradient(from 0deg, transparent 0deg, ${tk.grad_start} 55deg, ${tk.grad_end} 125deg, transparent 190deg)`
        : `conic-gradient(from 0deg, transparent 0deg, ${tk.grad_start} 70deg, ${tk.grad_mid} 140deg, ${tk.grad_end} 210deg, transparent 290deg)`;
    });
    document.querySelectorAll(".win-floor-glow").forEach((el) => {
      el.style.background = `radial-gradient(ellipse at center, ${hexToRgba(tk.accent, 0.34)} 0%, rgba(0,0,0,0) 72%)`;
    });
    document.querySelectorAll(".win-tag").forEach((el) => {
      if (isSwiss) {
        el.style.background = "#e63926"; el.style.color = "#f4f1ea"; el.style.borderRadius = "2px"; el.style.border = "0";
      } else if (isJitter) {
        el.style.background = "#facc15"; el.style.color = "#09090b"; el.style.border = "3px solid #09090b"; el.style.borderRadius = "999px";
      } else if (isKawaii) {
        el.style.background = "rgba(255,255,255,0.92)"; el.style.color = "#db2777"; el.style.border = "2px solid rgba(244,114,182,0.5)"; el.style.borderRadius = "999px";
      } else if (isCyber) {
        el.style.background = "rgba(2,10,22,0.88)"; el.style.color = "#22d3ee"; el.style.border = "1px solid rgba(34,211,238,0.55)"; el.style.borderRadius = "8px";
      } else {
        el.style.background = "rgba(9,13,26,0.78)"; el.style.color = "#f8fafc"; el.style.border = `1px solid ${hexToRgba(tk.grad_start, 0.45)}`; el.style.borderRadius = "999px";
      }
    });

    document.getElementById("s2-vignette").style.background = `radial-gradient(circle at 50% 48%, rgba(0,0,0,0) 40%, ${hexToRgba(tk.bg_dark, 0.72)} 64%, ${tk.bg_dark} 77%)`;
    s3BarFills.forEach((f) => {
      f.style.background = `linear-gradient(90deg, ${tk.grad_start}, ${tk.grad_mid}, ${tk.accent})`;
    });
    const mo = CFG.motion_options || {};
    const wMode = mo.window_chrome_mode || "auto";
    const domainLbl = CFG.storyboard?.brand_kit?.domain || CFG.storyboard?.website_domain || ((CFG.storyboard?.brand_name || "studio").toLowerCase().replace(/\s+/g, "") + ".studio");
    document.querySelectorAll(".auto-url-label").forEach((el) => { el.textContent = domainLbl; });
    document.querySelectorAll(".auto-browser-bar").forEach((bar) => {
      const show = wMode === "macos-glass";
      bar.style.display = show ? "flex" : "none";
      if (bar.parentElement) bar.parentElement.classList.toggle("has-topbar", show);
    });
    ["s19-topbar", "s20-topbar", "s21-topbar", "s22-topbar", "s23-topbar"].forEach((id) => {
      const bar = document.getElementById(id);
      if (bar) {
        const hide = wMode === "frameless-shadow" || wMode === "arc-minimal";
        bar.style.display = hide ? "none" : "flex";
      }
    });
    const breatheEl = document.getElementById("stage-breathe-frame");
    if (breatheEl) {
      breatheEl.style.display = mo.stage_framing === "editorial-frame" ? "block" : "none";
      breatheEl.style.borderColor = hexToRgba(tk.grad_start, 0.24);
    }
    const useBezel3d = mo.bezel_3d !== false && chrome !== "swiss-grid" && chrome !== "jitter-pop";
    document.querySelectorAll(".beam-shell, .media-phone-frame").forEach((el) => {
      el.classList.toggle("bezel-3d", useBezel3d);
    });
    const wmEl = document.getElementById("trial-watermark");
    if (wmEl) {
      wmEl.style.display = mo.show_trial_watermark ? "block" : "none";
    }

    heroImgObj.src = getAssetUrl("hero_image");
    document.getElementById("s7-logo-img").src = getAssetUrl("brand_logo");
  }

  function bindSceneDOM(segIdx, seg, sceneIsDark) {
    const tk = resolveActiveTokens();
    const sb = CFG.storyboard;
    const chrome = tk.chrome || "apple-glass";
    const isSwiss = chrome === "swiss-grid";
    const isJitter = chrome === "jitter-pop";
    const d = seg.scene.data || {};
    const type = seg.scene.type;

    if (type === "kinetic_opener") {
      const bn = sb.brand_name || "有剧";
      const bs = sb.brand_subtitle || "AI 短剧创作台";
      const words = Array.isArray(d.words) && d.words.length ? d.words : ["快", "准", "稳", "强"];
      while (words.length < 4) words.push(words[words.length - 1] || "");
      const badgeText = d.badge_text || `${bn} · ${bs}`;
      document.getElementById("s1-sw-brand").textContent = bn;
      document.getElementById("s1-kaw-badge").textContent = `✿ ${badgeText}`;
      document.getElementById("s1-kaw-sub").textContent = bs || "灵感一秒心动";
      document.getElementById("s1-cyb-chip").textContent = `${bn.toUpperCase()} // ONLINE`;
      document.getElementById("s1-aura-pill").textContent = badgeText;
      document.getElementById("s1-aura-pill").style.background = `linear-gradient(95deg, ${tk.grad_start}, ${tk.grad_mid}, ${tk.grad_end})`;
      document.getElementById("s1-subpill").textContent = badgeText;
      document.getElementById("s1-subpill").style.borderColor = hexToRgba(tk.grad_start, 0.42);
      const punch = d.punchline || "一步到位。";
      const pEl = document.getElementById("s1-punch");
      const basePunchSz = CFG.aspect === "16:9" ? 124 : CFG.aspect === "1:1" ? 106 : 146;
      pEl.style.fontSize = `${punch.length > 5 ? Math.round(basePunchSz * 0.78) : basePunchSz}px`;
      if (punch.length >= 3) {
        const mid = Math.floor(punch.length / 2);
        pEl.innerHTML = `${punch.slice(0, mid)}<span class="grad-text">${punch.slice(mid)}</span>`;
      } else {
        pEl.innerHTML = `<span class="grad-text">${punch}</span>`;
      }
      const cmdList = document.getElementById("s1-cmd-list");
      cmdList.innerHTML = "";
      s1CmdRows = [];
      for (let i = 0; i < 4; i++) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex; align-items:center; justify-content:space-between; padding:18px 22px; border-radius:16px; border:1px solid transparent;";
        row.innerHTML = `<div style="display:flex; align-items:center; gap:16px;"><span class="mono" style="font-size:20px; color:#38bdf8; font-weight:800;">0${i + 1}</span><span style="font-size:34px; font-weight:800; color:#f8fafc;">${words[i]}</span></div><span class="mono" style="font-size:18px; color:#94a3b8;">RUN MODULE →</span>`;
        cmdList.appendChild(row);
        s1CmdRows.push(row);
      }
      const pWrap = document.getElementById("s1-pills-wrap");
      pWrap.innerHTML = "";
      s1PillsEls = [];
      const pillGrads = [`linear-gradient(120deg, ${tk.grad_start}44, ${tk.grad_mid}33)`, `linear-gradient(120deg, ${tk.grad_mid}44, ${tk.grad_end}33)`, `linear-gradient(120deg, ${tk.grad_end}44, ${tk.grad_start}33)`, `linear-gradient(120deg, ${tk.grad_start}55, ${tk.grad_end}44)`];
      for (let i = 0; i < 4; i++) {
        const pl = document.createElement("div");
        pl.style.cssText = `padding:24px 58px; border-radius:999px; background:${pillGrads[i]}; border:2px solid rgba(255,255,255,0.34); box-shadow:0 24px 60px rgba(0,0,0,0.36); color:#ffffff; font-size:56px; font-weight:900; letter-spacing:0.04em; display:flex; align-items:center; gap:20px;`;
        pl.innerHTML = `<span class="mono" style="font-size:24px; opacity:0.78;">0${i + 1}</span><span>${words[i]}</span>`;
        pWrap.appendChild(pl);
        s1PillsEls.push(pl);
      }
      return;
    }

    if (type === "hero_reveal") {
      document.getElementById("s2-hero-title").textContent = d.hero_title || "AI 导演";
      document.getElementById("s2-hero-sub").textContent = d.hero_sub || "为创作而生";
      document.getElementById("s2-rw-title").textContent = d.welcome_title || "协同创作工作台";
      document.getElementById("s2-rw-sub").textContent = d.welcome_sub || "全流程能力一站直达";
      document.getElementById("s2-tag").textContent = d.window_tag || "LIVE // WORKSPACE";
      document.getElementById("s2-img").src = getAssetUrl(d.asset_key || "ui_welcome");
      document.getElementById("s2-sat-l-img").src = getAssetUrl("ui_docs");
      document.getElementById("s2-sat-r-img").src = getAssetUrl("ui_breakdown");
      return;
    }

    if (type === "macro_spotlight") {
      const mNum = String(d.metric_number || "12×");
      const mHead = mNum.replace(/[×x+%秒天路个种处]/g, "") || mNum;
      const mTail = mNum.slice(mHead.length) || "";
      document.getElementById("s3-num").innerHTML = `${mHead}<span class="grad-text" style="font-size:0.82em;">${mTail}</span>`;
      document.getElementById("s3-sub").textContent = d.metric_label || "并行看片 · 自动成稿";
      const pill = document.getElementById("s3-deliver-pill");
      pill.textContent = d.deliver_pill || "一键交付成品 ✓";
      pill.style.background = isJitter ? "#facc15" : tk.accent;
      pill.style.color = isJitter ? "#09090b" : "#ffffff";
      pill.style.border = isJitter ? "4px solid #09090b" : "0";
      document.getElementById("s3-img").src = getAssetUrl(d.asset_key || "ui_docs");
      document.getElementById("s3-sat-l-img").src = getAssetUrl("ui_welcome");
      document.getElementById("s3-sat-r-img").src = getAssetUrl("ui_start");
      return;
    }

    if (type === "bento_matrix") {
      document.querySelector("#s4-header .grad-text").textContent = d.count_badge || "7";
      document.getElementById("s4-title-text").textContent = d.title || "项剧本拆解";
      document.getElementById("s4-sub-text").textContent = d.subtitle || "结构直出";
      document.getElementById("s4-real-cap").textContent = d.caption || "真实工作台 · 一眼看透结构";
      document.getElementById("s4-real-img").src = getAssetUrl(d.asset_key || "ui_breakdown");
      document.getElementById("s4-sat-l-img").src = getAssetUrl("ui_docs");
      document.getElementById("s4-sat-r-img").src = getAssetUrl("ui_room");

      const bentoEl = document.getElementById("s4-bento");
      bentoEl.innerHTML = "";
      s4Cards = [];
      const items = d.items || ["故事大纲", "爆款卖点", "分集钩子", "人物小传", "核心事件", "节奏曲线"];
      const cardBg = sceneIsDark ? "rgba(255,255,255,0.07)" : isSwiss ? "#ebe6dc" : isJitter ? "#ffffff" : "#f4f4f5";
      const cardTxt = sceneIsDark ? "#ffffff" : "#09090b";
      const cardBorder = isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : sceneIsDark ? `1.5px solid ${hexToRgba(tk.grad_start, 0.28)}` : "1px solid rgba(15,23,42,0.08)";
      const visList = [
        `<svg width="100%" height="90" viewBox="0 0 540 110" style="margin-top:14px;"><path id="s4-arc" d="M 20 88 Q 150 80, 240 42 T 430 26 T 520 14" fill="none" stroke="${tk.grad_mid}" stroke-width="8" stroke-linecap="round" stroke-dasharray="600" stroke-dashoffset="600"/><circle cx="240" cy="42" r="9" fill="${tk.grad_start}"/><circle cx="520" cy="14" r="10" fill="${tk.accent}"/></svg>`,
        `<div style="margin-top:22px; font-size:48px; font-weight:900; color:${isJitter ? "#1d4ed8" : tk.accent}; line-height:1;">3s <span style="font-size:32px; color:${cardTxt};">直出</span></div>`,
        `<div style="margin-top:26px; display:flex; align-items:center; gap:14px;"><span style="width:32px; height:32px; border-radius:99px; background:${tk.accent};"></span><span style="width:32px; height:32px; border-radius:99px; background:${tk.grad_start};"></span><span style="width:32px; height:32px; border-radius:99px; background:${tk.grad_mid};"></span></div>`,
        `<svg width="100%" height="86" viewBox="0 0 360 110" style="margin-top:12px;"><circle cx="140" cy="55" r="34" fill="${hexToRgba(tk.grad_start, 0.18)}" stroke="${tk.grad_start}" stroke-width="5"/><circle cx="220" cy="55" r="34" fill="${hexToRgba(tk.grad_end, 0.18)}" stroke="${tk.grad_end}" stroke-width="5"/></svg>`,
        `<svg width="100%" height="86" viewBox="0 0 360 110" style="margin-top:12px;"><line x1="40" y1="55" x2="320" y2="55" stroke="rgba(128,128,128,0.4)" stroke-width="6" stroke-linecap="round"/><circle cx="70" cy="55" r="12" fill="${cardTxt}"/><circle cx="180" cy="55" r="12" fill="${tk.grad_mid}"/><circle cx="290" cy="55" r="14" fill="${tk.accent}"/></svg>`,
        `<svg width="100%" height="90" viewBox="0 0 360 110" style="margin-top:12px;"><path id="s4-wave" d="M 16 92 L 82 58 L 145 74 L 215 32 L 275 48 L 342 16" fill="none" stroke="${tk.grad_start}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="480" stroke-dashoffset="480"/><circle cx="342" cy="16" r="9" fill="${tk.accent}"/></svg>`,
      ];
      const spans = ["span 4", "span 2", "span 3", "span 3", "span 3", "span 3"];
      for (let i = 0; i < 6; i++) {
        const el = document.createElement("div");
        el.style.cssText = `grid-column:${spans[i]}; border-radius:${isSwiss ? "4px" : isJitter ? "24px" : "30px"}; background:${cardBg}; border:${cardBorder}; padding:26px 30px; color:${cardTxt}; opacity:0; overflow:hidden; box-shadow:${isJitter ? "8px 8px 0 #09090b" : "none"};`;
        el.innerHTML = `<div style="font-size:32px; font-weight:900;">${items[i] || `模块 ${i + 1}`}</div>${visList[i]}`;
        bentoEl.appendChild(el);
        s4Cards.push({ el, idx: i });
      }
      const exitEl = document.createElement("div");
      exitEl.style.cssText = `grid-column:span 6; border-radius:${isSwiss ? "4px" : isJitter ? "24px" : "30px"}; background:${isSwiss ? "#e63926" : isJitter ? "#facc15" : tk.bg_dark}; padding:28px 36px; color:${isJitter ? "#09090b" : "#ffffff"}; opacity:0; overflow:hidden; border:${isJitter ? "4px solid #09090b" : "1px solid rgba(255,255,255,0.16)"}; box-shadow:${isJitter ? "8px 8px 0 #09090b" : "none"};`;
      exitEl.innerHTML = `<div style="font-size:36px; font-weight:900;">${d.exit_text || "直通专业交付 →"}</div>`;
      bentoEl.appendChild(exitEl);
      s4Cards.push({ el: exitEl, idx: 6 });
      return;
    }

    if (type === "card_fusion") {
      const s5Wrap = document.getElementById("s5-cards-wrap");
      s5Wrap.innerHTML = "";
      s5CardEls = [];
      const fCards = d.fusion_cards || ["方案一", "方案二", "方案三"];
      const fCols = [tk.grad_start, tk.grad_end, tk.grad_mid];
      const fX = [16, 332, 648];
      for (let i = 0; i < 3; i++) {
        const card = document.createElement("div");
        const badgeTxtCol = isJitter && i === 0 ? "#09090b" : "#ffffff";
        card.style.cssText = `position:absolute; left:${fX[i]}px; top:40px; width:288px; height:380px; border-radius:${isSwiss ? "4px" : isJitter ? "28px" : "34px"}; background:rgba(255,255,255,0.08); border:${isJitter ? "4px solid #09090b" : "1.5px solid rgba(255,255,255,0.22)"}; box-shadow:${isJitter ? "10px 10px 0 #09090b" : "none"}; padding:32px; display:flex; flex-direction:column; justify-content:space-between;`;
        card.innerHTML = `<span style="align-self:flex-start; padding:8px 18px; border-radius:999px; background:${fCols[i]}; font-size:21px; font-weight:800; color:${badgeTxtCol};">方案 ${String.fromCharCode(65 + i)}</span><div style="font-size:44px; font-weight:900; color:#fff; line-height:1.15;">${fCards[i] || `方案 ${i + 1}`}</div><div class="s5-pick-badge" style="font-size:22px; font-weight:800; color:#86efac; opacity:0;">✓ 已选中</div>`;
        s5Wrap.appendChild(card);
        s5CardEls.push({ el: card, pick: card.querySelector(".s5-pick-badge"), baseX: fX[i] });
      }
      document.getElementById("s5-fused-badge").style.background = tk.accent;
      document.getElementById("s5-fused-badge").style.color = isJitter ? "#09090b" : "#ffffff";
      document.getElementById("s5-fused-title").textContent = d.fusion_result || "爆款仿写正文";
      return;
    }

    if (type === "feature_montage") {
      document.getElementById("s6-ai-text").textContent = d.ai_line || "台词张力，瞬间拉满";
      document.getElementById("s6-room-pill").textContent = `● ${d.room_pill || "实时协作 · 全团队同步"}`;
      document.getElementById("s6-start-img").src = getAssetUrl(d.asset_start || "ui_start");
      document.getElementById("s6-sat-l-img").src = getAssetUrl("ui_welcome");
      document.getElementById("s6-sat-r-img").src = getAssetUrl("ui_docs");
      document.getElementById("s6-room-img").src = getAssetUrl(d.asset_room || "ui_room");
      document.getElementById("s6-room-sat-l-img").src = getAssetUrl("ui_start");
      document.getElementById("s6-room-sat-r-img").src = getAssetUrl("ui_breakdown");
      return;
    }

    if (type === "brand_finale") {
      document.getElementById("s7-brand").textContent = d.brand_name || sb.brand_name || "有剧";
      document.getElementById("s7-sub").textContent = d.brand_subtitle || sb.brand_subtitle || "AI 短剧创作台";
      document.getElementById("s7-tag").textContent = d.tagline || sb.tagline || "好剧本，更进一步。";
      const ctaPill = document.getElementById("s7-cta-pill");
      const ctaTxt = (d.cta_text || sb.brand_kit?.cta_text || "").trim();
      if (ctaPill) {
        if (ctaTxt) {
          ctaPill.style.display = "inline-flex";
          ctaPill.style.background = `linear-gradient(100deg, ${tk.accent}, ${tk.grad_mid})`;
          document.getElementById("s7-cta-text").textContent = ctaTxt;
          const targetHref = d.website_url || sb.brand_kit?.url || (sb.website_domain ? `https://${sb.website_domain}` : "#");
          ctaPill.href = targetHref;
        } else {
          ctaPill.style.display = "none";
        }
      }
      return;
    }

    if (type === "spatial_showcase") {
      const badge = document.getElementById("s8-badge");
      badge.textContent = d.badge || "STUDIO 60FPS";
      badge.style.background = isJitter ? "#facc15" : isSwiss ? "#e63926" : hexToRgba(tk.grad_start, 0.16);
      badge.style.color = isJitter ? "#09090b" : isSwiss ? "#f4f1ea" : sceneIsDark ? "#ffffff" : tk.text_light;
      badge.style.border = isJitter ? "3px solid #09090b" : `1px solid ${hexToRgba(tk.grad_start, 0.42)}`;
      document.getElementById("s8-title").textContent = d.title || "所见即所得";
      document.getElementById("s8-sub").textContent = d.subtitle || "零学习门槛 · 打开即投入创作";
      document.getElementById("s8-tag").textContent = d.window_tag || "SPATIAL // SHOWCASE";
      document.getElementById("s8-img").src = getAssetUrl(d.asset_key || "ui_welcome");
      document.getElementById("s8-sat-l-img").src = getAssetUrl(d.sat_left_key || "ui_docs");
      document.getElementById("s8-sat-r-img").src = getAssetUrl(d.sat_right_key || "ui_breakdown");
      return;
    }

    if (type === "before_after_split") {
      document.getElementById("s9-title").textContent = d.title || "告别低效内耗";
      document.getElementById("s9-sub").textContent = d.subtitle || "工作流前后对比";
      const bCard = document.getElementById("s9-before-card");
      const aCard = document.getElementById("s9-after-card");
      const vsPill = document.getElementById("s9-vs-pill");
      document.getElementById("s9-b-lbl").textContent = d.before_label || "BEFORE";
      document.getElementById("s9-b-title").textContent = d.before_title || "传统手工流程";
      document.getElementById("s9-a-lbl").textContent = d.after_label || "AFTER";
      document.getElementById("s9-a-title").textContent = d.after_title || "智能高效成稿";
      const bPts = Array.isArray(d.before_points) ? d.before_points : [];
      const aPts = Array.isArray(d.after_points) ? d.after_points : [];
      const cleanPt = (s) => String(s || "").replace(/^[✓✕\s]+|[✓✕\s]+$/g, "");
      document.getElementById("s9-b-pts").innerHTML = bPts.map((x) => `<div>✕ ${cleanPt(x)}</div>`).join("");
      document.getElementById("s9-a-pts").innerHTML = aPts.map((x) => `<div>✓ ${cleanPt(x)}</div>`).join("");

      bCard.style.borderRadius = isSwiss ? "4px" : "28px";
      aCard.style.borderRadius = isSwiss ? "4px" : "28px";
      bCard.style.background = sceneIsDark ? "rgba(255,255,255,0.05)" : isSwiss ? "#ebe6dc" : "#f1f5f9";
      bCard.style.color = sceneIsDark ? "#94a3b8" : "#475569";
      bCard.style.border = isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : "1.5px solid rgba(148,163,184,0.28)";
      aCard.style.background = isSwiss ? "#0c0c0c" : isJitter ? "#facc15" : `linear-gradient(135deg, ${hexToRgba(tk.grad_start, 0.34)}, ${hexToRgba(tk.grad_mid, 0.28)})`;
      aCard.style.color = isJitter ? "#09090b" : "#ffffff";
      aCard.style.border = isSwiss ? "3px solid #e63926" : isJitter ? "4px solid #09090b" : `2px solid ${hexToRgba(tk.grad_start, 0.72)}`;
      aCard.style.boxShadow = isSwiss ? "12px 12px 0 #e63926" : isJitter ? "12px 12px 0 #09090b" : "0 28px 80px rgba(0,0,0,0.34)";
      document.getElementById("s9-a-lbl").style.color = isJitter ? "#1d4ed8" : tk.accent;
      vsPill.style.background = isJitter ? "#f43f5e" : tk.accent;
      vsPill.style.color = "#ffffff";
      vsPill.style.border = isJitter ? "3px solid #09090b" : "0";
      return;
    }

    if (type === "quote_manifesto") {
      document.getElementById("s10-quote-glyph").style.color = tk.accent;
      document.getElementById("s10-eyebrow").style.color = tk.accent;
      document.getElementById("s10-eyebrow").textContent = d.eyebrow || "MANIFESTO";
      document.getElementById("s10-rule").style.background = `linear-gradient(90deg, transparent, ${tk.accent}, transparent)`;
      document.getElementById("s10-attr").textContent = d.attribution || "";
      const lines = Array.isArray(d.lines) ? d.lines : ["好故事", "值得更锋利的表达"];
      const hl = (d.highlight_line || "").trim();
      const box = document.getElementById("s10-lines");
      box.innerHTML = "";
      s10LineEls = [];
      const fs = CFG.aspect === "16:9" ? "64px" : CFG.aspect === "1:1" ? "58px" : "68px";
      lines.forEach((ln) => {
        const wrap = document.createElement("div");
        wrap.className = "matte-clip";
        const sp = document.createElement("span");
        sp.style.cssText = `font-size:${fs}; font-weight:900; line-height:1.22; letter-spacing:0.02em;`;
        if (hl && ln.includes(hl)) {
          const i = ln.indexOf(hl);
          sp.innerHTML = `${ln.slice(0, i)}<span class="grad-text">${hl}</span>${ln.slice(i + hl.length)}`;
        } else {
          sp.textContent = ln;
        }
        wrap.appendChild(sp);
        box.appendChild(wrap);
        s10LineEls.push(sp);
      });
      return;
    }

    if (type === "metric_trio") {
      document.getElementById("s11-title").textContent = d.title || "核心指标";
      document.getElementById("s11-sub").textContent = d.subtitle || "实测数据";
      const box = document.getElementById("s11-cards");
      box.innerHTML = "";
      s11MetricEls = [];
      const metrics = Array.isArray(d.metrics) && d.metrics.length ? d.metrics : [{ value: "12×", label: "效率提升", pct: 90 }, { value: "98%", label: "准确率", pct: 98 }, { value: "3s", label: "极速交付", pct: 86 }];
      const isLandOrSq = CFG.aspect === "16:9" || CFG.aspect === "1:1";
      const cBg = isJitter ? "#fffdf7" : sceneIsDark ? "rgba(255,255,255,0.065)" : isSwiss ? "#ebe6dc" : "#ffffff";
      const cTxt = isJitter || !sceneIsDark ? "#09090b" : "#ffffff";
      const cBorder = isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : `1.5px solid ${hexToRgba(tk.grad_start, 0.32)}`;
      metrics.slice(0, 3).forEach((m, idx) => {
        const raw = String(m.value || "0");
        const numMatch = raw.match(/\d+/);
        const targetNum = numMatch ? parseInt(numMatch[0], 10) : 0;
        const card = document.createElement("div");
        card.style.cssText = `border-radius:${isSwiss ? "4px" : isJitter ? "26px" : "28px"}; background:${cBg}; border:${cBorder}; box-shadow:${isJitter ? "10px 10px 0 #09090b" : "0 20px 50px rgba(0,0,0,0.22)"}; padding:${isLandOrSq ? "36px 24px" : "28px 34px"}; display:flex; flex-direction:${isLandOrSq ? "column" : "row"}; align-items:center; justify-content:${isLandOrSq ? "center" : "space-between"}; gap:20px; text-align:${isLandOrSq ? "center" : "left"}; color:${cTxt}; opacity:0;`;
        const circ = 239;
        const valStyle = isJitter ? `color:${idx === 0 ? "#1d4ed8" : idx === 1 ? "#f43f5e" : "#09090b"};` : "";
        const valCls = isJitter ? "s11-val" : "s11-val grad-text";
        const trackCol = isJitter || !sceneIsDark ? "rgba(15,23,42,0.12)" : "rgba(255,255,255,0.14)";
        card.innerHTML = `
          <div>
            <div class="${valCls}" style="font-size:${isLandOrSq ? "74px" : "82px"}; font-weight:900; line-height:1.05; ${valStyle}">${raw}</div>
            <div style="margin-top:8px; font-size:${isLandOrSq ? "24px" : "28px"}; font-weight:800; opacity:0.88;">${m.label || ""}</div>
          </div>
          <svg width="104" height="104" viewBox="0 0 100 100" style="flex-shrink:0; transform:rotate(-90deg);">
            <circle cx="50" cy="50" r="38" fill="none" stroke="${trackCol}" stroke-width="10"/>
            <circle class="s11-ring" cx="50" cy="50" r="38" fill="none" stroke="${isJitter ? (idx === 0 ? "#1d4ed8" : idx === 1 ? "#f43f5e" : "#eab308") : (idx === 0 ? tk.grad_start : idx === 1 ? tk.accent : tk.grad_end)}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${circ}"/>
          </svg>`;
        box.appendChild(card);
        s11MetricEls.push({
          el: card,
          valEl: card.querySelector(".s11-val"),
          ringEl: card.querySelector(".s11-ring"),
          raw,
          targetNum,
          prefix: numMatch ? raw.slice(0, numMatch.index) : "",
          suffix: numMatch ? raw.slice((numMatch.index || 0) + numMatch[0].length) : "",
          pct: clamp(Number(m.pct ?? 88) / 100, 0.1, 1),
          circ,
        });
      });
      return;
    }

    if (type === "gallery_carousel") {
      document.getElementById("s12-title").textContent = d.title || "核心场景全景预览";
      document.getElementById("s12-sub").textContent = d.subtitle || "每一屏皆为旗舰设计细节";
      const track = document.getElementById("s12-track");
      track.innerHTML = "";
      s12SlideEls = [];
      const slides = Array.isArray(d.slides) && d.slides.length ? d.slides : [
        { asset_key: "ui_welcome", caption: "AI 导演协同首页" },
        { asset_key: "ui_breakdown", caption: "结构化拆解视图" },
        { asset_key: "ui_docs", caption: "高精度分场编辑器" },
      ];
      const sw = CFG.aspect === "16:9" ? 820 : CFG.aspect === "1:1" ? 640 : 840;
      const sh = Math.round((sw * 2) / 3);
      slides.forEach((sl) => {
        const el = document.createElement("div");
        el.style.cssText = `position:absolute; width:${sw}px; height:${sh}px; border-radius:${isSwiss ? "4px" : isJitter ? "26px" : "24px"}; overflow:hidden; border:${isSwiss ? "4px solid #0c0c0c" : isJitter ? "5px solid #09090b" : "2px solid rgba(255,255,255,0.24)"}; box-shadow:${isSwiss ? "14px 14px 0 #0c0c0c" : isJitter ? "14px 14px 0 #09090b" : "0 36px 90px rgba(0,0,0,0.55)"}; background:#0b111d;`;
        el.appendChild(createMediaEl(sl.asset_key || "ui_welcome", "", "width:100%; height:100%; object-fit:cover; display:block;"));
        track.appendChild(el);
        s12SlideEls.push({ el, caption: sl.caption || "" });
      });
      const ctr = document.getElementById("s12-counter");
      ctr.style.background = tk.accent;
      ctr.style.color = isJitter ? "#09090b" : "#ffffff";
      return;
    }

    if (type === "timeline_steps") {
      document.getElementById("s13-title").textContent = d.title || "三步极速交付";
      document.getElementById("s13-sub").textContent = d.subtitle || "从灵感到成片的标准化动线";
      const rail = document.getElementById("s13-rail");
      rail.style.background = `linear-gradient(180deg, ${tk.grad_start}, ${tk.grad_mid}, ${tk.grad_end})`;
      const box = document.getElementById("s13-steps");
      box.innerHTML = "";
      s13StepEls = [];
      const steps = Array.isArray(d.steps) && d.steps.length ? d.steps : [
        { num: "01", title: "导入素材", desc: "极速解析文档与视频结构", duration: "1s" },
        { num: "02", title: "风格重组", desc: "自动匹配专属动画与分镜", duration: "2s" },
        { num: "03", title: "云端交付", desc: "60FPS 高清成片直接下载", duration: "8s" },
      ];
      const isKawaii = chrome === "kawaii-pillow";
      const isCyber = chrome === "cyber-hud";
      const isLandOrSq = CFG.aspect === "16:9" || CFG.aspect === "1:1";
      const cBg = isJitter ? "#fffdf7" : isKawaii ? "rgba(255,255,255,0.9)" : sceneIsDark ? "rgba(255,255,255,0.075)" : isSwiss ? "#ebe6dc" : "#ffffff";
      const cTxt = isJitter || isKawaii || !sceneIsDark ? "#09090b" : "#ffffff";
      const cBorder = isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : isKawaii ? "3px solid rgba(244,114,182,0.48)" : isCyber ? "1.5px solid rgba(34,211,238,0.45)" : `1.5px solid ${hexToRgba(tk.grad_start, 0.34)}`;
      steps.slice(0, 4).forEach((st, idx) => {
        const el = document.createElement("div");
        el.style.cssText = `flex:1; border-radius:${isSwiss ? "4px" : isCyber ? "14px" : isKawaii ? "34px" : "28px"}; background:${cBg}; border:${cBorder}; box-shadow:${isJitter ? "10px 10px 0 #09090b" : isKawaii ? "0 18px 44px rgba(244,114,182,0.18)" : "0 18px 48px rgba(0,0,0,0.22)"}; padding:${isLandOrSq ? "28px 24px" : "26px 32px"}; display:flex; flex-direction:${isLandOrSq ? "column" : "row"}; align-items:${isLandOrSq ? "flex-start" : "center"}; justify-content:space-between; gap:22px; color:${cTxt}; opacity:0; position:relative;`;
        const stepBadgeCol = idx === 0 ? tk.grad_start : idx === 1 ? tk.grad_mid : tk.grad_end;
        el.innerHTML = `
          <div style="display:flex; align-items:center; gap:22px; flex:1; flex-direction:${isLandOrSq ? "column" : "row"}; align-items:${isLandOrSq ? "flex-start" : "center"};">
            <div class="mono" style="width:74px; height:74px; border-radius:${isSwiss ? "4px" : isCyber ? "12px" : "999px"}; background:${stepBadgeCol}; color:${isJitter ? "#09090b" : "#fff"}; display:flex; align-items:center; justify-content:center; font-size:24px; font-weight:900; flex-shrink:0;">${String(st.num || st.tag || `0${idx + 1}`).replace(/[^\w\d]/g, "").slice(-2) || `0${idx + 1}`}</div>
            <div>
              <div style="font-size:${isLandOrSq ? "32px" : "36px"}; font-weight:900; line-height:1.15;">${st.title || ""}</div>
              <div style="margin-top:8px; font-size:${isLandOrSq ? "22px" : "24px"}; opacity:0.78; line-height:1.35;">${st.desc || ""}</div>
            </div>
          </div>
          <span class="mono" style="padding:8px 18px; border-radius:999px; background:${hexToRgba(tk.accent, 0.16)}; border:1px solid ${hexToRgba(tk.accent, 0.45)}; color:${tk.accent}; font-size:20px; font-weight:800; flex-shrink:0;">${st.duration || st.tag || "READY"}</span>`;
        box.appendChild(el);
        s13StepEls.push(el);
      });
      return;
    }

    if (type === "testimonial_wall") {
      document.getElementById("s14-title").textContent = d.title || "创作者真实口碑";
      document.getElementById("s14-sub").textContent = d.subtitle || "来自一线团队与独立开发者的推荐";
      const box = document.getElementById("s14-cards");
      box.innerHTML = "";
      s14CardEls = [];
      const rawQuotes = Array.isArray(d.quotes) && d.quotes.length ? d.quotes : (Array.isArray(d.cards) && d.cards.length ? d.cards : null);
      const quotes = rawQuotes || [
        { author: "林导", role: "制片总监", quote: "从前两天剪一条宣传片，现在十分钟直出 60FPS 成片。" },
        { author: "陈总", role: "增长负责人", quote: "多种动效主题切换太顺滑，获客转化肉眼可见提升。" },
        { author: "周工", role: "独立开发者", quote: "产品上线当天用它做了竖屏发布视频，质感媲美大厂发布会。" },
      ];
      const isKawaii = chrome === "kawaii-pillow";
      const isCyber = chrome === "cyber-hud";
      const isLand = CFG.aspect === "16:9";
      const cBg = isJitter ? "#fffdf7" : isKawaii ? "rgba(255,255,255,0.92)" : sceneIsDark ? "rgba(255,255,255,0.075)" : isSwiss ? "#ebe6dc" : "#ffffff";
      const cTxt = isJitter || isKawaii || !sceneIsDark ? "#09090b" : "#ffffff";
      const cBorder = isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : isKawaii ? "3px solid rgba(244,114,182,0.48)" : isCyber ? "1.5px solid rgba(34,211,238,0.45)" : `1.5px solid ${hexToRgba(tk.grad_start, 0.32)}`;
      quotes.slice(0, 3).forEach((q, idx) => {
        const el = document.createElement("div");
        el.style.cssText = `flex:1; border-radius:${isSwiss ? "4px" : isCyber ? "14px" : isKawaii ? "34px" : "28px"}; background:${cBg}; border:${cBorder}; box-shadow:${isJitter ? "10px 10px 0 #09090b" : isKawaii ? "0 18px 44px rgba(244,114,182,0.18)" : "0 20px 52px rgba(0,0,0,0.22)"}; padding:${isLand ? "32px 26px" : "28px 34px"}; display:flex; flex-direction:column; justify-content:space-between; gap:18px; color:${cTxt}; opacity:0;`;
        const avCol = idx === 0 ? tk.grad_start : idx === 1 ? tk.grad_mid : tk.grad_end;
        const avChar = String(q.author || "友").slice(0, 1);
        el.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="color:${tk.accent}; font-size:24px; letter-spacing:4px;">★★★★★</span>
            <span class="mono" style="font-size:18px; opacity:0.62;">VERIFIED</span>
          </div>
          <div style="font-size:${isLand ? "26px" : "30px"}; font-weight:700; line-height:1.42;">“${q.quote || ""}”</div>
          <div style="display:flex; align-items:center; gap:14px;">
            <div style="width:48px; height:48px; border-radius:999px; background:${avCol}; color:#fff; display:flex; align-items:center; justify-content:center; font-size:22px; font-weight:900;">${avChar}</div>
            <div>
              <div style="font-size:24px; font-weight:900;">${q.author || ""}</div>
              <div style="font-size:19px; opacity:0.7;">${q.role || ""}</div>
            </div>
          </div>`;
        box.appendChild(el);
        s14CardEls.push(el);
      });
      return;
    }

    if (type === "media_spotlight") {
      const ak = d.asset_key || "m_0";
      const frameMode = d.frame_mode || "editorial";
      const bd = document.getElementById("s15-backdrop");
      const card = document.getElementById("s15-card");
      const scrim = document.getElementById("s15-scrim");
      bd.innerHTML = "";
      card.innerHTML = "";
      if (frameMode === "fullbleed") {
        card.style.display = "none";
        s15MediaEl = createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; display:block;");
        bd.appendChild(s15MediaEl);
        scrim.style.background = "linear-gradient(180deg, rgba(0,0,0,0.34) 0%, rgba(0,0,0,0.12) 45%, rgba(0,0,0,0.88) 100%)";
      } else {
        const blurBg = createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; display:block; filter:blur(34px) saturate(1.25) brightness(0.42); transform:scale(1.16);");
        bd.appendChild(blurBg);
        scrim.style.background = sceneIsDark
          ? "linear-gradient(180deg, rgba(5,7,14,0.38) 0%, rgba(5,7,14,0.18) 48%, rgba(5,7,14,0.92) 100%)"
          : "linear-gradient(180deg, rgba(248,250,252,0.5) 0%, rgba(248,250,252,0.22) 48%, rgba(248,250,252,0.92) 100%)";
        card.style.display = "block";
        card.style.borderRadius = isSwiss ? "6px" : isJitter ? "24px" : "28px";
        card.style.border = isSwiss ? "4px solid #0c0c0c" : isJitter ? "4px solid #09090b" : "1.5px solid rgba(255,255,255,0.24)";
        s15MediaEl = createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; display:block;");
        card.appendChild(s15MediaEl);
      }
      const eyebrow = document.getElementById("s15-eyebrow");
      eyebrow.textContent = d.eyebrow || "SPOTLIGHT // FEATURE";
      eyebrow.style.color = tk.accent;
      const titleEl = document.getElementById("s15-title");
      titleEl.textContent = d.title || "质感，一眼可见";
      titleEl.style.color = frameMode === "fullbleed" || sceneIsDark ? "#ffffff" : tk.text_light;
      const subEl = document.getElementById("s15-sub");
      subEl.textContent = d.subtitle || "";
      subEl.style.color = frameMode === "fullbleed" || sceneIsDark ? "#e2e8f0" : tk.text_light;
      const tagsEl = document.getElementById("s15-tags");
      const tags = Array.isArray(d.tags) ? d.tags : [];
      tagsEl.innerHTML = tags.slice(0, 4).map((tg) =>
        `<span class="media-tag-pill" style="background:${hexToRgba(tk.grad_start, 0.2)}; border:1px solid ${hexToRgba(tk.grad_start, 0.45)}; color:${frameMode === "fullbleed" || sceneIsDark ? "#ffffff" : tk.text_light};">${tg}</span>`
      ).join("");
      return;
    }

    if (type === "media_split_story") {
      const ak = d.asset_key || "m_0";
      const meta = getAssetMeta(ak) || {};
      const layout = d.layout === "media-right" ? "media-right" : "media-left";
      let fm = d.frame_mode || "auto";
      if (fm === "auto") fm = meta.orientation === "portrait" ? "phone" : (meta.kind === "video" ? "gallery" : "window");
      const grid = document.getElementById("s16-grid");
      const mCol = document.getElementById("s16-media-col");
      const cCol = document.getElementById("s16-copy-col");
      mCol.style.order = (CFG.aspect === "16:9" || CFG.aspect === "1:1") && layout === "media-right" ? "2" : "1";
      cCol.style.order = (CFG.aspect === "16:9" || CFG.aspect === "1:1") && layout === "media-right" ? "1" : "2";
      grid.style.alignContent = "center";

      mCol.innerHTML = "";
      const isLand = CFG.aspect === "16:9";
      const isSq = CFG.aspect === "1:1";
      const wrap = document.createElement("div");
      if (fm === "phone") {
        wrap.className = "media-phone-frame";
        const phW = isLand ? 380 : isSq ? 350 : 480;
        const phH = Math.round(phW * 1.92);
        wrap.style.cssText = `width:${phW}px; height:${Math.min(phH, isLand ? 830 : isSq ? 780 : 920)}px;`;
        wrap.innerHTML = `<div class="media-phone-notch"></div><div class="media-phone-inner"></div>`;
        wrap.querySelector(".media-phone-inner").appendChild(createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; display:block;"));
      } else if (fm === "window") {
        wrap.className = "media-gallery-frame";
        const wW = isLand ? 820 : isSq ? 460 : 900;
        const wH = Math.round(wW * 0.66);
        wrap.style.cssText = `width:${wW}px; height:${wH}px; background:#0f172a; display:flex; flex-direction:column; border:${isSwiss ? "4px solid #0c0c0c" : "1.5px solid rgba(255,255,255,0.22)"}; border-radius:${isSwiss ? "6px" : "24px"};`;
        wrap.innerHTML = `<div style="height:40px; padding:0 18px; display:flex; align-items:center; gap:9px; border-bottom:1px solid rgba(255,255,255,0.1); background:rgba(255,255,255,0.04); flex-shrink:0;"><span style="width:11px; height:11px; border-radius:99px; background:#ef4444;"></span><span style="width:11px; height:11px; border-radius:99px; background:#f59e0b;"></span><span style="width:11px; height:11px; border-radius:99px; background:#22c55e;"></span><span class="mono" style="margin-left:10px; font-size:14px; color:#94a3b8;">${meta.caption || "PREVIEW"}</span></div><div class="s16-win-body" style="flex:1; min-height:0; overflow:hidden;"></div>`;
        wrap.querySelector(".s16-win-body").appendChild(createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; display:block;"));
      } else {
        wrap.className = "media-gallery-frame";
        const gW = isLand ? 820 : isSq ? 460 : 900;
        const gH = meta.orientation === "square" ? (isLand ? 680 : 460) : Math.round(gW * 0.68);
        wrap.style.cssText = `width:${gW}px; height:${gH}px; border:${isSwiss ? "4px solid #0c0c0c" : isJitter ? "5px solid #09090b" : "1.5px solid rgba(255,255,255,0.22)"}; border-radius:${isSwiss ? "6px" : "28px"};`;
        wrap.appendChild(createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; display:block;"));
      }
      mCol.appendChild(wrap);
      s16MediaWrap = wrap;

      document.getElementById("s16-eyebrow").textContent = d.eyebrow || "STORY // DETAIL";
      document.getElementById("s16-eyebrow").style.color = tk.accent;
      const tEl = document.getElementById("s16-title");
      tEl.textContent = d.title || "细节与格调兼具";
      tEl.style.color = sceneIsDark ? tk.text_dark : tk.text_light;
      document.getElementById("s16-body").textContent = d.body || "";
      const bEl = document.getElementById("s16-bullets");
      bEl.innerHTML = "";
      s16BulletEls = [];
      const bullets = Array.isArray(d.bullets) ? d.bullets : [];
      bullets.slice(0, 4).forEach((b) => {
        const row = document.createElement("div");
        row.style.cssText = `padding:14px 20px; border-radius:${isSwiss ? "4px" : "16px"}; background:${sceneIsDark ? "rgba(255,255,255,0.065)" : "rgba(15,23,42,0.05)"}; border:1px solid ${hexToRgba(tk.grad_start, 0.28)}; font-size:${isLand ? "22px" : "25px"}; font-weight:700; display:flex; align-items:center; gap:12px; opacity:0;`;
        row.innerHTML = `<span style="width:10px; height:10px; border-radius:99px; background:${tk.accent}; flex-shrink:0;"></span><span>${b}</span>`;
        bEl.appendChild(row);
        s16BulletEls.push(row);
      });
      return;
    }

    if (type === "media_collage_grid") {
      document.getElementById("s17-title").textContent = d.title || "多维视角 · 精彩集结";
      document.getElementById("s17-sub").textContent = d.subtitle || "";
      const grid = document.getElementById("s17-grid");
      grid.innerHTML = "";
      s17TileEls = [];
      const items = (Array.isArray(d.items) && d.items.length ? d.items : [{ asset_key: "m_0", caption: "亮点 01" }, { asset_key: "m_1", caption: "亮点 02" }]).slice(0, 4);
      const cnt = items.length;
      const isLand = CFG.aspect === "16:9";
      grid.style.gridTemplateColumns = cnt === 1 ? "1fr" : "1fr 1fr";
      grid.style.gridTemplateRows = cnt <= 2 && isLand ? "1fr" : (cnt <= 2 ? "1fr 1fr" : "1fr 1fr");
      items.forEach((it, idx) => {
        const tile = document.createElement("div");
        tile.className = "media-collage-tile";
        let spanStyle = "";
        if (cnt === 3 && idx === 0 && !isLand) spanStyle = "grid-column:span 2;";
        if (cnt === 3 && idx === 0 && isLand) spanStyle = "grid-row:span 2;";
        tile.style.cssText = `${spanStyle} border-radius:${isSwiss ? "4px" : "24px"}; border:${isSwiss ? "3px solid #0c0c0c" : isJitter ? "4px solid #09090b" : "1.5px solid rgba(255,255,255,0.2)"}; opacity:0;`;
        tile.appendChild(createMediaEl(it.asset_key || `m_${idx}`, "", "width:100%; height:100%; object-fit:cover; display:block;"));
        if (it.caption) {
          const cap = document.createElement("div");
          cap.className = "media-tile-cap";
          cap.textContent = it.caption;
          tile.appendChild(cap);
        }
        grid.appendChild(tile);
        s17TileEls.push(tile);
      });
      return;
    }

    if (type === "media_filmstrip") {
      const stageEl = document.getElementById("s18-stage");
      const dotsEl = document.getElementById("s18-strip-dots");
      stageEl.innerHTML = "";
      dotsEl.innerHTML = "";
      s18FrameEls = [];
      s18DotEls = [];
      const frames = (Array.isArray(d.frames) && d.frames.length ? d.frames : [
        { asset_key: "m_0", headline: "第一拍 · 惊艳开局", tag: "BEAT 01" },
        { asset_key: "m_1", headline: "第二拍 · 核心亮点", tag: "BEAT 02" },
        { asset_key: "m_2", headline: "第三拍 · 即刻拥有", tag: "BEAT 03" },
      ]).slice(0, 6);
      frames.forEach((fr, idx) => {
        const layer = document.createElement("div");
        layer.style.cssText = "position:absolute; inset:0; display:none;";
        const media = createMediaEl(fr.asset_key || `m_${idx}`, "", "width:100%; height:100%; object-fit:cover; display:block;");
        layer.appendChild(media);
        stageEl.appendChild(layer);
        s18FrameEls.push({ layer, media, headline: fr.headline || d.title || "", tag: fr.tag || `BEAT 0${idx + 1}` });

        const dot = document.createElement("div");
        dot.style.cssText = "height:6px; width:46px; border-radius:99px; background:rgba(255,255,255,0.28); transition:none;";
        dotsEl.appendChild(dot);
        s18DotEls.push(dot);
      });
      document.getElementById("s18-tag").style.background = tk.accent;
      return;
    }

    if (type === "browser_url_launch") {
      const domainTxt = d.url_text || sb.brand_kit?.domain || sb.website_domain || "promo.youju.studio";
      document.getElementById("s19-omni-icon").style.background = `linear-gradient(135deg, ${tk.grad_start}, ${tk.accent})`;
      document.getElementById("s19-omni-caret").style.background = tk.accent;
      document.getElementById("s19-bar-url").textContent = domainTxt;
      document.getElementById("s19-title").textContent = d.title || sb.brand_subtitle || "新一代智能网页体验";
      document.getElementById("s19-sub").textContent = d.subtitle || sb.tagline || "打开浏览器 · 零门槛即刻投入创作";
      const box = document.getElementById("s19-media-box");
      box.innerHTML = "";
      s19MediaEl = createMediaEl(d.asset_key || "hero_image", "", "width:100%; height:100%; object-fit:cover; object-position:top center; display:block;");
      box.appendChild(s19MediaEl);
      return;
    }

    if (type === "interactive_focus_zoom") {
      const ak = d.asset_key || "ui_docs";
      const meta = getAssetMeta(ak) || {};
      document.getElementById("s20-eyebrow").textContent = d.eyebrow || "INTERACTIVE // SPOTLIGHT";
      document.getElementById("s20-eyebrow").style.color = tk.accent;
      document.getElementById("s20-title").textContent = d.title || meta.caption || "核心交互 · 一键直达";
      document.getElementById("s20-bar-url").textContent = sb.brand_kit?.domain || meta.caption || "FEATURE // MACRO";
      const box = document.getElementById("s20-media-box");
      box.innerHTML = "";
      s20MediaEl = createMediaEl(ak, "", "width:100%; height:100%; object-fit:cover; object-position:top center; display:block;");
      box.appendChild(s20MediaEl);
      const callout = document.getElementById("s20-callout");
      callout.textContent = d.callout_pill || "✦ 毫秒级响应 · 所见即所得";
      callout.style.background = isJitter ? "#facc15" : `linear-gradient(95deg, ${tk.accent}, ${tk.grad_mid})`;
      callout.style.color = isJitter ? "#09090b" : "#ffffff";
      document.getElementById("s20-focus-ring").style.borderColor = tk.accent;
      document.getElementById("s20-focus-ring").style.boxShadow = `0 0 36px ${hexToRgba(tk.accent, 0.72)}`;
      return;
    }

    if (type === "theme_flip_compare") {
      document.getElementById("s21-title").textContent = d.title || "全天候美学 · 双态丝滑切换";
      document.getElementById("s21-sub").textContent = d.subtitle || "像素级色彩与对比度调校 · 昼夜皆出众";
      document.getElementById("s21-bar-url").textContent = sb.brand_kit?.domain || "THEME // COMPARE";
      document.getElementById("s21-tag-a").textContent = d.label_left || "LIGHT MODE";
      document.getElementById("s21-tag-b").textContent = d.label_right || "DARK MODE";
      const boxA = document.getElementById("s21-box-a");
      const boxB = document.getElementById("s21-box-b");
      boxA.innerHTML = "";
      boxB.innerHTML = "";
      boxA.appendChild(createMediaEl(d.asset_left || "ui_start", "", "width:100%; height:100%; object-fit:cover; object-position:top center; display:block;"));
      boxB.appendChild(createMediaEl(d.asset_right || "ui_welcome", "", "width:100%; height:100%; object-fit:cover; object-position:top center; display:block;"));
      document.getElementById("s21-laser").style.boxShadow = `0 0 30px 8px ${hexToRgba(tk.accent, 0.88)}`;
      return;
    }

    if (type === "webpage_scroll_tour") {
      const ak = d.asset_key || "ui_breakdown";
      document.getElementById("s22-eyebrow").textContent = d.eyebrow || "FULLPAGE // EXPERIENCE";
      document.getElementById("s22-eyebrow").style.color = tk.accent;
      document.getElementById("s22-title").textContent = d.title || "沉浸式长页排版 · 一气呵成";
      document.getElementById("s22-sub").textContent = d.subtitle || "从首屏主张到核心细节，纵享丝滑浏览";
      document.getElementById("s22-bar-url").textContent = d.url_bar || sb.brand_kit?.domain || "product.studio/overview";
      document.getElementById("s22-scroll-thumb").style.background = tk.accent;
      const scBox = document.getElementById("s22-scroll-content");
      scBox.innerHTML = "";
      s22MediaEl = createMediaEl(ak, "", "width:100%; height:auto; min-height:145%; object-fit:cover; object-position:top center; display:block;");
      scBox.appendChild(s22MediaEl);
      const chWrap = document.getElementById("s22-chapters");
      chWrap.innerHTML = "";
      s22ChapterEls = [];
      const chs = Array.isArray(d.chapters) && d.chapters.length ? d.chapters : ["首屏视觉主张", "模块化核心特性", "云端高效交付"];
      chs.slice(0, 4).forEach((ch, ci) => {
        const pill = document.createElement("span");
        pill.className = "media-tag-pill";
        pill.style.cssText = `border:1px solid ${hexToRgba(tk.grad_start, 0.38)}; font-size:21px; font-weight:800;`;
        pill.textContent = `0${ci + 1} · ${ch}`;
        chWrap.appendChild(pill);
        s22ChapterEls.push(pill);
      });
      return;
    }

    if (type === "device_duo_showcase") {
      const badge = document.getElementById("s23-badge");
      badge.textContent = d.badge || "DESKTOP + MOBILE // 60FPS";
      badge.style.background = hexToRgba(tk.grad_start, 0.18);
      badge.style.border = `1px solid ${hexToRgba(tk.grad_start, 0.45)}`;
      badge.style.color = sceneIsDark ? "#ffffff" : tk.text_light;
      document.getElementById("s23-title").textContent = d.title || "桌面与移动 · 全端无缝自适应";
      document.getElementById("s23-sub").textContent = d.subtitle || "无论宽屏工作台还是掌上移动视图，同样丝滑出众";
      document.getElementById("s23-bar-url").textContent = d.url_bar || sb.brand_kit?.domain || "promo.youju.studio";
      const dBox = document.getElementById("s23-desk-box");
      const pBox = document.getElementById("s23-phone-box");
      dBox.innerHTML = "";
      pBox.innerHTML = "";
      s23DeskEl = createMediaEl(d.desktop_key || "ui_welcome", "", "width:100%; height:100%; object-fit:cover; object-position:top center; display:block;");
      s23PhoneEl = createMediaEl(d.mobile_key || d.desktop_key || "ui_start", "", "width:100%; height:100%; object-fit:cover; object-position:top center; display:block;");
      dBox.appendChild(s23DeskEl);
      pBox.appendChild(s23PhoneEl);
    }
  }

  // ---------------- Modular Atmosphere, Particles & Transitions ----------------
  function drawAtmosphere(shaderId, t, isDark, tk, intensity = 1.0) {
    bgCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (intensity <= 0.01) return;
    if (window.PromoShaders && typeof window.PromoShaders.draw === "function") {
      window.PromoShaders.draw(bgCtx, STAGE_W, STAGE_H, shaderId, t, isDark, tk, intensity, CFG.storyboard);
    }
  }

  function drawParticles(particleId, t, isDark, tk, intensity = 1.0) {
    pCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (!particleId || particleId === "none" || intensity <= 0.01) return;
    if (window.PromoParticles && typeof window.PromoParticles.draw === "function") {
      window.PromoParticles.draw(pCtx, STAGE_W, STAGE_H, particleId, t, isDark, tk, intensity);
    }
  }

  function drawTransition(pack, cutIdx, p, tk) {
    fxCanvas.style.display = "block";
    fxCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (window.PromoTransitions && typeof window.PromoTransitions.draw === "function") {
      window.PromoTransitions.draw(fxCtx, STAGE_W, STAGE_H, pack, cutIdx, p, tk);
    }
  }

  // ---------------- Shared Staging & Physics Helpers ----------------
  function positionSatellites(satLId, satRId, enterP, orbitP, chrome) {
    const showSat = CFG.motion_options?.spatial_satellites !== false;
    const sl = document.getElementById(satLId), sr = document.getElementById(satRId);
    if (!sl || !sr) return;
    if (!showSat) { sl.style.display = "none"; sr.style.display = "none"; return; }
    sl.style.display = "block"; sr.style.display = "block";
    const isLand = CFG.aspect === "16:9", isSq = CFG.aspect === "1:1";
    const spreadX = isLand ? 440 : isSq ? 240 : 210;
    const baseY = isLand ? 32 : isSq ? 74 : 96;
    const op = easeOutCubic(enterP) * (chrome === "cinema-scope" ? 0.42 : 0.62);
    const tilt = lerp(18, 12, orbitP);
    sl.style.opacity = String(op);
    sr.style.opacity = String(op);
    sl.style.transform = `translate(${lerp(-spreadX * 0.6, -spreadX, enterP)}px, ${baseY + Math.sin(orbitP * Math.PI) * 14}px) perspective(1400px) rotateY(${tilt}deg) rotateZ(-4deg) scale(${lerp(0.76, 0.92, enterP)})`;
    sr.style.transform = `translate(${lerp(spreadX * 0.6, spreadX, enterP)}px, ${baseY + 28 - Math.sin(orbitP * Math.PI) * 14}px) perspective(1400px) rotateY(${-tilt}deg) rotateZ(4deg) scale(${lerp(0.76, 0.92, enterP)})`;
  }

  function revealMatte(id, p) {
    const el = document.getElementById(id);
    if (!el) return;
    const x = clamp(p);
    const mode = CFG.motion_options?.text_reveal_mode || "auto";
    if (mode === "optical-blur") {
      const e = easeOutCubic(x);
      if (el.parentElement && el.parentElement.classList.contains("matte-clip")) {
        el.parentElement.style.overflow = x < 0.98 ? "visible" : "hidden";
      }
      const bl = lerp(16, 0, e);
      el.style.opacity = String(clamp(e * 1.15));
      el.style.filter = bl > 0.25 ? `blur(${bl.toFixed(1)}px)` : "none";
      el.style.transform = `translateY(${lerp(24, 0, e)}%) scale(${lerp(0.93, 1.0, e)})`;
    } else if (mode === "spring-scale") {
      const s = springOut(x);
      el.style.opacity = String(easeOutCubic(clamp(x * 1.6)));
      el.style.filter = "none";
      el.style.transform = `translateY(${lerp(56, 0, s)}%) scale(${lerp(0.84, 1.0, s)})`;
    } else {
      if (el.parentElement && el.parentElement.classList.contains("matte-clip")) {
        el.parentElement.style.overflow = "hidden";
      }
      el.style.opacity = "1";
      el.style.filter = "none";
      el.style.transform = `translateY(${lerp(114, 0, easeOutCubic(x))}%)`;
    }
  }

  function drawDirector(sharpRatio) {
    const canvas = document.getElementById("s2-director-canvas");
    const size = canvas.width, ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    if (!heroImgObj.complete || heroImgObj.naturalWidth === 0) return;
    const iw = heroImgObj.naturalWidth, ih = heroImgObj.naturalHeight;
    const scale = Math.max(size / iw, size / ih);
    const dw = iw * scale, dh = ih * scale, dx = (size - dw) / 2, dy = (size - dh) / 2;
    const block = Math.max(1, Math.round(lerp(28, 1, easeOutCubic(sharpRatio))));
    const scanY = Math.round(lerp(0, size, easeInOutCubic(sharpRatio)));
    if (block > 1) {
      const sw = Math.max(8, Math.floor(size / block)), sh = Math.max(8, Math.floor(size / block));
      if (tmpCanvas.width !== sw || tmpCanvas.height !== sh) { tmpCanvas.width = sw; tmpCanvas.height = sh; }
      offCtx.clearRect(0, 0, size, size); offCtx.drawImage(heroImgObj, dx, dy, dw, dh);
      tmpCtx.clearRect(0, 0, sw, sh); tmpCtx.drawImage(offCanvas, 0, 0, sw, sh);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(tmpCanvas, 0, 0, size, size); ctx.imageSmoothingEnabled = true;
    }
    if (scanY > 0) {
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, size, scanY); ctx.clip(); ctx.drawImage(heroImgObj, dx, dy, dw, dh); ctx.restore();
    }
    const line = document.getElementById("s2-scanline");
    line.style.top = `${scanY}px`;
    line.style.opacity = sharpRatio > 0.03 && sharpRatio < 0.98 ? "1" : "0";
  }

  const cursorSvg = document.getElementById("cursor-svg");
  const cursorRipple = document.getElementById("cursor-ripple");
  function setCursor(x, y, visible, clickT = -1, accent = "#d94e2a") {
    if (!visible) { cursorSvg.style.opacity = "0"; cursorRipple.style.opacity = "0"; return; }
    const s = clickT >= 0 && clickT < 0.16 ? lerp(1, 0.74, Math.sin((clickT / 0.16) * Math.PI)) : 1;
    cursorSvg.style.opacity = "1";
    cursorSvg.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    cursorRipple.style.borderColor = accent;
    if (clickT >= 0 && clickT < 0.45) {
      const rp = clamp(clickT / 0.45);
      cursorRipple.style.left = `${x + 6}px`; cursorRipple.style.top = `${y + 6}px`;
      cursorRipple.style.opacity = `${(1 - rp) * 0.95}`;
      cursorRipple.style.transform = `scale(${lerp(0.25, 1.75, easeOutCubic(rp))})`;
    } else {
      cursorRipple.style.opacity = "0";
    }
  }

  // ---------------- 14 Archetype Frame Renderers ----------------
  function renderKineticOpener(su, d, tk, t) {
    const mode = tk.opener_mode || "strobe-bloom";
    const words = Array.isArray(d.words) && d.words.length ? d.words : ["快", "准", "稳", "强"];
    const wStrobe = document.getElementById("s1-strobe-wrap"), wCmd = document.getElementById("s1-cmd-wrap"),
      wSwiss = document.getElementById("s1-swiss-wrap"), wPills = document.getElementById("s1-pills-wrap"),
      wCin = document.getElementById("s1-cinema-wrap"), wJit = document.getElementById("s1-jitter-wrap"),
      wKaw = document.getElementById("s1-kawaii-wrap"), wCyb = document.getElementById("s1-cyber-wrap"),
      col = document.getElementById("s1-collapse"), pill = document.getElementById("s1-aura-pill"),
      beam = document.getElementById("s1-beam"), lock = document.getElementById("s1-lockup"), stage = document.getElementById("stage");

    [wStrobe, wCmd, wSwiss, wPills, wCin, wJit, wKaw, wCyb, col, lock].forEach((el) => { if (el) el.style.display = "none"; });
    beam.style.opacity = "0";

    const beat = Math.min(3, Math.floor(su / 0.135));
    const bu = (su - beat * 0.135) / 0.135;

    if (su < 0.54) {
      if (mode === "kawaii-float") {
        const pastelBgs = ["#fff5f9", "#fdf4ff", "#f0f9ff", "#fffbeb"];
        stage.style.background = pastelBgs[beat % pastelBgs.length];
        stage.style.color = "#3b1d36";
        wKaw.style.display = "flex";
        document.getElementById("s1-kaw-word").textContent = words[beat] || "";
        const [sx, sy] = squash(bu);
        const bob = Math.sin(t * 4.2 + beat) * 12;
        const sc = lerp(0.76, 1.0, evalEntranceCurve(invLerp(0, 0.58, bu), "kawaii-bounce"));
        document.getElementById("s1-kaw-card").style.transform = `translateY(${bob}px) rotate(${beat % 2 === 0 ? -2.2 : 2.2}deg) scale(${sc * sx}, ${sc * sy})`;
      } else if (mode === "cyber-boot") {
        stage.style.background = "#030712";
        stage.style.color = "#ecfeff";
        wCyb.style.display = "flex";
        document.getElementById("s1-cyb-seq").textContent = `SEQ_0${beat + 1}`;
        document.getElementById("s1-cyb-word").textContent = words[beat] || "";
        const jit = bu < 0.28 ? Math.sin(bu * 90) * 16 : 0;
        const sc = lerp(0.86, 1.0, evalEntranceCurve(invLerp(0, 0.45, bu), "cyber-glitch"));
        document.getElementById("s1-cyb-hud").style.transform = `translateX(${jit}px) scale(${sc})`;
        document.getElementById("s1-cyb-bar").style.width = `${Math.round(lerp(22, 92, easeOutCubic(bu)))}%`;
      } else if (mode === "command-k") {
        stage.style.background = tk.bg_dark; stage.style.color = tk.text_dark; wCmd.style.display = "flex";
        const qWord = words[beat] || words[0];
        document.getElementById("s1-cmd-query").textContent = qWord.slice(0, Math.max(1, Math.ceil(clamp(bu * 2.2) * qWord.length)));
        document.getElementById("s1-cmd-caret").style.opacity = Math.sin(t * 14) > 0 ? "1" : "0.15";
        s1CmdRows.forEach((row, idx) => {
          const active = idx === beat;
          row.style.background = active ? "rgba(56,189,248,0.14)" : "transparent";
          row.style.borderColor = active ? "rgba(56,189,248,0.48)" : "transparent";
          row.style.opacity = idx <= beat ? "1" : "0.35";
        });
        document.getElementById("s1-cmd-box").style.transform = `scale(${lerp(0.92, 1.0, springOut(invLerp(0, 0.16, su)))})`;
      } else if (mode === "swiss-split") {
        const isDark = beat % 2 === 1;
        stage.style.background = isDark ? tk.bg_dark : tk.bg_light; stage.style.color = isDark ? tk.text_dark : tk.text_light;
        wSwiss.style.display = "block";
        document.getElementById("s1-sw-num").textContent = `0${beat + 1}`;
        document.getElementById("s1-sw-word").textContent = words[beat] || "";
        document.getElementById("s1-sw-word").style.color = isDark ? tk.text_dark : tk.text_light;
        revealMatte("s1-sw-word", invLerp(0, 0.52, bu));
      } else if (mode === "aurora-pill") {
        stage.style.background = tk.bg_dark; stage.style.color = tk.text_dark; wPills.style.display = "flex";
        s1PillsEls.forEach((pl, i) => {
          const p = invLerp(i * 0.10, i * 0.10 + 0.22, su);
          pl.style.opacity = String(easeOutCubic(p));
          pl.style.transform = `translateX(${Math.sin(t * 2.2 + i * 1.4) * 14}px) scale(${lerp(0.65, 1.0, springOut(p))})`;
        });
      } else if (mode === "cinema-letterbox") {
        stage.style.background = tk.bg_dark; stage.style.color = tk.text_dark; wCin.style.display = "flex";
        const firstHalf = su < 0.28;
        const cu = firstHalf ? invLerp(0, 0.28, su) : invLerp(0.28, 0.54, su);
        const line = document.getElementById("s1-cin-line");
        line.textContent = firstHalf ? `${words[0]} · ${words[1]}` : `${words[2]} · ${words[3]}`;
        line.style.letterSpacing = `${lerp(0.06, 0.26, cu)}em`;
        line.style.transform = `scale(${lerp(0.93, 1.05, cu)})`;
        line.style.opacity = String(easeOutCubic(invLerp(0, 0.25, cu)) * (1 - easeInCubic(invLerp(0.84, 1.0, cu))));
      } else if (mode === "jitter-pop") {
        const bgPalette = ["#1d4ed8", "#facc15", "#f43f5e", "#fffdf7"], fgPalette = ["#ffffff", "#09090b", "#ffffff", "#09090b"];
        stage.style.background = bgPalette[(beat + 1) % 4]; stage.style.color = fgPalette[(beat + 1) % 4];
        wJit.style.display = "flex";
        const card = document.getElementById("s1-jit-card");
        card.style.background = bgPalette[beat]; card.style.color = fgPalette[beat];
        document.getElementById("s1-jit-badge").textContent = `STEP 0${beat + 1}`;
        document.getElementById("s1-jit-word").textContent = words[beat] || "";
        const [sx, sy] = squash(bu);
        const sc = lerp(0.72, 1.0, springOut(invLerp(0, 0.55, bu)));
        card.style.transform = `rotate(${beat % 2 === 0 ? -4.5 : 4.5}deg) scale(${sc * sx}, ${sc * sy})`;
      } else {
        const isLight = beat % 2 === 1;
        stage.style.background = isLight ? tk.bg_light : tk.bg_dark; stage.style.color = isLight ? tk.text_light : tk.text_dark;
        wStrobe.style.display = "flex";
        const giant = document.getElementById("s1-giant-word");
        giant.style.color = isLight ? tk.text_light : tk.text_dark;
        giant.textContent = words[beat] || "";
        giant.style.transform = `scale(${lerp(2.15, 1.0, springOut(invLerp(0, 0.62, bu)))})`;
      }
      return;
    }

    if (su < 0.74) {
      stage.style.background = tk.bg_dark; stage.style.color = tk.text_dark; col.style.display = "flex";
      pill.style.transform = `scale(${lerp(0.6, 1.04, springOut(invLerp(0.54, 0.70, su)))})`;
      pill.style.opacity = String(easeOutCubic(invLerp(0.54, 0.60, su)));
      const buBeam = invLerp(0.64, 0.74, su);
      beam.style.opacity = buBeam > 0 && buBeam < 1 ? String(Math.sin(buBeam * Math.PI)) : "0";
      beam.style.transform = `translateX(${lerp(-700, 700, buBeam)}px) scaleY(${lerp(0.6, 2.6, Math.sin(buBeam * Math.PI))})`;
      return;
    }

    stage.style.background = tk.bg_dark; stage.style.color = tk.text_dark; lock.style.display = "flex";
    revealMatte("s1-punch", invLerp(0.74, 0.88, su));
    lock.style.opacity = String(easeOutCubic(invLerp(0.74, 0.82, su)));
    lock.style.transform = `scale(${lerp(0.92, 1.04, easeOutCubic(invLerp(0.74, 1.0, su)))})`;
  }

  function renderArchetype(seg, su, t, sceneIsDark) {
    const tk = resolveActiveTokens();
    const chrome = tk.chrome || "apple-glass";
    const fxMode = resolveEntranceFx();
    const d = seg.scene.data || {};
    const type = seg.scene.type;

    if (type === "kinetic_opener") {
      renderKineticOpener(su, d, tk, t);
      return;
    }

    if (type === "hero_reveal") {
      const dirStage = document.getElementById("s2-director-stage");
      const realStage = document.getElementById("s2-real-stage");
      const morph = easeInOutCubic(invLerp(0.38, 0.52, su));
      dirStage.style.opacity = String(easeOutCubic(invLerp(0, 0.12, su)) * (1 - morph));
      dirStage.style.transform = `scale(${lerp(0.92, 1.12, su) * lerp(1.0, 1.32, morph)})`;
      drawDirector(invLerp(0.04, 0.42, su));
      revealMatte("s2-hero-title", invLerp(0.06, 0.24, su));
      const txt = document.getElementById("s2-text");
      const tt = easeOutCubic(invLerp(0.08, 0.25, su));
      txt.style.opacity = String(tt);
      txt.style.transform = `translateY(${lerp(30, 0, tt)}px)`;
      realStage.style.opacity = String(morph);
      revealMatte("s2-rw-title", invLerp(0.42, 0.62, su));
      const orbit = invLerp(0.42, 0.96, su);
      const winScale = lerp(0.88, 1.0, springOut(invLerp(0.42, 0.66, su)));
      document.getElementById("s2-win").style.transform = `perspective(1600px) rotateX(${lerp(13, 2, easeOutCubic(orbit))}deg) rotateY(${lerp(-11, 3, easeInOutCubic(orbit))}deg) scale(${winScale})`;
      document.getElementById("s2-img").style.transform = `scale(${lerp(1.0, 1.08, easeInOutCubic(orbit))})`;
      document.getElementById("s2-sheen").style.transform = `translateX(${lerp(0, 1600, invLerp(0.46, 0.84, su))}px) rotate(24deg)`;
      positionSatellites("s2-sat-l", "s2-sat-r", invLerp(0.45, 0.68, su), orbit, chrome);
      return;
    }

    if (type === "spatial_showcase") {
      const enterP = invLerp(0.04, 0.34, su);
      const orbitP = invLerp(0.10, 0.96, su);
      const badge = document.getElementById("s8-badge");
      badge.style.opacity = String(easeOutCubic(invLerp(0.0, 0.16, su)));
      badge.style.transform = `scale(${lerp(0.8, 1.0, springOut(invLerp(0, 0.24, su)))})`;
      revealMatte("s8-title", invLerp(0.04, 0.22, su));
      document.getElementById("s8-sub").style.opacity = String(easeOutCubic(invLerp(0.10, 0.26, su)));
      const winScale = lerp(0.84, 1.02, springOut(enterP));
      document.getElementById("s8-win").style.transform = `perspective(1600px) rotateX(${lerp(12, 2, easeOutCubic(orbitP))}deg) rotateY(${lerp(-10, 5, easeInOutCubic(orbitP))}deg) scale(${winScale})`;
      document.getElementById("s8-img").style.transform = `scale(${lerp(1.0, 1.09, easeInOutCubic(orbitP))})`;
      document.getElementById("s8-sheen").style.transform = `translateX(${lerp(0, 1650, invLerp(0.24, 0.72, su))}px) rotate(24deg)`;
      positionSatellites("s8-sat-l", "s8-sat-r", invLerp(0.12, 0.42, su), orbitP, chrome);
      return;
    }

    if (type === "macro_spotlight") {
      const cam = document.getElementById("s3-camera");
      const hero = document.getElementById("s3-hero");
      const barsEl = document.getElementById("s3-bars");
      const winWrap = document.getElementById("s3-win-wrap");
      const win = document.getElementById("s3-win");
      const img = document.getElementById("s3-img");
      const pill = document.getElementById("s3-deliver-pill");
      cam.style.transform = "none";
      const glide = easeInOutCubic(invLerp(0.28, 0.45, su));
      hero.style.top = CFG.aspect === "16:9" ? `${lerp(30, 8, glide)}%` : `${lerp(34, 10, glide)}%`;
      hero.style.transform = `scale(${lerp(springOut(invLerp(0, 0.14, su)) * 0.25 + 0.75, 0.54, glide)})`;
      const barEnter = easeOutCubic(invLerp(0.30, 0.40, su)), barExit = easeInCubic(invLerp(0.48, 0.56, su));
      barsEl.style.opacity = String(barEnter * (1 - barExit));
      barsEl.style.transform = `translateY(${lerp(32, 0, barEnter) - barExit * 30}px)`;
      s3BarFills.forEach((f, idx) => {
        const start = 0.32 + (idx % 4) * 0.018 + Math.floor(idx / 4) * 0.018;
        f.style.width = `${easeOutCubic(invLerp(start, start + 0.10, su)) * 100}%`;
      });
      const wt = springOut(invLerp(0.50, 0.66, su));
      winWrap.style.opacity = String(easeOutCubic(invLerp(0.50, 0.58, su)));
      winWrap.style.transform = `translateY(${lerp(70, 0, wt)}px)`;
      win.style.transform = `perspective(1500px) rotateX(${lerp(8, 0, wt)}deg)`;
      const zoomP = easeInOutCubic(invLerp(0.56, 0.90, su));
      img.style.transform = `scale(${lerp(1.0, 1.66, zoomP)}) translate(${lerp(0, -64, zoomP)}px, ${lerp(0, 20, zoomP)}px)`;
      document.getElementById("s3-sheen").style.transform = `translateX(${lerp(0, 1650, invLerp(0.56, 0.82, su))}px) rotate(24deg)`;
      positionSatellites("s3-sat-l", "s3-sat-r", invLerp(0.50, 0.68, su), zoomP, chrome);
      const pt = springOut(invLerp(0.74, 0.88, su));
      pill.style.transform = `scale(${lerp(0.65, 1.0, pt)})`;
      pill.style.opacity = String(easeOutCubic(invLerp(0.74, 0.82, su)));
      const cm = easeInOutCubic(invLerp(0.57, 0.74, su));
      setCursor(lerp(STAGE_W * 0.25, STAGE_W * 0.72, cm), lerp(STAGE_H * 0.62, STAGE_H * (CFG.aspect === "16:9" ? 0.42 : 0.40), cm), su >= 0.56 && su < 0.92, (su - 0.75) * 4.0, tk.accent);
      return;
    }

    if (type === "bento_matrix") {
      document.getElementById("s4-header").style.opacity = String(easeOutCubic(invLerp(0, 0.14, su)));
      revealMatte("s4-title-text", invLerp(0, 0.18, su));
      const realP = easeInOutCubic(invLerp(0.38, 0.52, su));
      s4Cards.forEach((c) => {
        const p = invLerp(c.idx * 0.045, c.idx * 0.045 + 0.11, su);
        c.el.style.opacity = String(easeOutCubic(p) * (1 - realP));
        c.el.style.transform = `${entranceTransform(p, fxMode, 36, c.idx)} scale(${lerp(0.92, 1.0 - realP * 0.08, evalEntranceCurve(p, fxMode))})`;
      });
      const arc = document.getElementById("s4-arc"); if (arc) arc.setAttribute("stroke-dashoffset", String(lerp(600, 0, easeOutCubic(invLerp(0.05, 0.28, su)))));
      const wave = document.getElementById("s4-wave"); if (wave) wave.setAttribute("stroke-dashoffset", String(lerp(480, 0, easeOutCubic(invLerp(0.22, 0.42, su)))));
      document.getElementById("s4-real-wrap").style.opacity = String(realP);
      const panP = easeInOutCubic(invLerp(0.44, 0.90, su));
      document.getElementById("s4-real-win").style.transform = `perspective(1600px) rotateY(${lerp(9, -4, panP)}deg) rotateX(${lerp(4, 0, panP)}deg) scale(${lerp(0.90, 1.0, springOut(realP))})`;
      document.getElementById("s4-real-img").style.transform = `scale(${lerp(1.06, 1.44, panP)}) translate(${lerp(0, -64, panP)}px, ${lerp(0, -36, panP)}px)`;
      document.getElementById("s4-sheen").style.transform = `translateX(${lerp(0, 1650, invLerp(0.48, 0.80, su))}px) rotate(24deg)`;
      positionSatellites("s4-sat-l", "s4-sat-r", invLerp(0.42, 0.65, su), panP, chrome);
      return;
    }

    if (type === "before_after_split") {
      document.getElementById("s9-header").style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
      revealMatte("s9-title", invLerp(0, 0.18, su));
      const bIn = springOut(invLerp(0.08, 0.30, su));
      const aIn = springOut(invLerp(0.28, 0.56, su));
      const vsIn = springOut(invLerp(0.22, 0.44, su));
      const dimB = invLerp(0.48, 0.72, su);
      const bCard = document.getElementById("s9-before-card");
      const aCard = document.getElementById("s9-after-card");
      const vsPill = document.getElementById("s9-vs-pill");
      bCard.style.opacity = String(easeOutCubic(invLerp(0.08, 0.22, su)) * lerp(1.0, 0.68, dimB));
      bCard.style.transform = `translateY(${lerp(40, 0, bIn)}px) scale(${lerp(0.92, 0.98 - dimB * 0.04, bIn)})`;
      vsPill.style.opacity = String(easeOutCubic(invLerp(0.22, 0.36, su)));
      vsPill.style.transform = `scale(${lerp(0.5, 1.0, vsIn)})`;
      aCard.style.opacity = String(easeOutCubic(invLerp(0.28, 0.44, su)));
      aCard.style.transform = `translateY(${lerp(48, 0, aIn)}px) scale(${lerp(0.88, 1.03, aIn)})`;
      return;
    }

    if (type === "quote_manifesto") {
      const qOp = easeOutCubic(invLerp(0, 0.22, su));
      document.getElementById("s10-quote-glyph").style.opacity = String(0.32 * qOp);
      document.getElementById("s10-eyebrow").style.opacity = String(qOp);
      s10LineEls.forEach((sp, i) => {
        const start = 0.08 + i * 0.14;
        sp.style.transform = `translateY(${lerp(114, 0, easeOutCubic(invLerp(start, start + 0.22, su)))}%)`;
      });
      const rp = easeOutCubic(invLerp(0.42, 0.68, su));
      document.getElementById("s10-rule").style.transform = `scaleX(${rp})`;
      document.getElementById("s10-attr").style.opacity = String(0.82 * easeOutCubic(invLerp(0.52, 0.74, su)));
      return;
    }

    if (type === "metric_trio") {
      document.getElementById("s11-header").style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
      revealMatte("s11-title", invLerp(0, 0.18, su));
      s11MetricEls.forEach((m, i) => {
        const st = 0.10 + i * 0.12;
        const cardP = invLerp(st, st + 0.24, su);
        m.el.style.opacity = String(easeOutCubic(invLerp(st, st + 0.14, su)));
        m.el.style.transform = entranceTransform(cardP, fxMode, 42, i);
        const countP = easeOutCubic(invLerp(st + 0.04, st + 0.44, su));
        if (m.targetNum > 0) {
          const curVal = Math.max(1, Math.round(m.targetNum * countP));
          m.valEl.textContent = `${m.prefix}${countP >= 0.99 ? m.targetNum : curVal}${m.suffix}`;
        }
        m.ringEl.setAttribute("stroke-dashoffset", String(lerp(m.circ, m.circ * (1 - m.pct), countP)));
      });
      return;
    }

    if (type === "timeline_steps") {
      document.getElementById("s13-header").style.opacity = String(easeOutCubic(invLerp(0, 0.15, su)));
      revealMatte("s13-title", invLerp(0, 0.18, su));
      const rail = document.getElementById("s13-rail");
      if (rail) rail.style.transform = `scaleY(${easeOutCubic(invLerp(0.06, 0.52, su))})`;
      s13StepEls.forEach((el, i) => {
        const st = 0.08 + i * 0.14;
        const p = invLerp(st, st + 0.22, su);
        el.style.opacity = String(easeOutCubic(invLerp(st, st + 0.12, su)));
        el.style.transform = entranceTransform(p, fxMode, 40, i);
      });
      return;
    }

    if (type === "testimonial_wall") {
      document.getElementById("s14-header").style.opacity = String(easeOutCubic(invLerp(0, 0.15, su)));
      revealMatte("s14-title", invLerp(0, 0.18, su));
      s14CardEls.forEach((el, i) => {
        const st = 0.08 + i * 0.14;
        const p = invLerp(st, st + 0.24, su);
        el.style.opacity = String(easeOutCubic(invLerp(st, st + 0.12, su)));
        el.style.transform = entranceTransform(p, fxMode, 44, i);
      });
      return;
    }

    if (type === "card_fusion") {
      const title = document.getElementById("s5-title"), sub = document.getElementById("s5-sub"),
        locStage = document.getElementById("s5-loc-stage"), rewStage = document.getElementById("s5-rew-stage");
      if (su < 0.50) {
        title.textContent = d.contrast_title || "本土化重构"; sub.textContent = d.contrast_sub || "地道出海，拒绝机翻";
        revealMatte("s5-title", invLerp(0, 0.14, su));
        locStage.style.opacity = String(1 - easeInCubic(invLerp(0.43, 0.50, su)));
        rewStage.style.opacity = "0";
        const flip = invLerp(0.22, 0.32, su);
        const rotX = flip < 0.5 ? lerp(0, 90, flip * 2) : lerp(-90, 0, (flip - 0.5) * 2);
        const pairs = d.contrast_pairs || [{ from: "豪门退婚", to: "Prenup Fallout" }, { from: "隐姓继承人", to: "Undercover Heir" }];
        const p = flip >= 0.5 ? (pairs[1] || pairs[0]) : pairs[0];
        document.getElementById("s5-cn-text").textContent = p.from;
        document.getElementById("s5-en-text").textContent = p.to;
        const enter = springOut(invLerp(0, 0.18, su));
        document.getElementById("s5-cn-card").style.transform = `perspective(1200px) rotateX(${rotX}deg) scale(${lerp(0.9, 1, enter)})`;
        document.getElementById("s5-en-card").style.transform = `perspective(1200px) rotateX(${rotX}deg) scale(${lerp(0.9, 1, enter)})`;
        document.getElementById("s5-beam-dot").style.top = `${lerp(-48, 96, (su * 3.2) % 1)}px`;
      } else {
        const lu = (su - 0.50) / 0.50;
        title.textContent = d.fusion_title || "三版抽卡 · 合一成稿"; sub.textContent = d.fusion_sub || "锁定精华脉络 · 自动融合出稿";
        revealMatte("s5-title", invLerp(0, 0.14, lu));
        locStage.style.opacity = "0"; rewStage.style.opacity = "1";
        const fan = springOut(invLerp(0, 0.24, lu)), pick = invLerp(0.24, 0.36, lu), collide = easeInCubic(invLerp(0.40, 0.58, lu));
        const fused = document.getElementById("s5-fused-card"), shock = document.getElementById("s5-shockwave");
        if (collide < 1) {
          fused.style.opacity = "0";
          const angles = [-8, 0, 8];
          s5CardEls.forEach((c, idx) => {
            c.el.style.opacity = idx === 2 ? String(1 - pick) : "1";
            const tx = idx < 2 ? lerp(0, 332 - c.baseX, collide) : 0;
            const ty = idx < 2 ? lerp(0, -18 * pick, fan) : lerp(0, 60, pick);
            c.el.style.transform = `translate(${tx}px, ${ty}px) rotate(${lerp(0, angles[idx], fan) * (1 - collide)}deg) scale(${lerp(0.86, 1, fan)})`;
            c.el.style.borderColor = idx < 2 && pick > 0.3 ? tk.accent : "rgba(255,255,255,0.22)";
            c.pick.style.opacity = idx < 2 && pick > 0.3 ? "1" : "0";
          });
        } else {
          s5CardEls.forEach((c) => { c.el.style.opacity = "0"; });
          fused.style.opacity = "1";
          fused.style.transform = `scale(${lerp(0.75, 1.0, springOut(invLerp(0.58, 0.78, lu)))})`;
        }
        const sw = invLerp(0.56, 0.84, lu);
        shock.style.borderColor = tk.accent;
        shock.style.opacity = sw > 0 && sw < 1 ? String((1 - sw) * 0.95) : "0";
        shock.style.transform = `scale(${lerp(0.4, 24, easeOutCubic(sw))})`;
      }
      return;
    }

    if (type === "gallery_carousel") {
      document.getElementById("s12-header").style.opacity = String(easeOutCubic(invLerp(0, 0.14, su)));
      revealMatte("s12-title", invLerp(0, 0.16, su));
      const count = s12SlideEls.length || 1;
      const focusIdxF = easeInOutCubic(clamp(su * 1.05)) * Math.max(0, count - 1);
      const nearest = Math.round(focusIdxF);
      const stepX = CFG.aspect === "16:9" ? 680 : CFG.aspect === "1:1" ? 480 : 620;
      s12SlideEls.forEach((sl, i) => {
        const dist = i - focusIdxF;
        const absD = Math.abs(dist);
        const sc = clamp(1.0 - absD * 0.22, 0.55, 1.0);
        const op = clamp(1.0 - absD * 0.42, 0.0, 1.0);
        const rotY = clamp(-dist * 18, -32, 32);
        sl.el.style.opacity = String(op);
        sl.el.style.zIndex = String(Math.round(50 - absD * 10));
        sl.el.style.transform = `translateX(${dist * stepX}px) rotateY(${rotY}deg) scale(${sc})`;
      });
      document.getElementById("s12-counter").textContent = `0${nearest + 1} / 0${count}`;
      document.getElementById("s12-caption").textContent = s12SlideEls[nearest]?.caption || "";
      return;
    }

    if (type === "feature_montage") {
      const beat = Math.min(2, Math.floor(su * 3)), bu = (su - beat / 3) * 3;
      const beats = d.beats || ["全链路工作台", "AI 润色", "团队共创"];
      const startWrap = document.getElementById("s6-start-wrap"), aiWrap = document.getElementById("s6-ai-wrap"), roomWrap = document.getElementById("s6-room-wrap");
      document.getElementById("s6-stage").style.transform = `scale(${lerp(0.92, 1.0, springOut(invLerp(0, 0.36, bu)))})`;
      document.getElementById("s6-title").textContent = beats[beat] || "";
      revealMatte("s6-title", invLerp(0, 0.24, bu));
      if (beat === 0) {
        startWrap.style.display = "flex"; aiWrap.style.display = "none"; roomWrap.style.display = "none";
        document.getElementById("s6-start-win").style.transform = `perspective(1500px) rotateY(${lerp(-10, 3, easeOutCubic(bu))}deg) rotateX(${lerp(6, 0, easeOutCubic(bu))}deg)`;
        document.getElementById("s6-start-img").style.transform = `scale(${lerp(1.0, 1.22, easeInOutCubic(bu))})`;
        positionSatellites("s6-sat-l", "s6-sat-r", invLerp(0, 0.35, bu), bu, chrome);
      } else if (beat === 1) {
        startWrap.style.display = "none"; aiWrap.style.display = "block"; roomWrap.style.display = "none";
      } else {
        startWrap.style.display = "none"; aiWrap.style.display = "none"; roomWrap.style.display = "flex";
        document.getElementById("s6-room-win").style.transform = `perspective(1500px) rotateY(${lerp(9, -2, easeOutCubic(bu))}deg) rotateX(${lerp(4, 0, easeOutCubic(bu))}deg)`;
        document.getElementById("s6-room-img").style.transform = `scale(${lerp(1.0, 1.12, easeInOutCubic(bu))})`;
        positionSatellites("s6-room-sat-l", "s6-room-sat-r", invLerp(0, 0.35, bu), bu, chrome);
      }
      return;
    }

    if (type === "brand_finale") {
      const logoBox = document.getElementById("s7-logo-box");
      logoBox.style.opacity = String(easeOutCubic(invLerp(0.04, 0.16, su)));
      logoBox.style.transform = `scale(${lerp(0.62, 1.0, springOut(invLerp(0.04, 0.24, su)))})`;
      document.getElementById("s7-sheen").style.transform = `translateX(${lerp(0, 560, invLerp(0.22, 0.46, su))}px) rotate(25deg)`;
      revealMatte("s7-brand", invLerp(0.14, 0.32, su));
      const stOp = easeOutCubic(invLerp(0.24, 0.40, su));
      document.getElementById("s7-sub").style.opacity = String(stOp);
      document.getElementById("s7-sub").style.transform = `translateY(${lerp(24, 0, stOp)}px)`;
      document.getElementById("s7-tag").style.opacity = String(easeOutCubic(invLerp(0.36, 0.54, su)));
      const ctaPill = document.getElementById("s7-cta-pill");
      if (ctaPill && ctaPill.style.display !== "none") {
        const cp = springOut(invLerp(0.42, 0.64, su));
        ctaPill.style.opacity = String(easeOutCubic(invLerp(0.42, 0.54, su)));
        ctaPill.style.transform = `translateY(${lerp(28, 0, cp)}px) scale(${lerp(0.82, 1.0, cp)})`;
      }
      document.getElementById("s7-fadeout").style.opacity = String(easeInOutCubic(invLerp(0.88, 1.0, su)));
      return;
    }

    if (type === "media_spotlight") {
      const kb = d.ken_burns || "zoom-in";
      const kbp = easeInOutCubic(su);
      let s = 1.0, tx = 0, ty = 0;
      if (kb === "zoom-out") {
        s = lerp(1.16, 1.0, kbp);
      } else if (kb === "pan-left") {
        s = 1.12; tx = lerp(32, -32, kbp);
      } else if (kb === "pan-right") {
        s = 1.12; tx = lerp(-32, 32, kbp);
      } else {
        s = lerp(1.0, 1.15, kbp);
      }
      if (s15MediaEl) s15MediaEl.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
      const card = document.getElementById("s15-card");
      if (card && card.style.display !== "none") {
        const ep = evalEntranceCurve(invLerp(0, 0.28, su), fxMode);
        card.style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
        card.style.transform = `perspective(1600px) rotateX(${lerp(6, 0, kbp)}deg) scale(${lerp(0.92, 1.0, ep)})`;
      }
      document.getElementById("s15-eyebrow").style.opacity = String(easeOutCubic(invLerp(0.06, 0.22, su)));
      revealMatte("s15-title", invLerp(0.10, 0.30, su));
      document.getElementById("s15-sub").style.opacity = String(easeOutCubic(invLerp(0.20, 0.38, su)));
      document.getElementById("s15-tags").style.opacity = String(easeOutCubic(invLerp(0.28, 0.46, su)));
      return;
    }

    if (type === "media_split_story") {
      if (s16MediaWrap) {
        const ep = evalEntranceCurve(invLerp(0.02, 0.34, su), fxMode);
        const orbit = invLerp(0.05, 0.96, su);
        s16MediaWrap.style.opacity = String(easeOutCubic(invLerp(0.02, 0.18, su)));
        s16MediaWrap.style.transform = `perspective(1600px) rotateY(${lerp(-10, 3, easeInOutCubic(orbit))}deg) rotateX(${lerp(5, 0, easeOutCubic(orbit))}deg) scale(${lerp(0.88, 1.0, ep)})`;
      }
      document.getElementById("s16-eyebrow").style.opacity = String(easeOutCubic(invLerp(0.08, 0.24, su)));
      revealMatte("s16-title", invLerp(0.12, 0.30, su));
      document.getElementById("s16-body").style.opacity = String(easeOutCubic(invLerp(0.22, 0.40, su)));
      s16BulletEls.forEach((row, i) => {
        const bp = evalEntranceCurve(invLerp(0.28 + i * 0.08, 0.48 + i * 0.08, su), fxMode);
        row.style.opacity = String(easeOutCubic(invLerp(0.28 + i * 0.08, 0.40 + i * 0.08, su)));
        row.style.transform = `translateY(${lerp(24, 0, bp)}px)`;
      });
      return;
    }

    if (type === "media_collage_grid") {
      document.getElementById("s17-header").style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
      revealMatte("s17-title", invLerp(0.02, 0.20, su));
      s17TileEls.forEach((tile, i) => {
        const tp = evalEntranceCurve(invLerp(0.10 + i * 0.08, 0.34 + i * 0.08, su), fxMode);
        tile.style.opacity = String(easeOutCubic(invLerp(0.10 + i * 0.08, 0.24 + i * 0.08, su)));
        tile.style.transform = `translateY(${lerp(36, 0, tp)}px) scale(${lerp(0.9, 1.0, tp)})`;
      });
      return;
    }

    if (type === "media_filmstrip" && s18FrameEls.length) {
      const cnt = s18FrameEls.length;
      const idx = Math.min(cnt - 1, Math.floor(su * cnt));
      const fu = (su * cnt) - idx;
      s18FrameEls.forEach((item, i) => {
        if (i === idx) {
          item.layer.style.display = "block";
          item.media.style.transform = `scale(${lerp(1.12, 1.0, easeOutCubic(fu))})`;
        } else {
          item.layer.style.display = "none";
        }
      });
      s18DotEls.forEach((dot, i) => {
        dot.style.background = i === idx ? tk.accent : i < idx ? "#ffffff" : "rgba(255,255,255,0.28)";
        dot.style.width = i === idx ? "72px" : "42px";
      });
      const cur = s18FrameEls[idx];
      document.getElementById("s18-tag").textContent = cur.tag;
      document.getElementById("s18-progress").textContent = `0${idx + 1} / 0${cnt}`;
      document.getElementById("s18-headline").textContent = cur.headline;
      revealMatte("s18-headline", invLerp(0, 0.26, fu));
      return;
    }

    if (type === "browser_url_launch") {
      const omni = document.getElementById("s19-omnibox");
      const bStage = document.getElementById("s19-browser-stage");
      const urlTxt = String(d.url_text || CFG.storyboard?.brand_kit?.domain || "promo.youju.studio");
      const typeP = invLerp(0.05, 0.36, su);
      const charCnt = Math.max(1, Math.round(typeP * urlTxt.length));
      document.getElementById("s19-omni-text").textContent = urlTxt.slice(0, charCnt);
      document.getElementById("s19-omni-caret").style.opacity = Math.sin(t * 16) > 0 ? "1" : "0.15";

      const morphP = easeInOutCubic(invLerp(0.40, 0.54, su));
      const omniIn = springOut(invLerp(0, 0.16, su));
      const enterBtn = document.getElementById("s19-omni-enter");
      const pressFlash = su >= 0.37 && su <= 0.44;
      enterBtn.style.background = pressFlash ? tk.accent : "rgba(255,255,255,0.12)";
      enterBtn.style.transform = `scale(${pressFlash ? 0.92 : 1.0})`;

      omni.style.opacity = String(clamp(1 - morphP * 1.25));
      omni.style.transform = `translateY(${lerp(0, -140, morphP)}px) scale(${lerp(0.84, 1.0, omniIn) * lerp(1.0, 1.18, morphP)})`;

      bStage.style.opacity = String(morphP);
      revealMatte("s19-title", invLerp(0.44, 0.64, su));
      document.getElementById("s19-sub").style.opacity = String(easeOutCubic(invLerp(0.50, 0.68, su)));
      const orbitP = invLerp(0.42, 0.98, su);
      const [rx, ry] = resolveCameraAngles(d.camera_angle || "auto", orbitP);
      const winSc = lerp(0.82, 1.0, springOut(invLerp(0.42, 0.68, su)));
      document.getElementById("s19-win").style.transform = `perspective(1600px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${winSc})`;
      if (s19MediaEl) s19MediaEl.style.transform = `scale(${lerp(1.08, 1.0, easeOutCubic(orbitP))})`;
      document.getElementById("s19-sheen").style.transform = `translateX(${lerp(0, 1650, invLerp(0.48, 0.86, su))}px) rotate(24deg)`;
      return;
    }

    if (type === "interactive_focus_zoom") {
      const ak = d.asset_key || "ui_docs";
      const meta = getAssetMeta(ak);
      const [fx, fy] = resolveFocusPoint(d, meta);
      const zoomMax = clamp(Number(d.zoom_scale) || 1.85, 1.25, 2.5);

      document.getElementById("s20-eyebrow").style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
      revealMatte("s20-title", invLerp(0.02, 0.22, su));

      const enterP = springOut(invLerp(0, 0.24, su));
      const zoomIn = easeInOutCubic(invLerp(0.20, 0.56, su));
      const zoomOut = easeInOutCubic(invLerp(0.84, 0.98, su));
      const zActive = zoomIn * (1 - zoomOut * 0.58);

      const [baseRx, baseRy] = resolveCameraAngles(d.camera_angle || "auto", invLerp(0, 0.95, su));
      const tiltX = d.camera_angle && d.camera_angle !== "auto" ? baseRx : lerp(10, (fy - 0.5) * 9, zoomIn);
      const tiltY = d.camera_angle && d.camera_angle !== "auto" ? baseRy : lerp(-6, (0.5 - fx) * 15, zActive);
      const win = document.getElementById("s20-win");
      win.style.transform = `perspective(1600px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) scale(${lerp(0.88, 1.02, enterP)})`;

      const mBox = document.getElementById("s20-media-box");
      mBox.style.transformOrigin = `${(fx * 100).toFixed(1)}% ${(fy * 100).toFixed(1)}%`;
      mBox.style.transform = `scale(${lerp(1.0, zoomMax, zActive)})`;

      const dimmer = document.getElementById("s20-dimmer");
      dimmer.style.background = `radial-gradient(circle at ${(fx * 100).toFixed(1)}% ${(fy * 100).toFixed(1)}%, rgba(0,0,0,0) 16%, rgba(4,7,15,${(0.56 * zActive).toFixed(3)}) 72%)`;

      const fRing = document.getElementById("s20-focus-ring");
      fRing.style.left = `${(fx * 100).toFixed(1)}%`;
      fRing.style.top = `${(fy * 100).toFixed(1)}%`;
      const ringPulse = su >= 0.56 && su <= 0.86 ? Math.sin(invLerp(0.56, 0.86, su) * Math.PI) : 0;
      fRing.style.opacity = String(ringPulse * 0.85);
      fRing.style.transform = `scale(${lerp(0.65, 1.35, invLerp(0.56, 0.86, su))})`;

      if (d.show_cursor !== false && su >= 0.18 && su <= 0.90) {
        const winW = parseFloat(win.style.width) || 880;
        const winH = parseFloat(win.style.height) || 580;
        const tx = STAGE_W * 0.5 + (fx - 0.5) * winW * 0.78;
        const ty = STAGE_H * 0.53 + (fy - 0.5) * winH * 0.72;
        const [cx, cy] = bezierCursorPos(STAGE_W * 0.16, STAGE_H * 0.80, tx, ty, invLerp(0.20, 0.55, su));
        setCursor(cx, cy, true, (su - 0.57) * 3.8, tk.accent);
      }

      const callout = document.getElementById("s20-callout");
      const cp = springOut(invLerp(0.59, 0.76, su));
      callout.style.opacity = String(easeOutCubic(invLerp(0.59, 0.68, su)));
      callout.style.transform = `translateY(${lerp(28, 0, cp)}px) scale(${lerp(0.84, 1.0, cp)})`;
      return;
    }

    if (type === "theme_flip_compare") {
      revealMatte("s21-title", invLerp(0, 0.20, su));
      document.getElementById("s21-sub").style.opacity = String(easeOutCubic(invLerp(0.08, 0.26, su)));
      const enterP = springOut(invLerp(0, 0.24, su));
      const orbitP = invLerp(0.06, 0.96, su);
      const [rx, ry] = resolveCameraAngles(d.camera_angle || "auto", orbitP);
      const win = document.getElementById("s21-win");
      win.style.transform = `perspective(1600px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${lerp(0.86, 1.0, enterP)})`;

      const wipeP = su < 0.72
        ? easeInOutCubic(invLerp(0.18, 0.64, su))
        : lerp(1.0, 0.50, easeInOutCubic(invLerp(0.74, 0.94, su)));
      const pct = clamp(wipeP * 100, 4, 96);
      document.getElementById("s21-clip-b").style.clipPath = `inset(0 0 0 ${pct.toFixed(2)}%)`;
      document.getElementById("s21-laser").style.left = `${pct.toFixed(2)}%`;
      document.getElementById("s21-tag-a").style.opacity = String(pct > 18 ? 0.95 : 0.25);
      document.getElementById("s21-tag-b").style.opacity = String(pct < 82 ? 0.95 : 0.25);
      return;
    }

    if (type === "webpage_scroll_tour") {
      document.getElementById("s22-eyebrow").style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
      revealMatte("s22-title", invLerp(0.02, 0.20, su));
      document.getElementById("s22-sub").style.opacity = String(easeOutCubic(invLerp(0.08, 0.26, su)));

      const enterP = springOut(invLerp(0, 0.24, su));
      const orbitP = invLerp(0.06, 0.96, su);
      const [rx, ry] = resolveCameraAngles(d.camera_angle || "tilt-left", orbitP);
      const win = document.getElementById("s22-win");
      win.style.transform = `perspective(1600px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${lerp(0.86, 1.01, enterP)})`;

      const scrollP = easeInOutCubic(invLerp(0.16, 0.88, su));
      const vp = document.getElementById("s22-viewport");
      const scBox = document.getElementById("s22-scroll-content");
      const maxShift = Math.max(180, (scBox.scrollHeight || 980) - (vp.clientHeight || 540));
      scBox.style.transform = `translateY(${-scrollP * maxShift}px)`;
      document.getElementById("s22-scroll-thumb").style.transform = `translateY(${scrollP * 190}%)`;

      const chCnt = s22ChapterEls.length || 1;
      const activeCh = Math.min(chCnt - 1, Math.floor(scrollP * chCnt * 0.999));
      s22ChapterEls.forEach((pill, ci) => {
        const isAct = ci === activeCh;
        pill.style.background = isAct ? tk.accent : hexToRgba(tk.grad_start, 0.14);
        pill.style.color = "#ffffff";
        pill.style.transform = `scale(${isAct ? 1.06 : 0.96})`;
        pill.style.opacity = isAct ? "1" : "0.62";
      });
      return;
    }

    if (type === "device_duo_showcase") {
      const badge = document.getElementById("s23-badge");
      badge.style.opacity = String(easeOutCubic(invLerp(0, 0.16, su)));
      revealMatte("s23-title", invLerp(0.03, 0.22, su));
      document.getElementById("s23-sub").style.opacity = String(easeOutCubic(invLerp(0.10, 0.28, su)));

      const dIn = springOut(invLerp(0.02, 0.30, su));
      const pIn = springOut(invLerp(0.14, 0.44, su));
      const orbitP = invLerp(0.08, 0.98, su);
      const [rx, ry] = resolveCameraAngles(d.camera_angle || "auto", orbitP);

      const deskWin = document.getElementById("s23-desk-win");
      const phoneWin = document.getElementById("s23-phone-win");
      deskWin.style.opacity = String(easeOutCubic(invLerp(0.02, 0.16, su)));
      deskWin.style.transform = `perspective(1600px) rotateX(${rx}deg) rotateY(${ry + 4}deg) scale(${lerp(0.84, 1.0, dIn)})`;
      if (s23DeskEl) s23DeskEl.style.transform = `scale(${lerp(1.06, 1.0, easeOutCubic(orbitP))})`;
      document.getElementById("s23-sheen").style.transform = `translateX(${lerp(0, 1600, invLerp(0.24, 0.74, su))}px) rotate(24deg)`;

      const floatY = Math.sin(orbitP * Math.PI * 1.5) * -14;
      phoneWin.style.opacity = String(easeOutCubic(invLerp(0.14, 0.28, su)));
      phoneWin.style.transform = `translateY(${lerp(90, 0, pIn) + floatY}px) perspective(1400px) rotateY(${lerp(-18, -9, orbitP)}deg) rotateX(${lerp(8, 2, orbitP)}deg) scale(${lerp(0.76, 1.0, pIn)})`;
      return;
    }
  }

  // ---------------- Deterministic Main Loop ----------------
  window.renderAt = function renderAt(frame, fps = 60) {
    const dur = Number(CFG.style.duration_sec) || 26.25;
    const t = clamp(frame / fps, 0, dur);
    const u = t / dur;
    const tk = resolveActiveTokens();
    const sb = CFG.storyboard;
    const stageEl = document.getElementById('stage');
    stageEl.style.setProperty('--g1', tk.grad_start);
    stageEl.style.setProperty('--g2', tk.grad_mid);
    stageEl.style.setProperty('--g3', tk.grad_end);
    const mo = CFG.motion_options || {};
    const shaderId = tk.bg_shader || "apple-halo";
    const transOverride = mo.transition_override && mo.transition_override !== "auto" ? mo.transition_override : null;
    const fxIntensity = Number(mo.fx_intensity ?? tk.fx_intensity ?? 1.0);
    const stage = document.getElementById("stage");

    setCursor(0, 0, false);

    if (!TIMELINE.segments.length) TIMELINE = computeTimeline(normalizeScenes(sb));
    let seg = TIMELINE.segments[TIMELINE.segments.length - 1];
    for (let i = 0; i < TIMELINE.segments.length; i++) {
      if (u < TIMELINE.segments[i].endU || i === TIMELINE.segments.length - 1) {
        seg = TIMELINE.segments[i];
        break;
      }
    }
    const su = clamp((u - seg.startU) / Math.max(0.0001, seg.endU - seg.startU));

    document.getElementById("hud-left").textContent = `${CFG.style.id.toUpperCase()} // 0${seg.idx + 1}`;
    document.getElementById("hud-right").textContent = `${(Math.round(t * 10) / 10).toFixed(1)}s · 60FPS`;
    document.getElementById("swiss-idx").textContent = `NO. 0${seg.idx + 1}`;
    document.getElementById("swiss-tag").textContent = `${(sb.brand_name || "YOUJU").toUpperCase()} EDITION`;
    document.querySelectorAll(".beam-spin").forEach((el) => { el.style.transform = `rotate(${t * 88}deg)`; });

    // Determine theme darkness
    let sceneIsDark = true;
    const th = seg.scene.theme || "auto";
    if (th === "light") {
      sceneIsDark = isColorDark(tk.bg_light);
    } else if (th === "dark") {
      sceneIsDark = isColorDark(tk.bg_dark);
    } else if (seg.scene.type === "feature_montage") {
      const beat6 = Math.min(2, Math.floor(su * 3));
      sceneIsDark = beat6 === 1 ? isColorDark(tk.bg_dark) : isColorDark(tk.bg_light);
    }

    stage.style.background = sceneIsDark ? tk.bg_dark : tk.bg_light;
    stage.style.color = sceneIsDark ? tk.text_dark : tk.text_light;
    document.getElementById("overlay-swiss").style.color = sceneIsDark ? tk.text_dark : tk.text_light;

    // Bind dynamic DOM once per scene segment change
    const bindKey = `${seg.idx}:${seg.scene.type}:${sceneIsDark}:${CFG.aspect}:${CFG.style.id}:${mo.brand_palette_mode || "auto"}:${mo.custom_accent || ""}:${mo.window_chrome_mode || "auto"}`;
    if (LAST_BOUND_KEY !== bindKey) {
      LAST_BOUND_KEY = bindKey;
      bindSceneDOM(seg.idx, seg, sceneIsDark);
      const isLand = CFG.aspect === "16:9", isSq = CFG.aspect === "1:1";
      const baseH = isLand ? 62 : isSq ? 56 : 74;
      ["s2-rw-title", "s8-title", "s9-title", "s11-title", "s12-title", "s13-title", "s14-title", "s15-title", "s16-title", "s17-title", "s18-headline", "s19-title", "s20-title", "s21-title", "s22-title", "s23-title"].forEach((tid) => {
        autoFitTextSize(document.getElementById(tid), baseH, isLand ? 13 : 9);
      });
    }

    const activeNum = ARCH_TO_SCENE_NUM[seg.scene.type] || 1;
    showOnly(activeNum);
    renderArchetype(seg, su, t, sceneIsDark);

    // Apple-style Optical Cross-Scene Camera Scale Relay (continuous breathing depth across cuts)
    const activeScEl = scenes[activeNum];
    if (activeScEl) {
      if (mo.camera_relay !== false && TIMELINE.segments.length > 1) {
        const inRelay = seg.idx > 0 ? lerp(0.968, 1.0, easeOutCubic(invLerp(0, 0.14, su))) : 1.0;
        const outRelay = seg.idx < TIMELINE.segments.length - 1 ? lerp(1.0, 1.036, easeInCubic(invLerp(0.88, 1.0, su))) : 1.0;
        activeScEl.style.transform = `scale(${(inRelay * outRelay).toFixed(4)})`;
      } else {
        activeScEl.style.transform = "none";
      }
    }

    // Deterministically seek any visible <video> elements to match segment local time
    const activeSceneEl = scenes[ARCH_TO_SCENE_NUM[seg.scene.type] || 1];
    if (activeSceneEl) {
      const segDur = Math.max(0.5, (seg.endU - seg.startU) * dur);
      const localSec = su * segDur;
      activeSceneEl.querySelectorAll("video").forEach((v) => {
        const vDur = Number(v.duration) || Number(v.dataset.duration) || 0;
        const targetTime = vDur > 0.1 ? (localSec % vDur) : localSec;
        if (Math.abs((v.currentTime || 0) - targetTime) > 0.015) {
          try { v.currentTime = targetTime; } catch {}
        }
      });
    }

    // For dynamic opener/montage light flips, derive accurate canvas bg contrast
    const bgIsDark = isColorDark(stage.style.background);
    const particleId = mo.particle_preset && mo.particle_preset !== "auto" ? mo.particle_preset : (tk.particle_preset || tk.default_particles || "none");
    drawAtmosphere(shaderId, t, bgIsDark, tk, fxIntensity);
    drawParticles(particleId, t, bgIsDark, tk, fxIntensity);
    renderSubtitleOverlay(seg, su, tk);

    // Dynamic Fullscreen Transitions across dynamic boundaries
    let activeTrans = null;
    for (let bi = 0; bi < TIMELINE.boundaries.length; bi++) {
      const b = TIMELINE.boundaries[bi];
      if (Math.abs(u - b.u) < TIMELINE.hw) {
        const sceneTrans = b.transitionOut && b.transitionOut !== "auto" ? b.transitionOut : null;
        activeTrans = {
          idx: b.cutIdx,
          p: (u - (b.u - TIMELINE.hw)) / (2 * TIMELINE.hw),
          pack: sceneTrans || transOverride || tk.transition_pack || "apple-sculpt",
        };
        break;
      }
    }
    if (activeTrans) {
      drawTransition(activeTrans.pack, activeTrans.idx, activeTrans.p, tk);
    } else {
      fxCanvas.style.display = "none";
    }
  };

  window.renderFrameReady = async function renderFrameReady(frame, fps = 60) {
    window.renderAt(frame, fps);
    const activeScene = Object.values(scenes).find((el) => el && el.style.display !== "none");
    if (!activeScene) return;
    const pendingImgs = Array.from(activeScene.querySelectorAll("img")).filter((im) => !im.complete || im.naturalWidth === 0);
    if (pendingImgs.length) {
      await Promise.all(pendingImgs.map((im) => im.decode().catch(() => {})));
      window.renderAt(frame, fps);
    }
    const videos = Array.from(activeScene.querySelectorAll("video"));
    if (!videos.length) return;
    await Promise.all(
      videos.map(
        (v) =>
          new Promise((resolve) => {
            if (!v.seeking && v.readyState >= 2) {
              resolve();
              return;
            }
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              v.removeEventListener("seeked", done);
              v.removeEventListener("loadeddata", done);
              resolve();
            };
            v.addEventListener("seeked", done);
            v.addEventListener("loadeddata", done);
            setTimeout(done, 320);
          })
      )
    );
  };

  window.loadProject = function loadProject(nextCfg) {
    if (nextCfg) {
      CFG = {
        aspect: nextCfg.aspect || CFG.aspect,
        motion_options: nextCfg.motion_options || CFG.motion_options,
        style: nextCfg.style || CFG.style,
        storyboard: nextCfg.storyboard || CFG.storyboard,
      };
    }
    TIMELINE = computeTimeline(normalizeScenes(CFG.storyboard));
    LAST_BOUND_KEY = "";
    applyGlobalStyleChrome();
    applyAspectLayout();
    return Promise.all([
      ensureCustomBrandFontLoaded().then(() => document.fonts.ready),
      heroImgObj.decode().catch(() => {}),
      ...Array.from(document.images).map((im) => im.decode().catch(() => {})),
    ]);
  };

  window.addEventListener("resize", applyAspectLayout);
  window.addEventListener("message", (ev) => {
    const msg = ev.data || {};
    if (msg.type === "loadProject") {
      window.loadProject(msg.payload).then(() => window.renderAt(msg.frame || 0, msg.fps || 60));
    } else if (msg.type === "renderFrame") {
      window.renderAt(msg.frame || 0, msg.fps || 60);
    }
  });

  window.readyPromise = window.loadProject(CFG).then(() => window.renderAt(0, 60));
})();
