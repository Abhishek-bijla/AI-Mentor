/**
 * Canvas-2D renderers for the visualization engines. Each draws one (possibly in-between) frame onto a
 * W×H logical canvas. Drawing on <canvas> (not SVG) lets the player record any engine with MediaRecorder.
 * Positions may be fractional (frame + progress) for smooth tweening; see ./tween.ts.
 */
import type {
  ArrayFrame, CpuFrame, GraphFrame, NeuralFrame, PhysicsFrame, PlotFrame, TraceFrame, Visualization,
} from "../api/contract";
import { alongPolyline, splitPosition, tweenArray, tweenGraph, tweenPhysics, tweenPlot } from "./tween";

export const W = 960;
export const H = 540;

export interface Theme {
  dark: boolean;
  bg: string; bg2: string; fg: string; muted: string; grid: string; panel: string; panel2: string; panelStroke: string;
  accent: string; accent2: string; ok: string; bad: string; warn: string; glow: string; shadow: string; series: string[];
}
export const LIGHT: Theme = {
  dark: false,
  bg: "#ffffff", bg2: "#f1f4f8", fg: "#1b1f24", muted: "#5b6470", grid: "#e3e7ec", panel: "#f7f9fb", panel2: "#e9eef4", panelStroke: "#c9d0d8",
  accent: "#2557d6", accent2: "#5b8cff", ok: "#1d7a3a", bad: "#c62828", warn: "#d98a00", glow: "#ffb020", shadow: "rgba(20,30,50,0.18)",
  series: ["#2557d6", "#e8590c", "#2b8a3e", "#ae3ec9", "#c2255c", "#0b7285"],
};
export const DARK: Theme = {
  dark: true,
  bg: "#161a20", bg2: "#1d232c", fg: "#e6e9ee", muted: "#9aa4b1", grid: "#2c323b", panel: "#222933", panel2: "#1a2028", panelStroke: "#3a424d",
  accent: "#7aa2ff", accent2: "#a5c0ff", ok: "#5fd38a", bad: "#ff8a80", warn: "#ffc24b", glow: "#ffcf4d", shadow: "rgba(0,0,0,0.5)",
  series: ["#7aa2ff", "#ff9d5c", "#69db7c", "#da77f2", "#f783ac", "#66d9e8"],
};
export function currentTheme(): Theme {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? DARK : LIGHT;
  } catch {
    return LIGHT;
  }
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Nirmala UI", "Mangal", sans-serif';
const MONO = 'ui-monospace, Consolas, "Liberation Mono", monospace';
type Ctx = CanvasRenderingContext2D;

function font(ctx: Ctx, px: number, weight = 400, mono = false) {
  ctx.font = `${weight} ${px}px ${mono ? MONO : FONT}`;
}
function text(ctx: Ctx, s: string, x: number, y: number, color: string, align: CanvasTextAlign = "left", baseline: CanvasTextBaseline = "middle") {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}
function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}
function vgrad(ctx: Ctx, y0: number, y1: number, c0: string, c1: string): CanvasGradient | string {
  const g = ctx.createLinearGradient?.(0, y0, 0, y1);
  if (!g) return c0;
  g.addColorStop(0, c0);
  g.addColorStop(1, c1);
  return g;
}
/** Rounded panel with a soft drop shadow (or a glow when active). */
function box(ctx: Ctx, t: Theme, x: number, y: number, w: number, h: number, opts: { fill?: string | CanvasGradient; stroke?: string; glow?: boolean; r?: number; lw?: number; flat?: boolean } = {}) {
  ctx.save();
  if (opts.glow) {
    ctx.shadowColor = t.glow;
    ctx.shadowBlur = 20;
  } else if (!opts.flat) {
    ctx.shadowColor = t.shadow;
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
  }
  roundRect(ctx, x, y, w, h, opts.r ?? 10);
  ctx.fillStyle = opts.fill ?? vgrad(ctx, y, y + h, t.panel, t.panel2);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = opts.glow ? 3 : opts.lw ?? 1.25;
  ctx.strokeStyle = opts.glow ? t.glow : opts.stroke ?? t.panelStroke;
  ctx.stroke();
  ctx.restore();
}
function arrow(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, lw = 2, head = 10, dashed = false) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 1) return;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const hd = Math.min(head, len * 0.6);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = "round";
  if (dashed) ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(a) * hd * 0.6, y2 - Math.sin(a) * hd * 0.6);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - hd * Math.cos(a - 0.42), y2 - hd * Math.sin(a - 0.42));
  ctx.lineTo(x2 - hd * Math.cos(a + 0.42), y2 - hd * Math.sin(a + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
/** Text on a small rounded pill (readable over drawings). */
function pill(ctx: Ctx, t: Theme, s: string, x: number, y: number, color: string, align: "left" | "center" | "right" = "center") {
  font(ctx, 12, 700);
  const w = (ctx.measureText?.(s)?.width ?? s.length * 7) + 12;
  const x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  ctx.save();
  ctx.globalAlpha = 0.92;
  roundRect(ctx, x0, y - 10, w, 20, 10);
  ctx.fillStyle = t.bg;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  text(ctx, s, x0 + w / 2, y, color, "center");
}
const fmt = (n: number, d = 2) => (Number.isInteger(n) ? String(n) : n.toFixed(d));
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
function niceStep(range: number, target = 5): number {
  const raw = Math.abs(range) / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

// ---------------- array ----------------
export function drawArray(ctx: Ctx, a: ArrayFrame, t: Theme, b?: ArrayFrame, u = 0) {
  const tw = tweenArray(a, b, u);
  const f = tw.state;
  const n = Math.max(1, (a.array ?? []).length);
  const left = 40, right = W - 40, top = 80, base = 370;
  const slot = (right - left) / n;
  const bw = Math.min(70, slot * 0.78);
  const max = Math.max(1, ...tw.items.map((it) => Math.abs(it.value)));
  const sorted = new Set(f.sorted ?? []);
  const hi = new Set(f.highlight ?? []);
  const cmp = new Set(f.compare ?? []);
  const idxNow = (it: { from: number; to: number }) => (u < 0.5 ? it.from : it.to);
  // index labels stay put
  font(ctx, 12);
  for (let i = 0; i < n; i++) text(ctx, String(i), left + slot * (i + 0.5), base + 14, t.muted, "center");
  for (const it of tw.items) {
    const i = idxNow(it);
    const cx = left + slot * (it.pos + 0.5);
    const h = Math.max(26, ((base - top) * Math.abs(it.value)) / max);
    const x = cx - bw / 2;
    const found = f.found === i;
    const c = found || sorted.has(i) ? t.ok : cmp.has(i) ? t.warn : hi.has(i) ? t.accent : null;
    const fill = c ?? vgrad(ctx, base - h, base, t.panel, t.panel2);
    box(ctx, t, x, base - h, bw, h, { fill, glow: found, r: 8 });
    // glossy highlight on the left half of the bar
    ctx.save();
    ctx.globalAlpha = c ? 0.18 : 0.5;
    roundRect(ctx, x + 3, base - h + 3, bw * 0.38, h - 6, 6);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
    font(ctx, Math.max(11, Math.min(18, bw * 0.38)), 700);
    text(ctx, fmt(it.value), cx, base - Math.min(h - 14, h / 2), c ? "#ffffff" : t.fg, "center");
  }
  // pointers glide (stacked when several share an index)
  const entries = Object.entries(tw.pointers).filter(([, v]) => typeof v === "number" && v >= -0.5 && v <= n - 0.5);
  const slotOf = new Map<number, number>();
  for (const [name, p] of entries.sort((x, y) => x[1] - y[1])) {
    const key = Math.round(p);
    const k = slotOf.get(key) ?? 0;
    slotOf.set(key, k + 1);
    const cx = left + slot * (p + 0.5);
    const y = base + 44 + k * 34;
    arrow(ctx, cx, y + 12, cx, base + 24, t.accent, 2.5);
    pill(ctx, t, name, cx, y + 22, t.accent);
  }
  font(ctx, 13);
  const legend: [string, string][] = [[t.warn, "comparing"], [t.accent, "highlight"], [t.ok, "sorted / found"]];
  legend.forEach(([c, l], i) => {
    roundRect(ctx, 40 + i * 150, 24, 14, 14, 4);
    ctx.fillStyle = c;
    ctx.fill();
    text(ctx, l, 60 + i * 150, 31, t.muted);
  });
}

// ---------------- structure ----------------
export function drawStructure(ctx: Ctx, a: GraphFrame, t: Theme, b?: GraphFrame, u = 0) {
  const f = tweenGraph(a, b, u);
  const pad = 70;
  const pos = new Map((f.nodes ?? []).map((nd) => [nd.id, { x: pad + num(nd.x) * (W - 2 * pad), y: pad + num(nd.y) * (H - 2 * pad - 40) }]));
  const R = 28;
  for (const e of f.edges ?? []) {
    const p1 = pos.get(e.from);
    const p2 = pos.get(e.to);
    if (!p1 || !p2) continue;
    const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    arrow(ctx, p1.x + Math.cos(ang) * R, p1.y + Math.sin(ang) * R, p2.x - Math.cos(ang) * (R + 2), p2.y - Math.sin(ang) * (R + 2), t.muted, 2);
    if (e.label) pill(ctx, t, e.label, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 12, t.muted);
  }
  for (const nd of f.nodes ?? []) {
    const p = pos.get(nd.id)!;
    ctx.save();
    ctx.globalAlpha = f.alpha[nd.id] ?? 1;
    if (nd.highlight) {
      ctx.shadowColor = t.glow;
      ctx.shadowBlur = 22;
    } else {
      ctx.shadowColor = t.shadow;
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
    const g = ctx.createRadialGradient?.(p.x - 8, p.y - 10, 4, p.x, p.y, R);
    if (g) {
      g.addColorStop(0, nd.highlight ? t.accent2 : t.panel);
      g.addColorStop(1, nd.highlight ? t.accent : t.panel2);
    }
    ctx.fillStyle = g ?? (nd.highlight ? t.accent : t.panel);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = nd.highlight ? 3 : 1.5;
    ctx.strokeStyle = nd.highlight ? t.glow : t.panelStroke;
    ctx.stroke();
    font(ctx, nd.label.length > 4 ? 12 : 16, 700);
    text(ctx, nd.label, p.x, p.y, nd.highlight ? "#ffffff" : t.fg, "center");
    ctx.restore();
  }
  if (f.note) {
    font(ctx, 16, 600);
    text(ctx, f.note, W / 2, H - 28, t.fg, "center");
  }
}

// ---------------- plot ----------------
export function drawPlot(ctx: Ctx, a: PlotFrame, scene: Record<string, unknown>, t: Theme, b?: PlotFrame, u = 0) {
  const f = tweenPlot(a, b, u);
  const xr = (Array.isArray(scene.x_range) ? scene.x_range : [-10, 10]) as number[];
  const yr = (Array.isArray(scene.y_range) ? scene.y_range : [-10, 10]) as number[];
  const [x0, x1] = [num(xr[0], -10), num(xr[1], 10)];
  const [y0, y1] = [num(yr[0], -10), num(yr[1], 10)];
  const L = 72, R = W - 28, T = 28, B = H - 52;
  const sx = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (R - L);
  const sy = (y: number) => B - ((y - y0) / (y1 - y0 || 1)) * (B - T);
  box(ctx, t, L, T, R - L, B - T, { fill: t.bg, r: 6, flat: true });
  ctx.save();
  font(ctx, 12);
  const xs = niceStep(x1 - x0, 10), ys = niceStep(y1 - y0, 8);
  // minor + major grid
  ctx.lineWidth = 1;
  for (let x = Math.ceil(x0 / (xs / 2)) * (xs / 2); x <= x1 + 1e-9; x += xs / 2) {
    const major = Math.abs(x / xs - Math.round(x / xs)) < 1e-6;
    ctx.strokeStyle = t.grid;
    ctx.globalAlpha = major ? 1 : 0.5;
    ctx.beginPath(); ctx.moveTo(sx(x), T); ctx.lineTo(sx(x), B); ctx.stroke();
    ctx.globalAlpha = 1;
    if (major) text(ctx, fmt(+x.toFixed(6)), sx(x), B + 16, t.muted, "center");
  }
  for (let y = Math.ceil(y0 / (ys / 2)) * (ys / 2); y <= y1 + 1e-9; y += ys / 2) {
    const major = Math.abs(y / ys - Math.round(y / ys)) < 1e-6;
    ctx.strokeStyle = t.grid;
    ctx.globalAlpha = major ? 1 : 0.5;
    ctx.beginPath(); ctx.moveTo(L, sy(y)); ctx.lineTo(R, sy(y)); ctx.stroke();
    ctx.globalAlpha = 1;
    if (major) text(ctx, fmt(+y.toFixed(6)), L - 8, sy(y), t.muted, "right");
  }
  ctx.strokeStyle = t.fg;
  ctx.lineWidth = 1.6;
  if (y0 <= 0 && y1 >= 0) arrow(ctx, L, sy(0), R + 2, sy(0), t.fg, 1.6, 8);
  if (x0 <= 0 && x1 >= 0) arrow(ctx, sx(0), B, sx(0), T - 2, t.fg, 1.6, 8);
  text(ctx, "x", R - 6, (y0 <= 0 && y1 >= 0 ? sy(0) : B) - 12, t.muted, "center");
  text(ctx, "y", (x0 <= 0 && x1 >= 0 ? sx(0) : L) + 12, T + 8, t.muted, "center");
  ctx.beginPath();
  ctx.rect(L, T, R - L, B - T);
  ctx.clip();
  (f.series ?? []).forEach((s, i) => {
    const c = t.series[i % t.series.length];
    ctx.save();
    ctx.strokeStyle = c;
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.shadowColor = c;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    let started = false;
    for (const [x, y] of s.points ?? []) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) { started = false; continue; }
      if (!started) { ctx.moveTo(sx(x), sy(y)); started = true; } else ctx.lineTo(sx(x), sy(y));
    }
    ctx.stroke();
    ctx.restore();
  });
  for (const m of f.markers ?? []) {
    ctx.save();
    ctx.shadowColor = t.glow;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(sx(m.x), sy(m.y), 6.5, 0, Math.PI * 2);
    ctx.fillStyle = t.warn;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = t.bg;
    ctx.lineWidth = 2;
    ctx.stroke();
    pill(ctx, t, `${m.label} (${fmt(m.x)}, ${fmt(m.y)})`, sx(m.x) + 12, sy(m.y) - 16, t.fg, "left");
  }
  ctx.restore();
  // legend
  const series = f.series ?? [];
  if (series.length) {
    font(ctx, 13);
    const lw = 210, lh = 14 + series.length * 22;
    box(ctx, t, R - lw - 10, T + 10, lw, lh, { r: 8 });
    series.forEach((s, i) => {
      const y = T + 28 + i * 22;
      ctx.fillStyle = t.series[i % t.series.length];
      roundRect(ctx, R - lw, y - 2, 22, 5, 2.5);
      ctx.fill();
      text(ctx, s.label.slice(0, 26), R - lw + 30, y, t.fg);
    });
  }
}

// ---------------- physics ----------------
const VEC_COLORS = (t: Theme) => ({ velocity: t.accent, component: t.accent2, force: t.bad });

export function drawPhysics(ctx: Ctx, a: PhysicsFrame, scene: Record<string, unknown>, t: Theme, b?: PhysicsFrame, u = 0, opts: { first?: PhysicsFrame; energyMax?: number } = {}) {
  const f = tweenPhysics(a, b, u);
  const bd = (scene.bounds ?? {}) as Record<string, number>;
  const xmin = num(bd.xmin, 0), xmax = num(bd.xmax, 10), ymin = num(bd.ymin, 0), ymax = num(bd.ymax, 10);
  const pendulum = scene.kind === "pendulum";
  const pad = 44;
  const k = Math.min((W - 2 * pad) / (xmax - xmin || 1), (H - 2 * pad - 20) / (ymax - ymin || 1));
  const ox = pad + ((W - 2 * pad) - k * (xmax - xmin)) / 2;
  const oy = H - pad - ((H - 2 * pad - 20) - k * (ymax - ymin)) / 2;
  const sx = (x: number) => ox + (x - xmin) * k;
  const sy = (y: number) => oy - (y - ymin) * k;
  // sky-ish backdrop
  ctx.fillStyle = vgrad(ctx, 0, H, t.bg, t.bg2);
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.strokeStyle = t.grid;
  ctx.setLineDash([4, 6]);
  ctx.strokeRect(sx(xmin), sy(ymax), (xmax - xmin) * k, (ymax - ymin) * k);
  ctx.setLineDash([]);
  // ground strip with hatching
  if (ymin <= 0 && ymax >= 0) {
    const gy = sy(0);
    ctx.fillStyle = vgrad(ctx, gy, gy + 26, t.dark ? "#3b4250" : "#b9c3cf", t.dark ? "#262c36" : "#e1e6ec");
    ctx.fillRect(sx(xmin) - 10, gy, (xmax - xmin) * k + 20, 26);
    ctx.strokeStyle = t.dark ? "#59626f" : "#8c97a4";
    ctx.lineWidth = 1;
    for (let x = sx(xmin) - 10; x < sx(xmax) + 10; x += 12) {
      ctx.beginPath(); ctx.moveTo(x, gy + 26); ctx.lineTo(x + 10, gy + 2); ctx.stroke();
    }
    ctx.strokeStyle = t.fg;
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(sx(xmin) - 10, gy); ctx.lineTo(sx(xmax) + 10, gy); ctx.stroke();
  }
  // trail
  if (f.trail && f.trail.length > 1) {
    ctx.strokeStyle = t.accent;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    f.trail.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  // launcher for projectiles
  if (!pendulum && scene.kind === "projectile") {
    const first = opts.first ?? a;
    const b0 = first.bodies?.[0];
    const start = first.trail?.[0] ?? (b0 ? [b0.x, b0.y] : [0, 0]);
    const ang = b0 && (b0.vx || b0.vy) ? Math.atan2(num(b0.vy), num(b0.vx)) : Math.PI / 4;
    const lx = sx(start[0]), ly = sy(start[1]);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.fillStyle = t.dark ? "#56606e" : "#6b7685";
    ctx.beginPath(); ctx.arc(0, 0, 16, Math.PI, 0); ctx.fill();
    ctx.rotate(-ang);
    roundRect(ctx, -4, -7, 42, 14, 5);
    ctx.fillStyle = vgrad(ctx, -7, 7, t.dark ? "#8a95a5" : "#4b5563", t.dark ? "#4b5563" : "#2b3340");
    ctx.fill();
    ctx.restore();
    // angle arc
    ctx.strokeStyle = t.muted;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(lx, ly, 56, -ang, 0); ctx.stroke();
    font(ctx, 12, 600);
    text(ctx, `${Math.round((ang * 180) / Math.PI)}°`, lx + 64, ly - 14, t.muted);
  }
  const pivot = Array.isArray(scene.pivot) ? (scene.pivot as number[]) : null;
  for (const body of f.bodies ?? []) {
    const bx = sx(body.x), by = sy(body.y);
    if (pivot) {
      const px = sx(pivot[0]), py = sy(pivot[1]);
      // ceiling mount
      ctx.fillStyle = t.dark ? "#56606e" : "#8c97a4";
      ctx.fillRect(px - 40, py - 10, 80, 8);
      // vertical reference + angle arc
      ctx.strokeStyle = t.muted;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py + Math.hypot(bx - px, by - py) + 10); ctx.stroke();
      ctx.setLineDash([]);
      const down = Math.PI / 2;
      const rodA = Math.atan2(by - py, bx - px);
      ctx.strokeStyle = t.warn;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, 48, Math.min(down, rodA), Math.max(down, rodA)); ctx.stroke();
      const theta = (Math.atan2(body.x - pivot[0], pivot[1] - body.y) * 180) / Math.PI;
      pill(ctx, t, `θ = ${theta.toFixed(1)}°`, px + (rodA < down ? 70 : -70), py + 44, t.warn);
      // rod
      ctx.strokeStyle = t.fg;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(bx, by); ctx.stroke();
      ctx.fillStyle = t.fg;
      ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
    }
    // bob / ball with highlight and shadow
    const r = pendulum ? 17 : 13;
    ctx.save();
    ctx.shadowColor = t.shadow;
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    const g = ctx.createRadialGradient?.(bx - r * 0.4, by - r * 0.45, r * 0.15, bx, by, r);
    if (g) {
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.25, t.warn);
      g.addColorStop(1, t.dark ? "#8a5a00" : "#a35f00");
    }
    ctx.fillStyle = g ?? t.warn;
    ctx.fill();
    ctx.restore();
    // legacy velocity arrow when no vectors are supplied
    if (!f.vectors?.length && body.vx != null && body.vy != null && (body.vx || body.vy)) {
      const sc = 0.15 * k;
      arrow(ctx, bx, by, bx + body.vx * sc, by - body.vy * sc, t.accent, 2.5);
    }
  }
  // computed vectors
  const colors = VEC_COLORS(t);
  for (const v of f.vectors ?? []) {
    const body = (f.bodies ?? []).find((x) => x.id === v.body) ?? f.bodies?.[0];
    if (!body) continue;
    const scale = v.kind === "force" ? k : 0.15 * k;
    let dx = num(v.dx) * scale, dy = -num(v.dy) * scale;
    // Keep arrows readable inside the scene: forces are drawn as direction + label, capped shorter.
    const cap = v.kind === "force" ? 80 : 150;
    const len = Math.hypot(dx, dy);
    if (len > cap) { dx *= cap / len; dy *= cap / len; }
    const x0 = sx(body.x), y0 = sy(body.y);
    const c = colors[v.kind] ?? t.accent;
    arrow(ctx, x0, y0, x0 + dx, y0 + dy, c, v.kind === "component" ? 2 : 3, 11, v.kind === "component");
    if (v.label) pill(ctx, t, v.label, x0 + dx + (dx >= 0 ? 8 : -8), y0 + dy + (dy >= 0 ? 12 : -12), c, dx >= 0 ? "left" : "right");
  }
  ctx.restore();
  // readouts
  const rows: [string, number][] = [["t", f.t], ...Object.entries(f.readouts ?? {})];
  const ph = 18 + rows.length * 20;
  box(ctx, t, 14, 14, 176, ph);
  font(ctx, 13, 400, true);
  rows.forEach(([k2, v], i) => text(ctx, `${k2.padEnd(6)} ${fmt(num(v), 2)}`, 26, 30 + i * 20, t.fg));
  // energy bars
  const energy = f.energy ? Object.entries(f.energy) : [];
  if (energy.length) {
    const emax = Math.max(1e-9, opts.energyMax ?? Math.max(...energy.map(([, v]) => Math.abs(num(v)))));
    const bw = 230, bh = 24 + energy.length * 26;
    const ex = W - bw - 14, ey = 14;
    box(ctx, t, ex, ey, bw, bh);
    font(ctx, 12, 700);
    text(ctx, "Energy (J)", ex + 12, ey + 14, t.muted);
    const ecol: Record<string, string> = { kinetic: "#e8590c", potential: "#0b7285", total: t.fg };
    energy.forEach(([name, v], i) => {
      const y = ey + 30 + i * 26;
      font(ctx, 12);
      text(ctx, name.slice(0, 9), ex + 12, y + 6, t.fg);
      const len = (Math.max(0, num(v)) / emax) * 120;
      ctx.fillStyle = t.grid;
      roundRect(ctx, ex + 78, y, 120, 12, 6);
      ctx.fill();
      ctx.fillStyle = ecol[name] ?? t.series[i % t.series.length];
      roundRect(ctx, ex + 78, y, Math.max(2, len), 12, 6);
      ctx.fill();
      font(ctx, 11, 400, true);
      text(ctx, fmt(num(v), 1), ex + bw - 8, y + 6, t.muted, "right");
    });
  }
  // scale bar
  const units = typeof scene.units === "string" ? scene.units : "m";
  const meters = niceStep((xmax - xmin) / 5, 1);
  const len = meters * k;
  const bx = W - 40 - len, by = H - 14;
  ctx.strokeStyle = t.fg;
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + len, by); ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(bx, by - 5); ctx.lineTo(bx, by + 5); ctx.moveTo(bx + len, by - 5); ctx.lineTo(bx + len, by + 5); ctx.stroke();
  font(ctx, 12);
  text(ctx, `${fmt(meters)} ${units}`, bx + len / 2, by - 11, t.fg, "center");
}

// ---------------- cpu ----------------
export function drawCpu(ctx: Ctx, f: CpuFrame, scene: Record<string, unknown>, t: Theme, u = 0) {
  const active = f.active ?? [];
  const activeSet = new Set(active);
  const centers = new Map<string, [number, number]>();
  const program = (Array.isArray(scene.program) ? scene.program : []) as { addr: number; text: string }[];
  box(ctx, t, 16, 16, 250, H - 90);
  font(ctx, 14, 700);
  text(ctx, "Program", 28, 34, t.fg);
  font(ctx, 13, 400, true);
  program.slice(0, 20).forEach((ln, i) => {
    const y = 60 + i * 21;
    if (ln.addr === f.pc) {
      ctx.fillStyle = t.accent;
      ctx.globalAlpha = 0.22;
      roundRect(ctx, 20, y - 10, 242, 20, 5);
      ctx.fill();
      ctx.globalAlpha = 1;
      text(ctx, "▶", 22, y, t.accent);
    }
    text(ctx, `${String(ln.addr).padStart(2, "0")}  ${ln.text}`, 34, y, ln.addr === f.pc ? t.accent : t.fg);
  });
  const phaseColor = f.phase === "fetch" ? t.accent : f.phase === "decode" ? t.warn : t.ok;
  box(ctx, t, 290, 16, 140, 34, { fill: phaseColor, stroke: phaseColor, r: 17 });
  font(ctx, 15, 700);
  text(ctx, f.phase.toUpperCase(), 360, 33, "#ffffff", "center");
  const reg = (label: string, value: string, x: number, y: number, w: number, id: string) => {
    box(ctx, t, x, y, w, 52, { glow: activeSet.has(id) });
    centers.set(id, [x + w / 2, y + 26]);
    font(ctx, 12);
    text(ctx, label, x + 10, y + 14, t.muted);
    font(ctx, 17, 700, true);
    text(ctx, value, x + 10, y + 36, t.fg);
  };
  reg("PC", String(f.pc), 290, 64, 100, "pc");
  reg("IR", f.ir || "—", 400, 64, 200, "ir");
  Object.entries(f.registers ?? {}).slice(0, 6).forEach(([name, v], i) => reg(`Reg ${name}`, String(v), 290 + (i % 3) * 105, 130 + Math.floor(i / 3) * 62, 100, `reg:${name}`));
  box(ctx, t, 290, 266, 310, 60, { glow: activeSet.has("alu") });
  centers.set("alu", [445, 296]);
  font(ctx, 16, 700);
  text(ctx, "ALU", 445, 286, t.fg, "center");
  font(ctx, 12);
  const flags = Object.entries(f.flags ?? {}).map(([k, v]) => `${k}=${v ? 1 : 0}`).join("  ");
  text(ctx, flags || "flags —", 445, 308, t.muted, "center");
  const mem = f.memory ?? [];
  const cols = 4, cw = 76, ch = 40, mx = 624, my = 16;
  font(ctx, 14, 700);
  text(ctx, "Memory", mx, my + 10, t.fg);
  mem.slice(0, 32).forEach((v, i) => {
    const x = mx + (i % cols) * (cw + 6);
    const y = my + 26 + Math.floor(i / cols) * (ch + 6);
    box(ctx, t, x, y, cw, ch, { glow: activeSet.has(`mem:${i}`), r: 7 });
    centers.set(`mem:${i}`, [x + cw / 2, y + ch / 2]);
    font(ctx, 10);
    text(ctx, `[${i}]`, x + 6, y + 10, t.muted);
    font(ctx, 15, 700, true);
    text(ctx, String(v), x + cw / 2, y + 26, t.fg, "center");
  });
  box(ctx, t, 290, H - 62, W - 306, 46, { glow: activeSet.has("out") || activeSet.has("output") });
  centers.set("out", [450, H - 39]);
  centers.set("output", [450, H - 39]);
  font(ctx, 13);
  text(ctx, "Output", 302, H - 39, t.muted);
  font(ctx, 16, 700, true);
  text(ctx, (f.output ?? []).join("  ") || "—", 370, H - 39, t.fg);
  // data bus between the active components with a travelling glow dot
  const path = active.map((id) => centers.get(id)).filter((p): p is [number, number] => !!p);
  if (path.length > 1) {
    ctx.save();
    ctx.strokeStyle = t.glow;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 3;
    ctx.setLineDash([2, 6]);
    ctx.lineCap = "round";
    ctx.beginPath();
    path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.restore();
    const dot = alongPolyline(path, u > 0 ? u : 0.5);
    if (dot) {
      ctx.save();
      ctx.shadowColor = t.glow;
      ctx.shadowBlur = 16;
      ctx.fillStyle = t.glow;
      ctx.beginPath();
      ctx.arc(dot[0], dot[1], 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

// ---------------- neural ----------------
export function drawNeural(ctx: Ctx, f: NeuralFrame, scene: Record<string, unknown>, t: Theme) {
  const layers = (Array.isArray(scene.layers) ? scene.layers : (f.activations ?? []).map((l) => l.length)) as number[];
  const weights = (Array.isArray(scene.weights) ? scene.weights : []) as number[][][];
  const L = layers.length || 1;
  const colX = (l: number) => 120 + (l * (W - 240)) / Math.max(1, L - 1);
  const rowY = (l: number, i: number) => 60 + ((i + 0.5) * (H - 150)) / Math.max(1, layers[l]);
  const R = 24;
  let wmax = 1e-9;
  for (const layer of weights) for (const row of layer ?? []) for (const w of row ?? []) wmax = Math.max(wmax, Math.abs(num(w)));
  for (let l = 1; l < L; l++) {
    for (let j = 0; j < layers[l]; j++) {
      const into = !!f.active && f.active[0] === l && f.active[1] === j;
      for (let i = 0; i < layers[l - 1]; i++) {
        const w = weights[l - 1]?.[j]?.[i];
        const mag = w == null ? 0.2 : Math.abs(num(w)) / wmax;
        ctx.save();
        ctx.strokeStyle = w == null ? t.grid : num(w) >= 0 ? t.ok : t.bad;
        ctx.globalAlpha = into ? 1 : 0.15 + 0.35 * mag;
        ctx.lineWidth = (into ? 1.5 : 0.75) + 3.5 * mag;
        if (into) {
          ctx.shadowColor = ctx.strokeStyle as string;
          ctx.shadowBlur = 8;
        }
        ctx.beginPath();
        ctx.moveTo(colX(l - 1) + R, rowY(l - 1, i));
        ctx.lineTo(colX(l) - R, rowY(l, j));
        ctx.stroke();
        ctx.restore();
        if (into && w != null) {
          const mx = colX(l - 1) + R + (colX(l) - colX(l - 1) - 2 * R) * 0.32;
          const my = rowY(l - 1, i) + (rowY(l, j) - rowY(l - 1, i)) * 0.32;
          pill(ctx, t, `w=${fmt(num(w))}`, mx, my - 10, num(w) >= 0 ? t.ok : t.bad);
        }
      }
    }
  }
  for (let l = 0; l < L; l++) {
    font(ctx, 13, 600);
    text(ctx, l === 0 ? "input" : l === L - 1 ? "output" : `hidden ${l}`, colX(l), 26, t.muted, "center");
    for (let i = 0; i < layers[l]; i++) {
      const a = f.activations?.[l]?.[i];
      const isActive = !!f.active && f.active[0] === l && f.active[1] === i;
      const x = colX(l), y = rowY(l, i);
      const level = a == null ? 0 : Math.max(0, Math.min(1, Math.abs(a)));
      ctx.save();
      if (isActive) { ctx.shadowColor = t.glow; ctx.shadowBlur = 20; } else { ctx.shadowColor = t.shadow; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2; }
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fillStyle = t.panel;
      ctx.fill();
      ctx.restore();
      if (a != null) {
        // fill rises with the activation (like a level gauge)
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, R, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = vgrad(ctx, y - R, y + R, t.accent2, t.accent);
        ctx.fillRect(x - R, y + R - 2 * R * level, 2 * R, 2 * R * level);
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.lineWidth = isActive ? 3 : 1.5;
      ctx.strokeStyle = isActive ? t.glow : t.panelStroke;
      ctx.stroke();
      font(ctx, 13, 700);
      text(ctx, a == null ? "?" : fmt(a, 2), x, y, a == null ? t.muted : level > 0.55 ? "#ffffff" : t.fg, "center");
    }
  }
  const formula = f.formula ?? (f.z != null ? `z = ${fmt(f.z, 3)}` : "");
  if (formula) {
    font(ctx, 15, 400, true);
    const w = Math.min(W - 40, (ctx.measureText?.(formula)?.width ?? formula.length * 9) + 30);
    box(ctx, t, W / 2 - w / 2, H - 58, w, 34, { r: 17 });
    text(ctx, formula, W / 2, H - 41, t.fg, "center");
  }
}

// ---------------- trace ----------------
export function drawTrace(ctx: Ctx, f: TraceFrame, scene: Record<string, unknown>, t: Theme) {
  const pane = (side: "left" | "right", x: number) => {
    const title = String(scene[`${side}_title`] ?? (side === "left" ? "Your code" : "Reference"));
    const code = String(scene[`${side}_code`] ?? "").split("\n");
    const st = f[side];
    const pw = W / 2 - 24;
    box(ctx, t, x, 12, pw, H - 24, { stroke: f.diverged ? t.bad : t.panelStroke, lw: f.diverged ? 3 : 1.25 });
    font(ctx, 15, 700);
    text(ctx, title, x + 12, 30, t.fg);
    font(ctx, 13, 400, true);
    const maxLines = 14;
    const startLine = st ? Math.max(0, Math.min(st.line - 1 - 6, code.length - maxLines)) : 0;
    code.slice(startLine, startLine + maxLines).forEach((ln, k) => {
      const lineNo = startLine + k + 1;
      const y = 56 + k * 20;
      if (st && st.line === lineNo) {
        ctx.fillStyle = f.diverged ? t.bad : t.accent;
        ctx.globalAlpha = 0.2;
        roundRect(ctx, x + 6, y - 10, pw - 12, 20, 5);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      text(ctx, String(lineNo).padStart(2), x + 12, y, t.muted);
      text(ctx, ln.slice(0, 48), x + 36, y, t.fg);
    });
    const vy = 56 + maxLines * 20 + 10;
    font(ctx, 13, 700);
    text(ctx, "Variables", x + 12, vy, t.muted);
    font(ctx, 13, 400, true);
    const vars = Object.entries(st?.vars ?? {}).slice(0, 6);
    if (!st) text(ctx, "(not available)", x + 12, vy + 20, t.muted);
    vars.forEach(([k, v], i) => text(ctx, `${k} = ${v}`.slice(0, 48), x + 12, vy + 20 + i * 18, t.fg));
    if (st?.output) {
      font(ctx, 12);
      text(ctx, `output: ${st.output.replace(/\n/g, " ⏎ ")}`.slice(0, 60), x + 12, H - 30, t.muted);
    }
  };
  pane("left", 12);
  pane("right", W / 2 + 12);
  if (f.diverged) {
    box(ctx, t, W / 2 - 90, H - 44, 180, 28, { fill: t.bad, stroke: t.bad, r: 14 });
    font(ctx, 13, 700);
    text(ctx, "Diverged here", W / 2, H - 30, "#ffffff", "center");
  }
}

/** Largest energy value over all frames, so bars share one scale (total stays level without damping). */
export function energyMax(frames: unknown[]): number {
  let m = 0;
  for (const fr of frames as PhysicsFrame[]) for (const v of Object.values(fr?.energy ?? {})) m = Math.max(m, Math.abs(num(v)));
  return m || 1;
}

/**
 * Draw a 2D-engine visualization at playback position `pos` (fractional = in between two frames).
 * Unknown engines draw only the background.
 */
export function drawFrame(ctx: Ctx, viz: Visualization, pos: number, t: Theme = currentTheme()) {
  ctx.save();
  ctx.fillStyle = vgrad(ctx, 0, H, t.bg, t.bg2);
  ctx.fillRect(0, 0, W, H);
  const { a, b, t: u } = splitPosition(pos, viz.frames.length);
  const fa = viz.frames[a];
  const fb = b !== a ? viz.frames[b] : undefined;
  try {
    if (fa != null) {
      switch (viz.engine) {
        case "array": drawArray(ctx, fa as ArrayFrame, t, fb as ArrayFrame | undefined, u); break;
        case "structure": drawStructure(ctx, fa as GraphFrame, t, fb as GraphFrame | undefined, u); break;
        case "plot": drawPlot(ctx, fa as PlotFrame, viz.scene, t, fb as PlotFrame | undefined, u); break;
        case "physics":
          drawPhysics(ctx, fa as PhysicsFrame, viz.scene, t, fb as PhysicsFrame | undefined, u, { first: viz.frames[0] as PhysicsFrame, energyMax: energyMax(viz.frames) });
          break;
        case "cpu": drawCpu(ctx, (u < 0.5 || !fb ? fa : fb) as CpuFrame, viz.scene, t, u); break;
        case "neural": drawNeural(ctx, (u < 0.5 || !fb ? fa : fb) as NeuralFrame, viz.scene, t); break;
        case "trace": drawTrace(ctx, (u < 0.5 || !fb ? fa : fb) as TraceFrame, viz.scene, t); break;
        default: break;
      }
    }
  } finally {
    ctx.restore();
  }
}

export const CANVAS_ENGINES = new Set(["array", "structure", "plot", "physics", "cpu", "neural", "trace"]);
