import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AttemptResult, ExercisePublic, RunResult, TutorFeedback, Visualization } from "../api/contract";
import { api, errorText } from "../api/client";
import { Markdown } from "../lib/markdown";
import { DiagnosisView, ErrorBox, Spinner, TestsTable, xpSummary } from "./Common";
import { useToast } from "./Toast";
import { VizPlayer } from "../viz/VizPlayer";

/** Insert 4 spaces on Tab. Esc then Tab leaves the editor (keyboard escape hatch). */
export function CodeArea(props: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  label: string;
  testId?: string;
  rows?: number;
  readOnly?: boolean;
}) {
  const escaped = useRef(false);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      escaped.current = true;
      return;
    }
    if (e.key === "Tab" && !e.shiftKey && !escaped.current && !props.readOnly) {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: s, selectionEnd: end, value } = el;
      const next = value.slice(0, s) + "    " + value.slice(end);
      props.onChange(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = s + 4;
      });
      return;
    }
    escaped.current = false;
  };
  return (
    <textarea
      id={props.id}
      className="code-input"
      aria-label={props.label}
      aria-describedby={props.readOnly ? undefined : `${props.id}-help`}
      data-testid={props.testId}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      rows={props.rows ?? 10}
      value={props.value}
      readOnly={props.readOnly}
      onChange={(e) => props.onChange(e.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

/** Answer input for any exercise kind. Calls onSubmit(answer, duration_ms). */
export function ExerciseForm({
  exercise,
  onSubmit,
  busy,
  extraActions,
  onAnswerChange,
}: {
  exercise: ExercisePublic;
  onSubmit: (answer: string, durationMs: number) => void;
  busy?: boolean;
  extraActions?: (answer: string) => React.ReactNode;
  onAnswerChange?: (answer: string) => void;
}) {
  const [answer, setAnswerState] = useState(exercise.kind === "code" ? exercise.starter_code ?? "" : "");
  const started = useRef(performance.now());
  useEffect(() => {
    started.current = performance.now();
  }, [exercise.id]);
  const setAnswer = (v: string) => {
    setAnswerState(v);
    onAnswerChange?.(v);
  };
  const fid = `ex-${exercise.id.replace(/[^\w-]/g, "_")}`;

  let input: React.ReactNode;
  switch (exercise.kind) {
    case "code":
      input = (
        <>
          <label htmlFor={fid}>Your code{exercise.function_name ? <> (define <code>{exercise.function_name}</code>)</> : null}</label>
          <CodeArea id={fid} value={answer} onChange={setAnswer} label="Code answer" testId="answer-input" />
          <small id={`${fid}-help`} className="muted">Tab inserts 4 spaces. Press Esc then Tab to move focus out.</small>
        </>
      );
      break;
    case "predict_output":
      input = (
        <>
          <div className="muted">Program:</div>
          <pre className="code-block"><code>{exercise.code ?? ""}</code></pre>
          <label htmlFor={fid}>Predicted output</label>
          <textarea id={fid} className="code-input" rows={4} data-testid="answer-input" spellCheck={false} value={answer} onChange={(e) => setAnswer(e.target.value)} />
        </>
      );
      break;
    case "mcq":
      input = (
        <fieldset className="mcq" data-testid="answer-input">
          <legend>Choose one</legend>
          {(exercise.options ?? []).map((opt, i) => (
            <label key={i} className="mcq-option">
              <input type="radio" name={fid} value={String(i)} checked={answer === String(i)} onChange={() => setAnswer(String(i))} /> {opt}
            </label>
          ))}
        </fieldset>
      );
      break;
    default:
      input = (
        <>
          <label htmlFor={fid}>Your answer</label>
          <input id={fid} type="text" className="text-input" data-testid="answer-input" value={answer} onChange={(e) => setAnswer(e.target.value)} />
        </>
      );
  }

  return (
    <form
      className="exercise-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        onSubmit(answer, Math.max(0, Math.round(performance.now() - started.current)));
      }}
    >
      {input}
      <div className="actions">
        <button type="submit" data-testid="submit-attempt" disabled={busy || answer.trim() === ""}>
          {busy ? "Checking…" : "Submit"}
        </button>
        {extraActions?.(answer)}
      </div>
    </form>
  );
}

function RunView({ r }: { r: RunResult }) {
  return (
    <div className="run-result" aria-label="MiniPy run result">
      <h4>MiniPy run {r.ok ? "finished" : "failed"} · {r.steps} steps{r.truncated ? " (output truncated)" : ""}</h4>
      {r.error ? <p className="error-text">Error{r.error_line != null ? ` on line ${r.error_line}` : ""}: {r.error}</p> : null}
      <pre className="code-block"><code>{r.output || "(no output)"}</code></pre>
      {r.trace && r.trace.length ? (
        <details>
          <summary>Step trace ({r.trace.length} steps shown{r.steps > r.trace.length ? ` of ${r.steps}` : ""})</summary>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th scope="col">#</th><th scope="col">Line</th><th scope="col">Variables</th><th scope="col">Output length</th></tr></thead>
              <tbody>
                {r.trace.map((s, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>{s.line}</td>
                    <td><code>{Object.entries(s.vars).map(([k, v]) => `${k}=${v}`).join(", ")}</code></td>
                    <td>{s.output_len}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** Modal that plays a visualization (used for "Show my mistake visually"). */
export function VizModal({ viz, onClose }: { viz: Visualization; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <div className="modal-backdrop" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); }}>
      <div className="modal card" role="dialog" aria-modal="true" aria-label={`Visualization: ${viz.title}`}>
        <div className="modal-head">
          <strong>See where your code went a different way</strong>
          <button type="button" ref={closeRef} onClick={onClose} aria-label="Close visualization">✕</button>
        </div>
        <VizPlayer viz={viz} />
      </div>
    </div>
  );
}

export function AttemptResultView({ result, kind }: { result: AttemptResult; kind?: ExercisePublic["kind"] }) {
  const [viz, setViz] = useState<Visualization | null>(null);
  const [vizBusy, setVizBusy] = useState(false);
  const [vizErr, setVizErr] = useState<string | null>(null);
  const showMistake = async () => {
    setVizBusy(true);
    setVizErr(null);
    try {
      setViz(await api.vizFromAttempt(result.attempt_id));
    } catch (e) {
      setVizErr(errorText(e));
    } finally {
      setVizBusy(false);
    }
  };
  const [fb, setFb] = useState<TutorFeedback | null>(null);
  const [fbBusy, setFbBusy] = useState(false);
  const [fbErr, setFbErr] = useState<string | null>(null);
  const ask = async () => {
    setFbBusy(true);
    setFbErr(null);
    try {
      setFb(await api.feedback(result.attempt_id));
    } catch (e) {
      setFbErr(errorText(e));
    } finally {
      setFbBusy(false);
    }
  };
  return (
    <section className={`attempt-result ${result.correct ? "ok" : "bad"}`} data-testid="attempt-result" aria-live="polite" aria-label="Attempt result">
      <h4>
        {result.correct ? "✓ Correct" : "✗ Not yet"} · score {Math.round(result.score * 100)}%
        {result.aid_level > 0 ? <span className="badge aided"> aided ({result.aid_level} hint{result.aid_level === 1 ? "" : "s"})</span> : null}
        {result.first_attempt ? <span className="muted"> · first attempt</span> : null}
      </h4>
      <TestsTable tests={result.tests} />
      <DiagnosisView d={result.diagnosis} />
      {result.output != null ? (
        <>
          <div className="muted">Program output{result.steps != null ? ` (${result.steps} steps)` : ""}:</div>
          <pre className="code-block"><code>{result.output || "(no output)"}</code></pre>
        </>
      ) : null}
      {result.xp_awarded.length ? <p className="xp-line">{xpSummary(result.xp_awarded)}</p> : <p className="muted">No new XP for this attempt.</p>}
      <p>
        Skill <strong>{result.skill.name}</strong>: {result.skill.state} · mastery {result.skill.mastery.fresh_unaided_passes}/{result.skill.mastery.required_passes} fresh unaided passes
        {result.skill.mastery.delayed_recall_passed ? ", delayed recall passed" : ""}
      </p>
      {result.review_scheduled_for ? <p className="muted">Review scheduled for {new Date(result.review_scheduled_for).toLocaleString()}</p> : null}
      <div className="actions">
        <button type="button" onClick={ask} disabled={fbBusy}>Ask tutor to explain</button>
        {!result.correct && kind === "code" ? (
          <button type="button" data-testid="show-mistake-visual" onClick={() => void showMistake()} disabled={vizBusy}>
            {vizBusy ? "Preparing…" : "🎬 Show my mistake visually"}
          </button>
        ) : null}
        {fbBusy ? <Spinner label="Asking the local model… this can take 1–3 minutes on CPU." /> : null}
      </div>
      <ErrorBox error={fbErr} />
      <ErrorBox error={vizErr} />
      {viz ? <VizModal viz={viz} onClose={() => setViz(null)} /> : null}
      {fb ? (
        <div className="feedback">
          <p>
            <span className={`badge src-${fb.source}`}>{fb.source === "fallback" ? "fallback — template, model unavailable" : "model"}</span>
          </p>
          <p><strong>Summary:</strong> {fb.summary}</p>
          <p><strong>Misconception:</strong> {fb.misconception}</p>
          <p><strong>Next step:</strong> {fb.next_step}</p>
          <p><em>{fb.encouragement}</em></p>
        </div>
      ) : null}
    </section>
  );
}

/** Full exercise experience for the Learn screen: prompt, hints, run, submit, result. */
export function ExercisePanel({ exercise, onResult }: { exercise: ExercisePublic; onResult?: (r: AttemptResult) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [hints, setHints] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState(exercise.hints_used);
  const [exhausted, setExhausted] = useState(exercise.hints_total > 0 && exercise.hints_used >= exercise.hints_total);
  const [hintBusy, setHintBusy] = useState(false);
  const [run, setRun] = useState<RunResult | null>(null);
  const [runBusy, setRunBusy] = useState(false);

  const submit = async (answer: string, durationMs: number) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.attempt({ exercise_id: exercise.id, answer, duration_ms: durationMs });
      setResult(r);
      if (r.xp_awarded.length) toast(xpSummary(r.xp_awarded));
      onResult?.(r);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const getHint = async () => {
    setHintBusy(true);
    setErr(null);
    try {
      const h = await api.hint(exercise.id);
      setHints((xs) => [...xs, `Hint ${h.hint_index}/${h.hints_total}: ${h.hint}`]);
      setHintsUsed(h.hint_index);
      setExhausted(h.exhausted);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setHintBusy(false);
    }
  };
  const doRun = async (code: string) => {
    setRunBusy(true);
    setErr(null);
    try {
      setRun(await api.run(code));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setRunBusy(false);
    }
  };

  return (
    <article className="exercise card" aria-labelledby={`t-${exercise.id}`}>
      <header>
        <h3 id={`t-${exercise.id}`}>{exercise.title}</h3>
        <div className="tags">
          <span className="badge">{exercise.kind.replace("_", " ")}</span>
          <span className="badge">{exercise.difficulty}</span>
          {exercise.is_transfer ? <span className="badge">transfer</span> : null}
          {exercise.source === "generated" ? <span className="badge generated">generated practice — no XP</span> : <span className="badge">{exercise.xp_value} XP</span>}
          {exercise.solved ? <span className="badge ok">solved</span> : null}
          <span className="muted">{exercise.attempts} attempt{exercise.attempts === 1 ? "" : "s"}</span>
        </div>
      </header>
      <Markdown text={exercise.prompt} />
      {exercise.hints_total > 0 ? (
        <div className="hints">
          <p className="warning" id={`hw-${exercise.id}`}>⚠ Using hints marks this attempt as aided (half XP, no mastery credit).</p>
          <button type="button" data-testid="hint-button" aria-describedby={`hw-${exercise.id}`} onClick={getHint} disabled={hintBusy || exhausted}>
            {exhausted ? "No more hints" : `Hint (${hintsUsed}/${exercise.hints_total} used)`}
          </button>
          {hints.length ? <ol className="hint-list">{hints.map((h, i) => <li key={i}>{h}</li>)}</ol> : null}
        </div>
      ) : null}
      <ExerciseForm
        exercise={exercise}
        busy={busy}
        onSubmit={submit}
        extraActions={(answer) =>
          exercise.kind === "code" ? (
            <button type="button" onClick={() => doRun(answer)} disabled={runBusy || !answer.trim()}>
              {runBusy ? "Running…" : "Run (MiniPy)"}
            </button>
          ) : null
        }
      />
      <ErrorBox error={err} />
      {run ? <RunView r={run} /> : null}
      {result ? <AttemptResultView key={result.attempt_id} result={result} kind={exercise.kind} /> : null}
    </article>
  );
}
