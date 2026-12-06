(() => {
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  function hexToRgba(hex, alpha = 1) {
    if (!hex || typeof hex !== "string") return `rgba(255,255,255,${alpha})`;
    let h = hex.replace("#", "").trim();
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6) return `rgba(255,255,255,${alpha})`;
    return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${clamp(alpha)})`;
  }

  const handlers = {
    "apple-halo"(ctx, W, H, t, isDark, tk, alphaScale) {
      const cx = W * 0.5, cy = H * 0.48;
      if (isDark) {
        const ringR = Math.min(W, H) * 0.37;
        [tk.grad_start, tk.grad_mid, tk.grad_end, "#f59e0b"].forEach((col, i, arr) => {
          const ang = t * 0.65 + (i * Math.PI * 2) / arr.length;
          const bx = cx + Math.cos(ang) * ringR * 0.64, by = cy + Math.sin(ang) * ringR * 0.64;
          const g = ctx.createRadialGradient(bx, by, 10, bx, by, ringR * 1.12);
          g.addColorStop(0, hexToRgba(col, 0.24 * alphaScale));
          g.addColorStop(0.55, hexToRgba(col, 0.08 * alphaScale));
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(bx, by, ringR * 1.12, 0, Math.PI * 2); ctx.fill();
        });
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(t * 0.45);
        const cg = ctx.createConicGradient(0, 0, 0);
        cg.addColorStop(0, hexToRgba(tk.grad_start, 0.45 * alphaScale));
        cg.addColorStop(0.35, hexToRgba(tk.grad_mid, 0.48 * alphaScale));
        cg.addColorStop(0.7, hexToRgba(tk.grad_end, 0.45 * alphaScale));
        cg.addColorStop(1, hexToRgba(tk.grad_start, 0.45 * alphaScale));
        ctx.strokeStyle = cg; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(0, 0, ringR * 0.88, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      } else {
        const g = ctx.createRadialGradient(cx, H * 0.24, 40, cx, cy, Math.max(W, H) * 0.72);
        g.addColorStop(0, "rgba(255,255,255,0.9)");
        g.addColorStop(0.65, hexToRgba(tk.grad_start, 0.06 * alphaScale));
        g.addColorStop(1, hexToRgba(tk.grad_mid, 0.08 * alphaScale));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }
    },

    "linear-grid3d"(ctx, W, H, t, _isDark, tk, alphaScale) {
      const cx = W * 0.5, horizY = H * 0.36;
      const hg = ctx.createRadialGradient(cx, horizY, 10, cx, horizY, W * 0.75);
      hg.addColorStop(0, hexToRgba(tk.grad_start, 0.22 * alphaScale));
      hg.addColorStop(0.45, hexToRgba(tk.grad_mid, 0.10 * alphaScale));
      hg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = hg; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.beginPath(); ctx.rect(0, horizY, W, H - horizY); ctx.clip();
      ctx.lineWidth = 1.25;
      for (let i = -14; i <= 14; i++) {
        const gx = cx + i * (W * 0.14);
        const lg = ctx.createLinearGradient(cx, horizY, gx, H);
        lg.addColorStop(0, hexToRgba(tk.grad_start, 0.03));
        lg.addColorStop(0.6, hexToRgba(tk.grad_start, 0.20 * alphaScale));
        lg.addColorStop(1, hexToRgba(tk.grad_mid, 0.24 * alphaScale));
        ctx.strokeStyle = lg;
        ctx.beginPath(); ctx.moveTo(cx, horizY); ctx.lineTo(gx, H + 40); ctx.stroke();
      }
      const scroll = (t * 0.45) % 1;
      for (let k = 0; k < 14; k++) {
        const z = (k + scroll) / 14;
        const y = horizY + Math.pow(z, 2.25) * (H - horizY);
        ctx.strokeStyle = hexToRgba(tk.grad_start, (0.04 + z * 0.19) * alphaScale);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }
      for (let p = 0; p < 5; p++) {
        const gx = cx + (p - 2) * 2 * (W * 0.14);
        const pz = (t * 0.8 + p * 0.23) % 1;
        const y0 = horizY + Math.pow(pz, 2.1) * (H - horizY);
        const y1 = horizY + Math.pow(Math.min(1, pz + 0.11), 2.1) * (H - horizY);
        ctx.strokeStyle = p % 2 === 0 ? "#38bdf8" : "#a855f7"; ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(lerp(cx, gx, (y0 - horizY) / (H - horizY)), y0);
        ctx.lineTo(lerp(cx, gx, (y1 - horizY) / (H - horizY)), y1);
        ctx.stroke();
      }
      ctx.restore();
    },

    "swiss-editorial"(ctx, W, H, t, isDark, tk, alphaScale) {
      ctx.strokeStyle = isDark ? "rgba(244,241,234,0.11)" : "rgba(12,12,12,0.09)";
      ctx.lineWidth = 1.5;
      [W * 0.34, W * 0.67].forEach((x) => { ctx.beginPath(); ctx.moveTo(x, 94); ctx.lineTo(x, H - 94); ctx.stroke(); });
      [H * 0.28, H * 0.64].forEach((y) => { ctx.beginPath(); ctx.moveTo(48, y); ctx.lineTo(W - 48, y); ctx.stroke(); });
      ctx.save();
      ctx.font = `900 ${Math.round(Math.min(W, H) * 0.55)}px sans-serif`;
      ctx.fillStyle = isDark ? "rgba(244,241,234,0.04)" : "rgba(12,12,12,0.045)";
      ctx.fillText("07", W * 0.56 + Math.sin(t * 0.45) * 45, H * 0.84);
      ctx.restore();
      ctx.fillStyle = hexToRgba(tk.accent, 0.85 * clamp(alphaScale, 0.5, 1));
      ctx.fillRect(48, H - 114, 20, 20); ctx.fillRect(W - 68, H - 114, 20, 20);
    },

    "framer-silk"(ctx, W, H, t, isDark, tk, alphaScale) {
      const cols = [tk.grad_start, tk.grad_mid, tk.grad_end];
      for (let r = 0; r < 3; r++) {
        const yBase = H * (0.28 + r * 0.22), amp = 110 + r * 32;
        ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, yBase);
        for (let x = 0; x <= W; x += 48) ctx.lineTo(x, yBase + Math.sin(x * 0.0042 + t * (0.9 + r * 0.22) + r * 1.4) * amp);
        ctx.lineTo(W, H); ctx.closePath();
        const rg = ctx.createLinearGradient(0, yBase - amp, W, yBase + amp * 2.2);
        const baseAl = isDark ? 0.22 : 0.14;
        rg.addColorStop(0, hexToRgba(cols[r], baseAl * alphaScale));
        rg.addColorStop(0.5, hexToRgba(cols[(r + 1) % 3], baseAl * 0.7 * alphaScale));
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg; ctx.fill();
      }
      [[0.18, 0.22, 130, 0], [0.84, 0.30, 165, 1], [0.20, 0.78, 150, 2], [0.82, 0.74, 115, 0]].forEach(([ox, oy, rad, ci], idx) => {
        const bx = ox * W + Math.cos(t * 0.7 + idx * 1.7) * 44;
        const by = oy * H + Math.sin(t * 0.6 + idx * 1.9) * 38;
        const og = ctx.createRadialGradient(bx - rad * 0.32, by - rad * 0.32, rad * 0.06, bx, by, rad);
        og.addColorStop(0, hexToRgba("#ffffff", (isDark ? 0.34 : 0.55) * alphaScale));
        og.addColorStop(0.35, hexToRgba(cols[ci], (isDark ? 0.28 : 0.22) * alphaScale));
        og.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = og; ctx.beginPath(); ctx.arc(bx, by, rad, 0, Math.PI * 2); ctx.fill();
      });
    },

    "cinema-godrays"(ctx, W, H, t, _isDark, tk, alphaScale) {
      const cx = W * 0.5;
      for (let s = 0; s < 2; s++) {
        const sway = Math.sin(t * (0.42 + s * 0.18) + s * 2.1) * (W * 0.18);
        const topX = W * (s === 0 ? 0.28 : 0.72) + sway * 0.3, botX = cx + sway + (s === 0 ? -180 : 180), beamW = W * 0.38;
        const g = ctx.createLinearGradient(topX, 0, botX, H * 0.92);
        g.addColorStop(0, hexToRgba(tk.grad_start, 0.17 * alphaScale));
        g.addColorStop(0.55, hexToRgba(tk.accent, 0.08 * alphaScale));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(topX - beamW * 0.22, 0); ctx.lineTo(topX + beamW * 0.22, 0);
        ctx.lineTo(botX + beamW * 0.85, H); ctx.lineTo(botX - beamW * 0.85, H); ctx.closePath(); ctx.fill();
      }
    },

    "jitter-marquee"(ctx, W, H, t, isDark, tk, alphaScale, sb) {
      const cx = W * 0.5, cy = H * 0.5;
      const bn = (sb?.brand_name || "YOUJU").toUpperCase();
      const tapeTxt = `${bn} · LIVE 60FPS · STUDIO · LAUNCH · `;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.21);
      ctx.font = "900 54px sans-serif";
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.08)" : "rgba(29,78,216,0.075)";
      const offset = (t * 140) % 680;
      for (let row = -5; row <= 5; row++) {
        if (Math.abs(row) % 2 === 1) continue;
        ctx.fillText((tapeTxt + tapeTxt + tapeTxt).slice(0, 64), -1200 + (row % 4 === 0 ? 1 : -1) * offset, row * 240);
      }
      ctx.restore();
      [[W * 0.14, H * 0.16, 36, tk.grad_start], [W * 0.87, H * 0.22, 28, tk.grad_mid], [W * 0.15, H * 0.82, 30, tk.grad_end], [W * 0.86, H * 0.84, 38, tk.grad_start]].forEach(([sx, sy, sr, scol], idx) => {
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(t * 1.1 + idx);
        const s = 0.85 + 0.18 * Math.sin(t * 4.5 + idx);
        ctx.scale(s, s);
        ctx.fillStyle = hexToRgba(scol, 0.72 * clamp(alphaScale, 0.4, 1));
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4, rad = k % 2 === 0 ? sr : sr * 0.34;
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath(); ctx.fill(); ctx.restore();
      });
    },

    "kawaii-pastel"(ctx, W, H, t, isDark, tk, alphaScale) {
      // Soft undulating pastel candy hills + subtle polka dot texture + dreamy aurora blobs
      const cols = [tk.grad_start || "#ff6b9d", tk.grad_mid || "#a78bfa", tk.grad_end || "#34d399"];
      [[0.18, 0.22, 320, 0], [0.85, 0.34, 340, 1], [0.28, 0.78, 360, 2], [0.78, 0.82, 300, 0]].forEach(([ox, oy, rad, ci], i) => {
        const bx = ox * W + Math.sin(t * 0.5 + i) * 40;
        const by = oy * H + Math.cos(t * 0.45 + i * 1.3) * 32;
        const g = ctx.createRadialGradient(bx, by, 10, bx, by, rad);
        g.addColorStop(0, hexToRgba(cols[ci], (isDark ? 0.28 : 0.22) * alphaScale));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bx, by, rad, 0, Math.PI * 2); ctx.fill();
      });
      // Delicate pastel polka-dot grid
      ctx.fillStyle = isDark ? "rgba(255,214,235,0.08)" : "rgba(255,93,158,0.08)";
      const gap = 88;
      for (let x = gap * 0.5; x < W; x += gap) {
        for (let y = gap * 0.5; y < H; y += gap) {
          ctx.beginPath(); ctx.arc(x, y + Math.sin(x * 0.01 + t * 0.9) * 4, 3, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Bottom dreamy pastel cloud curve
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 60) {
        ctx.lineTo(x, H * 0.86 + Math.sin(x * 0.008 + t * 0.8) * 28 + Math.cos(x * 0.015 - t * 0.5) * 18);
      }
      ctx.lineTo(W, H); ctx.closePath();
      ctx.fillStyle = hexToRgba(cols[0], (isDark ? 0.16 : 0.14) * alphaScale);
      ctx.fill();
    },

    "cyber-holo"(ctx, W, H, t, _isDark, tk, alphaScale) {
      // Concentric rotating sci-fi HUD radar rings + neon perspective sweep
      const cx = W * 0.5, cy = H * 0.48;
      const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(W, H) * 0.58);
      g.addColorStop(0, hexToRgba(tk.grad_start || "#00f0ff", 0.18 * alphaScale));
      g.addColorStop(0.45, hexToRgba(tk.grad_end || "#ff2a85", 0.08 * alphaScale));
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      const baseR = Math.min(W, H) * 0.36;
      [0.68, 0.95, 1.24].forEach((mult, idx) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * (idx % 2 === 0 ? 0.32 : -0.24) + idx);
        ctx.strokeStyle = hexToRgba(idx === 1 ? (tk.grad_end || "#ff2a85") : (tk.grad_start || "#00f0ff"), 0.24 * alphaScale);
        ctx.lineWidth = idx === 1 ? 2 : 1.5;
        ctx.setLineDash(idx === 0 ? [18, 14] : idx === 1 ? [44, 22, 8, 22] : [6, 18]);
        ctx.beginPath(); ctx.arc(0, 0, baseR * mult, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      });

      // Sci-fi corner bracket ticks
      ctx.strokeStyle = hexToRgba(tk.grad_start || "#00f0ff", 0.32 * alphaScale);
      ctx.lineWidth = 2;
      const m = 44, arm = 36;
      [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, dx, dy]) => {
        ctx.beginPath(); ctx.moveTo(x + dx * arm, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * arm); ctx.stroke();
      });
    },
  };

  window.PromoShaders = {
    draw(ctx, W, H, shaderId, t, isDark, tk, intensity = 1.0, sb = null) {
      ctx.clearRect(0, 0, W, H);
      if (intensity <= 0.01) return;
      const fn = handlers[shaderId] || handlers["apple-halo"];
      fn(ctx, W, H, t, isDark, tk, clamp(intensity, 0.2, 1.6), sb);
    },
  };
})();
