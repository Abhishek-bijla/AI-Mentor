/** Table of best values with the current cell and the two cells it is computed from. All numbers come from the server's calculation. */
import { useState } from "react";
import type { LabProps } from "./Lab";

interface V {
  table: (number | null)[][]; rows: string[]; cell: [number, number]; rule: "previous" | "same"; item: string;
  skip: { from: [number, number]; value: number };
  take: { from: [number, number] | null; value: number | null; gain: number; rest: number | null; enabled: boolean; why: string | null };
  winner: string | null; best: number | null; selected: string[] | null; left: number | null; correct: number | null;
  items: { name: string; w: number; v: number }[]; hidden?: boolean;
}

export function DpTable({ view, act, busy }: LabProps) {
  const v = view.current.visual as unknown as V;
  const inputs = view.state.inputs as { items: { w: number; v: number }[]; capacity: number; rule: string };
  const [r, c] = v.cell;
  const cols = v.table[0].length;
  const at = (p: [number, number] | null, i: number, j: number) => p != null && p[0] === i && p[1] === j;
  const send = (patch: Partial<typeof inputs>, toStart = false) => act({ type: "inputs", inputs: { ...inputs, ...patch }, to_start: toStart });
  const setItem = (i: number, key: "w" | "v", n: number) => send({ items: inputs.items.map((it, k) => (k === i ? { ...it, [key]: n } : it)) });
  return (
    <div>
      <div className="scroll-x" role="region" aria-label="Best value table" tabIndex={0}>
        <table className="dp" data-testid="dp-table">
          <caption>Best value for each capacity. Choose a cell to see where it comes from.</caption>
          <thead><tr><th scope="col">Items</th>{Array.from({ length: cols }, (_, j) => <th key={j} scope="col">{j}</th>)}</tr></thead>
          <tbody>
            {v.table.map((row, i) => (
              <tr key={i}>
                <th scope="row">{v.rows[i]}</th>
                {row.map((x, j) => {
                  const now = i === r && j === c;
                  const skip = at(v.skip.from, i, j);
                  const take = at(v.take.from, i, j);
                  const role = now ? "this cell" : [skip && "skip", take && "take"].filter(Boolean).join(" + ");
                  const cls = ["dp-cell", now && "now", skip && "skip", take && "take"].filter(Boolean).join(" ");
                  const text = x == null ? "?" : x;
                  return (
                    <td key={j}>
                      {i === 0 ? <span className={cls}>{text}{role ? <small>{role}</small> : null}</span> : (
                        <button type="button" className={cls} aria-current={now ? "step" : undefined}
                          aria-label={`${v.rows[i]}, capacity ${j}: ${x == null ? "not shown yet" : x}${role ? `, ${role}` : ""}`}
                          onClick={() => act({ type: "step", step: (i - 1) * cols + j })}>
                          {text}{role ? <small>{role}</small> : null}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="choice" aria-live="polite">
        <div className={v.winner === "skip" || v.winner === "tie" ? "won" : ""}><dt>Skip {v.item}</dt><dd>{v.skip.value}</dd></div>
        <div className={v.winner === "take" || v.winner === "tie" ? "won" : ""}>
          <dt>Take {v.item}</dt><dd>{v.take.enabled ? <>{v.take.gain} + {v.take.rest} = {v.take.value}</> : "Does not fit"}</dd>
        </div>
      </dl>
      {v.take.why ? <p className="muted">{v.take.why}</p> : null}
      {v.selected ? <p className="chosen">Chosen: <strong>{v.selected.length ? v.selected.join(" + ") : "nothing"}</strong>. Capacity left: <strong>{v.left}</strong>.</p> : null}
      {v.rule === "same" && v.correct != null && v.correct !== v.best ? (
        <p className="notice" role="status">This rule gives {v.best}, but the legal value is {v.correct}. An item was used more than once.</p>
      ) : null}
      <fieldset className="controls" disabled={busy}>
        <legend>Change the problem</legend>
        <label>Capacity <Num value={inputs.capacity} min={0} max={12} testid="capacity" onCommit={(n) => send({ capacity: n }, true)} /></label>
        {v.items.map((it, i) => (
          <span className="item-row" key={it.name}>
            <strong>{it.name}</strong>
            <label>weight <Num value={it.w} min={1} max={12} onCommit={(n) => setItem(i, "w", n)} /></label>
            <label>value <Num value={it.v} min={0} max={99} onCommit={(n) => setItem(i, "v", n)} /></label>
          </span>
        ))}
        <div className="row">
          <button type="button" disabled={v.items.length >= 6} onClick={() => send({ items: [...inputs.items, { w: 1, v: 1 }] }, true)}>Add item</button>
          <button type="button" disabled={v.items.length <= 1} onClick={() => send({ items: inputs.items.slice(0, -1) }, true)}>Remove last</button>
          <button type="button" onClick={() => act({ type: "reset" })}>Reset</button>
        </div>
        <label className="check"><input type="checkbox" checked={v.rule === "same"} data-testid="same-row"
          onChange={(e) => send({ rule: e.target.checked ? "same" : "previous" })} /> Try the wrong rule: read the same row</label>
      </fieldset>
    </div>
  );
}

/** A number box that saves when the value is complete and valid, never half way through typing. */
export function Num({ value, min, max, step = 1, onCommit, testid }: { value: number; min: number; max: number; step?: number; onCommit: (n: number) => void; testid?: string }) {
  const [text, setText] = useState<string | null>(null);
  const commit = (s: string) => {
    const n = Number(s);
    if (s.trim() !== "" && Number.isFinite(n) && n >= min && n <= max && n !== value) onCommit(n);
  };
  const bad = text != null && (text.trim() === "" || !(Number(text) >= min && Number(text) <= max));
  return (
    <input type="number" inputMode="decimal" value={text ?? value} min={min} max={max} step={step} data-testid={testid} aria-invalid={bad || undefined}
      title={`From ${min} to ${max}`}
      onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
      onBlur={() => setText(null)} />
  );
}
