/** Audio-driven lip-sync: turns the live voice spectrum into the five standard mouth shapes (VRM visemes).
 *
 *  Formant bands (compared in dB) → mouth:
 *   F1 high (550–1000 Hz) vs low (200–500 Hz)   jaw opening: "aa" open, "ee"/"oo" close
 *   F2 1.8–3.2 kHz vs 1.0–1.7 kHz               lips spread ("ee", "ih") vs rounded ("oo", "oh")
 *   4–9 kHz                                      sibilance ("s", "sh"): teeth together, lips slightly spread
 *   silence / weak                               lips close (m, b, p and pauses)
 *  Works for any engine that plays real audio (Kokoro, Piper); browser voices have no audio stream → amplitude flap. */

export interface Visemes { aa: number; ih: number; ou: number; ee: number; oh: number; open: number }
export const CLOSED: Visemes = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0, open: 0 };

/** Band levels in dB. low = F1 of close vowels (ee/oo), high = F1 of open vowels (aa), mid = F2 of back vowels,
 *  f2 = F2 of front vowels (ee), sib = fricative noise (s/sh). Comparing in dB cancels the voice's natural tilt. */
export interface Bands { low: number; high: number; mid: number; f2: number; sib: number }

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Band levels (dB) from an AnalyserNode's getFloatFrequencyData (dB per bin). */
export function bandEnergies(db: Float32Array, sampleRate: number, fftSize: number): Bands {
  const hz = sampleRate / fftSize;
  const band = (lo: number, hi: number) => {
    let s = 0;
    const a = Math.max(1, Math.floor(lo / hz)), b = Math.min(db.length - 1, Math.ceil(hi / hz));
    for (let i = a; i <= b; i++) s += Math.pow(10, db[i] / 10);
    return 10 * Math.log10(s + 1e-30);
  };
  return { low: band(200, 500), high: band(550, 1000), mid: band(1000, 1700), f2: band(1800, 3200), sib: band(4000, 9000) };
}

/** Mouth shape from band levels and loudness (0..1). Pure, deterministic.
 *  jaw   = high − low  (dB): open vowels (aa, F1 ≈ 750 Hz) vs close vowels (ee/oo, F1 ≈ 300 Hz)
 *  front = f2 − mid    (dB): front vowels (ee, F2 ≈ 2.3 kHz) vs back vowels (oo/oh, F2 < 1 kHz)
 *  hiss  = sib − loudest vowel band (dB): "s"/"sh" */
export function visemesFrom(b: Bands, level: number): Visemes {
  const open = clamp01((level - 0.04) / 0.6); // below ~-30 dB: lips closed (m, b, p, pauses)
  if (open <= 0) return CLOSED;
  const jaw = clamp01((b.high - b.low + 15) / 20);
  const front = clamp01((b.f2 - b.mid + 10) / 10);
  const round = (1 - jaw) * (1 - front);
  const mid = clamp01(1 - Math.abs(b.high - b.low + 4) / 10) * (1 - front); // half-open rounded ("oh")
  let v: Visemes = {
    aa: open * jaw * (1 - front),
    ee: open * front * 0.9,
    ih: open * front * 0.4,
    ou: open * round * 0.85,
    oh: open * Math.max(round * 0.4, mid * 0.6),
    open,
  };
  if (b.sib - Math.max(b.low, b.high, b.mid) > -5) { // "s"/"sh": teeth nearly together, lips a little spread
    const k = 0.3;
    v = { aa: v.aa * k, ee: v.ee * k, ih: Math.max(v.ih * k, 0.25 * open), ou: v.ou * k, oh: v.oh * k, open: open * 0.35 };
  }
  return v;
}

/** Fast to open, slower to close (attack/release), like real lips; avoids flicker. */
export function smoothVisemes(prev: Visemes, next: Visemes, attack = 0.55, release = 0.22): Visemes {
  const s = (a: number, b: number) => a + (b - a) * (b > a ? attack : release);
  return { aa: s(prev.aa, next.aa), ih: s(prev.ih, next.ih), ou: s(prev.ou, next.ou), ee: s(prev.ee, next.ee), oh: s(prev.oh, next.oh), open: s(prev.open, next.open) };
}

/** Procedural mouth (built-in 3D tutor): height from opening + vowel, width from spread vs round. */
export function mouthScale(v: Visemes): { h: number; w: number } {
  const h = 0.029 + 0.105 * Math.min(1, v.aa + 0.75 * v.oh + 0.5 * v.ou + 0.35 * v.ee + 0.25 * v.ih);
  const w = 0.116 * (1 + 0.32 * v.ee + 0.15 * v.ih - 0.34 * v.ou - 0.18 * v.oh);
  return { h, w };
}
