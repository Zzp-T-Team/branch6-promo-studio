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
  const smoothstep = (a, b, v) => {
    const x = invLerp(a, b, v);
    return x * x * (3 - 2 * x);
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

  // ---------------- State ----------------
  let CFG = {
    aspect: "9:16",
    motion_options: {
      transition_override: "auto",
      fx_intensity: 1.0,
      spatial_satellites: true,
    },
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
        transition_pack: "apple-sculpt",
        opener_mode: "strobe-bloom",
        fx_intensity: 1.0,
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
  const fxCanvas = document.getElementById("fx-transition");
  const fxCtx = fxCanvas.getContext("2d");

  const BOUNDARIES = [2 / 14, 4 / 14, 6 / 14, 8 / 14, 10.5 / 14, 12 / 14];
  const TRANS_HW = 0.019;

  // ---------------- Responsive Aspect Geometry ----------------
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
    ["s2-win", "s3-win", "s4-real-win", "s6-start-win", "s6-room-win"].forEach((id) => {
      const el = document.getElementById(id);
      el.style.width = `${winW}px`;
      el.style.height = `${winH}px`;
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
    document.getElementById("s1-punch").style.fontSize = isLand ? "124px" : isSq ? "106px" : "146px";
    document.getElementById("s1-jit-word").style.fontSize = isLand ? "148px" : isSq ? "132px" : "172px";
    document.getElementById("s1-cin-line").style.fontSize = isLand ? "92px" : isSq ? "82px" : "104px";
    document.getElementById("s6-title").style.fontSize = isLand ? "66px" : isSq ? "64px" : "98px";
    document.getElementById("s7-brand").style.fontSize = isLand ? "116px" : isSq ? "112px" : "148px";

    // Bento & Scene headers safe margins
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
    document.getElementById("s4-header").style.top = isLand || isSq ? "112px" : "148px";
    document.getElementById("s5-header").style.top = isLand || isSq ? "112px" : "152px";
    document.getElementById("s5-loc-stage").style.inset = isLand || isSq ? "230px 96px 100px" : "280px 72px 140px";
    document.getElementById("s5-rew-stage").style.inset = isLand || isSq ? "230px 64px 96px" : "310px 64px 120px";

    // Swiss split responsiveness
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
  }

  // ---------------- Dynamic DOM Binding ----------------
  let s4Cards = [];
  let s5CardEls = [];
  let s1PillsEls = [];
  let s1CmdRows = [];
  const s3BarFills = [];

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

    const chrome = tk.chrome || "apple-glass";
    document.getElementById("overlay-hud").style.display = chrome === "linear-beam" ? "flex" : "none";
    document.getElementById("overlay-swiss").style.display = chrome === "swiss-grid" ? "block" : "none";
    document.getElementById("overlay-cinema").style.display = chrome === "cinema-scope" ? "block" : "none";

    const isSwiss = chrome === "swiss-grid";
    const isBeam = chrome === "linear-beam";
    const isJitter = chrome === "jitter-pop";
    const isAurora = chrome === "aurora-glass";
    const isCinema = chrome === "cinema-scope";
    const rad = isSwiss ? "4px" : isJitter ? "32px" : isAurora ? "36px" : "28px";
    const innerRad = isSwiss ? "2px" : isJitter ? "26px" : isAurora ? "32px" : "26px";

    document.querySelectorAll(".beam-shell").forEach((el) => {
      el.style.borderRadius = rad;
      el.style.background = isBeam
        ? "rgba(56,189,248,0.22)"
        : isSwiss
          ? "#0c0c0c"
          : isJitter
            ? "#09090b"
            : isCinema
              ? "rgba(224,159,62,0.26)"
              : "rgba(255,255,255,0.16)";
      el.style.padding = isSwiss ? "4px" : isJitter ? "6px" : isCinema ? "1.5px" : "2.5px";
      el.style.boxShadow = isSwiss
        ? "14px 14px 0px #0c0c0c"
        : isJitter
          ? "14px 14px 0px #09090b"
          : isCinema
            ? "0 42px 110px rgba(0,0,0,0.85), 0 0 64px rgba(224,159,62,0.16)"
            : "0 38px 100px rgba(0,0,0,0.38)";
    });
    document.querySelectorAll(".win-inner").forEach((el) => {
      el.style.borderRadius = innerRad;
    });
    document.querySelectorAll(".sat-win").forEach((el) => {
      el.style.borderRadius = isSwiss ? "4px" : isJitter ? "24px" : "22px";
      el.style.border = isSwiss
        ? "3px solid #0c0c0c"
        : isJitter
          ? "4px solid #09090b"
          : isBeam
            ? "1.5px solid rgba(56,189,248,0.34)"
            : isCinema
              ? "1px solid rgba(224,159,62,0.28)"
              : "1.5px solid rgba(255,255,255,0.18)";
      el.style.boxShadow = isSwiss
        ? "10px 10px 0px rgba(12,12,12,0.75)"
        : isJitter
          ? "10px 10px 0px #09090b"
          : "0 24px 60px rgba(0,0,0,0.45)";
    });
    document.querySelectorAll(".beam-spin").forEach((el) => {
      el.style.display = isBeam || isAurora ? "block" : "none";
      el.style.background = isBeam
        ? `conic-gradient(from 0deg, transparent 0deg, ${tk.grad_start} 55deg, ${tk.grad_end} 125deg, transparent 190deg)`
        : `conic-gradient(from 0deg, transparent 0deg, ${tk.grad_start} 70deg, ${tk.grad_mid} 140deg, ${tk.grad_end} 210deg, transparent 290deg)`;
    });
    document.querySelectorAll(".win-floor-glow").forEach((el) => {
      el.style.background = `radial-gradient(ellipse at center, ${hexToRgba(tk.accent, 0.34)} 0%, rgba(0,0,0,0) 72%)`;
    });
    document.querySelectorAll(".win-tag").forEach((el) => {
      if (isSwiss) {
        el.style.background = "#e63926";
        el.style.color = "#f4f1ea";
        el.style.borderRadius = "2px";
        el.style.border = "0";
      } else if (isJitter) {
        el.style.background = "#facc15";
        el.style.color = "#09090b";
        el.style.border = "3px solid #09090b";
        el.style.borderRadius = "999px";
      } else {
        el.style.background = "rgba(9,13,26,0.78)";
        el.style.color = "#f8fafc";
        el.style.border = `1px solid ${hexToRgba(tk.grad_start, 0.45)}`;
        el.style.borderRadius = "999px";
      }
    });

    // Vignette color for hero bust
    document.getElementById("s2-vignette").style.background =
      `radial-gradient(circle at 50% 48%, rgba(0,0,0,0) 40%, ${hexToRgba(tk.bg_dark, 0.72)} 64%, ${tk.bg_dark} 77%)`;

    // Bind Copy
    const bn = sb.brand_name || "有剧";
    const bs = sb.brand_subtitle || "AI 短剧创作台";
    const words = sb.strobe_words || ["看片", "拆剧", "改写", "仿写"];

    document.getElementById("s1-sw-brand").textContent = bn;
    document.getElementById("s1-aura-pill").textContent = `${bn} · ${bs}`;
    document.getElementById("s1-aura-pill").style.background = `linear-gradient(95deg, ${tk.grad_start}, ${tk.grad_mid}, ${tk.grad_end})`;
    document.getElementById("s1-subpill").textContent = `${bn} · ${bs}`;
    document.getElementById("s1-subpill").style.borderColor = hexToRgba(tk.grad_start, 0.42);

    const punch = sb.opener_punchline || "一步到位。";
    if (punch.length >= 3) {
      const mid = Math.floor(punch.length / 2);
      document.getElementById("s1-punch").innerHTML = `${punch.slice(0, mid)}<span class="grad-text">${punch.slice(mid)}</span>`;
    } else {
      document.getElementById("s1-punch").innerHTML = `<span class="grad-text">${punch}</span>`;
    }

    // Build Cmd+K rows for linear-obsidian
    const cmdList = document.getElementById("s1-cmd-list");
    cmdList.innerHTML = "";
    s1CmdRows = [];
    for (let i = 0; i < 4; i++) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex; align-items:center; justify-content:space-between; padding:18px 22px; border-radius:16px; border:1px solid transparent; transition:none;";
      row.innerHTML = `
        <div style="display:flex; align-items:center; gap:16px;">
          <span class="mono" style="font-size:20px; color:#38bdf8; font-weight:800;">0${i + 1}</span>
          <span style="font-size:34px; font-weight:800; color:#f8fafc;">${words[i] || `能力 ${i + 1}`}</span>
        </div>
        <span class="mono" style="font-size:18px; color:#94a3b8;">RUN MODULE →</span>`;
      cmdList.appendChild(row);
      s1CmdRows.push(row);
    }

    // Build Framer Floating Pills
    const pWrap = document.getElementById("s1-pills-wrap");
    pWrap.innerHTML = "";
    s1PillsEls = [];
    const pillGrads = [
      `linear-gradient(120deg, ${tk.grad_start}44, ${tk.grad_mid}33)`,
      `linear-gradient(120deg, ${tk.grad_mid}44, ${tk.grad_end}33)`,
      `linear-gradient(120deg, ${tk.grad_end}44, ${tk.grad_start}33)`,
      `linear-gradient(120deg, ${tk.grad_start}55, ${tk.grad_end}44)`,
    ];
    for (let i = 0; i < 4; i++) {
      const pl = document.createElement("div");
      pl.style.cssText = `padding:24px 58px; border-radius:999px; background:${pillGrads[i]}; border:2px solid rgba(255,255,255,0.34); box-shadow:0 24px 60px rgba(0,0,0,0.36); color:#ffffff; font-size:56px; font-weight:900; letter-spacing:0.04em; display:flex; align-items:center; gap:20px;`;
      pl.innerHTML = `<span class="mono" style="font-size:24px; opacity:0.78;">0${i + 1}</span><span>${words[i] || ""}</span>`;
      pWrap.appendChild(pl);
      s1PillsEls.push(pl);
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
    document.getElementById("s3-deliver-pill").style.background = isJitter ? "#facc15" : tk.accent;
    document.getElementById("s3-deliver-pill").style.color = isJitter ? "#09090b" : "#ffffff";
    document.getElementById("s3-deliver-pill").style.border = isJitter ? "4px solid #09090b" : "0";
    document.getElementById("s3-deliver-pill").style.boxShadow = isJitter ? "8px 8px 0 #09090b" : "0 18px 40px rgba(0,0,0,0.28)";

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
    const cardBg = cardDark ? "rgba(255,255,255,0.065)" : isSwiss ? "#ebe6dc" : isJitter ? "#ffffff" : "#f4f4f5";
    const cardTxt = cardDark ? "#ffffff" : "#09090b";
    const cardBorder = isSwiss
      ? "3px solid #0c0c0c"
      : isJitter
        ? "4px solid #09090b"
        : cardDark
          ? `1.5px solid ${hexToRgba(tk.grad_start, 0.28)}`
          : "1px solid rgba(15,23,42,0.08)";
    const visList = [
      `<svg width="100%" height="90" viewBox="0 0 540 110" style="margin-top:14px;"><path id="s4-arc" d="M 20 88 Q 150 80, 240 42 T 430 26 T 520 14" fill="none" stroke="${tk.grad_mid}" stroke-width="8" stroke-linecap="round" stroke-dasharray="600" stroke-dashoffset="600"/><circle cx="240" cy="42" r="9" fill="${tk.grad_start}"/><circle cx="520" cy="14" r="10" fill="${tk.accent}"/></svg>`,
      `<div style="margin-top:22px; font-size:48px; font-weight:900; color:${isJitter ? "#1d4ed8" : tk.accent}; line-height:1;">3s <span style="font-size:32px; color:${cardTxt};">反转</span></div>`,
      `<div style="margin-top:26px; display:flex; align-items:center; gap:14px;"><span style="width:32px; height:32px; border-radius:99px; background:${tk.accent};"></span><span style="width:32px; height:32px; border-radius:99px; background:${tk.grad_start};"></span><span style="width:32px; height:32px; border-radius:99px; background:${tk.grad_mid};"></span></div>`,
      `<svg width="100%" height="86" viewBox="0 0 360 110" style="margin-top:12px;"><circle cx="140" cy="55" r="34" fill="${hexToRgba(tk.grad_start, 0.18)}" stroke="${tk.grad_start}" stroke-width="5"/><circle cx="220" cy="55" r="34" fill="${hexToRgba(tk.grad_end, 0.18)}" stroke="${tk.grad_end}" stroke-width="5"/></svg>`,
      `<svg width="100%" height="86" viewBox="0 0 360 110" style="margin-top:12px;"><line x1="40" y1="55" x2="320" y2="55" stroke="rgba(128,128,128,0.4)" stroke-width="6" stroke-linecap="round"/><circle cx="70" cy="55" r="12" fill="${cardTxt}"/><circle cx="180" cy="55" r="12" fill="${tk.grad_mid}"/><circle cx="290" cy="55" r="14" fill="${tk.accent}"/></svg>`,
      `<svg width="100%" height="90" viewBox="0 0 360 110" style="margin-top:12px;"><path id="s4-wave" d="M 16 92 L 82 58 L 145 74 L 215 32 L 275 48 L 342 16" fill="none" stroke="${tk.grad_start}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="480" stroke-dashoffset="480"/><circle cx="342" cy="16" r="9" fill="${tk.accent}"/></svg>`,
    ];
    const spans = ["span 4", "span 2", "span 3", "span 3", "span 3", "span 3"];
    for (let i = 0; i < 6; i++) {
      const el = document.createElement("div");
      el.style.cssText = `grid-column:${spans[i]}; border-radius:${isSwiss ? "4px" : isJitter ? "24px" : "30px"}; background:${cardBg}; border:${cardBorder}; padding:26px 30px; color:${cardTxt}; opacity:0; overflow:hidden; box-shadow:${isJitter ? "8px 8px 0 #09090b" : "none"};`;
      el.innerHTML = `<div style="font-size:32px; font-weight:900;">${items[i] || `能力 ${i + 1}`}</div>${visList[i]}`;
      bentoEl.appendChild(el);
      s4Cards.push({ el, idx: i });
    }
    const exitEl = document.createElement("div");
    exitEl.style.cssText = `grid-column:span 6; border-radius:${isSwiss ? "4px" : isJitter ? "24px" : "30px"}; background:${isSwiss ? "#e63926" : isJitter ? "#facc15" : tk.bg_dark}; padding:28px 36px; color:${isJitter ? "#09090b" : "#ffffff"}; opacity:0; overflow:hidden; border:${isJitter ? "4px solid #09090b" : "1px solid rgba(255,255,255,0.16)"}; box-shadow:${isJitter ? "8px 8px 0 #09090b" : "none"};`;
    exitEl.innerHTML = `<div style="font-size:36px; font-weight:900;">${sb.bento_exit || "直通出海改编 →"}</div>`;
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
      const badgeTxtCol = isJitter && i === 0 ? "#09090b" : "#ffffff";
      d.style.cssText = `position:absolute; left:${fX[i]}px; top:40px; width:288px; height:380px; border-radius:${isSwiss ? "4px" : isJitter ? "28px" : "34px"}; background:rgba(255,255,255,0.08); border:${isJitter ? "4px solid #09090b" : "1.5px solid rgba(255,255,255,0.22)"}; box-shadow:${isJitter ? "10px 10px 0 #09090b" : "none"}; padding:32px; display:flex; flex-direction:column; justify-content:space-between;`;
      d.innerHTML = `<span style="align-self:flex-start; padding:8px 18px; border-radius:999px; background:${fCols[i]}; font-size:21px; font-weight:800; color:${badgeTxtCol};">方案 ${String.fromCharCode(65 + i)}</span>
        <div style="font-size:44px; font-weight:900; color:#fff; line-height:1.15;">${fCards[i] || `方案 ${i + 1}`}</div>
        <div class="s5-pick-badge" style="font-size:22px; font-weight:800; color:#86efac; opacity:0;">✓ 已选中</div>`;
      s5Wrap.appendChild(d);
      s5CardEls.push({ el: d, pick: d.querySelector(".s5-pick-badge"), baseX: fX[i] });
    }

    document.getElementById("s5-fused-badge").style.background = tk.accent;
    document.getElementById("s5-fused-badge").style.color = isJitter ? "#09090b" : "#ffffff";
    document.getElementById("s5-fused-title").textContent = sb.fusion_result || "爆款仿写正文";
    document.getElementById("s6-ai-text").textContent = sb.montage_ai_line || "台词张力，瞬间拉满";
    document.getElementById("s6-room-pill").textContent = `● ${sb.montage_room_pill || "实时协作 · 全团队同步"}`;

    document.getElementById("s7-brand").textContent = bn;
    document.getElementById("s7-sub").textContent = bs;
    document.getElementById("s7-tag").textContent = sb.tagline || "好剧本，更进一步。";

    // Assets + Satellite cross-population
    const a = sb.assets || {};
    const wel = a.ui_welcome || "./defaults/ui_welcome_dark.png";
    const doc = a.ui_docs || "./defaults/ui_docs_light.png";
    const brk = a.ui_breakdown || "./defaults/ui_breakdown_light.png";
    const srt = a.ui_start || "./defaults/ui_start_light.png";
    const rom = a.ui_room || "./defaults/ui_room_dark.png";

    heroImgObj.src = a.hero_image || "./defaults/ai-director-bust.webp";
    document.getElementById("s7-logo-img").src = a.brand_logo || "./defaults/brand-icon.webp";

    document.getElementById("s2-img").src = wel;
    document.getElementById("s2-sat-l-img").src = doc;
    document.getElementById("s2-sat-r-img").src = brk;

    document.getElementById("s3-img").src = doc;
    document.getElementById("s3-sat-l-img").src = wel;
    document.getElementById("s3-sat-r-img").src = srt;

    document.getElementById("s4-real-img").src = brk;
    document.getElementById("s4-sat-l-img").src = doc;
    document.getElementById("s4-sat-r-img").src = rom;

    document.getElementById("s6-start-img").src = srt;
    document.getElementById("s6-sat-l-img").src = wel;
    document.getElementById("s6-sat-r-img").src = rom;

    document.getElementById("s6-room-img").src = rom;
    document.getElementById("s6-room-sat-l-img").src = srt;
    document.getElementById("s6-room-sat-r-img").src = brk;

    applyAspectLayout();
  }

  // ---------------- 6 Procedural Atmospheric Shaders (#bg-canvas) ----------------
  function drawAtmosphere(shaderId, t, isDark, tk, intensity = 1.0) {
    bgCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (intensity <= 0.01) return;
    const W = STAGE_W;
    const H = STAGE_H;
    const cx = W * 0.5;
    const cy = H * 0.48;
    const alphaScale = clamp(intensity, 0.2, 1.6);

    if (shaderId === "apple-halo") {
      if (isDark) {
        // Apple Intelligence glowing angular halo ring + soft studio aura
        const ringR = Math.min(W, H) * 0.37;
        const cols = [tk.grad_start, tk.grad_mid, tk.grad_end, "#f59e0b"];
        cols.forEach((col, i) => {
          const ang = t * 0.65 + (i * Math.PI * 2) / cols.length;
          const bx = cx + Math.cos(ang) * ringR * 0.64;
          const by = cy + Math.sin(ang) * ringR * 0.64;
          const r = ringR * 1.12;
          const g = bgCtx.createRadialGradient(bx, by, 10, bx, by, r);
          g.addColorStop(0, hexToRgba(col, 0.24 * alphaScale));
          g.addColorStop(0.55, hexToRgba(col, 0.08 * alphaScale));
          g.addColorStop(1, "rgba(0,0,0,0)");
          bgCtx.fillStyle = g;
          bgCtx.beginPath();
          bgCtx.arc(bx, by, r, 0, Math.PI * 2);
          bgCtx.fill();
        });
        bgCtx.save();
        bgCtx.translate(cx, cy);
        bgCtx.rotate(t * 0.45);
        const cg = bgCtx.createConicGradient(0, 0, 0);
        cg.addColorStop(0, hexToRgba(tk.grad_start, 0.45 * alphaScale));
        cg.addColorStop(0.28, hexToRgba(tk.grad_mid, 0.48 * alphaScale));
        cg.addColorStop(0.56, hexToRgba(tk.grad_end, 0.45 * alphaScale));
        cg.addColorStop(0.82, hexToRgba("#38bdf8", 0.38 * alphaScale));
        cg.addColorStop(1, hexToRgba(tk.grad_start, 0.45 * alphaScale));
        bgCtx.strokeStyle = cg;
        bgCtx.lineWidth = 4;
        bgCtx.beginPath();
        bgCtx.arc(0, 0, ringR * 0.88, 0, Math.PI * 2);
        bgCtx.stroke();
        bgCtx.restore();
      } else {
        const g = bgCtx.createRadialGradient(cx, H * 0.24, 40, cx, cy, Math.max(W, H) * 0.72);
        g.addColorStop(0, "rgba(255,255,255,0.9)");
        g.addColorStop(0.65, hexToRgba(tk.grad_start, 0.06 * alphaScale));
        g.addColorStop(1, hexToRgba(tk.grad_mid, 0.08 * alphaScale));
        bgCtx.fillStyle = g;
        bgCtx.fillRect(0, 0, W, H);
      }
      return;
    }

    if (shaderId === "linear-grid3d") {
      // 3D Vanishing-point perspective floor grid + horizon cyan bloom + circuit pulses
      const horizY = H * 0.36;
      const vpX = cx;
      const hg = bgCtx.createRadialGradient(vpX, horizY, 10, vpX, horizY, W * 0.75);
      hg.addColorStop(0, hexToRgba(tk.grad_start, 0.22 * alphaScale));
      hg.addColorStop(0.45, hexToRgba(tk.grad_mid, 0.10 * alphaScale));
      hg.addColorStop(1, "rgba(0,0,0,0)");
      bgCtx.fillStyle = hg;
      bgCtx.fillRect(0, 0, W, H);

      bgCtx.save();
      bgCtx.beginPath();
      bgCtx.rect(0, horizY, W, H - horizY);
      bgCtx.clip();

      // Radiating meridians
      const cols = 14;
      bgCtx.lineWidth = 1.25;
      for (let i = -cols; i <= cols; i++) {
        const gx = vpX + i * (W * 0.14);
        const lg = bgCtx.createLinearGradient(vpX, horizY, gx, H);
        lg.addColorStop(0, hexToRgba(tk.grad_start, 0.03));
        lg.addColorStop(0.5, hexToRgba(tk.grad_start, 0.18 * alphaScale));
        lg.addColorStop(1, hexToRgba(tk.grad_mid, 0.24 * alphaScale));
        bgCtx.strokeStyle = lg;
        bgCtx.beginPath();
        bgCtx.moveTo(vpX, horizY);
        bgCtx.lineTo(gx, H + 40);
        bgCtx.stroke();
      }
      // Scrolling perspective horizontal lines
      const latCount = 14;
      const scroll = (t * 0.45) % 1;
      for (let k = 0; k < latCount; k++) {
        const z = (k + scroll) / latCount;
        const y = horizY + Math.pow(z, 2.25) * (H - horizY);
        bgCtx.strokeStyle = hexToRgba(tk.grad_start, (0.04 + z * 0.19) * alphaScale);
        bgCtx.beginPath();
        bgCtx.moveTo(0, y);
        bgCtx.lineTo(W, y);
        bgCtx.stroke();
      }
      // Circuit pulses shooting down grid lanes
      for (let p = 0; p < 5; p++) {
        const lane = (p - 2) * 2;
        const gx = vpX + lane * (W * 0.14);
        const pz = (t * 0.8 + p * 0.23) % 1;
        const y0 = horizY + Math.pow(pz, 2.1) * (H - horizY);
        const y1 = horizY + Math.pow(Math.min(1, pz + 0.11), 2.1) * (H - horizY);
        const x0 = lerp(vpX, gx, (y0 - horizY) / (H - horizY));
        const x1 = lerp(vpX, gx, (y1 - horizY) / (H - horizY));
        bgCtx.strokeStyle = p % 2 === 0 ? "#38bdf8" : "#a855f7";
        bgCtx.lineWidth = 3;
        bgCtx.beginPath();
        bgCtx.moveTo(x0, y0);
        bgCtx.lineTo(x1, y1);
        bgCtx.stroke();
      }
      bgCtx.restore();

      // Subtle upper vertical blueprint ticks
      bgCtx.strokeStyle = hexToRgba("#94a3b8", 0.06 * alphaScale);
      bgCtx.lineWidth = 1;
      for (let x = 54; x < W; x += 108) {
        bgCtx.beginPath();
        bgCtx.moveTo(x, 0);
        bgCtx.lineTo(x, horizY);
        bgCtx.stroke();
      }
      return;
    }

    if (shaderId === "swiss-editorial") {
      // Crisp DIA Studio / Bauhaus architectural grid & oversized sliding index glyph
      const ruleCol = isDark ? "rgba(244,241,234,0.11)" : "rgba(12,12,12,0.09)";
      bgCtx.strokeStyle = ruleCol;
      bgCtx.lineWidth = 1.5;
      [W * 0.34, W * 0.67].forEach((x) => {
        bgCtx.beginPath();
        bgCtx.moveTo(x, 94);
        bgCtx.lineTo(x, H - 94);
        bgCtx.stroke();
      });
      [H * 0.28, H * 0.64].forEach((y) => {
        bgCtx.beginPath();
        bgCtx.moveTo(48, y);
        bgCtx.lineTo(W - 48, y);
        bgCtx.stroke();
      });
      // Sliding giant low-contrast numeral watermark
      bgCtx.save();
      bgCtx.font = `900 ${Math.round(Math.min(W, H) * 0.55)}px sans-serif`;
      bgCtx.fillStyle = isDark ? "rgba(244,241,234,0.04)" : "rgba(12,12,12,0.045)";
      const shiftX = Math.sin(t * 0.45) * 45;
      bgCtx.fillText("07", W * 0.56 + shiftX, H * 0.84);
      bgCtx.restore();
      // Crisp Vermilion registration corner squares
      bgCtx.fillStyle = hexToRgba(tk.accent, 0.85 * clamp(alphaScale, 0.5, 1));
      bgCtx.fillRect(48, H - 114, 20, 20);
      bgCtx.fillRect(W - 68, H - 114, 20, 20);
      return;
    }

    if (shaderId === "framer-silk") {
      // Multi-layered flowing sinusoidal silk ribbons + iridescent 3D glass orbs
      const cols = [tk.grad_start, tk.grad_mid, tk.grad_end];
      for (let r = 0; r < 3; r++) {
        const yBase = H * (0.28 + r * 0.22);
        const amp = 110 + r * 32;
        bgCtx.beginPath();
        bgCtx.moveTo(0, H);
        bgCtx.lineTo(0, yBase);
        for (let x = 0; x <= W; x += 48) {
          const y = yBase + Math.sin(x * 0.0042 + t * (0.9 + r * 0.22) + r * 1.4) * amp;
          bgCtx.lineTo(x, y);
        }
        bgCtx.lineTo(W, H);
        bgCtx.closePath();
        const rg = bgCtx.createLinearGradient(0, yBase - amp, W, yBase + amp * 2.2);
        const baseAl = isDark ? 0.22 : 0.14;
        rg.addColorStop(0, hexToRgba(cols[r], baseAl * alphaScale));
        rg.addColorStop(0.5, hexToRgba(cols[(r + 1) % 3], baseAl * 0.7 * alphaScale));
        rg.addColorStop(1, "rgba(0,0,0,0)");
        bgCtx.fillStyle = rg;
        bgCtx.fill();
      }
      // 4 Iridescent Glass Orbs with top-left specular highlights
      const orbs = [
        [0.18, 0.22, 130, 0],
        [0.84, 0.30, 165, 1],
        [0.20, 0.78, 150, 2],
        [0.82, 0.74, 115, 0],
      ];
      orbs.forEach(([ox, oy, rad, ci], idx) => {
        const bx = ox * W + Math.cos(t * 0.7 + idx * 1.7) * 44;
        const by = oy * H + Math.sin(t * 0.6 + idx * 1.9) * 38;
        const og = bgCtx.createRadialGradient(bx - rad * 0.32, by - rad * 0.32, rad * 0.06, bx, by, rad);
        og.addColorStop(0, hexToRgba("#ffffff", (isDark ? 0.34 : 0.55) * alphaScale));
        og.addColorStop(0.35, hexToRgba(cols[ci], (isDark ? 0.28 : 0.22) * alphaScale));
        og.addColorStop(1, "rgba(0,0,0,0)");
        bgCtx.fillStyle = og;
        bgCtx.beginPath();
        bgCtx.arc(bx, by, rad, 0, Math.PI * 2);
        bgCtx.fill();
      });
      return;
    }

    if (shaderId === "cinema-godrays") {
      // Volumetric diagonal spotlights + warm golden floating cinema bokeh dust
      for (let s = 0; s < 2; s++) {
        const sway = Math.sin(t * (0.42 + s * 0.18) + s * 2.1) * (W * 0.18);
        const topX = W * (s === 0 ? 0.28 : 0.72) + sway * 0.3;
        const botX = cx + sway + (s === 0 ? -180 : 180);
        const beamW = W * 0.38;
        const g = bgCtx.createLinearGradient(topX, 0, botX, H * 0.92);
        g.addColorStop(0, hexToRgba(tk.grad_start, 0.17 * alphaScale));
        g.addColorStop(0.55, hexToRgba(tk.accent, 0.08 * alphaScale));
        g.addColorStop(1, "rgba(0,0,0,0)");
        bgCtx.fillStyle = g;
        bgCtx.beginPath();
        bgCtx.moveTo(topX - beamW * 0.22, 0);
        bgCtx.lineTo(topX + beamW * 0.22, 0);
        bgCtx.lineTo(botX + beamW * 0.85, H);
        bgCtx.lineTo(botX - beamW * 0.85, H);
        bgCtx.closePath();
        bgCtx.fill();
      }
      // 28 deterministic drifting golden motes
      for (let m = 0; m < 28; m++) {
        const seed = (m * 73 + 19) % 100;
        const px = ((seed / 100) * W + Math.sin(t * 0.4 + m) * 28) % W;
        const py = ((m * 197 + t * (26 + (m % 5) * 8)) % (H - 220)) + 110;
        const r = 2.0 + (m % 4) * 1.4;
        const al = (0.14 + 0.25 * Math.sin(t * 1.4 + m)) * alphaScale;
        if (al <= 0) continue;
        bgCtx.fillStyle = hexToRgba(m % 3 === 0 ? "#fde68a" : "#e09f3e", al);
        bgCtx.beginPath();
        bgCtx.arc(px, py, r, 0, Math.PI * 2);
        bgCtx.fill();
      }
      return;
    }

    if (shaderId === "jitter-marquee") {
      // Diagonal scrolling kinetic marquee tape + pop starbursts
      const bn = (CFG.storyboard.brand_name || "YOUJU").toUpperCase();
      const tapeTxt = `${bn} · LIVE 60FPS · STUDIO · LAUNCH · `;
      bgCtx.save();
      bgCtx.translate(cx, cy);
      bgCtx.rotate(-0.21);
      bgCtx.font = "900 54px sans-serif";
      const bandColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(29,78,216,0.075)";
      bgCtx.fillStyle = bandColor;
      const offset = (t * 140) % 680;
      for (let row = -5; row <= 5; row++) {
        if (Math.abs(row) % 2 === 1) continue;
        const y = row * 240;
        const dir = row % 4 === 0 ? 1 : -1;
        bgCtx.fillText((tapeTxt + tapeTxt + tapeTxt).slice(0, 64), -1200 + dir * offset, y);
      }
      bgCtx.restore();

      // Pop-art 4-point starbursts at balanced corners
      const stars = [
        [W * 0.14, H * 0.16, 36, tk.grad_start],
        [W * 0.87, H * 0.22, 28, tk.grad_mid],
        [W * 0.15, H * 0.82, 30, tk.grad_end],
        [W * 0.86, H * 0.84, 38, tk.grad_start],
      ];
      stars.forEach(([sx, sy, sr, scol], idx) => {
        bgCtx.save();
        bgCtx.translate(sx, sy);
        bgCtx.rotate(t * 1.1 + idx);
        const s = 0.85 + 0.18 * Math.sin(t * 4.5 + idx);
        bgCtx.scale(s, s);
        bgCtx.fillStyle = hexToRgba(scol, 0.72 * clamp(alphaScale, 0.4, 1));
        bgCtx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4;
          const rad = k % 2 === 0 ? sr : sr * 0.34;
          const x = Math.cos(ang) * rad;
          const y = Math.sin(ang) * rad;
          if (k === 0) bgCtx.moveTo(x, y);
          else bgCtx.lineTo(x, y);
        }
        bgCtx.closePath();
        bgCtx.fill();
        bgCtx.restore();
      });
    }
  }

  // ---------------- 6 Signature Scene Transition Engine (#fx-transition) ----------------
  function drawTransition(pack, cutIdx, p, tk) {
    fxCanvas.style.display = "block";
    fxCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    const W = STAGE_W;
    const H = STAGE_H;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const maxR = Math.hypot(cx, cy) + 24;

    if (pack === "apple-sculpt") {
      const mode = cutIdx % 3;
      const fillCol = cutIdx % 2 === 0 ? tk.bg_dark : tk.bg_light;
      if (mode === 0) {
        // Apple Optical Iris + Glowing Apple Intelligence Halo Rim (100% opaque across p in [0.45, 0.55])
        const inP = easeInOutCubic(invLerp(0.0, 0.45, p));
        const outP = easeInOutCubic(invLerp(0.55, 1.0, p));
        const rOuter = lerp(0, maxR, inP);
        const rInner = lerp(0, maxR, outP);
        fxCtx.fillStyle = fillCol;
        fxCtx.beginPath();
        fxCtx.arc(cx, cy, rOuter, 0, Math.PI * 2);
        if (rInner > 0) fxCtx.arc(cx, cy, rInner, 0, Math.PI * 2, true);
        fxCtx.fill("evenodd");
        const ringR = p < 0.5 ? rOuter : rInner;
        if (ringR > 6 && ringR < maxR - 6) {
          const cg = fxCtx.createConicGradient(p * 4, cx, cy);
          cg.addColorStop(0, tk.grad_start);
          cg.addColorStop(0.35, tk.grad_mid);
          cg.addColorStop(0.7, tk.grad_end);
          cg.addColorStop(1, tk.grad_start);
          fxCtx.strokeStyle = cg;
          fxCtx.lineWidth = 14;
          fxCtx.beginPath();
          fxCtx.arc(cx, cy, ringR, 0, Math.PI * 2);
          fxCtx.stroke();
        }
      } else if (mode === 1) {
        // Expanding Sculpted Rounded Card Wipe (full coverage p in [0.46, 0.54])
        const q = p < 0.5 ? easeInOutCubic(invLerp(0, 0.46, p)) : 1 - easeInOutCubic(invLerp(0.54, 1.0, p));
        const cw = lerp(120, W, q);
        const ch = lerp(120, H, q);
        const rad = lerp(56, 0, clamp(q * 1.15));
        fxCtx.fillStyle = fillCol;
        fxCtx.beginPath();
        fxCtx.roundRect(cx - cw / 2, cy - ch / 2, cw, ch, rad);
        fxCtx.fill();
      } else {
        // Directional Whip Curtain + Luminous Streak
        const x0 = p < 0.5 ? lerp(-W, 0, easeInOutCubic(invLerp(0, 0.46, p))) : lerp(0, W, easeInOutCubic(invLerp(0.54, 1.0, p)));
        fxCtx.fillStyle = fillCol;
        fxCtx.fillRect(x0, 0, W, H);
        const edgeX = p < 0.5 ? x0 + W : x0;
        const sg = fxCtx.createLinearGradient(edgeX - 40, 0, edgeX + 40, 0);
        sg.addColorStop(0, "rgba(0,0,0,0)");
        sg.addColorStop(0.5, hexToRgba(tk.grad_start, 0.75));
        sg.addColorStop(1, "rgba(0,0,0,0)");
        fxCtx.fillStyle = sg;
        fxCtx.fillRect(edgeX - 40, 0, 80, H);
      }
      return;
    }

    if (pack === "linear-laser") {
      // High-luminance Neon Laser Scanline Curtain (vertical on even cuts, horizontal on odd)
      const isHoriz = cutIdx % 2 === 0;
      if (isHoriz) {
        const lead = p < 0.5 ? lerp(0, W, easeInOutCubic(invLerp(0, 0.46, p))) : W;
        const trail = p > 0.5 ? lerp(0, W, easeInOutCubic(invLerp(0.54, 1.0, p))) : 0;
        if (lead > trail) {
          fxCtx.fillStyle = "#05070e";
          fxCtx.fillRect(trail, 0, lead - trail, H);
          const scanX = p < 0.5 ? lead : trail;
          const lg = fxCtx.createLinearGradient(scanX - 54, 0, scanX + 54, 0);
          lg.addColorStop(0, "rgba(56,189,248,0)");
          lg.addColorStop(0.5, "#38bdf8");
          lg.addColorStop(1, "rgba(168,85,247,0)");
          fxCtx.fillStyle = lg;
          fxCtx.fillRect(scanX - 54, 0, 108, H);
          fxCtx.fillStyle = "#ffffff";
          fxCtx.fillRect(scanX - 2, 0, 4, H);
        }
      } else {
        const lead = p < 0.5 ? lerp(0, H, easeInOutCubic(invLerp(0, 0.46, p))) : H;
        const trail = p > 0.5 ? lerp(0, H, easeInOutCubic(invLerp(0.54, 1.0, p))) : 0;
        if (lead > trail) {
          fxCtx.fillStyle = "#05070e";
          fxCtx.fillRect(0, trail, W, lead - trail);
          const scanY = p < 0.5 ? lead : trail;
          const lg = fxCtx.createLinearGradient(0, scanY - 48, 0, scanY + 48);
          lg.addColorStop(0, "rgba(56,189,248,0)");
          lg.addColorStop(0.5, "#38bdf8");
          lg.addColorStop(1, "rgba(168,85,247,0)");
          fxCtx.fillStyle = lg;
          fxCtx.fillRect(0, scanY - 48, W, 96);
          fxCtx.fillStyle = "#ffffff";
          fxCtx.fillRect(0, scanY - 2, W, 4);
        }
      }
      return;
    }

    if (pack === "swiss-shutter") {
      // 5-Column Staggered Bauhaus Shutter Blinds (guaranteed 100% solid at p in [0.46, 0.54])
      const cols = ["#e63926", "#0c0c0c", "#f4f1ea", "#0c0c0c", "#e63926"];
      const staggers = [0.0, 0.08, 0.03, 0.1, 0.05];
      const cw = W / 5;
      for (let i = 0; i < 5; i++) {
        const st = staggers[i];
        const inQ = easeInOutCubic(invLerp(st, 0.45, p));
        const outQ = easeInOutCubic(invLerp(0.55 + st, 1.0, p));
        const top = outQ * H;
        const bot = inQ * H;
        if (bot > top) {
          fxCtx.fillStyle = cols[i];
          fxCtx.fillRect(Math.floor(i * cw) - 1, top, Math.ceil(cw) + 2, bot - top);
        }
      }
      return;
    }

    if (pack === "aurora-liquid") {
      // 3-Layer Diagonal Silk Wave Sweep (drawn lead-to-trail so all 3 silk hues cascade visibly)
      const diag = W + H;
      const reach = p < 0.5 ? easeInOutCubic(invLerp(0.0, 0.45, p)) * diag : diag;
      const clear = p > 0.5 ? easeInOutCubic(invLerp(0.55, 1.0, p)) * diag : 0;
      if (reach > clear) {
        const waveSpecs = [
          { offset: 90, c0: tk.grad_start, c1: tk.grad_mid, amp: 52 },
          { offset: 0, c0: tk.grad_mid, c1: tk.grad_end, amp: 44 },
          { offset: -110, c0: tk.grad_end, c1: "#ffffff", amp: 36 },
        ];
        waveSpecs.forEach((ws, wi) => {
          const leadPos = clamp(reach + ws.offset, 0, diag + 120);
          const tailPos = clamp(clear + ws.offset * 0.6, 0, diag);
          if (leadPos <= tailPos) return;
          const lg = fxCtx.createLinearGradient(0, 0, W, H);
          lg.addColorStop(0, ws.c0);
          lg.addColorStop(1, ws.c1);
          fxCtx.fillStyle = lg;
          fxCtx.beginPath();
          fxCtx.moveTo(0, clamp(leadPos, 0, H));
          for (let x = 0; x <= W; x += 48) {
            const wOff = Math.sin(x * 0.0085 + wi * 1.7 + p * 7) * (p >= 0.43 && p <= 0.57 ? 0 : ws.amp);
            fxCtx.lineTo(x, clamp(leadPos - x * (H / W) + wOff, 0, H));
          }
          fxCtx.lineTo(W, clamp(leadPos - H + 120, 0, H));
          for (let x = W; x >= 0; x -= 48) {
            const wOff = Math.cos(x * 0.0085 + wi * 1.2 + p * 7) * (p >= 0.43 && p <= 0.57 ? 0 : ws.amp * 0.8);
            fxCtx.lineTo(x, clamp(tailPos - x * (H / W) + wOff, 0, H));
          }
          fxCtx.closePath();
          fxCtx.fill();
        });
        if (p >= 0.45 && p <= 0.55) {
          const midG = fxCtx.createLinearGradient(0, 0, W, H);
          midG.addColorStop(0, tk.grad_start);
          midG.addColorStop(0.5, tk.grad_mid);
          midG.addColorStop(1, tk.grad_end);
          fxCtx.fillStyle = midG;
          fxCtx.fillRect(0, 0, W, H);
        }
      }
      return;
    }

    if (pack === "cinema-anamorphic") {
      // Deep velvet dip-to-black + horizontal anamorphic amber optical flare
      const veilA = p < 0.5 ? easeOutCubic(invLerp(0.0, 0.36, p)) : 1 - easeInCubic(invLerp(0.64, 1.0, p));
      fxCtx.fillStyle = `rgba(5,5,7,${veilA})`;
      fxCtx.fillRect(0, 0, W, H);

      const flareP = Math.sin(p * Math.PI);
      if (flareP > 0.05) {
        const streakW = W * lerp(0.35, 1.35, flareP);
        const lg = fxCtx.createLinearGradient(cx - streakW * 0.5, cy, cx + streakW * 0.5, cy);
        lg.addColorStop(0, "rgba(224,159,62,0)");
        lg.addColorStop(0.3, `rgba(224,159,62,${0.55 * flareP})`);
        lg.addColorStop(0.5, `rgba(255,250,235,${0.98 * flareP})`);
        lg.addColorStop(0.7, `rgba(224,159,62,${0.55 * flareP})`);
        lg.addColorStop(1, "rgba(224,159,62,0)");
        fxCtx.fillStyle = lg;
        fxCtx.fillRect(cx - streakW * 0.5, cy - 14 * flareP, streakW, 28 * flareP);

        const rg = fxCtx.createRadialGradient(cx, cy, 4, cx, cy, 260 * flareP);
        rg.addColorStop(0, `rgba(255,245,215,${0.82 * flareP})`);
        rg.addColorStop(0.35, `rgba(224,159,62,${0.36 * flareP})`);
        rg.addColorStop(1, "rgba(0,0,0,0)");
        fxCtx.fillStyle = rg;
        fxCtx.beginPath();
        fxCtx.arc(cx, cy, 260 * flareP, 0, Math.PI * 2);
        fxCtx.fill();
      }
      return;
    }

    if (pack === "jitter-slash") {
      // 4-Band 24° Diagonal Dopamine Slash Wipe (solid full screen at p in [0.46, 0.54])
      const diag = Math.hypot(W, H) + 120;
      const bandColors = ["#1d4ed8", "#facc15", "#f43f5e", "#fffdf7"];
      const staggers = [0.0, 0.07, 0.03, 0.09];
      fxCtx.save();
      fxCtx.translate(cx, cy);
      fxCtx.rotate(-0.42);
      const bandH = diag / 4 + 48;
      for (let i = 0; i < 4; i++) {
        const y0 = -diag * 0.5 + i * (diag / 4) - 24;
        const st = staggers[i];
        const inQ = easeInOutCubic(invLerp(st, 0.45, p));
        const outQ = easeInOutCubic(invLerp(0.55 + st, 1.0, p));
        const xStart = lerp(-diag, diag, outQ);
        const xEnd = lerp(-diag, diag, inQ);
        if (xEnd > xStart) {
          fxCtx.fillStyle = bandColors[i];
          fxCtx.fillRect(xStart, y0, xEnd - xStart, bandH);
          fxCtx.strokeStyle = "#09090b";
          fxCtx.lineWidth = 6;
          fxCtx.strokeRect(xStart, y0, xEnd - xStart, bandH);
        }
      }
      fxCtx.restore();
    }
  }

  // ---------------- 3D Spatial Satellites Helper ----------------
  function positionSatellites(satLId, satRId, enterP, orbitP, chrome) {
    const showSat = CFG.motion_options?.spatial_satellites !== false;
    const sl = document.getElementById(satLId);
    const sr = document.getElementById(satRId);
    if (!sl || !sr) return;
    if (!showSat) {
      sl.style.display = "none";
      sr.style.display = "none";
      return;
    }
    sl.style.display = "block";
    sr.style.display = "block";
    const isLand = CFG.aspect === "16:9";
    const isSq = CFG.aspect === "1:1";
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
    el.style.transform = `translateY(${lerp(114, 0, easeOutCubic(clamp(p)))}%)`;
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
  function setCursor(x, y, visible, clickT = -1, accent = "#d94e2a") {
    if (!visible) {
      cursorSvg.style.opacity = "0";
      cursorRipple.style.opacity = "0";
      return;
    }
    const s = clickT >= 0 && clickT < 0.16 ? lerp(1, 0.74, Math.sin((clickT / 0.16) * Math.PI)) : 1;
    cursorSvg.style.opacity = "1";
    cursorSvg.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    cursorRipple.style.borderColor = accent;
    if (clickT >= 0 && clickT < 0.45) {
      const rp = clamp(clickT / 0.45);
      cursorRipple.style.left = `${x + 6}px`;
      cursorRipple.style.top = `${y + 6}px`;
      cursorRipple.style.opacity = `${(1 - rp) * 0.95}`;
      cursorRipple.style.transform = `scale(${lerp(0.25, 1.75, easeOutCubic(rp))})`;
    } else {
      cursorRipple.style.opacity = "0";
    }
  }

  // ---------------- Scene 1 Multi-Mode Opener ----------------
  function renderScene1Opener(su, tk, sb, t) {
    const mode = tk.opener_mode || "strobe-bloom";
    const words = sb.strobe_words || ["看片", "拆剧", "改写", "仿写"];
    const wStrobe = document.getElementById("s1-strobe-wrap");
    const wCmd = document.getElementById("s1-cmd-wrap");
    const wSwiss = document.getElementById("s1-swiss-wrap");
    const wPills = document.getElementById("s1-pills-wrap");
    const wCin = document.getElementById("s1-cinema-wrap");
    const wJit = document.getElementById("s1-jitter-wrap");
    const col = document.getElementById("s1-collapse");
    const pill = document.getElementById("s1-aura-pill");
    const beam = document.getElementById("s1-beam");
    const lock = document.getElementById("s1-lockup");
    const stage = document.getElementById("stage");

    [wStrobe, wCmd, wSwiss, wPills, wCin, wJit, col, lock].forEach((el) => {
      el.style.display = "none";
    });
    beam.style.opacity = "0";

    const beat = Math.min(3, Math.floor(su / 0.135));
    const bu = (su - beat * 0.135) / 0.135;

    if (su < 0.54) {
      if (mode === "command-k") {
        stage.style.background = tk.bg_dark;
        stage.style.color = tk.text_dark;
        wCmd.style.display = "flex";
        const box = document.getElementById("s1-cmd-box");
        const qWord = words[beat] || words[0];
        const charCnt = Math.max(1, Math.ceil(clamp(bu * 2.2) * qWord.length));
        document.getElementById("s1-cmd-query").textContent = qWord.slice(0, charCnt);
        document.getElementById("s1-cmd-caret").style.opacity = Math.sin(t * 14) > 0 ? "1" : "0.15";
        s1CmdRows.forEach((row, idx) => {
          const active = idx === beat;
          row.style.background = active ? "rgba(56,189,248,0.14)" : "transparent";
          row.style.borderColor = active ? "rgba(56,189,248,0.48)" : "transparent";
          row.style.opacity = idx <= beat ? "1" : "0.35";
        });
        box.style.transform = `scale(${lerp(0.92, 1.0, springOut(invLerp(0, 0.16, su)))})`;
      } else if (mode === "swiss-split") {
        const isDark = beat % 2 === 1;
        stage.style.background = isDark ? tk.bg_dark : tk.bg_light;
        stage.style.color = isDark ? tk.text_dark : tk.text_light;
        wSwiss.style.display = "block";
        document.getElementById("s1-sw-num").textContent = `0${beat + 1}`;
        document.getElementById("s1-sw-word").textContent = words[beat] || "";
        document.getElementById("s1-sw-word").style.color = isDark ? tk.text_dark : tk.text_light;
        revealMatte("s1-sw-word", invLerp(0, 0.52, bu));
      } else if (mode === "aurora-pill") {
        stage.style.background = tk.bg_dark;
        stage.style.color = tk.text_dark;
        wPills.style.display = "flex";
        s1PillsEls.forEach((pl, i) => {
          const p = invLerp(i * 0.10, i * 0.10 + 0.22, su);
          pl.style.opacity = String(easeOutCubic(p));
          const drift = Math.sin(t * 2.2 + i * 1.4) * 14;
          pl.style.transform = `translateX(${drift}px) scale(${lerp(0.65, 1.0, springOut(p))})`;
        });
      } else if (mode === "cinema-letterbox") {
        stage.style.background = tk.bg_dark;
        stage.style.color = tk.text_dark;
        wCin.style.display = "flex";
        const firstHalf = su < 0.28;
        const cu = firstHalf ? invLerp(0, 0.28, su) : invLerp(0.28, 0.54, su);
        const line = document.getElementById("s1-cin-line");
        line.textContent = firstHalf ? `${words[0]} · ${words[1]}` : `${words[2]} · ${words[3]}`;
        line.style.letterSpacing = `${lerp(0.06, 0.26, cu)}em`;
        line.style.transform = `scale(${lerp(0.93, 1.05, cu)})`;
        line.style.opacity = String(easeOutCubic(invLerp(0, 0.25, cu)) * (1 - easeInCubic(invLerp(0.84, 1.0, cu))));
      } else if (mode === "jitter-pop") {
        const bgPalette = ["#1d4ed8", "#facc15", "#f43f5e", "#fffdf7"];
        const fgPalette = ["#ffffff", "#09090b", "#ffffff", "#09090b"];
        stage.style.background = bgPalette[(beat + 1) % 4];
        stage.style.color = fgPalette[(beat + 1) % 4];
        wJit.style.display = "flex";
        const card = document.getElementById("s1-jit-card");
        card.style.background = bgPalette[beat];
        card.style.color = fgPalette[beat];
        document.getElementById("s1-jit-badge").textContent = `STEP 0${beat + 1}`;
        document.getElementById("s1-jit-word").textContent = words[beat] || "";
        const [sx, sy] = squash(bu);
        const rot = beat % 2 === 0 ? -4.5 : 4.5;
        const sc = lerp(0.72, 1.0, springOut(invLerp(0, 0.55, bu)));
        card.style.transform = `rotate(${rot}deg) scale(${sc * sx}, ${sc * sy})`;
      } else {
        // Default Apple strobe-bloom
        const isLight = beat % 2 === 1;
        stage.style.background = isLight ? tk.bg_light : tk.bg_dark;
        stage.style.color = isLight ? tk.text_light : tk.text_dark;
        wStrobe.style.display = "flex";
        const giant = document.getElementById("s1-giant-word");
        giant.style.color = isLight ? tk.text_light : tk.text_dark;
        giant.textContent = words[beat] || "";
        const sc = lerp(2.15, 1.0, springOut(invLerp(0, 0.62, bu)));
        giant.style.transform = `scale(${sc})`;
      }
      return;
    }

    if (su < 0.74) {
      stage.style.background = tk.bg_dark;
      stage.style.color = tk.text_dark;
      col.style.display = "flex";
      const cu = invLerp(0.54, 0.70, su);
      pill.style.transform = `scale(${lerp(0.6, 1.04, springOut(cu))})`;
      pill.style.opacity = String(easeOutCubic(invLerp(0.54, 0.60, su)));
      const buBeam = invLerp(0.64, 0.74, su);
      beam.style.opacity = buBeam > 0 && buBeam < 1 ? String(Math.sin(buBeam * Math.PI)) : "0";
      beam.style.transform = `translateX(${lerp(-700, 700, buBeam)}px) scaleY(${lerp(0.6, 2.6, Math.sin(buBeam * Math.PI))})`;
      return;
    }

    stage.style.background = tk.bg_dark;
    stage.style.color = tk.text_dark;
    lock.style.display = "flex";
    const lu = invLerp(0.74, 0.88, su);
    revealMatte("s1-punch", lu);
    lock.style.opacity = String(easeOutCubic(invLerp(0.74, 0.82, su)));
    lock.style.transform = `scale(${lerp(0.92, 1.04, easeOutCubic(invLerp(0.74, 1.0, su)))})`;
  }

  // ---------------- Main Render Loop ----------------
  window.renderAt = function renderAt(frame, fps = 60) {
    const dur = Number(CFG.style.duration_sec) || 26.25;
    const t = clamp(frame / fps, 0, dur);
    const u = t / dur;
    const tk = CFG.style.tokens;
    const sb = CFG.storyboard;
    const mo = CFG.motion_options || {};
    const chrome = tk.chrome || "apple-glass";
    const shaderId = tk.bg_shader || "apple-halo";
    const transOverride = mo.transition_override && mo.transition_override !== "auto" ? mo.transition_override : null;
    const transitionPack = transOverride || tk.transition_pack || "apple-sculpt";
    const fxIntensity = Number(mo.fx_intensity ?? tk.fx_intensity ?? 1.0);
    const stage = document.getElementById("stage");

    setCursor(0, 0, false);

    const sceneIdx =
      u < 2 / 14 ? 1 : u < 4 / 14 ? 2 : u < 6 / 14 ? 3 : u < 8 / 14 ? 4 : u < 10.5 / 14 ? 5 : u < 12 / 14 ? 6 : 7;

    document.getElementById("hud-left").textContent = `${CFG.style.id.toUpperCase()} // 0${sceneIdx}`;
    document.getElementById("hud-right").textContent = `${(Math.round(t * 10) / 10).toFixed(1)}s · 60FPS`;
    document.getElementById("swiss-idx").textContent = `NO. 0${sceneIdx}`;
    document.getElementById("swiss-tag").textContent = `${(sb.brand_name || "YOUJU").toUpperCase()} EDITION`;

    document.querySelectorAll(".beam-spin").forEach((el) => {
      el.style.transform = `rotate(${t * 88}deg)`;
    });

    // Determine scene darkness for atmosphere contrast
    let sceneIsDark = sceneIdx === 1 || sceneIdx === 2 || sceneIdx === 5 || sceneIdx === 7;
    if (sceneIdx === 3 || sceneIdx === 4) {
      sceneIsDark = tk.bg_light.startsWith("#0") || tk.bg_light.startsWith("#1");
    } else if (sceneIdx === 6) {
      const su6 = (u - 10.5 / 14) / (1.5 / 14);
      const beat6 = Math.min(2, Math.floor(su6 * 3));
      sceneIsDark = beat6 === 1 ? true : tk.bg_light.startsWith("#0") || tk.bg_light.startsWith("#1");
    }

    const overlaySwiss = document.getElementById("overlay-swiss");
    overlaySwiss.style.color = sceneIsDark ? tk.text_dark : tk.text_light;

    // ===== SCENE 1 =====
    if (u < 2 / 14) {
      showOnly(1);
      const su = u / (2 / 14);
      renderScene1Opener(su, tk, sb, t);
      const s1Dark = stage.style.background === tk.bg_dark || tk.opener_mode === "command-k" || tk.opener_mode === "aurora-pill" || tk.opener_mode === "cinema-letterbox" || su >= 0.54;
      drawAtmosphere(shaderId, t, s1Dark, tk, fxIntensity);
    }
    // ===== SCENE 2 =====
    else if (u < 4 / 14) {
      showOnly(2);
      const su = (u - 2 / 14) / (2 / 14);
      stage.style.background = tk.bg_dark;
      stage.style.color = tk.text_dark;
      drawAtmosphere(shaderId, t, true, tk, fxIntensity);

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
      document.getElementById("s2-win").style.transform =
        `perspective(1600px) rotateX(${lerp(13, 2, easeOutCubic(orbit))}deg) rotateY(${lerp(-11, 3, easeInOutCubic(orbit))}deg) scale(${winScale})`;
      document.getElementById("s2-img").style.transform = `scale(${lerp(1.0, 1.08, easeInOutCubic(orbit))})`;
      document.getElementById("s2-sheen").style.transform = `translateX(${lerp(0, 1600, invLerp(0.46, 0.84, su))}px) rotate(24deg)`;
      positionSatellites("s2-sat-l", "s2-sat-r", invLerp(0.45, 0.68, su), orbit, chrome);
    }
    // ===== SCENE 3 =====
    else if (u < 6 / 14) {
      showOnly(3);
      const su = (u - 4 / 14) / (2 / 14);
      stage.style.background = tk.bg_light;
      stage.style.color = tk.text_light;
      drawAtmosphere(shaderId, t, sceneIsDark, tk, fxIntensity);

      const cam = document.getElementById("s3-camera");
      const hero = document.getElementById("s3-hero");
      const barsEl = document.getElementById("s3-bars");
      const winWrap = document.getElementById("s3-win-wrap");
      const win = document.getElementById("s3-win");
      const img = document.getElementById("s3-img");
      const sheen = document.getElementById("s3-sheen");
      const pill = document.getElementById("s3-deliver-pill");

      cam.style.transform = "none";
      const glide = easeInOutCubic(invLerp(0.28, 0.45, su));
      hero.style.top = CFG.aspect === "16:9" ? `${lerp(30, 8, glide)}%` : `${lerp(34, 10, glide)}%`;
      hero.style.transform = `scale(${lerp(springOut(invLerp(0, 0.14, su)) * 0.25 + 0.75, 0.54, glide)})`;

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
      winWrap.style.transform = `translateY(${lerp(70, 0, wt)}px)`;
      win.style.transform = `perspective(1500px) rotateX(${lerp(8, 0, wt)}deg)`;

      const zoomP = easeInOutCubic(invLerp(0.56, 0.90, su));
      img.style.transform = `scale(${lerp(1.0, 1.66, zoomP)}) translate(${lerp(0, -64, zoomP)}px, ${lerp(0, 20, zoomP)}px)`;
      sheen.style.transform = `translateX(${lerp(0, 1650, invLerp(0.56, 0.82, su))}px) rotate(24deg)`;
      positionSatellites("s3-sat-l", "s3-sat-r", invLerp(0.50, 0.68, su), zoomP, chrome);

      const pt = springOut(invLerp(0.74, 0.88, su));
      pill.style.transform = `scale(${lerp(0.65, 1.0, pt)})`;
      pill.style.opacity = String(easeOutCubic(invLerp(0.74, 0.82, su)));

      const targetX = STAGE_W * 0.72;
      const targetY = STAGE_H * (CFG.aspect === "16:9" ? 0.42 : 0.40);
      const cm = easeInOutCubic(invLerp(0.57, 0.74, su));
      setCursor(lerp(STAGE_W * 0.25, targetX, cm), lerp(STAGE_H * 0.62, targetY, cm), su >= 0.56 && su < 0.92, (su - 0.75) * 4.0, tk.accent);
    }
    // ===== SCENE 4 =====
    else if (u < 8 / 14) {
      showOnly(4);
      const su = (u - 6 / 14) / (2 / 14);
      stage.style.background = tk.bg_light;
      stage.style.color = tk.text_light;
      drawAtmosphere(shaderId, t, sceneIsDark, tk, fxIntensity);

      const hdr = document.getElementById("s4-header");
      const ht = easeOutCubic(invLerp(0, 0.14, su));
      hdr.style.opacity = String(ht);
      revealMatte("s4-title-text", invLerp(0, 0.18, su));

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
      const panP = easeInOutCubic(invLerp(0.44, 0.90, su));
      realWin.style.transform = `perspective(1600px) rotateY(${lerp(9, -4, panP)}deg) rotateX(${lerp(4, 0, panP)}deg) scale(${lerp(0.90, 1.0, springOut(realP))})`;
      realImg.style.transform = `scale(${lerp(1.06, 1.44, panP)}) translate(${lerp(0, -64, panP)}px, ${lerp(0, -36, panP)}px)`;
      document.getElementById("s4-sheen").style.transform = `translateX(${lerp(0, 1650, invLerp(0.48, 0.80, su))}px) rotate(24deg)`;
      positionSatellites("s4-sat-l", "s4-sat-r", invLerp(0.42, 0.65, su), panP, chrome);
    }
    // ===== SCENE 5 =====
    else if (u < 10.5 / 14) {
      showOnly(5);
      const su = (u - 8 / 14) / (2.5 / 14);
      stage.style.background = tk.bg_dark;
      stage.style.color = tk.text_dark;
      drawAtmosphere(shaderId, t, true, tk, fxIntensity);

      const title = document.getElementById("s5-title");
      const sub = document.getElementById("s5-sub");
      const locStage = document.getElementById("s5-loc-stage");
      const rewStage = document.getElementById("s5-rew-stage");

      if (su < 0.50) {
        title.textContent = sb.contrast_title || "本土化重构";
        sub.textContent = sb.contrast_sub || "地道出海，拒绝机翻";
        revealMatte("s5-title", invLerp(0, 0.14, su));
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
        document.getElementById("s5-beam-dot").style.top = `${lerp(-48, 96, (su * 3.2) % 1)}px`;
      } else {
        const lu = (su - 0.50) / 0.50;
        title.textContent = sb.fusion_title || "三版抽卡 · 合一成稿";
        sub.textContent = sb.fusion_sub || "锁定精华脉络 · 自动融合出稿";
        revealMatte("s5-title", invLerp(0, 0.14, lu));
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
            c.el.style.borderColor = idx < 2 && pick > 0.3 ? tk.accent : "rgba(255,255,255,0.22)";
            c.pick.style.opacity = idx < 2 && pick > 0.3 ? "1" : "0";
          });
        } else {
          s5CardEls.forEach((c) => { c.el.style.opacity = "0"; });
          const fSpring = springOut(invLerp(0.58, 0.78, lu));
          fused.style.opacity = "1";
          fused.style.transform = `scale(${lerp(0.75, 1.0, fSpring)})`;
        }

        const sw = invLerp(0.56, 0.84, lu);
        shock.style.borderColor = tk.accent;
        shock.style.opacity = sw > 0 && sw < 1 ? String((1 - sw) * 0.95) : "0";
        shock.style.transform = `scale(${lerp(0.4, 24, easeOutCubic(sw))})`;
      }
    }
    // ===== SCENE 6 =====
    else if (u < 12 / 14) {
      showOnly(6);
      const su = (u - 10.5 / 14) / (1.5 / 14);
      const beat = Math.min(2, Math.floor(su * 3));
      const bu = (su - beat / 3) * 3;
      const beats = sb.montage_beats || ["全链路工作台", "AI 润色", "团队共创"];

      const stg = document.getElementById("s6-stage");
      const title = document.getElementById("s6-title");
      const startWrap = document.getElementById("s6-start-wrap");
      const startWin = document.getElementById("s6-start-win");
      const startImg = document.getElementById("s6-start-img");
      const aiWrap = document.getElementById("s6-ai-wrap");
      const roomWrap = document.getElementById("s6-room-wrap");
      const roomWin = document.getElementById("s6-room-win");
      const roomImg = document.getElementById("s6-room-img");

      stg.style.transform = `scale(${lerp(0.92, 1.0, springOut(invLerp(0, 0.36, bu)))})`;
      title.textContent = beats[beat] || "";
      revealMatte("s6-title", invLerp(0, 0.24, bu));

      if (beat === 0) {
        stage.style.background = tk.bg_light;
        stage.style.color = tk.text_light;
        drawAtmosphere(shaderId, t, sceneIsDark, tk, fxIntensity);
        startWrap.style.display = "flex";
        aiWrap.style.display = "none";
        roomWrap.style.display = "none";
        startWin.style.transform = `perspective(1500px) rotateY(${lerp(-10, 3, easeOutCubic(bu))}deg) rotateX(${lerp(6, 0, easeOutCubic(bu))}deg)`;
        startImg.style.transform = `scale(${lerp(1.0, 1.22, easeInOutCubic(bu))})`;
        positionSatellites("s6-sat-l", "s6-sat-r", invLerp(0, 0.35, bu), bu, chrome);
      } else if (beat === 1) {
        stage.style.background = tk.bg_dark;
        stage.style.color = tk.text_dark;
        drawAtmosphere(shaderId, t, true, tk, fxIntensity);
        startWrap.style.display = "none";
        aiWrap.style.display = "block";
        roomWrap.style.display = "none";
      } else {
        stage.style.background = tk.bg_light;
        stage.style.color = tk.text_light;
        drawAtmosphere(shaderId, t, sceneIsDark, tk, fxIntensity);
        startWrap.style.display = "none";
        aiWrap.style.display = "none";
        roomWrap.style.display = "flex";
        roomWin.style.transform = `perspective(1500px) rotateY(${lerp(9, -2, easeOutCubic(bu))}deg) rotateX(${lerp(4, 0, easeOutCubic(bu))}deg)`;
        roomImg.style.transform = `scale(${lerp(1.0, 1.12, easeInOutCubic(bu))})`;
        positionSatellites("s6-room-sat-l", "s6-room-sat-r", invLerp(0, 0.35, bu), bu, chrome);
      }
    }
    // ===== SCENE 7 =====
    else {
      showOnly(7);
      const su = (u - 12 / 14) / (2 / 14);
      stage.style.background = tk.bg_dark;
      stage.style.color = tk.text_dark;
      drawAtmosphere(shaderId, t, true, tk, fxIntensity);

      const logoBox = document.getElementById("s7-logo-box");
      logoBox.style.opacity = String(easeOutCubic(invLerp(0.04, 0.16, su)));
      logoBox.style.transform = `scale(${lerp(0.62, 1.0, springOut(invLerp(0.04, 0.24, su)))})`;
      document.getElementById("s7-sheen").style.transform = `translateX(${lerp(0, 560, invLerp(0.22, 0.46, su))}px) rotate(25deg)`;

      revealMatte("s7-brand", invLerp(0.14, 0.32, su));
      const stOp = easeOutCubic(invLerp(0.24, 0.40, su));
      document.getElementById("s7-sub").style.opacity = String(stOp);
      document.getElementById("s7-sub").style.transform = `translateY(${lerp(24, 0, stOp)}px)`;
      document.getElementById("s7-tag").style.opacity = String(easeOutCubic(invLerp(0.36, 0.54, su)));
      document.getElementById("s7-fadeout").style.opacity = String(easeInOutCubic(invLerp(0.88, 1.0, su)));
    }

    // ===== FULLSCREEN SIGNATURE TRANSITION ENGINE =====
    let activeTrans = null;
    for (let bi = 0; bi < BOUNDARIES.length; bi++) {
      const b = BOUNDARIES[bi];
      const dist = Math.abs(u - b);
      if (dist < TRANS_HW) {
        activeTrans = { idx: bi, p: (u - (b - TRANS_HW)) / (2 * TRANS_HW) };
        break;
      }
    }
    if (activeTrans) {
      drawTransition(transitionPack, activeTrans.idx, activeTrans.p, tk);
    } else {
      fxCanvas.style.display = "none";
    }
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
