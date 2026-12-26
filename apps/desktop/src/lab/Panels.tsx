/** Draws the panels a lesson step describes, plus the lesson's own controls. A new topic needs no code here. */
import { useEffect, useState } from "react";
import type { LessonControl } from "../api/contract";
import type { LabProps } from "./Lab";
import { Num } from "./DpTable";

type Panel =
  | { type: "code"; lines: string[]; now: number }
  | { type: "stack"; title: string; items: { text: string; state: string }[]; empty?: string }
  | { type: "table"; caption: string; corner: string; columns: string[]; rows: { head: string; cells: string[]; marks: string[] }[] }
  | { type: "graph"; nodes: { id: string; x: number; y: number; state: string }[]; edges: { a: string; b: string; used: boolean }[] }
  | { type: "curve"; c: number; points: number[]; label: string };

function Draw({ p, alt }: { p: Panel; alt: string }) {
  switch (p.type) {
    case "code":
      return <ol className="program" data-testid="program">{p.lines.map((l, i) => <li key={i} className={i === p.now ? "now" : ""} aria-current={i === p.now ? "step" : undefined}><code>{l}</code></li>)}</ol>;
    case "stack":
      return (
        <section className="stack"><h3>{p.title}</h3>
          {p.items.length ? <ol>{p.items.map((it, i) => <li key={i} className={it.state}>{it.text}</li>)}</ol> : <p className="muted">{p.empty}</p>}
        </section>
      );
    case "table": {
      const heads = p.rows.some((r) => r.head);
      return (
        <div className="scroll-x" role="region" aria-label={p.caption} tabIndex={0}>
          <table className="trace"><caption>{p.caption}</caption>
            <thead><tr>{heads ? <th scope="col">{p.corner}</th> : null}{p.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>{p.rows.map((r, i) => (
              <tr key={i}>{heads ? <th scope="row">{r.head}</th> : null}{r.cells.map((c, j) => <td key={j} className={r.marks[j] || undefined}>{c}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      );
    }
    case "graph": {
      const at = Object.fromEntries(p.nodes.map((n) => [n.id, n]));
      return (
        <figure className="figure">
          <svg className="graph" viewBox="0 0 360 180" role="img" aria-label={alt}>
            {p.edges.map((e) => <line key={e.a + e.b} x1={at[e.a].x} y1={at[e.a].y} x2={at[e.b].x} y2={at[e.b].y} className={e.used ? "shared" : ""} />)}
            {p.nodes.map((n) => (
              <g key={n.id} className={`node ${n.state}`}><circle cx={n.x} cy={n.y} r="17" /><text x={n.x} y={n.y + 5} textAnchor="middle">{n.id}</text></g>
            ))}
          </svg>
          <figcaption className="key"><span>Solid: visiting now</span><span>Tinted: visited</span><span>Dashed: waiting</span></figcaption>
        </figure>
      );
    }
    case "curve": {
      // The view grows with the farthest point, so a diverging run stays visible.
      const reach = Math.max(4, ...p.points.map((x) => Math.abs(x - p.c))) * 1.1;
      const X = (x: number) => 180 + ((x - p.c) / reach) * 170;
      const Y = (x: number) => 170 - ((x - p.c) / reach) ** 2 * 150;
      const line = Array.from({ length: 61 }, (_, i) => p.c - reach + (i / 30) * reach).map((x, i) => `${i ? "L" : "M"}${X(x).toFixed(1)} ${Y(x).toFixed(1)}`).join("");
      const last = p.points.length - 1;
      return (
        <figure className="figure">
          <svg className="graph curve" viewBox="0 0 360 200" role="img" aria-label={alt}>
            <line x1="5" x2="355" y1="170" y2="170" /><path className="bowl" d={line} />
            <polyline points={p.points.map((x) => `${X(x)},${Y(x)}`).join(" ")} />
            {p.points.map((x, i) => <circle key={i} cx={X(x)} cy={Y(x)} r={i === last ? 6 : 3.5} className={i === last ? "now" : ""} />)}
            <text className="cap" x={X(p.c)} y="190" textAnchor="middle">minimum at x = {p.c}</text>
          </svg>
          <figcaption className="key"><span>{p.label}</span><span>Large dot: now</span></figcaption>
        </figure>
      );
    }
  }
}

function TextInput({ value, onCommit, hint }: { value: string; onCommit: (v: string) => void; hint?: string }) {
  const [t, setT] = useState(value);
  useEffect(() => setT(value), [value]);
  return <input value={t} title={hint} autoComplete="off" onChange={(e) => setT(e.target.value)} onBlur={() => t !== value && onCommit(t)}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (t !== value) onCommit(t); } }} />;
}

export function Panels({ view, act, busy }: LabProps) {
  const inputs = view.state.inputs;
  const set = (name: string, v: unknown) => act({ type: "inputs", inputs: { ...inputs, [name]: v } });
  const control = (c: LessonControl) => {
    const v = inputs[c.name];
    if (c.kind === "multi") {
      const on = v as string[];
      return (
        <fieldset key={c.name} className="picks"><legend>{c.label}</legend>
          {c.options!.map((o) => <label key={o} className="check"><input type="checkbox" checked={on.includes(o)} onChange={() => set(c.name, on.includes(o) ? on.filter((x) => x !== o) : [...on, o])} /> {o}</label>)}
        </fieldset>
      );
    }
    return (
      <label key={c.name} className={c.kind === "range" ? "wide" : undefined} data-testid={`control-${c.name}`}>{c.label}{" "}
        {c.kind === "choice" ? <select value={String(v)} onChange={(e) => set(c.name, e.target.value)}>{c.options!.map((o) => <option key={o}>{o}</option>)}</select>
          : c.kind === "text" ? <><TextInput value={String(v)} hint={c.hint} onCommit={(t) => set(c.name, t)} /><small className="muted">{c.hint}</small></>
          : c.kind === "range" ? <><output>{String(v)}</output><input type="range" min={c.min} max={c.max} step={c.step} value={Number(v)} onChange={(e) => set(c.name, Number(e.target.value))} /></>
          : <Num value={Number(v)} min={c.min!} max={c.max!} step={c.step} onCommit={(n) => set(c.name, n)} />}
      </label>
    );
  };
  return (
    <div data-testid="panels">
      {(view.current.visual.panels as Panel[]).map((p, i) => <Draw key={i} p={p} alt={view.current.visual.hidden ? "The picture before this step." : view.current.alt} />)}
      <fieldset className="controls" disabled={busy}>
        <legend>Change the problem</legend>
        {view.controls.map(control)}
        <button type="button" onClick={() => act({ type: "reset" })}>Reset</button>
      </fieldset>
    </div>
  );
}
