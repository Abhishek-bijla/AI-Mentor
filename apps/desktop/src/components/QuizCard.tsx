import { useRef, useState } from "react";
import type { AttemptResult, QuizQuestion } from "../api/contract";
import { api, errorText } from "../api/client";
import { ErrorBox } from "./Common";
import { Citations } from "../screens/Chat";

export function QuizCard({ q, index, prominentLabel = false }: { q: QuizQuestion; index: number; prominentLabel?: boolean }) {
  const [choice, setChoice] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<AttemptResult | null>(null);
  const started = useRef(performance.now());
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await api.attempt({ exercise_id: q.exercise_id, answer: choice, duration_ms: Math.round(performance.now() - started.current) }));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card quiz">
      <p className={prominentLabel ? "quiz-label quiz-label-prominent" : "quiz-label"} role="note" data-testid="quiz-label"><strong>{q.label}</strong></p>
      <fieldset disabled={!!res}>
        <legend>Q{index + 1}. {q.question}</legend>
        {q.options.map((o, i) => (
          <label key={i} className="mcq-option">
            <input type="radio" name={`quiz-${q.exercise_id}`} checked={choice === String(i)} onChange={() => setChoice(String(i))} /> {o}
          </label>
        ))}
      </fieldset>
      {!res ? <button type="button" onClick={submit} disabled={busy || choice === ""}>Check answer</button> : null}
      <ErrorBox error={err} />
      {res ? (
        <div className={`attempt-result ${res.correct ? "ok" : "bad"}`} aria-live="polite">
          <p><strong>{res.correct ? "✓ Matches the estimated key" : "✗ Does not match the estimated key"}</strong> · {res.diagnosis.detail}</p>
          <p>Evidence: <q>{q.evidence}</q></p>
          <Citations items={[q.citation]} />
        </div>
      ) : null}
    </div>
  );
}
