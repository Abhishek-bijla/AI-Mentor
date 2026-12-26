/** Names, outer lists and inner lists, drawn from object identities the server read off real lists. */
import type { LabProps } from "./Lab";

interface V { names: Record<string, string>; outer: Record<string, string[]>; inner: Record<string, (number | string)[]>; code: string[]; line: number; shared: number[] }

export function ObjectGraph({ view, act, busy }: LabProps) {
  const v = view.current.visual as unknown as V;
  const inputs = view.state.inputs as { a: number[][]; copy: string; op: string; index: number; value: number };
  const send = (patch: Partial<typeof inputs>) => act({ type: "inputs", inputs: { ...inputs, ...patch } });
  const outers = Object.keys(v.outer);
  const inners = Object.keys(v.inner);
  const slots = Math.max(...outers.map((o) => v.outer[o].length));
  const H = 40;
  const oy = (i: number) => 24 + i * (slots * H + 30);
  const height = Math.max(oy(outers.length) + 4, inners.length * 58 + 24);
  const iy = (i: number) => 24 + (i + 0.5) * ((height - 24) / inners.length) - H / 2;
  const uses = (k: string) => outers.filter((o) => v.outer[o].includes(k)).length;
  return (
    <div>
      <ol className="program" aria-label="Program">
        {v.code.map((line, i) => (
          <li key={i} className={i === v.line ? "now" : i > v.line ? "later" : ""} aria-current={i === v.line ? "step" : undefined}><code>{line}</code></li>
        ))}
      </ol>
      <svg className="graph" viewBox={`0 0 400 ${height}`} role="img" aria-label={view.current.alt} data-testid="object-graph">
        <defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z" /></marker><marker id="tip-shared" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto"><path className="shared" d="M0 0 8 4 0 8z" /></marker></defs>
        <text x="4" y="14" className="cap">Name</text><text x="120" y="14" className="cap">Outer list</text><text x="284" y="14" className="cap">Inner lists</text>
        {Object.entries(v.names).map(([n, o], i) => {
          const oi = outers.indexOf(o);
          const same = Object.values(v.names).filter((x) => x === o).length > 1;
          const y = oy(oi) + 20 + (same ? i * 34 : 0);
          return <g key={n}><text x="10" y={y + 6} className="name">{n}</text><line x1="28" y1={y} x2="116" y2={oy(oi) + 20} markerEnd="url(#tip)" /></g>;
        })}
        {outers.map((o, oi) => v.outer[o].map((k, s) => {
          const y = oy(oi) + s * H;
          const ii = inners.indexOf(k);
          return (
            <g key={o + s}>
              <rect x="120" y={y} width="56" height={H} /><text x="148" y={y + 25} textAnchor="middle">{s}</text>
              <line x1="176" y1={y + H / 2} x2="280" y2={iy(ii) + H / 2} markerEnd={uses(k) > 1 ? "url(#tip-shared)" : "url(#tip)"} className={uses(k) > 1 ? "shared" : ""} />
            </g>
          );
        }))}
        {inners.map((k, i) => (
          <g key={k}>
            <rect x="284" y={iy(i)} width="108" height={H} className={uses(k) > 1 ? "shared" : ""} />
            <text x="338" y={iy(i) + 25} textAnchor="middle">[{v.inner[k].join(", ")}]</text>
            {uses(k) > 1 ? <text x="338" y={iy(i) + H + 13} textAnchor="middle" className="cap">shared by both</text> : null}
          </g>
        ))}
      </svg>
      <fieldset className="controls" disabled={busy}>
        <legend>Change the program</legend>
        <label>Copy with{" "}
          <select value={inputs.copy} data-testid="copy-kind" onChange={(e) => send({ copy: e.target.value })}>
            <option value="alias">b = a</option><option value="shallow">a.copy()</option><option value="deep">copy.deepcopy(a)</option>
          </select>
        </label>
        <label>Then{" "}
          <select value={inputs.op} data-testid="op-kind" onChange={(e) => send({ op: e.target.value })}>
            <option value="append">append to b[{inputs.index}]</option><option value="assign">assign b[{inputs.index}]</option>
          </select>
        </label>
        <button type="button" onClick={() => act({ type: "reset" })}>Reset</button>
      </fieldset>
    </div>
  );
}
