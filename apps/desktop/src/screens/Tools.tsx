/** Study tools. The AI ones do one job each on this laptop; the calculator, graph and timer never use the model. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { useAsk } from "../lib/useAsk";
import { TOOLS, type ToolInfo } from "../lib/toolList";
import { CalcError, compile, show, type Fn } from "../lib/calc";
import * as focus from "../lib/focus";
import { liveSpeech, stop as stopVoice, type LiveSpeech } from "../lib/voice";
import { Answer, CONTINUE } from "../components/Answer";
import { ErrorBox, Spinner } from "../components/Common";
import { Icon } from "../components/Icon";
import { Finished } from "../components/Finished";
import { ToolGrid } from "../components/ToolGrid";
import { useToast } from "../components/Toast";
import type { Go } from "../App";

const GROUPS = ["Understand", "Exams and memory", "Work it out"] as const;
const SPEAK = "mentoros.speakAnswers"; // the same choice as in Tutor chat
const HISTORY = "mentoros.calc";

function AiTool({ info }: { info: ToolInfo & { ai: NonNullable<ToolInfo["ai"]> } }) {
  const { ai } = info;
  const settings = useAsync(() => api.settings(), []);
  const [text, setText] = useState("");
  const [marks, setMarks] = useState("5");
  const [aloud, setAloud] = useState(() => localStorage.getItem(SPEAK) !== "off");
  const { turns, ask, stop, reset, active } = useAsk(null);
  const voice = useRef<LiveSpeech | null>(null);
  const toast = useToast();
  const quiet = () => { voice.current = null; stopVoice(); };
  useEffect(() => quiet, []);

  const last = turns.at(-1);
  useEffect(() => { // the opening is prepared while the answer is written; reading starts when the text is complete
    const v = voice.current;
    if (!v || !last) return;
    if (last.state === "writing") v.push(last.answer);
    if (last.state === "done") { voice.current = null; void v.finish(last.answer).then((r) => { if (r.detail) toast(r.detail); }, (e) => toast(errorText(e), "warning")); }
    if (last.state === "failed" || last.state === "stopped") quiet();
  }, [last, toast]);

  const send = (message: string, again: boolean) => {
    quiet();
    if (!again) reset();
    if (aloud && settings.data?.tts_enabled) voice.current = liveSpeech(settings.data, undefined, { hold: true });
    void ask({ message, role: "teacher", use_documents: false, tool: ai.tool });
  };
  const run = () => {
    const body = text.trim();
    if (body && !active) send(ai.tool === "exam" ? `${body}\n(${marks} marks)` : body, false);
  };
  const keys = (e: KeyboardEvent) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } };
  const whole = turns.map((t) => t.answer).join("\n\n");
  return (
    <>
      <form className="tool-form" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <label htmlFor="tool-text">{ai.label}</label>
        <textarea id="tool-text" data-testid="tool-text" rows={ai.rows} maxLength={6000} value={text} placeholder={ai.placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={keys} />
        <div className="row">
          {active ? <button type="button" onClick={() => { quiet(); stop(); }}><Icon name="stop" /> Stop</button>
            : <button type="submit" className="primary" disabled={!text.trim()} data-testid="tool-run">{ai.button}</button>}
          {ai.tool === "exam" ? <label className="check">Marks <select value={marks} onChange={(e) => setMarks(e.target.value)}>{["2", "3", "5", "7", "10"].map((m) => <option key={m}>{m}</option>)}</select></label> : null}
          {!text ? <button type="button" className="text" onClick={() => setText(ai.example)}>Use an example</button> : null}
          {settings.data?.tts_enabled ? (
            <label className="check push"><input type="checkbox" checked={aloud} onChange={(e) => {
              setAloud(e.target.checked);
              localStorage.setItem(SPEAK, e.target.checked ? "on" : "off");
              if (!e.target.checked) quiet();
            }} /> Speak answers</label>
          ) : null}
        </div>
      </form>
      {turns.length ? (
        <section className="tool-result" aria-label="Result" data-testid="tool-result">
          {turns.map((t, i) => <Answer key={t.key} turn={t} onSource={() => { /* tools use no books */ }} onAgain={(q) => send(q, q === CONTINUE || i > 0)} />)}
          {last?.state === "done" && ai.tool === "exam" ? <p className="muted">The marks are a study guide, not an official marking scheme.</p> : null}
          {last?.state === "done" ? <Finished key={last.key} title={`${info.name}: ${turns[0].question.split("\n")[0]}`} text={whole} settings={settings.data} /> : null}
        </section>
      ) : null}
    </>
  );
}

function CardMaker({ go }: { go: Go }) {
  const [text, setText] = useState("");
  const [n, setN] = useState(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cards, setCards] = useState<{ front: string; back: string; keep: boolean }[]>([]);
  const [saved, setSaved] = useState(0);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const make = async () => {
    const mine = running.current = new AbortController();
    setBusy(true); setError(null); setCards([]); setSaved(0);
    try { setCards((await api.suggestCards(text.trim(), n, mine.signal)).cards.map((c) => ({ ...c, keep: true }))); }
    catch (e) { if (!mine.signal.aborted) setError(errorText(e).replace(/ \[.*\]$/, "")); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    let done = 0;
    try {
      for (const c of cards) if (c.keep) { await api.addCard(c.front, c.back); done++; }
      setCards([]);
    } catch (e) {
      let skip = done; // the ones already saved leave the list, so trying again never saves a card twice
      setCards((cs) => cs.filter((c) => !(c.keep && skip-- > 0)));
      setError(errorText(e));
    } finally { setSaved(done); setBusy(false); }
  };
  const kept = cards.filter((c) => c.keep).length;
  return (
    <>
      <form className="tool-form" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void make(); }}>
        <label htmlFor="card-text">Text or topic</label>
        <textarea id="card-text" data-testid="card-text" rows={7} maxLength={6000} value={text} placeholder="Paste your notes, or type a topic" onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <button type="submit" className="primary" disabled={busy || text.trim().length < 2} data-testid="make-cards">Make cards</button>
          <label className="check">Cards <select value={n} onChange={(e) => setN(Number(e.target.value))}>{[4, 6, 8, 10].map((x) => <option key={x}>{x}</option>)}</select></label>
          {!text ? <button type="button" className="text" onClick={() => setText("Newton's three laws of motion")}>Use an example</button> : null}
        </div>
      </form>
      {busy && !cards.length ? <p className="row"><Spinner label="Writing cards. This can take a minute." /> <button type="button" onClick={() => running.current?.abort()}>Stop</button></p> : null}
      <ErrorBox error={error} />
      {cards.length ? (
        <section aria-label="Suggested cards">
          <p className="muted">Check each answer before you keep it. The AI can make mistakes.</p>
          <ul className="suggested">{cards.map((c, i) => (
            <li key={i}><label><input type="checkbox" checked={c.keep} onChange={(e) => setCards((cs) => cs.map((x, j) => (j === i ? { ...x, keep: e.target.checked } : x)))} />
              <span><strong>{c.front}</strong><span>{c.back}</span></span></label></li>
          ))}</ul>
          <button type="button" className="primary" disabled={busy || !kept} onClick={() => void save()} data-testid="save-cards">Save {kept} {kept === 1 ? "card" : "cards"}</button>
        </section>
      ) : null}
      {saved ? <p className="notice good" role="status">Saved {saved} {saved === 1 ? "card" : "cards"}. <button type="button" className="text" onClick={() => go({ screen: "notes" })}>Practise them</button></p> : null}
    </>
  );
}

const KEYS = ["7", "8", "9", "÷", "sqrt(", "4", "5", "6", "×", "^", "1", "2", "3", "-", "(", "0", ".", "%", "+", ")", "sin(", "cos(", "tan(", "log(", "ln(", "pi", "e", "!", "abs(", "x²"];
function readHistory(): [string, string][] {
  try { const h: unknown = JSON.parse(localStorage.getItem(HISTORY) ?? "[]"); return Array.isArray(h) ? h.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === "string")) : []; } catch { return []; }
}
function Calculator() {
  const [text, setText] = useState("");
  const [degrees, setDegrees] = useState(true);
  const [history, setHistory] = useState(readHistory);
  const box = useRef<HTMLInputElement>(null);
  const { value, error } = useMemo(() => {
    if (!text.trim()) return { value: "", error: "" };
    try { return { value: show(compile(text, { degrees })(0)), error: "" }; } catch (e) { return { value: "", error: e instanceof CalcError ? e.message : "I can't read that." }; }
  }, [text, degrees]);
  const keep = (h: [string, string][]) => { setHistory(h); try { localStorage.setItem(HISTORY, JSON.stringify(h)); } catch { /* not remembered */ } };
  const type = (k: string) => {
    const el = box.current;
    const at = el?.selectionStart ?? text.length, end = el?.selectionEnd ?? at;
    const add = k === "x²" ? "^2" : k === "e" ? "(e)" : k; // "2e+3" would read as 2000
    setText(text.slice(0, at) + add + text.slice(end));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + add.length, at + add.length); });
  };
  return (
    <form className="calc" onSubmit={(e) => { e.preventDefault(); if (value) keep([[text, value] as [string, string], ...history].slice(0, 20)); }}>
      <label htmlFor="calc-in">Calculation</label>
      <input id="calc-in" ref={box} data-testid="calc-in" value={text} autoComplete="off" spellCheck={false} maxLength={300} placeholder="2^10 + sqrt(144)" onChange={(e) => setText(e.target.value)} />
      <output className="calc-out" data-testid="calc-out" htmlFor="calc-in">{value ? `= ${value}` : <small className="muted">{error || "The answer appears as you type."}</small>}</output>
      <div className="keys">{KEYS.map((k) => <button key={k} type="button" onClick={() => type(k)}>{k.replace("sqrt(", "√").replace(/\($/, (m) => (k === "(" ? m : "")).replace("pi", "π")}</button>)}</div>
      <div className="row">
        <button type="submit" className="primary" disabled={!value}>Keep in history</button>
        <button type="button" onClick={() => { setText(""); box.current?.focus(); }}>Clear</button>
        <label className="check"><input type="checkbox" checked={degrees} onChange={(e) => setDegrees(e.target.checked)} /> Angles in degrees</label>
      </div>
      {history.length ? (
        <section aria-label="History"><h2>History</h2>
          <ul className="lines">{history.map(([q, a], i) => <li key={i}><button type="button" className="line" onClick={() => setText(q)}><span>{q}</span><small className="tab-nums">= {a}</small></button></li>)}</ul>
          <button type="button" className="text" onClick={() => keep([])}>Clear history</button>
        </section>
      ) : null}
    </form>
  );
}

const W = 640, H = 400;
const nice = (span: number) => { const raw = span / 8, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p; };
const ticks = (lo: number, hi: number) => { const s = nice(hi - lo), out: number[] = []; for (let i = 0; i < 40; i++) { const v = (Math.ceil(lo / s) + i) * s; if (!(v <= hi + s * 1e-9)) break; out.push(Number(v.toPrecision(12))); } return [...new Set(out)]; };
function Graph() {
  const [rows, setRows] = useState(["x^2 - 4", "2x - 1", ""]);
  const [range, setRange] = useState({ lo: "-6", hi: "6" });
  const [at, setAt] = useState(1);
  const plotted = useMemo(() => rows.map((r): { f: Fn | null; error: string } => {
    if (!r.trim()) return { f: null, error: "" };
    try { return { f: compile(r.replace(/^\s*(y|f\(x\))\s*=/i, ""), { allowX: true }), error: "" }; } catch (e) { return { f: null, error: e instanceof CalcError ? e.message : "I can't read that." }; }
  }), [rows]);
  const lo = Number(range.lo), hi = Number(range.hi);
  const ok = range.lo.trim() !== "" && range.hi.trim() !== "" && Number.isFinite(lo) && Number.isFinite(hi) && hi - lo > 1e-6 && Math.max(Math.abs(lo), Math.abs(hi)) <= 1e6;
  const val = (f: Fn, x: number) => { try { return f(x); } catch { return NaN; } };
  const view = useMemo(() => {
    if (!ok) return null;
    const xs = Array.from({ length: W + 1 }, (_, i) => lo + ((hi - lo) * i) / W);
    const curves = plotted.map((p) => (p.f ? xs.map((x) => val(p.f!, x)) : []));
    const ys = curves.flat().filter(Number.isFinite).sort((a, b) => a - b);
    if (!ys.length) return { xs, curves, a: -5, b: 5 };
    // tan(x) and 1/x shoot off: when a few values dwarf the rest, the view keeps to the rest
    let a = ys[0], b = ys[ys.length - 1];
    const q1 = ys[Math.floor(ys.length * 0.04)], q2 = ys[Math.floor(ys.length * 0.96)];
    if (b - a > 8 * (q2 - q1) && q2 > q1) { a = q1; b = q2; }
    const size = Math.max(Math.abs(a), Math.abs(b));
    if (b - a < Math.max(1e-9, size * 1e-9)) { const by = Math.max(1, size * 1e-6); a -= by; b += by; }
    const pad = (b - a) * 0.08;
    return { xs, curves, a: a - pad, b: b + pad };
  }, [plotted, lo, hi, ok]);
  const X = (x: number) => ((x - lo) / (hi - lo)) * W;
  const Y = (y: number) => (view ? H - ((y - view.a) / (view.b - view.a)) * H : 0);
  const path = (ys: number[]) => {
    let d = "", pen = false;
    ys.forEach((y, i) => {
      const jump = i > 0 && view && Math.abs(y - ys[i - 1]) > (view.b - view.a) * 1.5; // a break, such as tan(x) at 90°
      if (!Number.isFinite(y) || !view || Math.abs(Y(y)) > H * 20) { pen = false; return; }
      d += `${pen && !jump ? "L" : "M"}${i},${Y(y).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const x = Math.min(hi, Math.max(lo, at));
  const move = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const digits = Math.min(12, Math.max(0, Math.ceil(-Math.log10((hi - lo) / W)))); setAt(Number((lo + ((e.clientX - r.left) / r.width) * (hi - lo)).toFixed(digits))); };
  return (
    <div className="grapher">
      <div className="fns">{rows.map((r, i) => (
        <div key={i}><label><span className={`swatch-line c${i + 1}`} aria-hidden="true" /> {["First", "Second", "Third"][i]} function, y =
          <input data-testid={`fn-${i + 1}`} value={r} maxLength={120} spellCheck={false} autoComplete="off" placeholder="sin(x)" aria-invalid={!!plotted[i].error} onChange={(e) => setRows(rows.map((v, j) => (j === i ? e.target.value : v)))} /></label>
          {plotted[i].error ? <small className="field-error">{plotted[i].error}</small> : null}</div>
      ))}</div>
      <div className="row">
        <label className="check">x from <input type="number" value={range.lo} onChange={(e) => setRange({ ...range, lo: e.target.value })} /></label>
        <label className="check">to <input type="number" value={range.hi} onChange={(e) => setRange({ ...range, hi: e.target.value })} /></label>
        <small className="muted">Angles are in radians.</small>
      </div>
      {!ok ? <p className="notice">Choose a start that is smaller than the end, within a million.</p> : null}
      {view ? (
        <>
          <svg className="plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Graph of ${rows.filter((_, i) => plotted[i].f).join(" and ") || "nothing yet"} for x from ${lo} to ${hi}`} onPointerMove={move} data-testid="plot">
            {ticks(lo, hi).map((t) => <g key={`x${t}`}><line className={t === 0 ? "axis" : "grid"} x1={X(t)} x2={X(t)} y1={0} y2={H} /><text x={X(t) + 3} y={H - 5}>{t}</text></g>)}
            {ticks(view.a, view.b).map((t) => <g key={`y${t}`}><line className={t === 0 ? "axis" : "grid"} x1={0} x2={W} y1={Y(t)} y2={Y(t)} /><text x={4} y={Y(t) - 4}>{t}</text></g>)}
            {view.curves.map((c, i) => (c.length ? <path key={i} className={`curve-line c${i + 1}`} d={path(c)} /> : null))}
            <line className="cursor" x1={X(x)} x2={X(x)} y1={0} y2={H} />
            {plotted.map((p, i) => { const y = p.f ? val(p.f, x) : NaN; return Number.isFinite(y) ? <circle key={i} className={`c${i + 1}`} cx={X(x)} cy={Y(y)} r={5} /> : null; })}
          </svg>
          <label className="reader-x">Read values at x = {show(x)}
            <input type="range" min={lo} max={hi} step={(hi - lo) / 240} value={x} onChange={(e) => setAt(Number(e.target.value))} /></label>
          <ul className="values tab-nums">{plotted.map((p, i) => (p.f ? <li key={i}><span className={`swatch-line c${i + 1}`} aria-hidden="true" /> {rows[i]} = <strong>{show(Number(val(p.f, x).toPrecision(6)))}</strong></li> : null))}</ul>
        </>
      ) : null}
    </div>
  );
}

function FocusTimer() {
  const s = focus.useFocus();
  const [, tick] = useState(0);
  const running = s.endsAt !== null;
  useEffect(() => { if (!running) return; const t = window.setInterval(() => tick((n) => n + 1), 500); return () => window.clearInterval(t); }, [running]);
  const left = focus.leftMs(s), part = 1 - left / (s.minutes * 60_000);
  const done = focus.focusedToday(s);
  return (
    <div className="focus-timer">
      <div className="dial" style={{ "--part": `${(part * 360).toFixed(1)}deg` } as CSSProperties}><div>
        <strong role="timer" data-testid="focus-left">{focus.clock(left)}</strong><span>{s.kind === "focus" ? "Focus" : "Break"}</span></div></div>
      <div className="row">
        {running ? <button type="button" onClick={focus.pause}>Pause</button> : <button type="button" className="primary" onClick={focus.start} data-testid="focus-start">{left < s.minutes * 60_000 ? "Continue" : "Start"}</button>}
        <button type="button" onClick={focus.reset}>Reset</button>
      </div>
      <div className="row" role="group" aria-label="Session length">
        {([["focus", 15], ["focus", 25], ["focus", 50], ["break", 5], ["break", 10]] as const).map(([k, m]) => (
          <button key={k + m} type="button" className="chip" aria-pressed={s.kind === k && s.minutes === m} onClick={() => focus.choose(k, m)}>{m} min {k === "focus" ? "focus" : "break"}</button>
        ))}
      </div>
      <p className="muted">{done ? `You have focused for ${done} minutes today.` : "Finished sessions are counted here."} The timer keeps running on every screen. Study time never counts as proof of learning and earns no XP.</p>
    </div>
  );
}

export function Tools({ go, tool }: { go: Go; tool?: string }) {
  const info = TOOLS.find((t) => t.id === tool);
  const back = useCallback(() => go({ screen: "tools" }), [go]);
  if (!info) {
    return (
      <div className="page wide" data-testid="tools">
        <h1>Study tools</h1>
        <p className="muted">Everything here works without the internet.</p>
        {GROUPS.map((g) => <section key={g} aria-label={g}><h2>{g}</h2><ToolGrid go={go} only={TOOLS.filter((t) => t.group === g).map((t) => t.id)} /></section>)}
      </div>
    );
  }
  return (
    <div className="page tool-page" data-testid={`tool-page-${info.id}`}>
      <button type="button" className="text back-link" onClick={back}><Icon name="back" /> All tools</button>
      <header className="tool-head"><span className="tile" data-group={info.group}><Icon name={info.icon} /></span><div><h1>{info.name}</h1><p className="muted">{info.what}</p></div></header>
      {info.ai ? <AiTool key={info.id} info={{ ...info, ai: info.ai }} /> : info.id === "cards" ? <CardMaker go={go} /> : info.id === "calculator" ? <Calculator /> : info.id === "graph" ? <Graph /> : <FocusTimer />}
    </div>
  );
}
