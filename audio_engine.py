"""Multi-genre procedural 48kHz stereo soundtrack + frame-synced UI micro-SFX synthesizer."""

from __future__ import annotations

from pathlib import Path
import subprocess
import wave
import numpy as np
from scipy import signal

SR = 48000

STYLE_CHORDS: dict[str, tuple[list[tuple[list[int], int]], float]] = {
    # (progression[(chord_midi, bass_midi)], arp_gain)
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
    t = np.arange(int(dur * SR)) / SR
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


def synthesize_audio(
    out_wav: Path,
    audio_profile: str = "minimal_tech",
    bpm: float = 128.0,
    duration_sec: float | None = None,
) -> Path:
    """Synthesize style-matched BGM + normalized timeline SFX to 48kHz stereo WAV."""
    beat = 60.0 / max(80.0, min(160.0, bpm))
    bars = 14
    dur = duration_sec if duration_sec else bars * 4.0 * beat
    n_samples = int(round(dur * SR))

    rng = np.random.default_rng(20261205)
    music = np.zeros((n_samples, 2), dtype=np.float64)
    sfx = np.zeros((n_samples, 2), dtype=np.float64)

    chords, arp_gain = STYLE_CHORDS.get(audio_profile, STYLE_CHORDS["minimal_tech"])
    kick = _kick()
    clap_l, clap_r = _clap(rng)
    hat_c_l, hat_c_r = _hat(rng, 0.055, False)
    hat_o_l, hat_o_r = _hat(rng, 0.14, True)

    bar_len = dur / 14.0
    beat_len = bar_len / 4.0
    is_cinema = audio_profile == "cinema_swell"

    for bar in range(14):
        bar_t = bar * bar_len
        chord_notes, bass_midi = chords[bar % len(chords)]

        if bar < 12:
            cl, cr = _pad(chord_notes, bar_len)
            _add_stereo(music, bar_t, cl, cr, gain=0.55 if bar < 2 else 0.74)

        if 2 <= bar <= 11:
            for b in range(4):
                bt = bar_t + b * beat_len
                if not is_cinema or b == 0:
                    _add_stereo(music, bt, kick, kick, gain=0.90)
                if not is_cinema and b in (1, 3):
                    _add_stereo(music, bt, clap_l, clap_r, gain=0.84)
                if not is_cinema:
                    for sub in range(4):
                        ht = bt + sub * (beat_len / 4.0)
                        if sub == 2:
                            _add_stereo(music, ht, hat_o_l, hat_o_r, gain=0.62)
                        else:
                            _add_stereo(music, ht, hat_c_l, hat_c_r, gain=0.42 if sub == 0 else 0.28)
                bn = _bass(_midi_hz(bass_midi), 0.24)
                _add_stereo(music, bt + beat_len * 0.5, bn, bn, gain=0.82)

            if bar >= 4 and arp_gain > 0.25:
                arp_seq = [chord_notes[1] + 12, chord_notes[2] + 12, chord_notes[3] + 12, chord_notes[4] + 12]
                for step in range(8):
                    st = bar_t + step * (beat_len * 0.5)
                    pk = _pluck(_midi_hz(arp_seq[step % len(arp_seq)]), 0.20)
                    pan = 0.85 if step % 2 == 0 else 1.15
                    _add_stereo(music, st, pk * pan, pk * (2.0 - pan), gain=arp_gain)

    # Frame-synced SFX keyed proportionally to the 14-bar timeline
    # Scene 1 strobe slams (bars 0..1)
    for idx in range(4):
        st = idx * beat_len
        _add_stereo(sfx, st, kick, kick, gain=1.0)
        _add_stereo(sfx, st, clap_l, clap_r, gain=0.70)

    # Scene 1 lockup + transitions
    wl, wr = _whoosh(rng, 0.45)
    _add_stereo(sfx, 1.3 * bar_len, wl, wr, gain=1.0)
    _add_stereo(sfx, 1.5 * bar_len, _sub_boom(1.0), _sub_boom(1.0), gain=0.92)

    for u_trans in [1.85 / 14, 3.85 / 14, 5.80 / 14, 7.80 / 14, 10.30 / 14, 11.85 / 14]:
        w_l, w_r = _whoosh(rng, 0.36)
        _add_stereo(sfx, u_trans * dur, w_l, w_r, gain=1.0)

    # Scene 3 Screen Studio click (~su=0.75 in [4/14, 6/14])
    click_t = (5.50 / 14.0) * dur
    tc = np.arange(int(0.045 * SR)) / SR
    click_sig = np.sin(2.0 * np.pi * 1450.0 * np.exp(-tc * 25.0) * tc) * np.exp(-tc * 140.0) * 0.58
    _add_stereo(sfx, click_t, click_sig, click_sig, gain=1.0)

    # Scene 4 Bento pops
    for i in range(7):
        _add_stereo(sfx, ((6.05 + i * 0.11) / 14.0) * dur, _pop(540 + i * 50), _pop(540 + i * 50), gain=0.68)

    # Scene 5B collision fusion boom
    _add_stereo(sfx, (9.92 / 14.0) * dur, _sub_boom(1.1), _sub_boom(1.1), gain=1.0)
    _add_stereo(sfx, (9.92 / 14.0) * dur, clap_l, clap_r, gain=0.82)

    # Scene 6 3-beat snaps
    for b_idx in range(3):
        bt = ((10.5 + b_idx * 0.5) / 14.0) * dur
        _add_stereo(sfx, bt, kick, kick, gain=0.90)
        _add_stereo(sfx, bt, _pop(860), _pop(900), gain=0.70)

    # Scene 7 finale boom + harmonic resolve
    fin_t = (12.0 / 14.0) * dur
    _add_stereo(sfx, fin_t, _sub_boom(1.7), _sub_boom(1.7), gain=1.0)
    fin_l, fin_r = _pad(chords[0][0] + [chords[0][0][0] + 24], min(3.2, dur - fin_t))
    _add_stereo(sfx, fin_t + 0.06, fin_l, fin_r, gain=1.05)

    # Delay reverb tail on music
    reverb = music.copy()
    for d_s, g, swap in [(0.117, 0.22, True), (0.234, 0.14, False), (0.351, 0.09, True)]:
        d = int(d_s * SR)
        if d < n_samples:
            src = music[:-d]
            if swap:
                src = src[:, ::-1]
            reverb[d:] += src * g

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
    return out_wav


def prepare_custom_audio(src_audio: Path, out_wav: Path, duration_sec: float) -> Path:
    """Trim/loop & loudness-normalize user uploaded custom BGM to 48kHz stereo WAV."""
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
    return out_wav
