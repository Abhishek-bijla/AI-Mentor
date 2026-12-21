/** Cinematic direction for 3D models (presentation only — computed kinematics are never altered):
 *  - every explode/assemble move eases in and out, pulls back a little first, and outer parts settle late;
 *  - one hero part per step (focus, else the first caption part) for the light and the camera;
 *  - the moment each part lands ("contact") for material sounds, and a silent beat before the payoff step. */
import type { Model3dFrame, Model3dPart } from "../api/contract";

export interface ExplodeMove { start: number; end: number; from: number; to: number }

/** Contiguous runs of frames where `exploded` changes monotonically. */
export function explodeMoves(frames: Model3dFrame[]): ExplodeMove[] {
  const v = frames.map((f) => (typeof f.exploded === "number" ? f.exploded : 0));
  const moves: ExplodeMove[] = [];
  let i = 0;
  while (i < v.length - 1) {
    if (v[i + 1] === v[i]) { i++; continue; }
    const dir = Math.sign(v[i + 1] - v[i]);
    let j = i + 1;
    while (j < v.length - 1 && Math.sign(v[j + 1] - v[j]) === dir) j++;
    moves.push({ start: i, end: j, from: v[i], to: v[j] });
    i = j;
  }
  return moves;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/** Main travel ends here; after it, the part only settles (contact happens at this point). */
export const LAND_AT = 0.82;
const PULL = 0.07; // anticipation: pull back 7% of the move before going
const SETTLE = 0.035; // overshoot on landing, damped

/** Progress 0..1 → displacement 0..1 with anticipation, eased travel and a late, damped settle. f(0)=0, f(1)=1. */
export function shapedMove(p: number): number {
  p = clamp01(p);
  if (p === 0) return 0;
  if (p < 0.16) return -PULL * Math.sin((Math.PI * p) / 0.16); // pull back, then return to 0
  if (p < LAND_AT) return easeInOutCubic((p - 0.16) / (LAND_AT - 0.16)) * (1 + SETTLE); // eased travel, lands slightly past
  const q = (p - LAND_AT) / (1 - LAND_AT); // settle: from 1+SETTLE down to exactly 1, one small wobble
  return 1 + SETTLE * Math.cos(Math.PI * 1.5 * q) * (1 - q);
}

/** Per-part stagger 0..0.22: parts that travel further leave and land later (the "tail" settles late). */
export function partDelays(parts: Model3dPart[]): Map<string, number> {
  const mags = parts.map((p) => Math.hypot(...((p.explode ?? [0, 0, 0]) as number[])));
  const max = Math.max(1e-6, ...mags);
  return new Map(parts.map((p, i) => [p.id, 0.22 * (mags[i] / max)]));
}

/** Local progress of one part inside a move, given the move's overall progress. */
export function partProgress(moveP: number, delay: number): number {
  return clamp01((moveP - delay) / (1 - 0.22));
}

/** Explode amount for one part at a fractional playback position (falls back to the frame value outside moves). */
export function explodeFor(frames: Model3dFrame[], moves: ExplodeMove[], pos: number, delay: number): { value: number; moveIndex: number; p: number } {
  for (let k = 0; k < moves.length; k++) {
    const m = moves[k];
    if (pos >= m.start && pos <= m.end) {
      const p = partProgress((pos - m.start) / Math.max(1e-6, m.end - m.start), delay);
      return { value: m.from + (m.to - m.from) * shapedMove(p), moveIndex: k, p };
    }
  }
  const i = Math.max(0, Math.min(frames.length - 1, Math.round(pos)));
  return { value: typeof frames[i]?.exploded === "number" ? (frames[i].exploded as number) : 0, moveIndex: -1, p: 0 };
}

/** The part the current step is about: explicit focus, else the first caption part, else none (whole scene). */
export function heroAt(frames: Model3dFrame[], pos: number): string | null {
  const i = Math.max(0, Math.min(frames.length - 1, Math.round(pos)));
  const f = frames[i];
  if (!f) return null;
  return (typeof f.focus === "string" && f.focus) || (Array.isArray(f.caption_parts) && f.caption_parts[0]) || null;
}

/** 0 = wide on the whole scene … 1 = closest, reached at the last step. */
export function closeness(stepFrames: number[], pos: number): number {
  if (stepFrames.length < 2) return 0;
  let k = 0;
  for (let i = 0; i < stepFrames.length; i++) if (pos >= stepFrames[i]) k = i;
  return k / (stepFrames.length - 1);
}

/** Silent beat: no effect sounds in the last `beat` frames before the final (payoff) step. */
export function inSilentBeat(stepFrames: number[], pos: number, beat = 8): boolean {
  if (!stepFrames.length) return false;
  const payoff = stepFrames[stepFrames.length - 1];
  return pos >= payoff - beat && pos < payoff;
}

export type SoundKind = "metal" | "glass" | "soft";
/** Sound by material: transparent → glass ping, metallic → clink, everything else (plastic, rubber, tissue) → soft thud. */
export function soundKindFor(part: Model3dPart): SoundKind {
  const m = (part.material ?? {}) as { metalness?: number; opacity?: number };
  if (typeof m.opacity === "number" && m.opacity < 0.6 && (m.metalness ?? 0) < 0.5) return "glass";
  if ((m.metalness ?? 0) >= 0.5) return "metal";
  return "soft";
}

/** Light leads, camera follows: the camera starts moving this long after the hero (and the light) changes. */
export const CAMERA_LAG_S = 0.35;
/** Non-hero lights are dimmed to this fraction (≤ 0.5 = at least twice as dark as the hero). */
export const DIM = 0.4;
