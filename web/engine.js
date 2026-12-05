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

  // ---------------- State ----------------
  let CFG = {
    aspect: "9:16",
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
        grad_mid: "#8b5cf6",
        grad_end: "#ec4899",
        font_mode: "sans",
        chrome: "apple-glass",
      },
    },
    storyboard: {
      brand_name: "有剧",
      brand_subtitle: "AI 短剧创作台",
      tagline: "好剧本，更进一步。",
      strobe_words: ["看片", "拆剧", "改写", "仿写"],
      opener_punchline: "一步到位。",
      hero_title: "AI 导演",
      hero_sub: "为短剧编剧而生",
      real_welcome_title: "协同创作工作台",
      real_welcome_sub: "像素显影 · 八大能力一站直达",
      metric_number: "12×",
      metric_label: "并行看片 · 自动成稿",
      deliver_pill: "标准分场剧本 · Word 一键交付 ✓",
      bento_title: "项剧本拆解",
      bento_sub: "结构直出",
      bento_items: ["故事大纲", "爆款卖点", "分集钩子", "人物小传", "核心事件", "节奏曲线"],
      bento_exit: "直通出海改编 →",
      contrast_title: "本土化重构",
      contrast_sub: "地道出海，拒绝机翻",
      contrast_pairs: [
        { from: "豪门退婚", to: "Prenup Fallout" },
        { from: "隐姓继承人", to: "Undercover Heir" },
      ],
      fusion_title: "三版抽卡 · 合一成稿",
      fusion_sub: "锁定精华脉络 · 自动融合出稿",
      fusion_cards: ["高能复仇", "双强拉扯", "悬疑迷局"],
      fusion_result: "爆款仿写正文",
      montage_beats: ["全链路工作台", "AI 润色", "团队共创"],
      montage_ai_line: "台词张力，瞬间拉满",
      montage_room_pill: "实时协作 · 全团队同步",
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

  // Offscreen canvases for mosaic->HD hero reveal
  const offCanvas = document.createElement("canvas");
  offCanvas.width = 620;
  offCanvas.height = 620;
  const offCtx = offCanvas.getContext("2d");
  const tmpCanvas = document.createElement("canvas");
  const tmpCtx = tmpCanvas.getContext("2d");

  const heroImgObj = new Image();
  heroImgObj.crossOrigin = "anonymous";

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

    // Scale stage cleanly inside preview iframe if previewed in a smaller window
    const vw = window.innerWidth || STAGE_W;
    const vh = window.innerHeight || STAGE_H;
    if (vw !== STAGE_W || vh !== STAGE_H) {
      const s = Math.min(vw / STAGE_W, vh / STAGE_H);
      stage.style.transform = `translate(${(vw - STAGE_W * s) / 2}px, ${(vh - STAGE_H * s) / 2}px) scale(${s})`;
    } else {
      stage.style.transform = "none";
    }

    // Resize aurora canvases
    ["s2-aurora", "s7-aurora"].forEach((id) => {
      const c = document.getElementById(id);
      c.width = STAGE_W;
      c.height = STAGE_H;
    });

    const isLand = CFG.aspect === "16:9";
    const isSq = CFG.aspect === "1:1";

    // Adjust hero portrait & window sizes by aspect ratio
    const pWrap = document.getElementById("s2-portrait-wrap");
    const pSize = isLand ? 420 : isSq ? 430 : 620;
    pWrap.style.width = `${pSize}px`;
    pWrap.style.height = `${pSize}px`;
    const pCan = document.getElementById("s2-director-canvas");
    pCan.width = pSize;
    pCan.height = pSize;
    pCan.style.width = `${pSize}px`;
    pCan.style.height = `${pSize}px`;
    offCanvas.width = pSize;
    offCanvas.height = pSize;

    document.getElementById("s2-hero-title").style.fontSize = isLand ? "88px" : isSq ? "84px" : "112px";
    document.getElementById("s2-hero-sub").style.fontSize = isLand ? "28px" : "34px";

    const winW = isLand ? 920 : isSq ? 740 : 960;
    const winH = Math.round(winW * 2 / 3);
    ["s2-win", "s3-win", "s4-real-win", "s6-start-wrap", "s6-room-win"].forEach((id) => {
      const el = document.getElementById(id);
      el.style.width = `${winW}px`;
      el.style.height = `${winH}px`;
    });

    document.getElementById("s3-win-wrap").style.top = isLand ? "25%" : isSq ? "24%" : "30%";
    document.getElementById("s3-num").style.fontSize = isLand ? "210px" : isSq ? "200px" : "270px";
    document.getElementById("s1-giant-word").style.fontSize = isLand ? "200px" : isSq ? "180px" : "220px";
    document.getElementById("s1-punch").style.fontSize = isLand ? "132px" : isSq ? "112px" : "146px";
    document.getElementById("s6-title").style.fontSize = isLand ? "74px" : isSq ? "70px" : "104px";
    document.getElementById("s6-title").style.marginBottom = isLand ? "24px" : "40px";
    document.getElementById("s7-brand").style.fontSize = isLand ? "118px" : isSq ? "116px" : "150px";

    // Bento layout grid
    const bento = document.getElementById("s4-bento");
    if (isLand) {
      bento.style.top = "270px";
      bento.style.bottom = "80px";
      bento.style.gridTemplateColumns = "repeat(6, 1fr)";
      bento.style.gridTemplateRows = "220px 220px 180px";
    } else if (isSq) {
      bento.style.top = "270px";
      bento.style.bottom = "70px";
      bento.style.gridTemplateColumns = "repeat(6, 1fr)";
      bento.style.gridTemplateRows = "190px 190px 160px";
    } else {
      bento.style.top = "340px";
      bento.style.bottom = "160px";
      bento.style.gridTemplateColumns = "repeat(6, 1fr)";
      bento.style.gridTemplateRows = "320px 320px 320px 220px";
    }
    document.getElementById("s4-header").style.top = isLand || isSq ? "84px" : "146px";
    document.getElementById("s5-header").style.top = isLand || isSq ? "86px" : "160px";

    // Cinema bars proportionally
    const barH = isLand ? 68 : isSq ? 72 : 118;
    document.getElementById("cin-bar-top").style.height = `${barH}px`;
    document.getElementById("cin-bar-bot").style.height = `${barH}px`;
  }

  // ---------------- Style Tokens & Dynamic DOM Binding ----------------
  let s4Cards = [];
  let s5CardEls = [];
  const s3BarFills = [];

  function buildStaticBars() {
    const s3BarsEl = document.getElementById("s3-bars");
    s3BarsEl.innerHTML = "";
    s3BarFills.length = 0;
    for (let i = 0; i < 12; i++) {
      const track = document.createElement("div");
      track.style.cssText = "height:22px; border-radius:999px; background:rgba(128,128,128,0.16); overflow:hidden;";
      const fill = document.createElement("div");
      fill.style.cssText = "height:100%; width:0%; border-radius:999px;";
      track.appendChild(fill);
      s3BarsEl.appendChild(track);
      s3BarFills.push(fill);
    }
  }
  buildStaticBars();

  function applyProjectDOM() {
    const st = CFG.style;
    const tk = st.tokens;
    const sb = CFG.storyboard;
    const stage = document.getElementById("stage");

    stage.style.setProperty("--g1", tk.grad_start);
    stage.style.setProperty("--g2", tk.grad_mid);
    stage.style.setProperty("--g3", tk.grad_end);

    if (tk.font_mode === "serif") {
      document.body.style.fontFamily = "'Noto Serif CJK SC', 'Noto Serif SC', 'SimSun', serif";
    } else {
      document.body.style.fontFamily = "'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif";
    }

    // Overlays per style chrome
    const chrome = tk.chrome || "apple-glass";
    document.getElementById("overlay-grid").style.display = chrome === "linear-beam" ? "block" : "none";
    document.getElementById("overlay-hud").style.display = chrome === "linear-beam" ? "flex" : "none";
    document.getElementById("overlay-swiss").style.display = chrome === "swiss-grid" ? "block" : "none";
    document.getElementById("overlay-cinema").style.display = chrome === "cinema-scope" ? "block" : "none";

    // Window frame aesthetics per style
    const isSwiss = chrome === "swiss-grid";
    const isBeam = chrome === "linear-beam";
    const isJitter = chrome === "jitter-pop";
    const rad = isSwiss ? "4px" : isJitter ? "32px" : "28px";
    const innerRad = isSwiss ? "2px" : isJitter ? "28px" : "26px";

    document.querySelectorAll(".beam-shell").forEach((el) => {
      el.style.borderRadius = rad;
      el.style.background = isBeam
        ? "rgba(255,255,255,0.12)"
        : isSwiss
          ? "#0c0c0c"
          : isJitter
            ? tk.accent
            : "rgba(255,255,255,0.14)";
      el.style.padding = isSwiss ? "4px" : isJitter ? "5px" : "2px";
      el.style.boxShadow = isSwiss
        ? "14px 14px 0px rgba(12,12,12,0.9)"
        : isJitter
          ? "0 26px 60px rgba(29,78,216,0.28)"
          : "0 38px 100px rgba(0,0,0,0.28)";
    });
    document.querySelectorAll(".win-inner").forEach((el) => {
      el.style.borderRadius = innerRad;
    });
    document.querySelectorAll(".beam-spin").forEach((el) => {
      el.style.display = isBeam || chrome === "aurora-glass" ? "block" : "none";
      el.style.background = `conic-gradient(from 0deg, transparent 0deg, ${tk.grad_start} 65deg, ${tk.grad_end} 135deg, transparent 200deg)`;
    });

    // Vignette color for hero bust (matches bg_dark)
    document.getElementById("s2-vignette").style.background =
      `radial-gradient(circle at 50% 48%, rgba(0,0,0,0) 42%, ${tk.bg_dark}b0 64%, ${tk.bg_dark} 76%)`;

    // Bind Text Content
    const bn = sb.brand_name || "有剧";
    const bs = sb.brand_subtitle || "AI 短剧创作台";
    document.getElementById("s1-aura-pill").textContent = `${bn} · ${bs}`;
    document.getElementById("s1-aura-pill").style.background = `linear-gradient(95deg, ${tk.grad_start}, ${tk.grad_mid}, ${tk.grad_end})`;
    document.getElementById("s1-subpill").textContent = `${bn} · ${bs}`;
    const punch = sb.opener_punchline || "一步到位。";
    if (punch.length >= 3) {
      const mid = Math.floor(punch.length / 2);
      document.getElementById("s1-punch").innerHTML = `${punch.slice(0, mid)}<span class="grad-text">${punch.slice(mid)}</span>`;
    } else {
      document.getElementById("s1-punch").innerHTML = `<span class="grad-text">${punch}</span>`;
    }

    document.getElementById("s2-hero-title").textContent = sb.hero_title || "AI 导演";
    document.getElementById("s2-hero-sub").textContent = sb.hero_sub || "为短剧编剧而生";
    document.getElementById("s2-rw-title").textContent = sb.real_welcome_title || "协同创作工作台";
    document.getElementById("s2-rw-sub").textContent = sb.real_welcome_sub || "像素显影 · 八大能力一站直达";

    const mNum = sb.metric_number || "12×";
    const mHead = mNum.replace(/[×x+%]/g, "") || mNum;
    const mTail = mNum.slice(mHead.length) || "×";
    document.getElementById("s3-num").innerHTML = `${mHead}<span class="grad-text" style="font-size:0.82em;">${mTail}</span>`;
    document.getElementById("s3-sub").textContent = sb.metric_label || "并行看片 · 自动成稿";
    document.getElementById("s3-deliver-pill").textContent = sb.deliver_pill || "标准分场剧本 · Word 一键交付 ✓";
    document.getElementById("s3-deliver-pill").style.background = tk.accent;
    s3BarFills.forEach((f) => {
      f.style.background = `linear-gradient(90deg, ${tk.grad_start}, ${tk.grad_mid}, ${tk.accent})`;
    });

    document.getElementById("s4-title-text").textContent = sb.bento_title || "项剧本拆解";
    document.getElementById("s4-sub-text").textContent = sb.bento_sub || "结构直出";

    // Build Bento 7 Cards
    const bentoEl = document.getElementById("s4-bento");
    bentoEl.innerHTML = "";
    s4Cards = [];
    const items = sb.bento_items || ["故事大纲", "爆款卖点", "分集钩子", "人物小传", "核心事件", "节奏曲线"];
    const cardDark = tk.bg_light.startsWith("#0") || tk.bg_light.startsWith("#1");
    const cardBg = cardDark ? "rgba(255,255,255,0.06)" : isSwiss ? "#ebe6dc" : "#f4f4f5";
    const cardTxt = cardDark ? "#ffffff" : "#09090b";
    const visList = [
      `<svg width="100%" height="95" viewBox="0 0 540 110" style="margin-top:16px;"><path id="s4-arc" d="M 20 88 Q 150 80, 240 42 T 430 26 T 520 14" fill="none" stroke="${tk.grad_mid}" stroke-width="8" stroke-linecap="round" stroke-dasharray="600" stroke-dashoffset="600"/><circle cx="240" cy="42" r="9" fill="${tk.grad_start}"/><circle cx="520" cy="14" r="10" fill="${tk.accent}"/></svg>`,
      `<div style="margin-top:26px; font-size:48px; font-weight:900; color:${tk.accent}; line-height:1;">3s <span style="font-size:32px; color:${cardTxt};">反转</span></div>`,
      `<div style="margin-top:28px; display:flex; align-items:center; gap:14px;"><span style="width:34px; height:34px; border-radius:99px; background:${tk.accent};"></span><span style="width:34px; height:34px; border-radius:99px; background:${tk.grad_start};"></span><span style="width:34px; height:34px; border-radius:99px; background:${tk.grad_mid};"></span></div>`,
      `<svg width="100%" height="90" viewBox="0 0 360 110" style="margin-top:14px;"><circle cx="140" cy="55" r="36" fill="rgba(40,120,240,0.18)" stroke="${tk.grad_start}" stroke-width="5"/><circle cx="220" cy="55" r="36" fill="rgba(236,72,153,0.18)" stroke="${tk.grad_end}" stroke-width="5"/></svg>`,
      `<svg width="100%" height="90" viewBox="0 0 360 110" style="margin-top:14px;"><line x1="40" y1="55" x2="320" y2="55" stroke="rgba(128,128,128,0.4)" stroke-width="6" stroke-linecap="round"/><circle cx="70" cy="55" r="12" fill="${cardTxt}"/><circle cx="180" cy="55" r="12" fill="${tk.grad_mid}"/><circle cx="290" cy="55" r="14" fill="${tk.accent}"/></svg>`,
      `<svg width="100%" height="95" viewBox="0 0 360 110" style="margin-top:14px;"><path id="s4-wave" d="M 16 92 L 82 58 L 145 74 L 215 32 L 275 48 L 342 16" fill="none" stroke="${tk.grad_start}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="480" stroke-dashoffset="480"/><circle cx="342" cy="16" r="9" fill="${tk.accent}"/></svg>`,
    ];
    const spans = ["span 4", "span 2", "span 3", "span 3", "span 3", "span 3"];
    for (let i = 0; i < 6; i++) {
      const el = document.createElement("div");
      el.style.cssText = `grid-column:${spans[i]}; border-radius:${isSwiss ? "6px" : "30px"}; background:${cardBg}; padding:28px 32px; color:${cardTxt}; opacity:0; overflow:hidden;`;
      el.innerHTML = `<div style="font-size:34px; font-weight:900;">${items[i] || `能力 ${i + 1}`}</div>${visList[i]}`;
      bentoEl.appendChild(el);
      s4Cards.push({ el, idx: i });
    }
    const exitEl = document.createElement("div");
    exitEl.style.cssText = `grid-column:span 6; border-radius:${isSwiss ? "6px" : "30px"}; background:${tk.bg_dark}; padding:30px 36px; color:${tk.text_dark}; opacity:0; overflow:hidden; border:1px solid rgba(255,255,255,0.14);`;
    exitEl.innerHTML = `<div style="font-size:38px; font-weight:900;">${sb.bento_exit || "直通出海改编 →"}</div>`;
    bentoEl.appendChild(exitEl);
    s4Cards.push({ el: exitEl, idx: 6 });

    // Scene 5B 3 Cards
    const s5Wrap = document.getElementById("s5-cards-wrap");
    s5Wrap.innerHTML = "";
    s5CardEls = [];
    const fCards = sb.fusion_cards || ["高能复仇", "双强拉扯", "悬疑迷局"];
    const fCols = [tk.grad_start, tk.grad_end, tk.grad_mid];
    const fX = [16, 332, 648];
    for (let i = 0; i < 3; i++) {
      const d = document.createElement("div");
      d.style.cssText = `position:absolute; left:${fX[i]}px; top:40px; width:288px; height:380px; border-radius:${isSwiss ? "8px" : "34px"}; background:rgba(255,255,255,0.07); border:1.5px solid rgba(255,255,255,0.2); padding:32px; display:flex; flex-direction:column; justify-content:space-between;`;
      d.innerHTML = `<span style="align-self:flex-start; padding:8px 18px; border-radius:999px; background:${fCols[i]}; font-size:21px; font-weight:800; color:#fff;">方案 ${String.fromCharCode(65 + i)}</span>
        <div style="font-size:44px; font-weight:900; color:#fff; line-height:1.15;">${fCards[i] || `方案 ${i + 1}`}</div>
        <div class="s5-pick-badge" style="font-size:22px; font-weight:800; color:#86efac; opacity:0;">✓ 已选中</div>`;
      s5Wrap.appendChild(d);
      s5CardEls.push({ el: d, pick: d.querySelector(".s5-pick-badge"), baseX: fX[i] });
    }

    document.getElementById("s5-fused-badge").style.background = tk.accent;
    document.getElementById("s5-fused-title").textContent = sb.fusion_result || "爆款仿写正文";
    document.getElementById("s6-ai-text").textContent = sb.montage_ai_line || "台词张力，瞬间拉满";
    document.getElementById("s6-room-pill").textContent = `● ${sb.montage_room_pill || "实时协作 · 全团队同步"}`;

    document.getElementById("s7-brand").textContent = bn;
    document.getElementById("s7-sub").textContent = bs;
    document.getElementById("s7-tag").textContent = sb.tagline || "好剧本，更进一步。";

    // Assets
    const a = sb.assets || {};
    heroImgObj.src = a.hero_image || "./defaults/ai-director-bust.webp";
    document.getElementById("s7-logo-img").src = a.brand_logo || "./defaults/brand-icon.webp";
    document.getElementById("s2-img").src = a.ui_welcome || "./defaults/ui_welcome_dark.png";
    document.getElementById("s3-img").src = a.ui_docs || "./defaults/ui_docs_light.png";
    document.getElementById("s4-real-img").src = a.ui_breakdown || "./defaults/ui_breakdown_light.png";
    document.getElementById("s6-start-img").src = a.ui_start || "./defaults/ui_start_light.png";
    document.getElementById("s6-room-img").src = a.ui_room || "./defaults/ui_room_dark.png";

    applyAspectLayout();
  }

  function drawAurora(canvasId, t, cyRatio = 0.44) {
    const c = document.getElementById(canvasId);
    const ctx = c.getContext("2d");
    const tk = CFG.style.tokens;
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    const cx = STAGE_W / 2;
    const cy = STAGE_H * cyRatio;
    const rad = Math.min(STAGE_W, STAGE_H) * 0.44;
    const cols = [tk.grad_start, tk.grad_mid, tk.grad_end];
    cols.forEach((col, i) => {
      const bx = cx + Math.cos(t * (0.8 + i * 0.25) + i * 2) * 140;
      const by = cy + Math.sin(t * (0.7 + i * 0.2) + i) * 90;
      const g = ctx.createRadialGradient(bx, by, 10, bx, by, rad);
      g.addColorStop(0, col + "52");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, rad, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawDirector(sharpRatio) {
    const canvas = document.getElementById("s2-director-canvas");
    const size = canvas.width;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    if (!heroImgObj.complete || heroImgObj.naturalWidth === 0) return;

    const iw = heroImgObj.naturalWidth, ih = heroImgObj.naturalHeight;
    const scale = Math.max(size / iw, size / ih);
    const dw = iw * scale, dh = ih * scale;
    const dx = (size - dw) / 2, dy = (size - dh) / 2;

    const block = Math.max(1, Math.round(lerp(28, 1, easeOutCubic(sharpRatio))));
    const scanY = Math.round(lerp(0, size, easeInOutCubic(sharpRatio)));

    if (block > 1) {
      const sw = Math.max(8, Math.floor(size / block));
      const sh = Math.max(8, Math.floor(size / block));
      if (tmpCanvas.width !== sw || tmpCanvas.height !== sh) {
        tmpCanvas.width = sw;
        tmpCanvas.height = sh;
      }
      offCtx.clearRect(0, 0, size, size);
      offCtx.drawImage(heroImgObj, dx, dy, dw, dh);
      tmpCtx.clearRect(0, 0, sw, sh);
      tmpCtx.drawImage(offCanvas, 0, 0, sw, sh);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmpCanvas, 0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
    }

    if (scanY > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, size, scanY);
      ctx.clip();
      ctx.drawImage(heroImgObj, dx, dy, dw, dh);
      ctx.restore();
    }

    const line = document.getElementById("s2-scanline");
    line.style.top = `${scanY}px`;
    line.style.opacity = sharpRatio > 0.03 && sharpRatio < 0.98 ? "1" : "0";
  }

  const scenes = {
    1: document.getElementById("scene1"),
    2: document.getElementById("scene2"),
    3: document.getElementById("scene3"),
    4: document.getElementById("scene4"),
    5: document.getElementById("scene5"),
    6: document.getElementById("scene6"),
    7: document.getElementById("scene7"),
  };
  function showOnly(id) {
    for (let k = 1; k <= 7; k++) {
      scenes[k].style.display = k === id ? "block" : "none";
    }
  }

  const cursorSvg = document.getElementById("cursor-svg");
  const cursorRipple = document.getElementById("cursor-ripple");
  function setCursor(x, y, visible, clickT = -1) {
    if (!visible) {
      cursorSvg.style.opacity = "0";
      cursorRipple.style.opacity = "0";
      return;
    }
    const s = clickT >= 0 && clickT < 0.16 ? lerp(1, 0.76, Math.sin((clickT / 0.16) * Math.PI)) : 1;
    cursorSvg.style.opacity = "1";
    cursorSvg.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    if (clickT >= 0 && clickT < 0.45) {
      const rp = clamp(clickT / 0.45);
      cursorRipple.style.left = `${x + 6}px`;
      cursorRipple.style.top = `${y + 6}px`;
      cursorRipple.style.opacity = `${(1 - rp) * 0.92}`;
      cursorRipple.style.transform = `scale(${lerp(0.25, 1.65, easeOutCubic(rp))})`;
    } else {
      cursorRipple.style.opacity = "0";
    }
  }

  // ---------------- Normalized Timeline (u in [0, 1] scaled by duration_sec) ----------------
  window.renderAt = function renderAt(frame, fps = 60) {
    const dur = Number(CFG.style.duration_sec) || 26.25;
    const t = clamp(frame / fps, 0, dur);
    const u = t / dur; // 0..1 normalized progress across 14 bars
    const tk = CFG.style.tokens;
    const sb = CFG.storyboard;
    const chrome = tk.chrome || "apple-glass";
    setCursor(0, 0, false);

    // Update HUD & Swiss index
    const sceneIdx =
      u < 2 / 14 ? 1 : u < 4 / 14 ? 2 : u < 6 / 14 ? 3 : u < 8 / 14 ? 4 : u < 10.5 / 14 ? 5 : u < 12 / 14 ? 6 : 7;
    document.getElementById("hud-left").textContent = `${CFG.style.id.toUpperCase()} // 0${sceneIdx}`;
    document.getElementById("hud-right").textContent = `${Math.round(t * 10) / 10}s`;
    document.getElementById("swiss-idx").textContent = `NO. 0${sceneIdx}`;

    // Rotate border beams
    document.querySelectorAll(".beam-spin").forEach((el) => {
      el.style.transform = `rotate(${t * 85}deg)`;
    });

    // Cinema spotlight drift
    if (chrome === "cinema-scope") {
      const sx = 50 + Math.sin(t * 0.8) * 14;
      const sy = 42 + Math.cos(t * 0.6) * 8;
      document.getElementById("cin-spot").style.background =
        `radial-gradient(560px 560px at ${sx}% ${sy}%, rgba(224,159,62,0.22), transparent 68%)`;
    }

    // ===== SCENE 1: u in [0, 2/14] =====
    if (u < 2 / 14) {
      showOnly(1);
      const su = u / (2 / 14); // 0..1 within Scene 1
      const s1 = scenes[1];
      const strobe = document.getElementById("s1-strobe-wrap");
      const giant = document.getElementById("s1-giant-word");
      const col = document.getElementById("s1-collapse");
      const pill = document.getElementById("s1-aura-pill");
      const beam = document.getElementById("s1-beam");
      const lock = document.getElementById("s1-lockup");

      if (su < 0.50) {
        strobe.style.display = "flex";
        col.style.display = "none";
        lock.style.display = "none";
        beam.style.opacity = "0";

        const beat = Math.min(3, Math.floor(su / 0.125));
        const bu = (su - beat * 0.125) / 0.125;
        const words = sb.strobe_words || ["看片", "拆剧", "改写", "仿写"];
        const isLight = beat % 2 === 1;
        s1.style.background = isLight ? tk.bg_light : tk.bg_dark;
        giant.style.color = isLight ? tk.text_light : tk.text_dark;
        giant.textContent = words[beat] || "";

        const sc = lerp(2.15, 1.0, springOut(invLerp(0, 0.62, bu)));
        const tilt = chrome === "jitter-pop" ? (beat % 2 === 0 ? -4 : 4) : 0;
        giant.style.transform = `scale(${sc}) rotate(${tilt}deg)`;
      } else if (su < 0.75) {
        s1.style.background = tk.bg_dark;
        strobe.style.display = "none";
        col.style.display = "flex";
        lock.style.display = "none";

        const cu = invLerp(0.50, 0.68, su);
        pill.style.transform = `scale(${lerp(0.6, 1.04, springOut(cu))})`;
        pill.style.opacity = String(easeOutCubic(invLerp(0.50, 0.56, su)));

        const bu = invLerp(0.64, 0.75, su);
        beam.style.opacity = bu > 0 && bu < 1 ? String(Math.sin(bu * Math.PI)) : "0";
        beam.style.transform = `translateX(${lerp(-700, 700, bu)}px) scaleY(${lerp(0.6, 2.6, Math.sin(bu * Math.PI))})`;
      } else {
        s1.style.background = tk.bg_dark;
        s1.style.color = tk.text_dark;
        strobe.style.display = "none";
        col.style.display = "none";
        beam.style.opacity = "0";
        lock.style.display = "flex";

        const lu = invLerp(0.75, 0.88, su);
        const fly = easeInCubic(invLerp(0.90, 1.0, su));
        lock.style.transform = `scale(${lerp(0.86, 1.0, springOut(lu)) * lerp(1.0, 5.2, fly)})`;
        lock.style.opacity = String(easeOutCubic(lu) * (1 - fly));
      }
      return;
    }

    // ===== SCENE 2: u in [2/14, 4/14] =====
    if (u < 4 / 14) {
      showOnly(2);
      const su = (u - 2 / 14) / (2 / 14);
      const s2 = scenes[2];
      s2.style.background = tk.bg_dark;
      s2.style.color = tk.text_dark;
      drawAurora("s2-aurora", t, 0.44);

      const dirStage = document.getElementById("s2-director-stage");
      const realStage = document.getElementById("s2-real-stage");
      const morph = easeInOutCubic(invLerp(0.38, 0.52, su));

      dirStage.style.opacity = String(easeOutCubic(invLerp(0, 0.12, su)) * (1 - morph));
      dirStage.style.transform = `scale(${lerp(0.92, 1.12, su) * lerp(1.0, 1.32, morph)})`;
      drawDirector(invLerp(0.04, 0.42, su));

      const txt = document.getElementById("s2-text");
      const tt = easeOutCubic(invLerp(0.08, 0.25, su));
      txt.style.opacity = String(tt);
      txt.style.transform = `translateY(${lerp(36, 0, tt)}px)`;

      realStage.style.opacity = String(morph);
      const orbit = invLerp(0.42, 0.92, su);
      const winScale = lerp(0.88, 1.02, springOut(invLerp(0.42, 0.65, su)));
      document.getElementById("s2-win").style.transform =
        `perspective(1600px) rotateX(${lerp(13, 2, easeOutCubic(orbit))}deg) rotateY(${lerp(-11, 3, easeInOutCubic(orbit))}deg) scale(${winScale})`;
      document.getElementById("s2-img").style.transform = `scale(${lerp(1.0, 1.08, easeInOutCubic(orbit))})`;
      document.getElementById("s2-sheen").style.transform = `translateX(${lerp(0, 1600, invLerp(0.46, 0.84, su))}px) rotate(24deg)`;

      const iris = document.getElementById("s2-iris");
      iris.style.background = tk.bg_light;
      iris.style.transform = `scale(${lerp(0, 75, easeInOutCubic(invLerp(0.90, 1.0, su)))})`;
      return;
    }

    // ===== SCENE 3: u in [4/14, 6/14] =====
    if (u < 6 / 14) {
      showOnly(3);
      const su = (u - 4 / 14) / (2 / 14);
      const s3 = scenes[3];
      s3.style.background = tk.bg_light;
      s3.style.color = tk.text_light;

      const cam = document.getElementById("s3-camera");
      const hero = document.getElementById("s3-hero");
      const barsEl = document.getElementById("s3-bars");
      const winWrap = document.getElementById("s3-win-wrap");
      const win = document.getElementById("s3-win");
      const img = document.getElementById("s3-img");
      const sheen = document.getElementById("s3-sheen");
      const pill = document.getElementById("s3-deliver-pill");

      const glide = easeInOutCubic(invLerp(0.28, 0.45, su));
      hero.style.top = CFG.aspect === "16:9" ? `${lerp(32, 6, glide)}%` : `${lerp(34, 9, glide)}%`;
      hero.style.transform = `scale(${lerp(springOut(invLerp(0, 0.14, su)) * 0.25 + 0.75, 0.52, glide)})`;

      const barEnter = easeOutCubic(invLerp(0.30, 0.40, su));
      const barExit = easeInCubic(invLerp(0.48, 0.56, su));
      barsEl.style.opacity = String(barEnter * (1 - barExit));
      barsEl.style.transform = `translateY(${lerp(32, 0, barEnter) - barExit * 30}px)`;
      s3BarFills.forEach((f, idx) => {
        const start = 0.32 + (idx % 4) * 0.018 + Math.floor(idx / 4) * 0.018;
        f.style.width = `${easeOutCubic(invLerp(start, start + 0.10, su)) * 100}%`;
      });

      const wt = springOut(invLerp(0.50, 0.66, su));
      winWrap.style.opacity = String(easeOutCubic(invLerp(0.50, 0.58, su)));
      winWrap.style.transform = `translateY(${lerp(75, 0, wt)}px)`;
      win.style.transform = `perspective(1500px) rotateX(${lerp(8, 0, wt)}deg)`;

      const zoomP = easeInOutCubic(invLerp(0.56, 0.88, su));
      img.style.transform = `scale(${lerp(1.0, 1.68, zoomP)}) translate(${lerp(0, -68, zoomP)}px, ${lerp(0, 22, zoomP)}px)`;
      sheen.style.transform = `translateX(${lerp(0, 1650, invLerp(0.56, 0.82, su))}px) rotate(24deg)`;

      const pt = springOut(invLerp(0.75, 0.88, su));
      pill.style.transform = `scale(${lerp(0.65, 1.0, pt)})`;
      pill.style.opacity = String(easeOutCubic(invLerp(0.75, 0.82, su)));

      // Screen Studio cursor click on Export button around su=0.76
      const rect = win.getBoundingClientRect();
      const targetX = STAGE_W * 0.78;
      const targetY = STAGE_H * (CFG.aspect === "16:9" ? 0.38 : 0.37);
      const cm = easeInOutCubic(invLerp(0.57, 0.74, su));
      setCursor(lerp(STAGE_W * 0.25, targetX, cm), lerp(STAGE_H * 0.62, targetY, cm), su >= 0.56 && su < 0.90, (su - 0.75) * 4.0);

      const whip = easeInCubic(invLerp(0.91, 1.0, su));
      cam.style.transform = `translateX(${lerp(0, -STAGE_W - 60, whip)}px) scale(${lerp(1, 0.92, whip)})`;
      return;
    }

    // ===== SCENE 4: u in [6/14, 8/14] =====
    if (u < 8 / 14) {
      showOnly(4);
      const su = (u - 6 / 14) / (2 / 14);
      const s4 = scenes[4];
      s4.style.background = tk.bg_light;
      s4.style.color = tk.text_light;

      const hdr = document.getElementById("s4-header");
      const ht = easeOutCubic(invLerp(0, 0.12, su));
      hdr.style.opacity = String(ht);
      hdr.style.transform = `translateX(${lerp(80, 0, ht)}px)`;

      const realP = easeInOutCubic(invLerp(0.38, 0.52, su));
      s4Cards.forEach((c) => {
        const start = c.idx * 0.045;
        const p = invLerp(start, start + 0.11, su);
        c.el.style.opacity = String(easeOutCubic(p) * (1 - realP));
        c.el.style.transform = `translateY(${lerp(36, 0, springOut(p))}px) scale(${lerp(0.86, 1.0 - realP * 0.08, springOut(p))})`;
      });
      const arc = document.getElementById("s4-arc");
      if (arc) arc.setAttribute("stroke-dashoffset", String(lerp(600, 0, easeOutCubic(invLerp(0.05, 0.28, su)))));
      const wave = document.getElementById("s4-wave");
      if (wave) wave.setAttribute("stroke-dashoffset", String(lerp(480, 0, easeOutCubic(invLerp(0.22, 0.42, su)))));

      const realWrap = document.getElementById("s4-real-wrap");
      const realWin = document.getElementById("s4-real-win");
      const realImg = document.getElementById("s4-real-img");
      realWrap.style.opacity = String(realP);
      const panP = easeInOutCubic(invLerp(0.44, 0.88, su));
      realWin.style.transform = `perspective(1600px) rotateY(${lerp(9, -4, panP)}deg) rotateX(${lerp(4, 0, panP)}deg) scale(${lerp(0.90, 1.02, springOut(realP))})`;
      realImg.style.transform = `scale(${lerp(1.06, 1.44, panP)}) translate(${lerp(0, -64, panP)}px, ${lerp(0, -40, panP)}px)`;
      document.getElementById("s4-sheen").style.transform = `translateX(${lerp(0, 1650, invLerp(0.48, 0.80, su))}px) rotate(24deg)`;

      const ex = easeInOutCubic(invLerp(0.88, 1.0, su));
      const cur = document.getElementById("s4-black-curtain");
      cur.style.background = tk.bg_dark;
      cur.style.opacity = ex > 0 ? "1" : "0";
      cur.style.transform = `translateY(${lerp(0, -STAGE_H * 0.5, ex)}px) scale(${lerp(1.0, 10.5, ex)})`;
      return;
    }

    // ===== SCENE 5: u in [8/14, 10.5/14] =====
    if (u < 10.5 / 14) {
      showOnly(5);
      const su = (u - 8 / 14) / (2.5 / 14);
      const s5 = scenes[5];
      s5.style.background = tk.bg_dark;
      s5.style.color = tk.text_dark;

      const title = document.getElementById("s5-title");
      const sub = document.getElementById("s5-sub");
      const locStage = document.getElementById("s5-loc-stage");
      const rewStage = document.getElementById("s5-rew-stage");

      if (su < 0.50) {
        title.textContent = sb.contrast_title || "本土化重构";
        sub.textContent = sb.contrast_sub || "地道出海，拒绝机翻";
        locStage.style.opacity = String(1 - easeInCubic(invLerp(0.43, 0.50, su)));
        rewStage.style.opacity = "0";

        const flip = invLerp(0.22, 0.32, su);
        const rotX = flip < 0.5 ? lerp(0, 90, flip * 2) : lerp(-90, 0, (flip - 0.5) * 2);
        const pairs = sb.contrast_pairs || [
          { from: "豪门退婚", to: "Prenup Fallout" },
          { from: "隐姓继承人", to: "Undercover Heir" },
        ];
        const p = flip >= 0.5 ? (pairs[1] || pairs[0]) : pairs[0];
        document.getElementById("s5-cn-text").textContent = p.from;
        document.getElementById("s5-en-text").textContent = p.to;

        const enter = springOut(invLerp(0, 0.18, su));
        document.getElementById("s5-cn-card").style.transform = `perspective(1200px) rotateX(${rotX}deg) scale(${lerp(0.9, 1, enter)})`;
        document.getElementById("s5-en-card").style.transform = `perspective(1200px) rotateX(${rotX}deg) scale(${lerp(0.9, 1, enter)})`;
        document.getElementById("s5-beam-dot").style.top = `${lerp(-48, 104, (su * 3.2) % 1)}px`;
      } else {
        const lu = (su - 0.50) / 0.50;
        title.textContent = sb.fusion_title || "三版抽卡 · 合一成稿";
        sub.textContent = sb.fusion_sub || "锁定精华脉络 · 自动融合出稿";
        locStage.style.opacity = "0";
        rewStage.style.opacity = "1";

        const fan = springOut(invLerp(0, 0.24, lu));
        const pick = invLerp(0.24, 0.36, lu);
        const collide = easeInCubic(invLerp(0.40, 0.58, lu));
        const fused = document.getElementById("s5-fused-card");
        const shock = document.getElementById("s5-shockwave");

        if (collide < 1) {
          fused.style.opacity = "0";
          const angles = [-8, 0, 8];
          s5CardEls.forEach((c, idx) => {
            c.el.style.opacity = idx === 2 ? String(1 - pick) : "1";
            const targetX = 332 - c.baseX;
            const tx = idx < 2 ? lerp(0, targetX, collide) : 0;
            const ty = idx < 2 ? lerp(0, -18 * pick, fan) : lerp(0, 60, pick);
            const rot = lerp(0, angles[idx], fan) * (1 - collide);
            c.el.style.transform = `translate(${tx}px, ${ty}px) rotate(${rot}deg) scale(${lerp(0.86, 1, fan)})`;
            c.el.style.borderColor = idx < 2 && pick > 0.3 ? tk.accent : "rgba(255,255,255,0.2)";
            c.pick.style.opacity = idx < 2 && pick > 0.3 ? "1" : "0";
          });
        } else {
          s5CardEls.forEach((c) => { c.el.style.opacity = "0"; });
          const fSpring = springOut(invLerp(0.58, 0.78, lu));
          fused.style.opacity = "1";
          fused.style.transform = `scale(${lerp(0.75, 1.0, fSpring)})`;
        }

        const sw = invLerp(0.56, 0.84, lu);
        shock.style.opacity = sw > 0 && sw < 1 ? String((1 - sw) * 0.9) : "0";
        shock.style.transform = `scale(${lerp(0.4, 24, easeOutCubic(sw))})`;
      }

      const flash = document.getElementById("s5-flash");
      flash.style.background = tk.bg_light;
      flash.style.opacity = String(easeInCubic(invLerp(0.93, 1.0, su)));
      return;
    }

    // ===== SCENE 6: u in [10.5/14, 12/14] =====
    if (u < 12 / 14) {
      showOnly(6);
      const su = (u - 10.5 / 14) / (1.5 / 14);
      const beat = Math.min(2, Math.floor(su * 3));
      const bu = (su - beat / 3) * 3;
      const beats = sb.montage_beats || ["全链路工作台", "AI 润色", "团队共创"];

      const s6 = scenes[6];
      const stage = document.getElementById("s6-stage");
      const title = document.getElementById("s6-title");
      const startWrap = document.getElementById("s6-start-wrap");
      const startImg = document.getElementById("s6-start-img");
      const aiWrap = document.getElementById("s6-ai-wrap");
      const roomWrap = document.getElementById("s6-room-wrap");
      const roomWin = document.getElementById("s6-room-win");
      const roomImg = document.getElementById("s6-room-img");

      stage.style.transform = `scale(${lerp(0.90, 1.0, springOut(invLerp(0, 0.38, bu)))})`;
      title.textContent = beats[beat] || "";

      if (beat === 0) {
        s6.style.background = tk.bg_light;
        s6.style.color = tk.text_light;
        startWrap.style.display = "block";
        aiWrap.style.display = "none";
        roomWrap.style.display = "none";
        startWrap.style.transform = `perspective(1500px) rotateY(${lerp(-10, 3, easeOutCubic(bu))}deg) rotateX(${lerp(6, 0, easeOutCubic(bu))}deg)`;
        startImg.style.transform = `scale(${lerp(1.0, 1.22, easeInOutCubic(bu))})`;
      } else if (beat === 1) {
        s6.style.background = tk.bg_dark;
        s6.style.color = tk.text_dark;
        startWrap.style.display = "none";
        aiWrap.style.display = "block";
        roomWrap.style.display = "none";
      } else {
        s6.style.background = tk.bg_light;
        s6.style.color = tk.text_light;
        startWrap.style.display = "none";
        aiWrap.style.display = "none";
        roomWrap.style.display = "flex";
        roomWin.style.transform = `perspective(1500px) rotateY(${lerp(9, -2, easeOutCubic(bu))}deg) rotateX(${lerp(4, 0, easeOutCubic(bu))}deg)`;
        roomImg.style.transform = `scale(${lerp(1.0, 1.12, easeInOutCubic(bu))})`;
      }

      const iris = document.getElementById("s6-iris");
      iris.style.background = tk.bg_dark;
      iris.style.opacity = String(easeInCubic(invLerp(0.90, 1.0, su)));
      return;
    }

    // ===== SCENE 7: u in [12/14, 1.0] =====
    showOnly(7);
    const su = (u - 12 / 14) / (2 / 14);
    const s7 = scenes[7];
    s7.style.background = tk.bg_dark;
    s7.style.color = tk.text_dark;
    drawAurora("s7-aurora", t, 0.42);

    const logoBox = document.getElementById("s7-logo-box");
    logoBox.style.opacity = String(easeOutCubic(invLerp(0.04, 0.16, su)));
    logoBox.style.transform = `scale(${lerp(0.62, 1.0, springOut(invLerp(0.04, 0.24, su)))})`;
    document.getElementById("s7-sheen").style.transform = `translateX(${lerp(0, 560, invLerp(0.22, 0.46, su))}px) rotate(25deg)`;

    const bt = easeOutCubic(invLerp(0.15, 0.30, su));
    document.getElementById("s7-brand").style.opacity = String(bt);
    document.getElementById("s7-brand").style.transform = `translateY(${lerp(34, 0, bt)}px)`;

    const st = easeOutCubic(invLerp(0.24, 0.40, su));
    document.getElementById("s7-sub").style.opacity = String(st);
    document.getElementById("s7-sub").style.transform = `translateY(${lerp(26, 0, st)}px)`;

    document.getElementById("s7-tag").style.opacity = String(easeOutCubic(invLerp(0.36, 0.54, su)));
    document.getElementById("s7-fadeout").style.opacity = String(easeInOutCubic(invLerp(0.88, 1.0, su)));
  };

  window.loadProject = function loadProject(nextCfg) {
    if (nextCfg) {
      CFG = {
        aspect: nextCfg.aspect || CFG.aspect,
        style: nextCfg.style || CFG.style,
        storyboard: nextCfg.storyboard || CFG.storyboard,
      };
    }
    applyProjectDOM();
    return Promise.all([
      document.fonts.ready,
      heroImgObj.decode().catch(() => {}),
      ...Array.from(document.images).map((im) => im.decode().catch(() => {})),
    ]);
  };

  window.addEventListener("resize", applyAspectLayout);
  window.addEventListener("message", (ev) => {
    const msg = ev.data || {};
    if (msg.type === "loadProject") {
      window.loadProject(msg.payload).then(() => {
        window.renderAt(msg.frame || 0, msg.fps || 60);
      });
    } else if (msg.type === "renderFrame") {
      window.renderAt(msg.frame || 0, msg.fps || 60);
    }
  });

  window.readyPromise = window.loadProject(CFG).then(() => {
    window.renderAt(0, 60);
  });
})();
