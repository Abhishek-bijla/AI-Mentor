/** Pure interpolation between consecutive engine frames (no DOM). Used for smooth 2D playback. */
import type { ArrayFrame, GraphFrame, PhysicsFrame, PlotFrame } from "../api/contract";

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smooth ease-in-out so movement starts and stops gently. */
export const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Split a fractional playback position into (a, b, t) with a ≤ b and t in [0, 1). */
export function splitPosition(pos: number, count: number): { a: number; b: number; t: number } {
  const max = Math.max(0, count - 1);
  const p = Math.max(0, Math.min(max, Number.isFinite(pos) ? pos : 0));
  const a = Math.floor(p);
  const b = Math.min(max, a + 1);
  return { a, b, t: b === a ? 0 : p - a };
}

export interface ArrayItem { value: number; pos: number; from: number; to: number }
export interface ArrayTween { items: ArrayItem[]; pointers: Record<string, number>; state: ArrayFrame; t: number }

/**
 * Bars keep their identity by value: a value at index i in frame a slides to the index j where the same value
 * sits in frame b (first unused match, same index preferred). Pointers with the same name glide.
 */
export function tweenArray(a: ArrayFrame, b: ArrayFrame | undefined, t: number): ArrayTween {
  const arrA = a.array ?? [];
  if (!b || t <= 0) {
    return { items: arrA.map((v, i) => ({ value: v, pos: i, from: i, to: i })), pointers: { ...(a.pointers ?? {}) }, state: a, t: 0 };
  }
  const arrB = b.array ?? [];
  const used = new Set<number>();
  const e = ease(t);
  const items = arrA.map((v, i) => {
    let j = arrB[i] === v && !used.has(i) ? i : arrB.findIndex((w, k) => w === v && !used.has(k));
    if (j < 0) j = i;
    used.add(j);
    return { value: v, pos: lerp(i, j, e), from: i, to: j };
  });
  const pointers: Record<string, number> = {};
  const pa = a.pointers ?? {};
  const pb = b.pointers ?? {};
  for (const name of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    if (name in pa && name in pb) pointers[name] = lerp(pa[name], pb[name], e);
    else if (t < 0.5 && name in pa) pointers[name] = pa[name];
    else if (t >= 0.5 && name in pb) pointers[name] = pb[name];
  }
  return { items, pointers, state: t < 0.5 ? a : b, t };
}

/** Bodies interpolate by id; numbers (t, readouts, energy) interpolate; vectors and the trail come from the nearer frame. */
export function tweenPhysics(a: PhysicsFrame, b: PhysicsFrame | undefined, t: number): PhysicsFrame {
  if (!b || t <= 0) return a;
  const near = t < 0.5 ? a : b;
  const byId = new Map((b.bodies ?? []).map((x) => [x.id, x]));
  const bodies = (a.bodies ?? []).map((x) => {
    const y = byId.get(x.id);
    if (!y) return x;
    return {
      id: x.id, x: lerp(x.x, y.x, t), y: lerp(x.y, y.y, t),
      vx: x.vx != null && y.vx != null ? lerp(x.vx, y.vx, t) : near === a ? x.vx : y.vx,
      vy: x.vy != null && y.vy != null ? lerp(x.vy, y.vy, t) : near === a ? x.vy : y.vy,
    };
  });
  const mixRec = (ra?: Record<string, number>, rb?: Record<string, number>) => {
    if (!ra && !rb) return undefined;
    const out: Record<string, number> = {};
    for (const k of new Set([...Object.keys(ra ?? {}), ...Object.keys(rb ?? {})])) {
      const va = ra?.[k], vb = rb?.[k];
      out[k] = typeof va === "number" && typeof vb === "number" ? lerp(va, vb, t) : (t < 0.5 ? va : vb) ?? va ?? vb ?? 0;
    }
    return out;
  };
  const trail = a.trail ? [...a.trail, ...bodies.slice(0, 1).map((x) => [x.x, x.y] as [number, number])] : near.trail;
  return { t: lerp(a.t, b.t, t), bodies, trail, readouts: mixRec(a.readouts, b.readouts) ?? {}, energy: mixRec(a.energy, b.energy), vectors: near.vectors };
}

/** Nodes glide by id; nodes only in one frame fade (alpha). */
export function tweenGraph(a: GraphFrame, b: GraphFrame | undefined, t: number): GraphFrame & { alpha: Record<string, number> } {
  if (!b || t <= 0) return { ...a, alpha: {} };
  const e = ease(t);
  const nb = new Map((b.nodes ?? []).map((n) => [n.id, n]));
  const na = new Map((a.nodes ?? []).map((n) => [n.id, n]));
  const alpha: Record<string, number> = {};
  const nodes = [
    ...(a.nodes ?? []).map((n) => {
      const m = nb.get(n.id);
      if (!m) {
        alpha[n.id] = 1 - e;
        return n;
      }
      return { ...(t < 0.5 ? n : m), x: lerp(n.x, m.x, e), y: lerp(n.y, m.y, e) };
    }),
    ...(b.nodes ?? []).filter((m) => !na.has(m.id)).map((m) => {
      alpha[m.id] = e;
      return m;
    }),
  ];
  const near = t < 0.5 ? a : b;
  return { nodes, edges: near.edges ?? [], note: near.note, alpha };
}

/** Series with the same number of points morph point by point; otherwise the nearer frame is shown. */
export function tweenPlot(a: PlotFrame, b: PlotFrame | undefined, t: number): PlotFrame {
  if (!b || t <= 0) return a;
  const near = t < 0.5 ? a : b;
  const sa = a.series ?? [], sb = b.series ?? [];
  if (sa.length !== sb.length) return near;
  const series = sa.map((s, i) => {
    const o = sb[i];
    if (!o || o.points.length !== s.points.length) return t < 0.5 ? s : o;
    return { label: t < 0.5 ? s.label : o.label, points: s.points.map(([x, y], k) => [lerp(x, o.points[k][0], t), lerp(y, o.points[k][1], t)] as [number, number]) };
  });
  const ma = a.markers ?? [], mb = b.markers ?? [];
  const markers = ma.length === mb.length
    ? ma.map((m, i) => ({ label: t < 0.5 ? m.label : mb[i].label, x: lerp(m.x, mb[i].x, t), y: lerp(m.y, mb[i].y, t) }))
    : near.markers;
  return { series, markers };
}

/** Point at fraction t along a polyline. */
export function alongPolyline(pts: [number, number][], t: number): [number, number] | null {
  if (!pts.length) return null;
  if (pts.length === 1) return pts[0];
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = lens.reduce((s, l) => s + l, 0);
  if (!total) return pts[0];
  let d = Math.max(0, Math.min(1, t)) * total;
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i]) {
      const u = lens[i] ? d / lens[i] : 0;
      return [lerp(pts[i][0], pts[i + 1][0], u), lerp(pts[i][1], pts[i + 1][1], u)];
    }
    d -= lens[i];
  }
  return pts[pts.length - 1];
}
