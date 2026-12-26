/** A fresh problem: answer, focused feedback, a hint ladder and an honest record of how it was solved. */
import { useState } from "react";
import type { LessonAction, LessonField, LessonView } from "../api/contract";
import { Icon } from "./Icon";

export type Draft = Record<string, unknown>;

export function AnswerFields({ fields, draft, setDraft, disabled }: { fields: LessonField[]; draft: Draft; setDraft: (d: Draft) => void; disabled?: boolean }) {
  const toggle = (name: string, o: string) => {
    const cur = (draft[name] as string[] | undefined) ?? [];
    setDraft({ ...draft, [name]: cur.includes(o) ? cur.filter((x) => x !== o) : [...cur, o] });
  };
  return (
    <>
      {fields.map((f) => f.kind === "multi" ? (
        <fieldset key={f.name} className="picks" disabled={disabled}><legend>{f.label}</legend>
          {f.options!.map((o) => (
            <label key={o} className="check"><input type="checkbox" checked={((draft[f.name] as string[] | undefined) ?? []).includes(o)} onChange={() => toggle(f.name, o)} /> {o}</label>
          ))}
        </fieldset>
      ) : (
        <label key={f.name} className="field">{f.label}
          <input name={f.name} data-testid={`answer-${f.name}`} inputMode={f.kind === "number" ? "decimal" : undefined} autoComplete="off" placeholder={f.placeholder} disabled={disabled}
            value={String(draft[f.name] ?? "")} onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })} />
        </label>
      ))}
    </>
  );
}

export function Problem({ view, act, busy, draft, setDraft, error }: {
  view: LessonView; act: (a: LessonAction) => Promise<LessonView | null>; busy: boolean; draft: Draft; setDraft: (d: Draft) => void; error: string | null;
}) {
  const p = view.problem!;
  const open = p.status === "open";
  const last = p.last;
  const [sent, setSent] = useState(false);
  const submit = async () => {
    setSent(true);
    const v = await act({ type: "answer", response: draft });
    setSent(false);
    if (v?.problem?.status === "solved") setDraft({});
  };
  return (
    <section className="problem" aria-label={p.kind === "review" ? "Review problem" : "Practice problem"} data-testid="problem">
      <h2>{p.kind === "review" ? "Review: a new problem on the same idea" : "Try this one yourself"}</h2>
      <p>{p.prompt}</p>
      {p.code ? <pre className="code-block"><code>{p.code}</code></pre> : null}
      {open ? (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <AnswerFields fields={p.fields} draft={draft} setDraft={setDraft} />
          <div className="row">
            <button type="submit" className="primary" disabled={busy && sent} data-testid="check-answer">Check answer</button>
            <button type="button" onClick={() => void act({ type: "hint" })} disabled={busy} data-testid="hint">
              {p.hints === p.hints_total - 1 ? "Show full solution" : `Hint ${p.hints + 1} of ${p.hints_total - 1}`}
            </button>
            {p.hints < p.hints_total - 1 ? <button type="button" className="text" onClick={() => void act({ type: "reveal" })} disabled={busy}>Show full solution</button> : null}
          </div>
          {error ? <p className="notice" role="alert">{error}</p> : null}
        </form>
      ) : null}
      {p.hint_texts.length && p.status !== "revealed" ? <ol className="hints">{p.hint_texts.map((h, i) => <li key={i}>{h}</li>)}</ol> : null}
      {last && !(p.status === "revealed") ? (
        <div className={last.correct ? "feedback right" : "feedback"} role="status" data-testid="feedback">
          {last.right ? <p>{last.correct ? <Icon name="check" /> : null} {last.right}</p> : null}
          {!last.correct && !last.right && !last.change ? <p>Not quite yet.</p> : null}
          {last.change ? <p>{last.change}</p> : null}
          {!last.correct && last.choices.length && !last.chosen ? (
            <div className="row">
              <p>{last.choices.length === 1 ? last.choices[0].ask : "Which of these is closest to what you did?"}</p>
              {last.choices.map((c) => (
                <button key={c.id} type="button" onClick={() => void act({ type: "confirm", choice: c.id })} data-testid={`confirm-${c.id}`}>{last.choices.length === 1 ? "Yes" : c.ask}</button>
              ))}
              <button type="button" onClick={() => void act({ type: "confirm", choice: "none" })}>{last.choices.length === 1 ? "No" : "None of these"}</button>
            </div>
          ) : null}
          {last.ask ? <p>{last.ask}</p> : null}
          {last.next ? <p>{last.next}</p> : null}
        </div>
      ) : null}
      {!open ? (
        <>
          {p.solution && p.status === "revealed" ? <p data-testid="solution">{p.solution}</p> : null}
          <p className="muted" data-testid="outcome">
            {p.status === "revealed" ? "Saved as reviewed. Seeing a solution doesn't count as solving it."
              : p.aided ? "Saved as solved with help." : p.kind === "review" ? "Saved as recalled on your own." : "Saved as solved on your own."}
            {view.review ? ` Next check: ${new Date(view.review.due_at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}.` : ""}
          </p>
          <div className="row">
            <button type="button" className="primary" onClick={() => void act({ type: "problem" })}>Another problem</button>
            <button type="button" onClick={() => void act({ type: "show_in_lab" })}>Show it in the lab</button>
            <button type="button" className="text" onClick={() => void act({ type: "close_problem" })}>Back to the lesson</button>
          </div>
        </>
      ) : null}
    </section>
  );
}
