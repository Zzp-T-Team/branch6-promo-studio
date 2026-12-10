(() => {
  function pickSupportedMime() {
    const candidates = [
      { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" },
      { mime: "video/mp4;codecs=avc1", ext: "mp4" },
      { mime: "video/mp4", ext: "mp4" },
      { mime: "video/webm;codecs=vp9,opus", ext: "webm" },
      { mime: "video/webm;codecs=vp8,opus", ext: "webm" },
      { mime: "video/webm", ext: "webm" },
    ];
    for (const c of candidates) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(c.mime)) return c;
    }
    return { mime: "", ext: "webm" };
  }

  function dimsFor720p(aspect) {
    if (aspect === "16:9") return [1280, 720];
    if (aspect === "1:1") return [720, 720];
    return [720, 1280];
  }

  function drawTrialBadge(ctx, W, H) {
    const text = "✦ Made with 有剧 · 视觉大片工坊";
    ctx.save();
    ctx.font = "700 16px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    const tw = ctx.measureText(text).width;
    const pw = tw + 28, ph = 34;
    const x = W - pw - 20, y = H - ph - 18;
    ctx.fillStyle = "rgba(8, 12, 22, 0.68)";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, pw, ph, 17);
    else ctx.rect(x, y, pw, ph);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(248, 250, 252, 0.90)";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 14, y + ph / 2 + 0.5);
    ctx.restore();
  }

  function createProceduralAudioTrack(audioCtx, dest, bpm, durationSec, voAudioUrl) {
    // Schedule subtle low-latency kick + hi-hat beat bed into MediaStreamDestination
    const beatLen = 60 / Math.max(80, Math.min(165, Number(bpm || 128)));
    const totalBeats = Math.ceil(durationSec / beatLen);
    const t0 = audioCtx.currentTime + 0.05;
    for (let b = 0; b < totalBeats; b++) {
      const bt = t0 + b * beatLen;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(118, bt);
      osc.frequency.exponentialRampToValueAtTime(40, bt + 0.11);
      g.gain.setValueAtTime(voAudioUrl ? 0.11 : 0.22, bt);
      g.gain.exponentialRampToValueAtTime(0.001, bt + 0.13);
      osc.connect(g);
      g.connect(dest);
      osc.start(bt);
      osc.stop(bt + 0.14);
    }
    let voEl = null;
    if (voAudioUrl) {
      voEl = new Audio(voAudioUrl);
      voEl.crossOrigin = "anonymous";
      try {
        const srcNode = audioCtx.createMediaElementSource(voEl);
        const vg = audioCtx.createGain();
        vg.gain.value = 0.95;
        srcNode.connect(vg);
        vg.connect(dest);
      } catch {}
    }
    return voEl;
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function exportSilentDraft({ playerFrame, project, style, showWatermark, onProgress }) {
    const win = playerFrame?.contentWindow;
    const doc = playerFrame?.contentDocument;
    if (!win || !doc) throw new Error("播放器尚未就绪");

    const [W, H] = dimsFor720p(project.aspect || "9:16");
    const fps = 30;
    const dur = Number(style?.duration_sec || 26.25);
    const totalFrames = Math.max(30, Math.round(dur * fps));

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const fmt = pickSupportedMime();
    const stream = canvas.captureStream(fps);
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const dest = audioCtx.createMediaStreamDestination();
    const voUrl = project.storyboard?.voiceover?.enabled ? project.storyboard?.voiceover?.audio_url : null;
    const voEl = createProceduralAudioTrack(audioCtx, dest, style?.bpm || 128, dur, voUrl);
    dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));

    const chunks = [];
    const rec = new MediaRecorder(stream, fmt.mime ? { mimeType: fmt.mime, videoBitsPerSecond: 4_500_000 } : { videoBitsPerSecond: 4_500_000 });
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    const stopPromise = new Promise((resolve) => { rec.onstop = resolve; });

    await win.loadProject({
      aspect: project.aspect,
      motion_options: { ...(project.motion_options || {}), show_trial_watermark: false },
      style,
      storyboard: project.storyboard,
    });

    rec.start(200);
    if (voEl) { voEl.currentTime = 0; voEl.play().catch(() => {}); }

    const stageEl = doc.getElementById("stage");
    const bgCan = doc.getElementById("bg-canvas");
    const pCan = doc.getElementById("particle-canvas");
    const fxCan = doc.getElementById("fx-transition");
    const subTextEl = doc.getElementById("sub-text");

    for (let f = 0; f < totalFrames; f++) {
      const tStart = performance.now();
      if (win.renderFrameReady) await win.renderFrameReady(f, fps);
      else win.renderAt(f, fps);

      const stageW = parseFloat(stageEl.style.width) || 1080;
      const stageH = parseFloat(stageEl.style.height) || 1920;
      const scale = W / stageW;

      ctx.fillStyle = stageEl.style.background || style?.tokens?.bg_dark || "#05070e";
      ctx.fillRect(0, 0, W, H);
      if (bgCan) ctx.drawImage(bgCan, 0, 0, W, H);

      // Composite visible media & primary headlines from active scene
      const activeScene = Array.from(doc.querySelectorAll(".scene")).find((s) => s.style.display !== "none");
      if (activeScene) {
        const stRect = stageEl.getBoundingClientRect();
        const stScale = stRect.width / stageW || 1;

        const mediaNodes = Array.from(activeScene.querySelectorAll("img, video")).filter((m) => {
          const r = m.getBoundingClientRect();
          return r.width > 40 && r.height > 40 && window.getComputedStyle(m).opacity !== "0";
        });
        for (const m of mediaNodes) {
          try {
            const r = m.getBoundingClientRect();
            const dx = ((r.left - stRect.left) / stScale) * scale;
            const dy = ((r.top - stRect.top) / stScale) * scale;
            const dw = (r.width / stScale) * scale;
            const dh = (r.height / stScale) * scale;
            ctx.save();
            ctx.shadowColor = "rgba(0,0,0,0.45)";
            ctx.shadowBlur = 24;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(dx, dy, dw, dh, 14);
            else ctx.rect(dx, dy, dw, dh);
            ctx.clip();
            ctx.drawImage(m, dx, dy, dw, dh);
            ctx.restore();
          } catch {}
        }

        // Draw primary visible text elements cleanly
        const textSpans = Array.from(activeScene.querySelectorAll("span, div")).filter((el) => {
          if (el.children.length > 0) return false;
          const txt = (el.textContent || "").trim();
          if (!txt || txt.length > 48) return false;
          const cs = win.getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.12) return false;
          const r = el.getBoundingClientRect();
          return r.width > 16 && r.height > 14;
        });
        for (const te of textSpans.slice(0, 10)) {
          const cs = win.getComputedStyle(te);
          const r = te.getBoundingClientRect();
          const tx = ((r.left + r.width * 0.5 - stRect.left) / stScale) * scale;
          const ty = ((r.top + r.height * 0.5 - stRect.top) / stScale) * scale;
          const fs = Math.max(11, Math.round((parseFloat(cs.fontSize) || 28) * scale));
          ctx.save();
          ctx.font = `${cs.fontWeight || "800"} ${fs}px ${cs.fontFamily || "sans-serif"}`;
          ctx.fillStyle = cs.color && cs.color !== "rgba(0, 0, 0, 0)" ? cs.color : (stageEl.style.color || "#ffffff");
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText((te.textContent || "").trim(), tx, ty);
          ctx.restore();
        }
      }

      if (pCan) ctx.drawImage(pCan, 0, 0, W, H);
      if (subTextEl && subTextEl.parentElement && subTextEl.parentElement.style.display !== "none") {
        const sTxt = (subTextEl.textContent || "").trim();
        if (sTxt) {
          ctx.save();
          ctx.font = "700 20px -apple-system, 'PingFang SC', sans-serif";
          const sw = Math.min(W - 48, ctx.measureText(sTxt).width + 36);
          ctx.fillStyle = "rgba(8, 12, 24, 0.78)";
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect((W - sw) / 2, H - 86, sw, 42, 21);
          else ctx.rect((W - sw) / 2, H - 86, sw, 42);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(sTxt, W / 2, H - 65, W - 64);
          ctx.restore();
        }
      }
      if (fxCan && fxCan.style.display !== "none") ctx.drawImage(fxCan, 0, 0, W, H);
      if (showWatermark) drawTrialBadge(ctx, W, H);

      if (onProgress && (f % 5 === 0 || f === totalFrames - 1)) {
        onProgress((f + 1) / totalFrames, `正在本地静默合成 720p 视频帧 ${f + 1}/${totalFrames}…`);
      }
      const elapsed = performance.now() - tStart;
      const waitMs = Math.max(2, (1000 / fps) - elapsed);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    if (voEl) voEl.pause();
    rec.stop();
    await stopPromise;
    audioCtx.close().catch(() => {});

    const blob = new Blob(chunks, { type: fmt.mime || "video/webm" });
    const safeName = (project.name || "promo-preview").replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/g, "-");
    triggerBlobDownload(blob, `${safeName}-720p-preview.${fmt.ext}`);
    return { size: blob.size, ext: fmt.ext };
  }

  async function exportGpuTabCrop({ playerFrame, iframeShell, project, style, showWatermark, onProgress }) {
    const win = playerFrame?.contentWindow;
    if (!win || !iframeShell) throw new Error("播放器画框未就绪");

    const dispStream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: "browser", frameRate: 30 },
      audio: false,
      preferCurrentTab: true,
    });

    const vTrack = dispStream.getVideoTracks()[0];
    let cropped = false;
    if (window.CropTarget && typeof vTrack.cropTo === "function") {
      try {
        const ct = await CropTarget.fromElement(iframeShell);
        await vTrack.cropTo(ct);
        cropped = true;
      } catch {}
    }

    const srcVideo = document.createElement("video");
    srcVideo.srcObject = dispStream;
    srcVideo.muted = true;
    await srcVideo.play();

    const [W, H] = dimsFor720p(project.aspect || "9:16");
    const fps = 30;
    const dur = Number(style?.duration_sec || 26.25);
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Toggle watermark inside live player too during recording
    await win.loadProject({
      aspect: project.aspect,
      motion_options: { ...(project.motion_options || {}), show_trial_watermark: showWatermark },
      style,
      storyboard: project.storyboard,
    });

    const fmt = pickSupportedMime();
    const outStream = canvas.captureStream(fps);
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const dest = audioCtx.createMediaStreamDestination();
    const voUrl = project.storyboard?.voiceover?.enabled ? project.storyboard?.voiceover?.audio_url : null;
    const voEl = createProceduralAudioTrack(audioCtx, dest, style?.bpm || 128, dur, voUrl);
    dest.stream.getAudioTracks().forEach((tr) => outStream.addTrack(tr));

    const chunks = [];
    const rec = new MediaRecorder(outStream, fmt.mime ? { mimeType: fmt.mime, videoBitsPerSecond: 5_000_000 } : { videoBitsPerSecond: 5_000_000 });
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    const stopPromise = new Promise((resolve) => { rec.onstop = resolve; });

    rec.start(200);
    if (voEl) { voEl.currentTime = 0; voEl.play().catch(() => {}); }
    const t0 = performance.now();

    try {
      while (true) {
        const elapsedSec = (performance.now() - t0) / 1000;
        if (elapsedSec >= dur) break;
        const curF = Math.min(Math.round(dur * 60), Math.round(elapsedSec * 60));
        win.renderAt(curF, 60);

        if (cropped) {
          ctx.drawImage(srcVideo, 0, 0, W, H);
        } else {
          const r = iframeShell.getBoundingClientRect();
          const dpr = srcVideo.videoWidth / Math.max(1, window.innerWidth);
          ctx.drawImage(srcVideo, r.left * dpr, r.top * dpr, r.width * dpr, r.height * dpr, 0, 0, W, H);
        }
        if (showWatermark) drawTrialBadge(ctx, W, H);
        if (onProgress) onProgress(elapsedSec / dur, `正在 GPU 原画直录 720p (${elapsedSec.toFixed(1)}s / ${dur.toFixed(1)}s)…`);
        await new Promise((r) => setTimeout(r, 1000 / fps));
      }
    } finally {
      if (voEl) voEl.pause();
      dispStream.getTracks().forEach((t) => t.stop());
      await win.loadProject({
        aspect: project.aspect,
        motion_options: { ...(project.motion_options || {}), show_trial_watermark: false },
        style,
        storyboard: project.storyboard,
      });
    }

    rec.stop();
    await stopPromise;
    audioCtx.close().catch(() => {});

    const blob = new Blob(chunks, { type: fmt.mime || "video/webm" });
    const safeName = (project.name || "promo-hd-preview").replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/g, "-");
    triggerBlobDownload(blob, `${safeName}-720p-gpu.${fmt.ext}`);
    return { size: blob.size, ext: fmt.ext };
  }

  async function startLiveOperationRecorder({ onUploaded, onToast }) {
    const notify = onToast || ((m) => console.log(m));
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: false,
      });
    } catch {
      notify("已取消窗口操作录制", "info");
      return;
    }

    const fmt = pickSupportedMime();
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : (fmt.mime || "video/webm");
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

    const highlights = [];
    const t0 = performance.now();

    // Floating HUD bar for marking Screen Studio zoom moments during live recording
    const hud = document.createElement("div");
    hud.style.cssText = "position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:10px;padding:9px 16px;border-radius:999px;background:rgba(15,23,42,0.94);border:1.5px solid #ef4444;box-shadow:0 20px 50px rgba(0,0,0,0.65);color:#fff;font:700 12.5px -apple-system,'PingFang SC',sans-serif;";
    hud.innerHTML = `
      <span style="width:10px;height:10px;border-radius:99px;background:#ef4444;box-shadow:0 0 10px #ef4444;"></span>
      <span id="lrec-timer" style="font-family:monospace;">00.0s / 15.0s</span>
      <button type="button" id="lrec-mark" style="border:1px solid rgba(96,165,250,0.5);background:rgba(37,99,235,0.25);color:#bfdbfe;padding:4px 11px;border-radius:999px;cursor:pointer;font-weight:700;font-size:11.5px;">🎯 标记微距焦点</button>
      <button type="button" id="lrec-stop" style="border:0;background:#ef4444;color:#fff;padding:5px 13px;border-radius:999px;cursor:pointer;font-weight:800;font-size:11.5px;">⏹ 完成并生成成片</button>
    `;
    document.body.appendChild(hud);

    const timerEl = hud.querySelector("#lrec-timer");
    const tickId = setInterval(() => {
      const s = (performance.now() - t0) / 1000;
      timerEl.textContent = `${s.toFixed(1)}s / 15.0s`;
      if (s >= 15.0) finish();
    }, 100);

    hud.querySelector("#lrec-mark").onclick = () => {
      const s = Number(((performance.now() - t0) / 1000).toFixed(2));
      highlights.push(s);
      notify(`🎯 已在 ${s}s 处标记微距高光点（共 ${highlights.length} 处）`, "ok");
    };

    let finished = false;
    async function finish() {
      if (finished) return;
      finished = true;
      clearInterval(tickId);
      hud.remove();
      if (rec.state !== "inactive") rec.stop();
      stream.getTracks().forEach((t) => t.stop());
    }
    hud.querySelector("#lrec-stop").onclick = finish;
    stream.getVideoTracks()[0].addEventListener("ended", finish);

    rec.onstop = async () => {
      const blob = new Blob(chunks, { type: mime });
      if (blob.size < 2000) {
        notify("录制时长过短，未生成视频", "err");
        return;
      }
      notify("⏳ 正在导入实录视频并构建 3D 微距分镜…", "info");
      const file = new File([blob], `live-recording-${Date.now().toString(36)}.webm`, { type: "video/webm" });
      const fd = new FormData();
      fd.append("file", file);
      fd.append("category", "live_macro");
      const r = await fetch("./api/assets/upload", { method: "POST", body: fd });
      if (!r.ok) {
        notify("实录视频上传失败", "err");
        return;
      }
      const meta = await r.json();
      if (typeof onUploaded === "function") onUploaded(meta, highlights);
    };

    rec.start(250);
    notify("🔴 已开始录制操作！切去你的产品页面演示交互，完成后点顶部红色按钮即可成片", "ok");
  }

  window.PromoLocalExporter = {
    exportSilentDraft,
    exportGpuTabCrop,
    startLiveOperationRecorder,
  };
})();
