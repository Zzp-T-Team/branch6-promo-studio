(() => {
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  function hexToRgba(hex, alpha = 1) {
    if (!hex || typeof hex !== "string") return `rgba(255,255,255,${alpha})`;
    let h = hex.replace("#", "").trim();
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6) return `rgba(255,255,255,${alpha})`;
    return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${clamp(alpha)})`;
  }

  function hash(i, k) {
    const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return s - Math.floor(s);
  }

  function drawStar(ctx, x, y, r, rot, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = color; ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, rad = k % 2 === 0 ? r : r * 0.28;
      if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }

  function drawHeart(ctx, x, y, r, rot, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    const s = r * 0.08;
    ctx.scale(s, s);
    ctx.fillStyle = color; ctx.beginPath();
    ctx.moveTo(0, 4);
    ctx.bezierCurveTo(-12, -6, -14, -18, 0, -10);
    ctx.bezierCurveTo(14, -18, 12, -6, 0, 4);
    ctx.closePath(); ctx.fill(); ctx.restore();
  }

  const systems = {
    "none"() {},

    "kawaii-sparkle"(ctx, W, H, t, _isDark, tk, al) {
      const cols = [tk.grad_start || "#ff6b9d", tk.grad_mid || "#a78bfa", tk.grad_end || "#34d399", "#facc15"];
      for (let i = 0; i < 24; i++) {
        const px = (hash(i, 1) * W + Math.sin(t * 0.8 + i) * 28) % W;
        const speed = 28 + hash(i, 2) * 32;
        const py = H - ((hash(i, 3) * H + t * speed) % (H + 80)) + 40;
        const pulse = 0.45 + 0.55 * Math.sin(t * 3.4 + i * 1.7);
        const col = hexToRgba(cols[i % cols.length], (0.35 + 0.45 * pulse) * al);
        const sz = (10 + hash(i, 4) * 14) * (0.7 + 0.3 * pulse);
        if (i % 3 === 0) {
          drawHeart(ctx, px, py, sz * 1.2, Math.sin(t * 1.5 + i) * 0.3, col);
        } else {
          drawStar(ctx, px, py, sz, t * 0.9 + i, col);
        }
      }
    },

    "sakura-petals"(ctx, W, H, t, _isDark, _tk, al) {
      for (let i = 0; i < 26; i++) {
        const speedY = 46 + hash(i, 1) * 42;
        const driftX = 30 + hash(i, 2) * 25;
        const px = (hash(i, 3) * W + t * driftX + Math.sin(t * 1.5 + i * 2.1) * 36) % (W + 60) - 30;
        const py = (hash(i, 4) * H + t * speedY) % (H + 60) - 30;
        const rot = t * (0.8 + hash(i, 5)) + i;
        const w = 11 + hash(i, 6) * 9, h = w * 0.58;
        ctx.save(); ctx.translate(px, py); ctx.rotate(rot);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? "#fda4af" : "#fbcfe8", (0.52 + 0.25 * Math.sin(t * 2 + i)) * al);
        ctx.beginPath();
        ctx.ellipse(0, 0, w, h, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },

    "cyber-matrix"(ctx, W, H, t, _isDark, tk, al) {
      const cols = 16;
      for (let c = 0; c < cols; c++) {
        const x = ((c + 0.5) / cols) * W;
        const speed = 180 + hash(c, 1) * 220;
        const len = 90 + hash(c, 2) * 140;
        const yHead = (hash(c, 3) * H + t * speed) % (H + len);
        const col = c % 3 === 0 ? (tk.grad_end || "#a855f7") : (tk.grad_start || "#38bdf8");
        const g = ctx.createLinearGradient(x, yHead - len, x, yHead);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(0.75, hexToRgba(col, 0.26 * al));
        g.addColorStop(1, hexToRgba("#ffffff", 0.55 * al));
        ctx.strokeStyle = g; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, yHead - len); ctx.lineTo(x, yHead); ctx.stroke();
      }
    },

    "nebula-constellation"(ctx, W, H, t, _isDark, tk, al) {
      const pts = [];
      const count = 24;
      for (let i = 0; i < count; i++) {
        const bx = hash(i, 1) * W, by = hash(i, 2) * H;
        const px = clamp(bx + Math.sin(t * (0.45 + hash(i, 3) * 0.5) + i * 1.9) * 58, 20, W - 20);
        const py = clamp(by + Math.cos(t * (0.42 + hash(i, 4) * 0.5) + i * 2.3) * 52, 20, H - 20);
        pts.push([px, py]);
      }
      const maxDist = Math.min(W, H) * 0.28;
      ctx.lineWidth = 1.25;
      for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
          const dx = pts[i][0] - pts[j][0], dy = pts[i][1] - pts[j][1];
          const d = Math.hypot(dx, dy);
          if (d < maxDist) {
            ctx.strokeStyle = hexToRgba(tk.grad_start || "#00f0ff", (1 - d / maxDist) * 0.28 * al);
            ctx.beginPath(); ctx.moveTo(pts[i][0], pts[i][1]); ctx.lineTo(pts[j][0], pts[j][1]); ctx.stroke();
          }
        }
      }
      pts.forEach(([px, py], i) => {
        ctx.fillStyle = hexToRgba(i % 4 === 0 ? (tk.grad_end || "#ff2a85") : (tk.grad_start || "#00f0ff"), 0.72 * al);
        ctx.beginPath(); ctx.arc(px, py, 3.2 + (i % 3), 0, Math.PI * 2); ctx.fill();
      });
    },

    "gold-bokeh"(ctx, W, H, t, _isDark, _tk, al) {
      for (let i = 0; i < 24; i++) {
        const px = (hash(i, 1) * W + Math.sin(t * 0.4 + i) * 32) % W;
        const py = H - ((hash(i, 2) * H + t * (22 + hash(i, 3) * 18)) % (H + 60)) + 30;
        const rad = 4 + hash(i, 4) * 18;
        const pulse = 0.35 + 0.65 * Math.sin(t * 1.4 + i * 2.1);
        const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
        g.addColorStop(0, hexToRgba("#fde68a", 0.36 * pulse * al));
        g.addColorStop(0.65, hexToRgba("#e09f3e", 0.18 * pulse * al));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2); ctx.fill();
      }
    },

    "confetti-pop"(ctx, W, H, t, _isDark, _tk, al) {
      const cols = ["#facc15", "#f43f5e", "#1d4ed8", "#34d399", "#38bdf8"];
      for (let i = 0; i < 28; i++) {
        const px = (hash(i, 1) * W + Math.sin(t * 1.8 + i) * 40) % W;
        const py = (hash(i, 2) * H + t * (95 + hash(i, 3) * 80)) % (H + 60) - 30;
        const rot = t * (2.2 + hash(i, 4) * 3) + i;
        ctx.save(); ctx.translate(px, py); ctx.rotate(rot);
        ctx.fillStyle = hexToRgba(cols[i % cols.length], 0.72 * al);
        if (i % 2 === 0) ctx.fillRect(-7, -4, 14, 8);
        else { ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
    },

    "prism-orbs"(ctx, W, H, t, _isDark, tk, al) {
      const cols = [tk.grad_start || "#2563eb", tk.grad_mid || "#9333ea", tk.grad_end || "#f43f5e"];
      for (let i = 0; i < 10; i++) {
        const rad = 28 + hash(i, 1) * 42;
        const px = hash(i, 2) * W + Math.cos(t * 0.7 + i) * 36;
        const py = H - ((hash(i, 3) * H + t * (28 + hash(i, 4) * 20)) % (H + 100)) + 50;
        const g = ctx.createRadialGradient(px - rad * 0.3, py - rad * 0.3, 2, px, py, rad);
        g.addColorStop(0, hexToRgba("#ffffff", 0.42 * al));
        g.addColorStop(0.45, hexToRgba(cols[i % 3], 0.28 * al));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2); ctx.fill();
      }
    },
  };

  window.PromoParticles = {
    draw(ctx, W, H, particleId, t, isDark, tk, intensity = 1.0) {
      ctx.clearRect(0, 0, W, H);
      if (!particleId || particleId === "none" || intensity <= 0.01) return;
      const fn = systems[particleId];
      if (fn) fn(ctx, W, H, t, isDark, tk, clamp(intensity, 0.25, 1.5));
    },
  };
})();
