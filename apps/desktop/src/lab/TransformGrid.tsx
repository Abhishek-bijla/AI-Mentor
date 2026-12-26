/** A 2×2 matrix moving the grid, the unit square and one vector. End positions come from the server; only the motion between
 *  start and end is drawn here, and it is skipped when the learner prefers reduced motion. */
import { useEffect, useState } from "react";
import type { LabProps } from "./Lab";
import { Num } from "./DpTable";

type P = [number, number];
interface V { m: [P, P]; v: P; image: P; det: number; focus: string; progress: 0 | 1; collapsed: boolean; points: { name: string; from: P; to: P }[] }
const R = 6;
const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
export const num = (x: number) => String(Math.round(x * 100) / 100).replace("-", "−");

/** Moves from the last drawn matrix to the new one, so changing a number is seen as motion of the plane. */
function useMatrix(target: number[]): number[] {
  const [m, setM] = useState(target);
  const key = target.join();
  useEffect(() => {
    if (calm() || typeof requestAnimationFrame !== "function") { setM(target); return; }
    let id = 0;
    let from: number[] = target;
    setM((cur) => { from = cur; return cur; });
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 450));
      const e = k * (2 - k);
      setM(target.map((x, i) => (k === 1 ? x : from[i] + (x - from[i]) * e)));
      if (k < 1) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return m;
}

export function TransformGrid({ view, act, busy }: LabProps) {
  const v = view.current.visual as unknown as V;
  const inputs = view.state.inputs as { m: [P, P]; v: P };
  const [[a, b], [c, d]] = v.m;
  const [ma, mb, mc, md] = useMatrix(v.progress ? [a, b, c, d] : [1, 0, 0, 1]);
  const f = (x: number, y: number): P => [ma * x + mb * y, -(mc * x + md * y)];
  const line = (p: P, q: P) => ({ x1: p[0], y1: p[1], x2: q[0], y2: q[1] });
  const ticks = Array.from({ length: 2 * R + 1 }, (_, i) => i - R);
  const set = (i: 0 | 1, j: 0 | 1, x: number) => {
    const m = inputs.m.map((r) => [...r]) as [P, P];
    m[i][j] = x;
    act({ type: "inputs", inputs: { ...inputs, m } });
  };
  const square = [f(0, 0), f(1, 0), f(1, 1), f(0, 1)].map((p) => p.join()).join(" ");
  const o: P = [0, 0];
  const [drag, setDrag] = useState<number | null>(null); // the slider follows the hand; the picture follows the server
  useEffect(() => setDrag(null), [view]);
  const scale = drag ?? inputs.m[0][0];
  return (
    <div>
      <svg className="plane" viewBox={`${-R} ${-R} ${2 * R} ${2 * R}`} role="img" aria-label={view.current.alt} data-testid="transform-grid">
        <defs><marker id="vtip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 8 4 0 8z" /></marker></defs>
        <g className="fixed-grid">{ticks.map((t) => <g key={t}><line {...line([t, -R], [t, R])} /><line {...line([-R, t], [R, t])} /></g>)}</g>
        <g className="axes"><line {...line([-R, 0], [R, 0])} /><line {...line([0, -R], [0, R])} /></g>
        <g className="moved-grid">{ticks.map((t) => <g key={t}><line {...line(f(t, -R), f(t, R))} /><line {...line(f(-R, t), f(R, t))} /></g>)}</g>
        <polygon className="unit" points={square} />
        <line className="before" {...line(o, [v.v[0], -v.v[1]])} />
        <line className="e1" {...line(o, f(1, 0))} markerEnd="url(#vtip)" />
        <line className="e2" {...line(o, f(0, 1))} markerEnd="url(#vtip)" />
        <line className="vec" {...line(o, f(v.v[0], v.v[1]))} markerEnd="url(#vtip)" />
      </svg>
      <p className="key"><span className="k-vec">Solid thick: vector</span> <span className="k-before">Dashed: vector before</span> <span className="k-unit">Shaded: unit square</span></p>
      {v.collapsed && v.progress ? <p className="notice" role="status">The plane has collapsed. Many points now share one place, so there is no way back.</p> : null}
      <div className="scroll-x">
        <table className="data-table" data-testid="points-table">
          <caption>The same picture as coordinates</caption>
          <thead><tr><th scope="col">Point</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
          <tbody>{v.points.map((p) => (
            <tr key={p.name}><th scope="row">{p.name}</th><td>({num(p.from[0])}, {num(p.from[1])})</td><td>({num(p.to[0])}, {num(p.to[1])})</td></tr>
          ))}</tbody>
        </table>
      </div>
      <fieldset className="controls">
        <legend>Change the matrix</legend>
        <label className="wide">Horizontal scale <output>{num(scale)}</output>
          <input type="range" min={-3} max={3} step={0.5} value={scale} data-testid="scale"
            onChange={(e) => { setDrag(Number(e.target.value)); set(0, 0, Number(e.target.value)); }} />
        </label>
        <div className="matrix" role="group" aria-label="Matrix entries">
          {([[0, 0], [0, 1], [1, 0], [1, 1]] as const).map(([i, j]) => (
            <label key={`${i}${j}`}><span className="sr-only">Row {i + 1}, column {j + 1}</span>
              <Num value={inputs.m[i][j]} min={-3} max={3} step={0.5} onCommit={(n) => set(i, j, n)} /></label>
          ))}
        </div>
        <button type="button" disabled={busy} onClick={() => act({ type: "reset" })}>Reset</button>
      </fieldset>
    </div>
  );
}
