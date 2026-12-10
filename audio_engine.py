"""Multi-genre procedural 48kHz stereo soundtrack + dynamic storyboard-synced UI micro-SFX synthesizer."""

from __future__ import annotations

from pathlib import Path
import subprocess
from typing import Any
import wave
import numpy as np
from scipy import signal

SR = 48000

STYLE_CHORDS: dict[str, tuple[list[tuple[list[int], int]], float]] = {
    "minimal_tech": (
        [([50, 57, 60, 64, 69], 38), ([46, 53, 57, 60, 65], 34), ([41, 48, 52, 57, 60], 41), ([48, 53, 55, 60, 67], 36)],
        0.54,
    ),
    "obsidian_pulse": (
        [([45, 52, 55, 59, 64], 33), ([41, 48, 52, 57, 60], 29), ([48, 55, 59, 62, 67], 36), ([43, 50, 55, 59, 62], 31)],
        0.48,
    ),
    "swiss_perc": (
        [([48, 55, 58, 62, 67], 36), ([46, 53, 56, 60, 65], 34), ([44, 51, 55, 58, 63], 32), ([43, 50, 55, 59, 62], 31)],
        0.60,
    ),
    "aurora_arp": (
        [([53, 60, 64, 69, 72], 41), ([48, 55, 59, 64, 67], 36), ([50, 57, 60, 64, 69], 38), ([46, 53, 57, 60, 65], 34)],
        0.68,
    ),
    "cinema_swell": (
        [([45, 52, 57, 60, 64], 33), ([41, 48, 53, 57, 60], 29), ([48, 55, 60, 64, 67], 36), ([40, 47, 52, 55, 59], 28)],
        0.22,
    ),
    "jitter_pop": (
        [([52, 59, 64, 67, 71], 40), ([50, 57, 62, 66, 69], 38), ([48, 55, 60, 64, 67], 36), ([55, 62, 67, 71, 74], 43)],
        0.65,
    ),
    "candy_pop": (
        [([53, 57, 60, 64, 72], 41), ([55, 59, 62, 67, 74], 43), ([52, 55, 59, 64, 71], 40), ([57, 60, 64, 69, 76], 45)],
        0.72,
    ),
    "cyber_arp": (
        [([45, 52, 57, 60, 67], 33), ([48, 55, 60, 64, 71], 36), ([43, 50, 55, 59, 67], 31), ([41, 48, 53, 57, 65], 29)],
        0.74,
    ),
}


def _midi_hz(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def _add_stereo(buf: np.ndarray, start_s: float, sig_l: np.ndarray, sig_r: np.ndarray | None = None, gain: float = 1.0) -> None:
    if sig_r is None:
        sig_r = sig_l
    i0 = int(round(start_s * SR))
    if i0 >= len(buf) or i0 < 0:
        return
    n = min(len(sig_l), len(buf) - i0)
    if n <= 0:
        return
    buf[i0 : i0 + n, 0] += sig_l[:n] * gain
    buf[i0 : i0 + n, 1] += sig_r[:n] * gain


def _kick(dur: float = 0.28) -> np.ndarray:
    t = np.arange(int(dur * SR)) / SR
    freq = 44.0 + 125.0 * np.exp(-t * 36.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    body = np.sin(phase) * np.exp(-t * 11.5)
    click = np.sin(2.0 * np.pi * 1750.0 * t) * np.exp(-t * 185.0) * 0.28
    return np.tanh((body + click) * np.minimum(1.0, t / 0.002) * 1.5) * 0.88


def _clap(rng: np.random.Generator, dur: float = 0.18) -> tuple[np.ndarray, np.ndarray]:
    t = np.arange(int(dur * SR)) / SR
    sos = signal.butter(3, [950, 5600], btype="bandpass", fs=SR, output="sos")
    nl = signal.sosfilt(sos, rng.standard_normal(len(t)))
    nr = signal.sosfilt(sos, rng.standard_normal(len(t)))
    env = (
        np.exp(-t * 48)
        + 0.72 * np.exp(-np.maximum(0, t - 0.010) * 58) * (t >= 0.010)
        + 0.85 * np.exp(-np.maximum(0, t - 0.020) * 22) * (t >= 0.020)
    )
    snap = np.sin(2.0 * np.pi * 220.0 * t) * np.exp(-t * 45.0) * 0.36
    return nl * env * 0.56 + snap, nr * env * 0.56 + snap


def _hat(rng: np.random.Generator, dur: float = 0.06, open_hat: bool = False) -> tuple[np.ndarray, np.ndarray]:
    t = np.arange(int(dur * SR)) / SR
    sos = signal.butter(3, 7200, btype="highpass", fs=SR, output="sos")
    nl = signal.sosfilt(sos, rng.standard_normal(len(t)))
    nr = signal.sosfilt(sos, rng.standard_normal(len(t)))
    env = np.minimum(1.0, t / 0.0015) * np.exp(-t * (18.0 if open_hat else 70.0))
    return nl * env * 0.32, nr * env * 0.32


def _bass(hz: float, dur: float = 0.24) -> np.ndarray:
    t = np.arange(int(dur * SR)) / SR
    saw = 2.0 * ((t * hz) % 1.0) - 1.0
    sub = np.sin(2.0 * np.pi * hz * t)
    sos = signal.butter(3, 500, btype="lowpass", fs=SR, output="sos")
    filt = signal.sosfilt(sos, 0.55 * saw + 0.68 * sub)
    return filt * np.minimum(1.0, t / 0.005) * np.exp(-t * 8.5) * 0.50


def _pad(notes: list[int], dur: float) -> tuple[np.ndarray, np.ndarray]:
    n = max(1, int(dur * SR))
    t = np.arange(n) / SR
    l = np.zeros_like(t)
    r = np.zeros_like(t)
    for idx, m in enumerate(notes):
        hz = _midi_hz(m)
        det = 1.0 + (idx - 1.5) * 0.0024
        l += np.sin(2.0 * np.pi * hz * det * t) + 0.26 * np.sin(2.0 * np.pi * hz * 2.0 * det * t)
        r += np.sin(2.0 * np.pi * hz / det * t) + 0.26 * np.sin(2.0 * np.pi * hz * 2.0 / det * t)
    l /= max(1, len(notes))
    r /= max(1, len(notes))
    sos = signal.butter(2, 2700, btype="lowpass", fs=SR, output="sos")
    l = signal.sosfilt(sos, l)
    r = signal.sosfilt(sos, r)
    env = np.minimum(1.0, t / 0.035) * np.maximum(0.0, np.minimum(1.0, (dur - t) / 0.08)) * (0.55 + 0.45 * np.exp(-t * 2.1))
    return l * env * 0.34, r * env * 0.34


def _pluck(hz: float, dur: float = 0.22) -> np.ndarray:
    t = np.arange(int(dur * SR)) / SR
    sig = (
        0.7 * np.sin(2.0 * np.pi * hz * t)
        + 0.35 * np.sin(2.0 * np.pi * hz * 2.0 * t) * np.exp(-t * 14.0)
        + 0.2 * np.sin(2.0 * np.pi * hz * 3.0 * t) * np.exp(-t * 24.0)
    )
    return sig * np.minimum(1.0, t / 0.003) * np.exp(-t * 13.0) * 0.27


def _whoosh(rng: np.random.Generator, dur: float = 0.40) -> tuple[np.ndarray, np.ndarray]:
    t = np.arange(int(dur * SR)) / SR
    nl = rng.standard_normal(len(t))
    nr = rng.standard_normal(len(t))
    env = np.sin(np.pi * (t / dur)) ** 1.35
    sos_low = signal.butter(2, [240, 950], btype="bandpass", fs=SR, output="sos")
    sos_hi = signal.butter(2, [1450, 4800], btype="bandpass", fs=SR, output="sos")
    w = t / dur
    sl = signal.sosfilt(sos_low, nl) * (1.0 - w) + signal.sosfilt(sos_hi, nl) * w
    sr = signal.sosfilt(sos_low, nr) * (1.0 - w) + signal.sosfilt(sos_hi, nr) * w
    return sl * env * 0.48, sr * env * 0.48


def _glass_shimmer(rng: np.random.Generator, dur: float = 0.48) -> tuple[np.ndarray, np.ndarray]:
    t = np.arange(int(dur * SR)) / SR
    wl, wr = _whoosh(rng, dur)
    chime_l = 0.35 * np.sin(2.0 * np.pi * 1318.5 * t) * np.exp(-t * 8.0) + 0.24 * np.sin(2.0 * np.pi * 1975.5 * t) * np.exp(-t * 11.0)
    chime_r = 0.35 * np.sin(2.0 * np.pi * 1322.0 * t) * np.exp(-t * 8.0) + 0.24 * np.sin(2.0 * np.pi * 2637.0 * t) * np.exp(-t * 13.0)
    env = np.minimum(1.0, t / 0.012)
    return wl * 0.72 + chime_l * env * 0.26, wr * 0.72 + chime_r * env * 0.26


def _ui_click() -> np.ndarray:
    t = np.arange(int(0.065 * SR)) / SR
    press = np.sin(2.0 * np.pi * 1650.0 * np.exp(-t * 28.0) * t) * np.exp(-t * 155.0) * 0.56
    t2 = np.maximum(0.0, t - 0.024)
    rel = np.sin(2.0 * np.pi * 2150.0 * np.exp(-t2 * 34.0) * t2) * np.exp(-t2 * 190.0) * (t >= 0.024) * 0.34
    return press + rel


def _key_tick(pitch: float = 1150.0) -> np.ndarray:
    t = np.arange(int(0.028 * SR)) / SR
    return np.sin(2.0 * np.pi * pitch * np.exp(-t * 40.0) * t) * np.exp(-t * 210.0) * 0.30


def _pop(pitch: float = 720.0) -> np.ndarray:
    t = np.arange(int(0.08 * SR)) / SR
    freq = pitch * (1.0 + 0.55 * np.exp(-t * 50.0))
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    return np.sin(phase) * np.exp(-t * 48.0) * 0.35


def _sub_boom(dur: float = 1.45) -> np.ndarray:
    t = np.arange(int(dur * SR)) / SR
    freq = 40.0 + 74.0 * np.exp(-t * 6.8)
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    return np.sin(phase) * np.minimum(1.0, t / 0.006) * np.exp(-t * 2.4) * 0.78


def _compute_scene_segments(scenes: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not scenes:
        return []
    valid = [s for s in scenes if isinstance(s, dict)]
    if not valid:
        return []
    weights = [max(0.25, float(s.get("duration_weight") or 1.0)) for s in valid]
    total = sum(weights) or 1.0
    cur = 0.0
    segs = []
    for i, sc in enumerate(valid):
        ln = weights[i] / total
        end_u = 1.0 if i == len(valid) - 1 else cur + ln
        segs.append({"idx": i, "start_u": cur, "end_u": end_u, "scene": sc})
        cur = end_u
    return segs



def _load_voiceover_and_ducking_envelope(vo_wav: Path, n_samples: int) -> tuple[np.ndarray | None, np.ndarray | None]:
    """Load 48kHz stereo voiceover WAV and compute smooth sidechain BGM ducking gain curve (-8.8dB during speech)."""
    if not vo_wav or not vo_wav.exists():
        return None, None
    try:
        with wave.open(str(vo_wav), "rb") as wf:
            ch = wf.getnchannels()
            frames = wf.readframes(wf.getnframes())
        arr = np.frombuffer(frames, dtype=np.int16).astype(np.float64) / 32768.0
        vo = arr.reshape(-1, 2) if ch == 2 else np.column_stack([arr, arr])
        out = np.zeros((n_samples, 2), dtype=np.float64)
        n = min(n_samples, len(vo))
        out[:n] = vo[:n]

        win = max(1, int(0.02 * SR))
        mono_abs = np.max(np.abs(out), axis=1)
        pad_len = ((len(mono_abs) + win - 1) // win) * win
        padded = np.zeros(pad_len, dtype=np.float64)
        padded[: len(mono_abs)] = mono_abs
        active = (np.mean(padded.reshape(-1, win), axis=1) > 0.018).astype(np.float64)

        env = np.zeros_like(active)
        cur = 0.0
        for i, val in enumerate(active):
            cur = cur + (0.45 if val > cur else 0.08) * (val - cur)
            env[i] = cur

        sample_env = np.repeat(env, win)[:n_samples]
        duck_gain = 1.0 - 0.64 * np.clip(sample_env * 1.25, 0.0, 1.0)
        return out, duck_gain[:, None]
    except Exception:
        return None, None


def synthesize_audio(
    out_wav: Path,
    audio_profile: str = "minimal_tech",
    bpm: float = 128.0,
    duration_sec: float | None = None,
    scenes: list[dict[str, Any]] | None = None,
    voiceover_wav: Path | None = None,
) -> Path:
    """Synthesize style-matched BGM + dynamic storyboard-synced UI micro-SFX to 48kHz stereo WAV."""
    beat = 60.0 / max(80.0, min(160.0, bpm))
    dur = float(duration_sec) if duration_sec else 14 * 4.0 * beat
    bars = max(4, int(round(dur / (4.0 * beat))))
    n_samples = int(round(dur * SR))

    rng = np.random.default_rng(20261205)
    music = np.zeros((n_samples, 2), dtype=np.float64)
    sfx = np.zeros((n_samples, 2), dtype=np.float64)

    chords, arp_gain = STYLE_CHORDS.get(audio_profile, STYLE_CHORDS["minimal_tech"])
    kick = _kick()
    clap_l, clap_r = _clap(rng)
    hat_c_l, hat_c_r = _hat(rng, 0.055, False)
    hat_o_l, hat_o_r = _hat(rng, 0.14, True)

    bar_len = dur / float(bars)
    beat_len = bar_len / 4.0
    is_cinema = audio_profile == "cinema_swell"
    outro_start_bar = max(2, bars - 2)

    for bar in range(bars):
        bar_t = bar * bar_len
        chord_notes, bass_midi = chords[bar % len(chords)]

        if bar < outro_start_bar:
            cl, cr = _pad(chord_notes, bar_len)
            _add_stereo(music, bar_t, cl, cr, gain=0.55 if bar < 2 else 0.74)

        if 1 <= bar < outro_start_bar:
            for b in range(4):
                bt = bar_t + b * beat_len
                if not is_cinema or b == 0:
                    _add_stereo(music, bt, kick, kick, gain=0.88 if bar > 1 else 0.68)
                if not is_cinema and bar >= 2 and b in (1, 3):
                    _add_stereo(music, bt, clap_l, clap_r, gain=0.84)
                if not is_cinema and bar >= 2:
                    for sub in range(4):
                        ht = bt + sub * (beat_len / 4.0)
                        if sub == 2:
                            _add_stereo(music, ht, hat_o_l, hat_o_r, gain=0.60)
                        else:
                            _add_stereo(music, ht, hat_c_l, hat_c_r, gain=0.40 if sub == 0 else 0.26)
                bn = _bass(_midi_hz(bass_midi), 0.24)
                _add_stereo(music, bt + beat_len * 0.5, bn, bn, gain=0.80)

            if bar >= 3 and arp_gain > 0.25:
                arp_seq = [chord_notes[1] + 12, chord_notes[2] + 12, chord_notes[3] + 12, chord_notes[4] + 12]
                for step in range(8):
                    st = bar_t + step * (beat_len * 0.5)
                    pk = _pluck(_midi_hz(arp_seq[step % len(arp_seq)]), 0.20)
                    pan = 0.85 if step % 2 == 0 else 1.15
                    _add_stereo(music, st, pk * pan, pk * (2.0 - pan), gain=arp_gain)

    segs = _compute_scene_segments(scenes)
    click_sig = _ui_click()

    if segs:
        for seg in segs[:-1]:
            cut_t = max(0.05, seg["end_u"] * dur - 0.19)
            t_out = str((seg["scene"].get("transition_out") or "auto")).lower()
            if t_out in ("optical-glass", "aurora-liquid", "prism-fold", "zoom-morph"):
                sl, sr = _glass_shimmer(rng, 0.44)
                _add_stereo(sfx, cut_t, sl, sr, gain=0.95)
            else:
                wl, wr = _whoosh(rng, 0.36)
                _add_stereo(sfx, cut_t, wl, wr, gain=0.96)

        for seg in segs:
            sc = seg["scene"]
            stype = str(sc.get("type") or "")
            d = sc.get("data") or {}
            t0 = seg["start_u"] * dur
            seg_dur = max(0.4, (seg["end_u"] - seg["start_u"]) * dur)

            if stype == "kinetic_opener":
                for b_i in range(4):
                    bt = t0 + b_i * 0.135 * seg_dur
                    _add_stereo(sfx, bt, kick, kick, gain=0.95)
                    _add_stereo(sfx, bt, clap_l, clap_r, gain=0.65)
                wl, wr = _whoosh(rng, 0.42)
                _add_stereo(sfx, t0 + 0.54 * seg_dur, wl, wr, gain=0.92)
                _add_stereo(sfx, t0 + 0.74 * seg_dur, _sub_boom(0.95), gain=0.88)

            elif stype == "browser_url_launch":
                url_str = str(d.get("url_text") or "product.studio")
                n_keys = max(6, min(14, len(url_str)))
                for k_i in range(n_keys):
                    kt = t0 + (0.06 + (k_i / n_keys) * 0.30) * seg_dur
                    _add_stereo(sfx, kt, _key_tick(1080.0 + (k_i % 4) * 75.0), gain=0.85)
                enter_t = t0 + 0.40 * seg_dur
                _add_stereo(sfx, enter_t, click_sig, gain=1.05)
                sl, sr = _glass_shimmer(rng, 0.46)
                _add_stereo(sfx, enter_t + 0.02, sl, sr, gain=0.96)
                _add_stereo(sfx, enter_t + 0.04, _sub_boom(0.85), gain=0.72)

            elif stype == "interactive_focus_zoom":
                if d.get("show_cursor") is not False:
                    ct = t0 + 0.57 * seg_dur
                    _add_stereo(sfx, ct, click_sig, gain=1.10)
                    _add_stereo(sfx, ct + 0.09, _pop(820.0), gain=0.72)

            elif stype == "macro_spotlight":
                ct = t0 + 0.74 * seg_dur
                _add_stereo(sfx, ct, click_sig, gain=1.05)
                _add_stereo(sfx, ct + 0.08, _pop(780.0), gain=0.68)

            elif stype == "theme_flip_compare":
                sl, sr = _glass_shimmer(rng, 0.52)
                _add_stereo(sfx, t0 + 0.24 * seg_dur, sl, sr, gain=0.95)
                _add_stereo(sfx, t0 + 0.62 * seg_dur, _pop(880.0), gain=0.58)

            elif stype == "webpage_scroll_tour":
                wl, wr = _whoosh(rng, 0.45)
                _add_stereo(sfx, t0 + 0.20 * seg_dur, wl, wr, gain=0.65)
                _add_stereo(sfx, t0 + 0.35 * seg_dur, _pop(740.0), gain=0.62)
                _add_stereo(sfx, t0 + 0.68 * seg_dur, _pop(860.0), gain=0.62)

            elif stype == "device_duo_showcase":
                sl, sr = _glass_shimmer(rng, 0.42)
                _add_stereo(sfx, t0 + 0.08 * seg_dur, sl, sr, gain=0.82)
                _add_stereo(sfx, t0 + 0.28 * seg_dur, _pop(760.0), gain=0.68)

            elif stype == "bento_matrix":
                for i in range(7):
                    _add_stereo(sfx, t0 + (i * 0.045 + 0.02) * seg_dur, _pop(540 + i * 48), gain=0.66)

            elif stype in ("metric_trio", "timeline_steps", "testimonial_wall", "media_collage_grid"):
                cnt = 4 if stype == "media_collage_grid" else 3
                for i in range(cnt):
                    _add_stereo(sfx, t0 + (0.10 + i * 0.11) * seg_dur, _pop(600 + i * 65), gain=0.64)

            elif stype == "card_fusion":
                boom_t = t0 + 0.79 * seg_dur
                _add_stereo(sfx, boom_t, _sub_boom(1.05), gain=0.96)
                _add_stereo(sfx, boom_t, clap_l, clap_r, gain=0.80)

            elif stype in ("feature_montage", "media_filmstrip"):
                frames = d.get("frames") if stype == "media_filmstrip" else d.get("beats")
                cnt = max(3, min(6, len(frames))) if isinstance(frames, list) and frames else 3
                for b_idx in range(cnt):
                    bt = t0 + (b_idx / float(cnt)) * seg_dur
                    _add_stereo(sfx, bt, kick, kick, gain=0.86)
                    _add_stereo(sfx, bt, _pop(840 + b_idx * 30), gain=0.66)

            elif stype == "brand_finale":
                _add_stereo(sfx, t0, _sub_boom(1.65), gain=0.98)
                rem = max(0.6, min(3.2, dur - t0 - 0.06))
                fin_l, fin_r = _pad(chords[0][0] + [chords[0][0][0] + 24], rem)
                _add_stereo(sfx, t0 + 0.06, fin_l, fin_r, gain=1.05)
                if d.get("cta_text") or d.get("website_url"):
                    _add_stereo(sfx, t0 + 0.44 * seg_dur, _pop(920.0), gain=0.60)
    else:
        for idx in range(4):
            st = idx * beat_len
            _add_stereo(sfx, st, kick, kick, gain=1.0)
            _add_stereo(sfx, st, clap_l, clap_r, gain=0.70)
        for u_trans in [1.85 / 14, 3.85 / 14, 5.80 / 14, 7.80 / 14, 10.30 / 14, 11.85 / 14]:
            w_l, w_r = _whoosh(rng, 0.36)
            _add_stereo(sfx, u_trans * dur, w_l, w_r, gain=1.0)
        _add_stereo(sfx, (5.50 / 14.0) * dur, click_sig, gain=1.0)
        fin_t = (12.0 / 14.0) * dur
        _add_stereo(sfx, fin_t, _sub_boom(1.7), gain=1.0)

    reverb = music.copy()
    for d_s, g, swap in [(0.117, 0.22, True), (0.234, 0.14, False), (0.351, 0.09, True)]:
        d = int(d_s * SR)
        if d < n_samples:
            src = music[:-d]
            if swap:
                src = src[:, ::-1]
            reverb[d:] += src * g

    vo_pcm, duck_curve = _load_voiceover_and_ducking_envelope(voiceover_wav, n_samples) if voiceover_wav else (None, None)
    if vo_pcm is not None and duck_curve is not None:
        mix = reverb * 0.84 * duck_curve + sfx * 0.68 + vo_pcm * 1.12
    else:
        mix = reverb * 0.86 + sfx * 0.94
    fade_n = min(n_samples, int(0.45 * SR))
    if fade_n > 0:
        mix[-fade_n:] *= np.linspace(1.0, 0.0, fade_n)[:, None]

    rms = float(np.sqrt(np.mean(mix ** 2)))
    if rms > 1e-6:
        mix *= (10 ** (-14.2 / 20.0)) / rms
    mix = np.tanh(mix * 0.92) / np.tanh(0.92)
    peak = float(np.max(np.abs(mix)))
    max_p = 10 ** (-1.0 / 20.0)
    if peak > max_p:
        mix *= max_p / peak

    pcm16 = np.clip(mix * 32767.0, -32768, 32767).astype(np.int16)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm16.tobytes())
    if voiceover_wav and voiceover_wav.exists() and out_wav.exists():
        with wave.open(str(out_wav), "rb") as wf:
            raw = wf.readframes(wf.getnframes())
        bgm_arr = (np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0).reshape(-1, 2)
        vo_pcm, duck_curve = _load_voiceover_and_ducking_envelope(voiceover_wav, len(bgm_arr))
        if vo_pcm is not None and duck_curve is not None:
            mixed = np.clip((bgm_arr * 0.85 * duck_curve + vo_pcm * 1.10) * 32767.0, -32768, 32767).astype(np.int16)
            with wave.open(str(out_wav), "wb") as wf_out:
                wf_out.setnchannels(2)
                wf_out.setsampwidth(2)
                wf_out.setframerate(SR)
                wf_out.writeframes(mixed.tobytes())
    return out_wav


def prepare_custom_audio(src_audio: Path, out_wav: Path, duration_sec: float, voiceover_wav: Path | None = None) -> Path:
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    fade_start = max(0.0, duration_sec - 0.6)
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-stream_loop", "-1", "-i", str(src_audio),
            "-t", f"{duration_sec:.3f}",
            "-af", f"afade=t=out:st={fade_start:.3f}:d=0.6,loudnorm=I=-15:TP=-1.0:LRA=11",
            "-ar", str(SR), "-ac", "2",
            str(out_wav),
        ],
        check=True,
    )
    if voiceover_wav and voiceover_wav.exists() and out_wav.exists():
        with wave.open(str(out_wav), "rb") as wf:
            raw = wf.readframes(wf.getnframes())
        bgm_arr = (np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0).reshape(-1, 2)
        vo_pcm, duck_curve = _load_voiceover_and_ducking_envelope(voiceover_wav, len(bgm_arr))
        if vo_pcm is not None and duck_curve is not None:
            mixed = np.clip((bgm_arr * 0.85 * duck_curve + vo_pcm * 1.10) * 32767.0, -32768, 32767).astype(np.int16)
            with wave.open(str(out_wav), "wb") as wf_out:
                wf_out.setnchannels(2)
                wf_out.setsampwidth(2)
                wf_out.setframerate(SR)
                wf_out.writeframes(mixed.tobytes())
    return out_wav
