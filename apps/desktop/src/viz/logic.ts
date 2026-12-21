/** Pure helpers for the visualization player (no DOM). */
import type { Visualization, VizStep } from "../api/contract";

/** Number of frames the player walks over (text viz: one per step). */
export function frameCount(viz: Pick<Visualization, "frames" | "steps">): number {
  const lastStep = viz.steps.reduce((m, s) => Math.max(m, s.frame), 0);
  return Math.max(1, viz.frames.length, viz.steps.length ? lastStep + 1 : 1);
}

/** Index of the step shown at `frame`: the last step whose frame ≤ current frame (-1 if none). */
export function stepIndexAt(steps: VizStep[], frame: number): number {
  let idx = -1;
  steps.forEach((s, i) => {
    if (s.frame <= frame && (idx < 0 || s.frame >= steps[idx].frame)) idx = i;
  });
  return idx;
}

/** Frame to jump to for the next (+1) or previous (-1) step. Falls back to ±1 frame when there are no steps. */
export function stepJump(steps: VizStep[], frame: number, dir: 1 | -1, total: number): number {
  const starts = Array.from(new Set(steps.map((s) => s.frame))).sort((a, b) => a - b);
  if (!starts.length) return Math.max(0, Math.min(total - 1, frame + dir));
  if (dir > 0) {
    const n = starts.find((f) => f > frame);
    return n == null ? total - 1 : Math.min(total - 1, n);
  }
  const cur = stepIndexAt(steps, frame);
  const curStart = cur >= 0 ? steps[cur].frame : 0;
  // Within a step, "back" first returns to its start; at its start it goes to the previous step.
  if (frame > curStart) return curStart;
  const prev = [...starts].reverse().find((f) => f < curStart);
  return prev ?? 0;
}

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

/** Milliseconds per frame at a playback speed. */
export function frameDelay(fps: number, speed: number): number {
  const f = Number.isFinite(fps) && fps > 0 ? fps : 1;
  return Math.max(16, 1000 / (f * Math.max(0.25, Math.min(4, speed))));
}

/** Context prefix for "Ask while watching". */
export function askMessage(title: string, stepNumber: number, caption: string, question: string): string {
  return `[Watching visualization "${title}", step ${stepNumber}: ${caption}] ${question}`;
}

/** Download name for exports, safe on Windows. */
export function safeFileName(base: string, ext: string): string {
  const b = base.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "visualization";
  return `${b}.${ext}`;
}

/** Only same-origin API files may be fetched (offline policy). */
export function isApiFileUrl(url: string): boolean {
  return /^\/api\/viz\/[A-Za-z0-9_-]+\/files\/[A-Za-z0-9._-]+$/.test(url);
}
