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
  function hexToRgba(hex, alpha = 1) {
    if (!hex || typeof hex !== "string") return `rgba(255,255,255,${alpha})`;
    let h = hex.replace("#", "").trim();
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6) return `rgba(255,255,255,${alpha})`;
    return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${clamp(alpha)})`;
  }

  const packs = {
    "optical-glass"(ctx, W, H, _cutIdx, p, tk) {
      const bell = Math.sin(clamp(p) * Math.PI);
      const veilA = p < 0.5
        ? easeInCubic(invLerp(0.08, 0.46, p))
        : 1 - easeOutCubic(invLerp(0.54, 0.92, p));
      ctx.fillStyle = hexToRgba(tk.bg_dark || "#05070e", clamp(veilA, 0, 1));
      ctx.fillRect(0, 0, W, H);

      const sweepX = lerp(-W * 0.45, W * 1.45, easeInOutCubic(p));
      ctx.save();
      ctx.translate(sweepX, H * 0.5);
      ctx.rotate(0.26);
      const bw = W * 0.46;
      const g = ctx.createLinearGradient(-bw, 0, bw, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.32, hexToRgba(tk.grad_start || "#3b82f6", 0.38 * bell));
      g.addColorStop(0.5, `rgba(255,255,255,${(0.88 * bell).toFixed(3)})`);
      g.addColorStop(0.68, hexToRgba(tk.grad_end || "#ec4899", 0.38 * bell));
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(-bw, -H, bw * 2, H * 2);
      ctx.fillStyle = `rgba(255,255,255,${(0.65 * bell).toFixed(3)})`;
      ctx.fillRect(-3, -H, 6, H * 2);
      ctx.restore();
    },

    "zoom-morph"(ctx, W, H, _cutIdx, p, tk) {
      const cx = W * 0.5, cy = H * 0.5, maxR = Math.hypot(cx, cy) * 1.25;
      const bell = Math.sin(clamp(p) * Math.PI);
      const veilA = p < 0.5
        ? easeInCubic(invLerp(0.14, 0.46, p))
        : 1 - easeOutCubic(invLerp(0.54, 0.86, p));
      ctx.fillStyle = hexToRgba(tk.bg_dark || "#05070e", clamp(veilA, 0, 1));
      ctx.fillRect(0, 0, W, H);

      for (let i = 0; i < 3; i++) {
        const rp = clamp((p + i * 0.14) % 1.0);
        const rad = lerp(40, maxR, easeOutCubic(rp));
        ctx.strokeStyle = hexToRgba(i === 1 ? (tk.accent || "#38bdf8") : (tk.grad_start || "#3b82f6"), (1 - rp) * 0.55 * bell);
        ctx.lineWidth = lerp(14, 2, rp);
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
      const rg = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR * 0.62 * bell + 10);
      rg.addColorStop(0, `rgba(255,255,255,${(0.76 * bell).toFixed(3)})`);
      rg.addColorStop(0.38, hexToRgba(tk.grad_mid || "#8b5cf6", 0.34 * bell));
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);
    },

    "apple-sculpt"(ctx, W, H, cutIdx, p, tk) {
      const cx = W * 0.5, cy = H * 0.5, maxR = Math.hypot(cx, cy) + 24;
      const mode = cutIdx % 3, fillCol = cutIdx % 2 === 0 ? tk.bg_dark : tk.bg_light;
      if (mode === 0) {
        const rOuter = lerp(0, maxR, easeInOutCubic(invLerp(0.0, 0.45, p)));
        const rInner = lerp(0, maxR, easeInOutCubic(invLerp(0.55, 1.0, p)));
        ctx.fillStyle = fillCol; ctx.beginPath(); ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
        if (rInner > 0) ctx.arc(cx, cy, rInner, 0, Math.PI * 2, true);
        ctx.fill("evenodd");
        const ringR = p < 0.5 ? rOuter : rInner;
        if (ringR > 6 && ringR < maxR - 6) {
          const cg = ctx.createConicGradient(p * 4, cx, cy);
          cg.addColorStop(0, tk.grad_start); cg.addColorStop(0.35, tk.grad_mid); cg.addColorStop(0.7, tk.grad_end); cg.addColorStop(1, tk.grad_start);
          ctx.strokeStyle = cg; ctx.lineWidth = 14; ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, Math.PI * 2); ctx.stroke();
        }
      } else if (mode === 1) {
        const q = p < 0.5 ? easeInOutCubic(invLerp(0, 0.46, p)) : 1 - easeInOutCubic(invLerp(0.54, 1.0, p));
        const cw = lerp(120, W, q), ch = lerp(120, H, q), rad = lerp(56, 0, clamp(q * 1.15));
        ctx.fillStyle = fillCol; ctx.beginPath(); ctx.roundRect(cx - cw / 2, cy - ch / 2, cw, ch, rad); ctx.fill();
      } else {
        const x0 = p < 0.5 ? lerp(-W, 0, easeInOutCubic(invLerp(0, 0.46, p))) : lerp(0, W, easeInOutCubic(invLerp(0.54, 1.0, p)));
        ctx.fillStyle = fillCol; ctx.fillRect(x0, 0, W, H);
        const edgeX = p < 0.5 ? x0 + W : x0;
        const sg = ctx.createLinearGradient(edgeX - 40, 0, edgeX + 40, 0);
        sg.addColorStop(0, "rgba(0,0,0,0)"); sg.addColorStop(0.5, hexToRgba(tk.grad_start, 0.75)); sg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sg; ctx.fillRect(edgeX - 40, 0, 80, H);
      }
    },

    "linear-laser"(ctx, W, H, cutIdx, p) {
      if (cutIdx % 2 === 0) {
        const lead = p < 0.5 ? lerp(0, W, easeInOutCubic(invLerp(0, 0.46, p))) : W;
        const trail = p > 0.5 ? lerp(0, W, easeInOutCubic(invLerp(0.54, 1.0, p))) : 0;
        if (lead > trail) {
          ctx.fillStyle = "#05070e"; ctx.fillRect(trail, 0, lead - trail, H);
          const scanX = p < 0.5 ? lead : trail;
          const lg = ctx.createLinearGradient(scanX - 54, 0, scanX + 54, 0);
          lg.addColorStop(0, "rgba(56,189,248,0)"); lg.addColorStop(0.5, "#38bdf8"); lg.addColorStop(1, "rgba(168,85,247,0)");
          ctx.fillStyle = lg; ctx.fillRect(scanX - 54, 0, 108, H);
          ctx.fillStyle = "#ffffff"; ctx.fillRect(scanX - 2, 0, 4, H);
        }
      } else {
        const lead = p < 0.5 ? lerp(0, H, easeInOutCubic(invLerp(0, 0.46, p))) : H;
        const trail = p > 0.5 ? lerp(0, H, easeInOutCubic(invLerp(0.54, 1.0, p))) : 0;
        if (lead > trail) {
          ctx.fillStyle = "#05070e"; ctx.fillRect(0, trail, W, lead - trail);
          const scanY = p < 0.5 ? lead : trail;
          const lg = ctx.createLinearGradient(0, scanY - 48, 0, scanY + 48);
          lg.addColorStop(0, "rgba(56,189,248,0)"); lg.addColorStop(0.5, "#38bdf8"); lg.addColorStop(1, "rgba(168,85,247,0)");
          ctx.fillStyle = lg; ctx.fillRect(0, scanY - 48, W, 96);
          ctx.fillStyle = "#ffffff"; ctx.fillRect(0, scanY - 2, W, 4);
        }
      }
    },

    "swiss-shutter"(ctx, W, H, _cutIdx, p) {
      const cols = ["#e63926", "#0c0c0c", "#f4f1ea", "#0c0c0c", "#e63926"], staggers = [0.0, 0.08, 0.03, 0.1, 0.05], cw = W / 5;
      for (let i = 0; i < 5; i++) {
        const top = easeInOutCubic(invLerp(0.55 + staggers[i], 1.0, p)) * H;
        const bot = easeInOutCubic(invLerp(staggers[i], 0.45, p)) * H;
        if (bot > top) { ctx.fillStyle = cols[i]; ctx.fillRect(Math.floor(i * cw) - 1, top, Math.ceil(cw) + 2, bot - top); }
      }
    },

    "aurora-liquid"(ctx, W, H, _cutIdx, p, tk) {
      const diag = W + H, reach = p < 0.5 ? easeInOutCubic(invLerp(0.0, 0.45, p)) * diag : diag;
      const clear = p > 0.5 ? easeInOutCubic(invLerp(0.55, 1.0, p)) * diag : 0;
      if (reach > clear) {
        [{ offset: 90, c0: tk.grad_start, c1: tk.grad_mid, amp: 52 }, { offset: 0, c0: tk.grad_mid, c1: tk.grad_end, amp: 44 }, { offset: -110, c0: tk.grad_end, c1: "#ffffff", amp: 36 }].forEach((ws, wi) => {
          const leadPos = clamp(reach + ws.offset, 0, diag + 120), tailPos = clamp(clear + ws.offset * 0.6, 0, diag);
          if (leadPos <= tailPos) return;
          const lg = ctx.createLinearGradient(0, 0, W, H); lg.addColorStop(0, ws.c0); lg.addColorStop(1, ws.c1);
          ctx.fillStyle = lg; ctx.beginPath(); ctx.moveTo(0, clamp(leadPos, 0, H));
          for (let x = 0; x <= W; x += 48) ctx.lineTo(x, clamp(leadPos - x * (H / W) + Math.sin(x * 0.0085 + wi * 1.7 + p * 7) * (p >= 0.43 && p <= 0.57 ? 0 : ws.amp), 0, H));
          ctx.lineTo(W, clamp(leadPos - H + 120, 0, H));
          for (let x = W; x >= 0; x -= 48) ctx.lineTo(x, clamp(tailPos - x * (H / W) + Math.cos(x * 0.0085 + wi * 1.2 + p * 7) * (p >= 0.43 && p <= 0.57 ? 0 : ws.amp * 0.8), 0, H));
          ctx.closePath(); ctx.fill();
        });
        if (p >= 0.45 && p <= 0.55) {
          const midG = ctx.createLinearGradient(0, 0, W, H);
          midG.addColorStop(0, tk.grad_start); midG.addColorStop(0.5, tk.grad_mid); midG.addColorStop(1, tk.grad_end);
          ctx.fillStyle = midG; ctx.fillRect(0, 0, W, H);
        }
      }
    },

    "cinema-anamorphic"(ctx, W, H, _cutIdx, p) {
      const cx = W * 0.5, cy = H * 0.5;
      const veilA = p < 0.5 ? easeOutCubic(invLerp(0.0, 0.36, p)) : 1 - easeInCubic(invLerp(0.64, 1.0, p));
      ctx.fillStyle = `rgba(5,5,7,${veilA})`; ctx.fillRect(0, 0, W, H);
      const flareP = Math.sin(p * Math.PI);
      if (flareP > 0.05) {
        const streakW = W * lerp(0.35, 1.35, flareP);
        const lg = ctx.createLinearGradient(cx - streakW * 0.5, cy, cx + streakW * 0.5, cy);
        lg.addColorStop(0, "rgba(224,159,62,0)"); lg.addColorStop(0.3, `rgba(224,159,62,${0.55 * flareP})`); lg.addColorStop(0.5, `rgba(255,250,235,${0.98 * flareP})`); lg.addColorStop(0.7, `rgba(224,159,62,${0.55 * flareP})`); lg.addColorStop(1, "rgba(224,159,62,0)");
        ctx.fillStyle = lg; ctx.fillRect(cx - streakW * 0.5, cy - 14 * flareP, streakW, 28 * flareP);
        const rg = ctx.createRadialGradient(cx, cy, 4, cx, cy, 260 * flareP);
        rg.addColorStop(0, `rgba(255,245,215,${0.82 * flareP})`); rg.addColorStop(0.35, `rgba(224,159,62,${0.36 * flareP})`); rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(cx, cy, 260 * flareP, 0, Math.PI * 2); ctx.fill();
      }
    },

    "jitter-slash"(ctx, W, H, _cutIdx, p) {
      const cx = W * 0.5, cy = H * 0.5, diag = Math.hypot(W, H) + 120;
      const bandColors = ["#1d4ed8", "#facc15", "#f43f5e", "#fffdf7"], staggers = [0.0, 0.07, 0.03, 0.09];
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.42);
      const bandH = diag / 4 + 48;
      for (let i = 0; i < 4; i++) {
        const y0 = -diag * 0.5 + i * (diag / 4) - 24;
        const xStart = lerp(-diag, diag, easeInOutCubic(invLerp(0.55 + staggers[i], 1.0, p)));
        const xEnd = lerp(-diag, diag, easeInOutCubic(invLerp(staggers[i], 0.45, p)));
        if (xEnd > xStart) {
          ctx.fillStyle = bandColors[i]; ctx.fillRect(xStart, y0, xEnd - xStart, bandH);
          ctx.strokeStyle = "#09090b"; ctx.lineWidth = 6; ctx.strokeRect(xStart, y0, xEnd - xStart, bandH);
        }
      }
      ctx.restore();
    },

    "pixel-dissolve"(ctx, W, H, _cutIdx, p, tk) {
      // Deterministic grid of squares popping to seal full viewport at p in [0.45, 0.55]
      const cols = W > H ? 16 : 10, rows = H > W ? 18 : 10;
      const cw = Math.ceil(W / cols) + 1, ch = Math.ceil(H / rows) + 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const seed = ((r * 37 + c * 73) % 100) / 100;
          const thresholdIn = seed * 0.34;
          const thresholdOut = 0.56 + seed * 0.32;
          let s = 0;
          if (p <= 0.5) s = easeOutCubic(invLerp(thresholdIn, thresholdIn + 0.12, p));
          else s = 1 - easeInCubic(invLerp(thresholdOut, thresholdOut + 0.12, p));
          if (s <= 0.02) continue;
          const x = c * (W / cols), y = r * (H / rows);
          ctx.fillStyle = (r + c) % 7 === 0 ? tk.accent : (r + c) % 5 === 0 ? tk.grad_start : tk.bg_dark;
          const ox = (1 - s) * cw * 0.5, oy = (1 - s) * ch * 0.5;
          ctx.fillRect(x + ox, y + oy, cw * s, ch * s);
        }
      }
    },

    "kawaii-bubble"(ctx, W, H, _cutIdx, p, tk) {
      // Candy pastel bubbles surging from bottom & center, guaranteed 100% opaque at p in [0.45, 0.55]
      const bgA = p < 0.5 ? easeInCubic(invLerp(0.18, 0.45, p)) : 1 - easeOutCubic(invLerp(0.55, 0.82, p));
      if (bgA > 0) {
        ctx.fillStyle = hexToRgba(tk.grad_start || "#ff6b9d", bgA);
        ctx.fillRect(0, 0, W, H);
      }
      const cols = ["#ff8fab", "#c4b5fd", "#6ee7b7", "#fff0f6", "#fde047"];
      for (let i = 0; i < 16; i++) {
        const bx = ((i * 197 + 64) % W);
        const startY = H + 280 + (i % 4) * 140;
        const endY = -360 - (i % 3) * 120;
        const py = lerp(startY, endY, easeInOutCubic(p));
        const rad = 180 + (i % 5) * 65;
        ctx.fillStyle = cols[i % cols.length];
        ctx.beginPath(); ctx.arc(bx, py, rad, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.beginPath(); ctx.arc(bx - rad * 0.34, py - rad * 0.34, rad * 0.18, 0, Math.PI * 2); ctx.fill();
      }
    },

    "glitch-rgb"(ctx, W, H, _cutIdx, p) {
      // Multi-slice RGB cyber signal tear guaranteed 100% sealed at p in [0.45, 0.55]
      const slices = 12, sh = Math.ceil(H / slices) + 2;
      for (let i = 0; i < slices; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        const stag = ((i * 29) % 10) * 0.014;
        const inP = easeOutCubic(invLerp(stag, 0.44, p));
        const outP = easeInCubic(invLerp(0.56 + stag, 1.0, p));
        const xStart = dir > 0 ? lerp(-W, 0, inP) + lerp(0, W, outP) : lerp(W, 0, inP) - lerp(0, W, outP);
        const y = i * (H / slices);
        if (Math.abs(xStart) < W + 60) {
          ctx.fillStyle = i % 4 === 0 ? "#00f0ff" : i % 4 === 2 ? "#ff2a85" : "#030816";
          ctx.fillRect(xStart, y, W, sh);
          if (p < 0.45 || p > 0.55) {
            ctx.fillStyle = "rgba(255,255,255,0.75)";
            ctx.fillRect(xStart + (dir > 0 ? W - 18 : 0), y + 4, 18, sh - 8);
          }
        }
      }
    },

    "prism-fold"(ctx, W, H, cutIdx, p, tk) {
      // Symmetrical twin bevel prism doors slamming shut at p in [0.45, 0.55]
      const q = p < 0.5 ? easeInOutCubic(invLerp(0, 0.45, p)) : 1 - easeInOutCubic(invLerp(0.55, 1.0, p));
      if (cutIdx % 2 === 0) {
        const w = (W * 0.5 + 4) * q;
        if (w <= 1) return;
        const g1 = ctx.createLinearGradient(0, 0, w, 0);
        g1.addColorStop(0, tk.bg_dark); g1.addColorStop(0.85, tk.grad_mid); g1.addColorStop(1, "#ffffff");
        ctx.fillStyle = g1; ctx.fillRect(0, 0, w, H);
        const g2 = ctx.createLinearGradient(W, 0, W - w, 0);
        g2.addColorStop(0, tk.bg_dark); g2.addColorStop(0.85, tk.grad_start); g2.addColorStop(1, "#ffffff");
        ctx.fillStyle = g2; ctx.fillRect(W - w, 0, w, H);
      } else {
        const h = (H * 0.5 + 4) * q;
        if (h <= 1) return;
        const g1 = ctx.createLinearGradient(0, 0, 0, h);
        g1.addColorStop(0, tk.bg_dark); g1.addColorStop(0.85, tk.grad_start); g1.addColorStop(1, "#ffffff");
        ctx.fillStyle = g1; ctx.fillRect(0, 0, W, h);
        const g2 = ctx.createLinearGradient(0, H, 0, H - h);
        g2.addColorStop(0, tk.bg_dark); g2.addColorStop(0.85, tk.grad_end); g2.addColorStop(1, "#ffffff");
        ctx.fillStyle = g2; ctx.fillRect(0, H - h, W, h);
      }
    },

    "starburst-iris"(ctx, W, H, _cutIdx, p, tk) {
      const cx = W * 0.5, cy = H * 0.5, maxR = Math.hypot(cx, cy) * 1.9;
      const rOuter = lerp(0, maxR, easeInOutCubic(invLerp(0.0, 0.45, p)));
      const rInner = lerp(0, maxR, easeInOutCubic(invLerp(0.55, 1.0, p)));
      const traceStar = (R, rot) => {
        const pts = 24;
        for (let k = 0; k < pts; k++) {
          const ang = rot + (k * Math.PI * 2) / pts;
          const r = k % 2 === 0 ? R : R * 0.56;
          const x = cx + Math.cos(ang) * r, y = cy + Math.sin(ang) * r;
          if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
      };
      ctx.fillStyle = tk.accent || "#facc15";
      ctx.beginPath(); traceStar(rOuter, p * 1.2);
      if (rInner > 1) traceStar(rInner, -p * 1.2);
      ctx.fill("evenodd");
    },
  };

  window.PromoTransitions = {
    draw(ctx, W, H, pack, cutIdx, p, tk) {
      ctx.clearRect(0, 0, W, H);
      const fn = packs[pack] || packs["apple-sculpt"];
      fn(ctx, W, H, cutIdx, clamp(p), tk);
    },
  };
})();
