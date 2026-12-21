/** Contact sounds for 3D models, synthesised on the fly with Web Audio (no audio files, fully offline).
 *  metal → bright inharmonic clink; glass → high pure ping; soft → low muffled thud. Quiet, short, and off when the
 *  learner turns "Sound effects" off. */
import type { SoundKind } from "./cinematic";

const KEY = "mentoros:viz-sfx";
export function sfxEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}
export function setSfxEnabled(on: boolean): void {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode */ }
}

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    return ctx.state === "running" ? ctx : null;
  } catch {
    return null;
  }
}

/** Frequencies (Hz) and decay (s) per material. Metal partials are inharmonic like a struck bar. */
export const VOICES: Record<SoundKind, { partials: [number, number][]; decay: number; noise: number; lowpass: number }> = {
  metal: { partials: [[880, 1], [2427, 0.5], [4752, 0.25]], decay: 0.35, noise: 0.15, lowpass: 9000 },
  glass: { partials: [[1760, 1], [3520, 0.3]], decay: 0.6, noise: 0.02, lowpass: 12000 },
  soft: { partials: [[110, 1], [165, 0.4]], decay: 0.12, noise: 0.35, lowpass: 900 },
};

/** Play one contact sound now. `weight` (0..1) scales loudness, e.g. by how far the part travelled. */
export function playContact(kind: SoundKind, weight = 1): boolean {
  if (!sfxEnabled()) return false;
  const ac = audio();
  if (!ac) return false;
  const v = VOICES[kind];
  const t = ac.currentTime;
  const out = ac.createGain();
  const peak = 0.09 * Math.max(0.3, Math.min(1, weight));
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(peak, t + 0.004);
  out.gain.exponentialRampToValueAtTime(0.0001, t + v.decay);
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = v.lowpass;
  out.connect(lp).connect(ac.destination);
  const jitter = 1 + (Math.random() - 0.5) * 0.06; // no two hits identical
  for (const [f, a] of v.partials) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = f * jitter;
    g.gain.value = a;
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + v.decay + 0.05);
  }
  if (v.noise > 0) { // short transient of the impact itself
    const len = Math.floor(ac.sampleRate * 0.03);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const n = ac.createBufferSource();
    const ng = ac.createGain();
    n.buffer = buf;
    ng.gain.value = v.noise;
    n.connect(ng).connect(out);
    n.start(t);
  }
  return true;
}
