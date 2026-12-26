/** The study workspace: a readable lesson beside a live lab and its sources. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Citation, LessonMode, LessonPane, SourceMode } from "../api/contract";
import { api } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { useLesson } from "../lib/useLesson";
import { useAsk } from "../lib/useAsk";
import { Markdown } from "../lib/markdown";
import { Lab } from "../lab/Lab";
import { Skeleton } from "../components/Common";
import { Answer } from "../components/Answer";
import { Icon } from "../components/Icon";
import { Problem, type Draft } from "../components/Problem";
import { PageReader, SourceList } from "../components/Sources";

const NARROW = "(max-width: 1049px)";
const PANES: { id: LessonPane; label: string }[] = [{ id: "lesson", label: "Lesson" }, { id: "lab", label: "Lab" }, { id: "sources", label: "Sources" }];
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window: just don't remember */ } },
};

export function useNarrow(): boolean {
  const [n, setN] = useState(() => typeof matchMedia === "function" && matchMedia(NARROW).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(NARROW);
    const f = () => setN(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return n;
}

export function Workspace({ lessonId, question, onQuestionUsed, onLibrary }: { lessonId: string; question?: string; onQuestionUsed: () => void; onLibrary: () => void }) {
  const { view, act, busy, error, failed, reload } = useLesson(lessonId);
  const { turns, ask, stop, active, historyError } = useAsk(view?.state.session_id ?? null);
  const books = useAsync(() => api.documents(), []);
  const narrow = useNarrow();
  const [pane, setPaneState] = useState<LessonPane>("lesson");
  const [text, setText] = useState("");
  const [draft, setDraftState] = useState<Draft>({});
  const [guess, setGuess] = useState("");
  const [mode, setModeState] = useState<SourceMode>(() => (store.get("mentoros.sources") as SourceMode | null) ?? "mixed");
  const [bookId, setBookId] = useState("");
  const [cite, setCite] = useState<Citation | null>(null);
  const [width, setWidth] = useState(() => Number(store.get("mentoros.bench")) || 420);
  const [showAll, setShowAll] = useState(false);
  const ready = useRef(false);
  const dirty = useRef<{ draft: Draft; question: string } | null>(null);
  const timer = useRef(0);
  const panes = useRef<Partial<Record<LessonPane, HTMLElement | null>>>({});
  const scrolls = useRef<Partial<Record<LessonPane, number>>>({});
  const composer = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // ---- drafts: restored once, saved shortly after typing stops and again if the window closes
  useEffect(() => {
    if (!view || ready.current) return;
    ready.current = true;
    setText(view.state.question_draft);
    setDraftState(view.state.draft);
    setPaneState(view.state.pane);
  }, [view]);
  const flush = useCallback((leaving: boolean) => {
    window.clearTimeout(timer.current);
    const d = dirty.current;
    if (!d) return;
    dirty.current = null;
    const action = { type: "draft" as const, draft: d.draft, question: d.question };
    if (leaving) api.saveDraftOnExit(lessonId, action);
    else void act(action);
  }, [act, lessonId]);
  const touch = (d: Draft, q: string) => {
    dirty.current = { draft: d, question: q };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(false), 500);
  };
  useEffect(() => {
    const bye = () => flush(true);
    window.addEventListener("pagehide", bye);
    return () => { window.removeEventListener("pagehide", bye); flush(true); };
  }, [flush]);
  const setDraft = (d: Draft) => { setDraftState(d); touch(d, text); };

  // ---- panes keep their scroll position when they are switched
  const setPane = useCallback((p: LessonPane) => {
    setPaneState((old) => {
      const el = panes.current[old];
      if (el) scrolls.current[old] = el.scrollTop;
      return p;
    });
    void act({ type: "prefs", pane: p });
  }, [act]);
  useLayoutEffect(() => {
    const el = panes.current[pane];
    if (el && scrolls.current[pane] != null) el.scrollTop = scrolls.current[pane]!;
  }, [pane]);

  const send = useCallback(async (message: string, using?: SourceMode) => {
    const q = message.trim();
    if (!q) return;
    window.clearTimeout(timer.current);
    dirty.current = null;
    setText("");
    setCite(null);
    const m = using ?? mode;
    const wait = ask({ message: q, role: "teacher", use_documents: m !== "general", source_mode: m, lesson_id: lessonId, document_ids: bookId ? [bookId] : undefined });
    window.setTimeout(() => endRef.current?.scrollIntoView?.({ block: "end" }), 0);
    await wait;
    void reload();
  }, [ask, bookId, lessonId, mode, reload]);

  useEffect(() => {
    if (!view || !question) return;
    onQuestionUsed();
    void send(question);
  }, [view, question, onQuestionUsed, send]);

  if (failed && !view) {
    return <div className="blank"><h1>This lesson didn't open</h1><p>{failed}</p><button type="button" className="primary" onClick={() => void reload()}>Try again</button></div>;
  }
  if (!view) return <div key="loading" className="column" aria-busy="true"><Skeleton lines={9} label="Opening your lesson" /></div>;

  const { current: cur, state: st, problem } = view;
  const n = view.steps.length;
  const go = (step: number) => { setGuess(""); void act({ type: "step", step }); };
  // Asking for a value that is already printed on the page tests nothing, so predict only while it is hidden.
  const pred = cur.predict && (cur.predict.made || cur.visual.hidden) ? cur.predict : null;
  const latest = [...turns].reverse().find((t) => t.citations.length);
  const items = latest?.citations ?? [];
  const setMode = (m: SourceMode) => { setModeState(m); store.set("mentoros.sources", m); };
  const showSource = (c: Citation) => { setCite(c); setPane("sources"); };
  const start = async () => {
    await act({ type: "problem" });
    setDraftState({});
    if (narrow) setPane("lesson");
    window.setTimeout(() => document.querySelector<HTMLInputElement>(".problem input")?.focus(), 0);
  };
  const next = problem?.status === "open" ? null : view.review?.due ? "Start review" : "Try a question";
  const bench: LessonPane = pane === "sources" ? "sources" : "lab";
  const visible = (p: LessonPane) => (narrow ? pane === p : p === "lesson" || bench === p);
  const tabKey = (e: KeyboardEvent, list: LessonPane[], at: LessonPane) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const to = list[(list.indexOf(at) + d + list.length) % list.length];
    setPane(to);
    window.setTimeout(() => document.getElementById(`tab-${to}`)?.focus(), 0);
  };
  const tabs = (list: LessonPane[], at: LessonPane) => (
    <div className="tabs" role="tablist" aria-label="Workspace">
      {PANES.filter((p) => list.includes(p.id)).map((p) => (
        <button key={p.id} id={`tab-${p.id}`} type="button" role="tab" aria-selected={at === p.id} aria-controls={`pane-${p.id}`} tabIndex={at === p.id ? 0 : -1}
          onClick={() => setPane(p.id)} onKeyDown={(e) => tabKey(e, list, at)}>
          {p.label}{p.id === "sources" && items.length ? <span className="count">{items.length}</span> : null}
        </button>
      ))}
    </div>
  );
  const resize = (w: number) => { const v = Math.round(Math.min(640, Math.max(320, w))); setWidth(v); store.set("mentoros.bench", String(v)); };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const x0 = e.clientX;
    const w0 = width;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => resize(w0 + x0 - m.clientX);
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const paneProps = (p: LessonPane) => ({
    id: `pane-${p}`, ref: (el: HTMLElement | null) => { panes.current[p] = el; }, hidden: !visible(p),
    ...(narrow || p !== "lesson" ? { role: "tabpanel", "aria-labelledby": `tab-${p}` } : {}),
  });
  const shown = showAll ? turns : turns.slice(-3);

  return (
    <div className="workspace" style={{ ["--bench" as string]: `${width}px` }} data-testid="workspace">
      <header className="crumb">
        <p className="muted">{view.field} <span aria-hidden="true">/</span> {view.concept}</p>
        <div className="crumb-tools">
          <label><span className="sr-only">Mode</span>
            <select value={st.mode} data-testid="mode" onChange={(e) => void act({ type: "prefs", mode: e.target.value as LessonMode })}>
              <option value="learn">Learn</option><option value="practice">Practise</option><option value="exam">Exam answer</option>
            </select>
          </label>
          <label><span className="sr-only">Language</span>
            <select value={st.language} data-testid="language" onChange={(e) => void act({ type: "prefs", language: e.target.value as "en" | "hi" })}>
              <option value="en">English</option><option value="hi">Hinglish</option>
            </select>
          </label>
          {next ? <button type="button" className="primary" onClick={() => void start()} disabled={busy} data-testid="start-problem">{next}</button> : null}
        </div>
      </header>
      {narrow ? tabs(["lesson", "lab", "sources"], pane) : null}
      <div className="split">
        <section className="reading" {...paneProps("lesson")} aria-label={narrow ? undefined : "Lesson"}>
          <div className="column">
            <h1>{view.title}</h1>
            {view.recovered ? <p className="notice" role="status">Your saved place couldn't be read, so this lesson restarted. The old record was kept, and your results are safe.</p> : null}
            {problem ? <Problem view={view} act={act} busy={busy} draft={draft} setDraft={setDraft} error={error} /> : (
              <>
                {st.mode === "exam" && view.exam ? <blockquote className="exam" data-testid="exam"><strong>Two-mark answer</strong><p>{view.exam}</p></blockquote> : <p className="lead">{view.opening}</p>}
                <section className="step" aria-label="Current step" data-testid="step">
                  <h2>{cur.title}</h2>
                  <p className="muted tab-nums"><span data-testid="step-id">{cur.id}</span> · Step {view.step + 1} of {n}</p>
                  {cur.text ? <Markdown text={cur.text[st.depth]} /> : null}
                  {pred ? (pred.made ? (
                    <p className="feedback" role="status" data-testid="prediction">
                      {pred.made.correct ? <><Icon name="check" /> Your prediction, {String(pred.made.value)}, is right.</> : <>You predicted {String(pred.made.value)}. The value is <strong>{String(pred.made.answer)}</strong>. Compare it with the step above.</>}
                    </p>
                  ) : (
                    <form className="predict" onSubmit={(e) => { e.preventDefault(); void act({ type: "predict", value: guess }).then((v) => v && setGuess("")); }}>
                      <label><span>{pred.prompt}</span>
                        {pred.kind === "choice" ? (
                          <select value={guess} onChange={(e) => setGuess(e.target.value)}><option value="">Choose</option>{pred.options!.map((o) => <option key={o}>{o}</option>)}</select>
                        ) : <input value={guess} data-testid="guess" inputMode={pred.kind === "number" ? "decimal" : undefined} autoComplete="off" onChange={(e) => setGuess(e.target.value)} />}
                      </label>
                      <button type="submit" disabled={!guess.trim()}>Check</button>
                    </form>
                  )) : null}
                  {error ? <p className="notice" role="alert">{error}</p> : null}
                  <div className="row">
                    <button type="button" onClick={() => go(view.step - 1)} disabled={view.step === 0} data-testid="back"><Icon name="back" /> Back</button>
                    <button type="button" onClick={() => go(view.step + 1)} disabled={view.step === n - 1} data-testid="next">Next <Icon name="next" /></button>
                  </div>
                  <div className="row helpers" role="group" aria-label="Change this explanation">
                    <button type="button" className="text" aria-pressed={st.depth === "simple"} onClick={() => void act({ type: "prefs", depth: st.depth === "simple" ? "normal" : "simple" })}>Simplify</button>
                    <button type="button" className="text" onClick={() => { setPane("lab"); window.setTimeout(() => panes.current.lab?.focus(), 0); }}>Show visually</button>
                    <button type="button" className="text" aria-pressed={st.depth === "deep"} onClick={() => void act({ type: "prefs", depth: st.depth === "deep" ? "normal" : "deep" })}>Go deeper</button>
                    <button type="button" className="text" onClick={() => void start()}>Try a question</button>
                  </div>
                </section>
              </>
            )}
            {historyError ? <p className="notice">Your earlier questions couldn't be loaded. They are still saved.</p> : null}
            {turns.length ? (
              <section className="turns" aria-label="Your questions">
                {turns.length > shown.length ? <button type="button" className="text" onClick={() => setShowAll(true)}>Show {turns.length - shown.length} earlier</button> : null}
                {shown.map((t) => {
                  const s = t.done?.step;
                  return <Answer key={t.key} turn={t} onSource={showSource} onAgain={(q, general) => void send(q, general ? "mixed" : undefined)}
                    stepTitle={s != null ? view.steps[s]?.id : undefined}
                    onStep={s != null && !problem ? () => { go(s); setPane("lab"); } : undefined} />;
                })}
                <div ref={endRef} />
              </section>
            ) : null}
          </div>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
            <label htmlFor="ask" className="sr-only">Ask about this lesson</label>
            <textarea id="ask" ref={composer} rows={1} data-testid="ask" value={text} placeholder="Ask about this step"
              onChange={(e) => { setText(e.target.value); touch(draft, e.target.value); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} />
            <label><span className="sr-only">Answer from</span>
              <select value={mode} data-testid="source-mode" onChange={(e) => setMode(e.target.value as SourceMode)}>
                <option value="mixed">Books, then general</option><option value="book">Books only</option><option value="general">No books</option>
              </select>
            </label>
            {active ? <button type="button" onClick={stop} data-testid="stop"><Icon name="stop" /> Stop</button>
              : <button type="submit" className="primary" disabled={!text.trim()} data-testid="send">Ask</button>}
          </form>
        </section>
        {!narrow ? (
          <div className="grip" role="separator" aria-orientation="vertical" aria-label="Resize the lab" aria-valuenow={width} aria-valuemin={320} aria-valuemax={640} tabIndex={0}
            onPointerDown={drag} onKeyDown={(e) => { const k = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0; if (k) { e.preventDefault(); resize(width + k); } }} />
        ) : null}
        <aside className="bench" hidden={narrow && pane === "lesson"} aria-label="Workbench">
          {!narrow ? tabs(["lab", "sources"], bench) : null}
          <div className="bench-pane" {...paneProps("lab")} tabIndex={-1}>
            <Lab view={view} act={(a) => void act(a)} busy={false} example={problem?.status === "open"} />
          </div>
          <div className="bench-pane" {...paneProps("sources")} tabIndex={-1}>
            {books.data?.length ? (
              <label className="field">Search in
                <select value={bookId} data-testid="book-scope" onChange={(e) => setBookId(e.target.value)}>
                  <option value="">All my books</option>{books.data.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
                </select>
              </label>
            ) : null}
            {items.length ? <SourceList items={items} used={latest?.done?.used} open={cite?.chunk_id} onOpen={setCite} pinned={st.evidence}
              onPin={(id) => void act({ type: "pin", chunk_ids: st.evidence.includes(id) ? st.evidence.filter((x) => x !== id) : [...st.evidence, id].slice(-8) })} />
              : <p className="muted">{books.data?.length === 0 ? "No books yet. Import one and answers can point to its pages." : "Ask a question and the passages used will appear here."}</p>}
            {books.data?.length === 0 ? <button type="button" onClick={onLibrary}>Open a book</button> : null}
            {cite ? <PageReader documentId={cite.document_id} page={cite.page} highlight={cite.snippet} onClose={() => setCite(null)} /> : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
