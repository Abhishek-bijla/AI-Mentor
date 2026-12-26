import { useState } from "react";
import type { ReviewItem, ReviewResult } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { Markdown } from "../lib/markdown";
import { ExerciseForm } from "../components/Exercise";
import { DiagnosisView, ErrorBox, Spinner, TestsTable, xpSummary } from "../components/Common";
import { useToast } from "../components/Toast";
import { fmtDate } from "../lib/format";
import { useGame } from "../components/Hud";
import { useCompanion } from "../components/Companion";

function ReviewCard({ item, onDone }: { item: ReviewItem; onDone: () => void }) {
  const toast = useToast();
  const game = useGame();
  const companion = useCompanion();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<ReviewResult | null>(null);
  const submit = async (answer: string, duration_ms: number) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.completeReview({ review_id: item.id, answer, duration_ms });
      setRes(r);
      if (r.xp_awarded.length) toast(xpSummary(r.xp_awarded));
      game.refresh();
        companion.react(r.correct ? "happy" : "encouraging", companion.line(r.correct ? "correct" : "incorrect", r.review_id));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="card" aria-label={`Review: ${item.skill_name}`}>
      <h3>{item.skill_name} — {item.exercise.title}</h3>
      <p className="muted">Due {fmtDate(item.due_at)} · interval {item.interval_days} day(s)</p>
      <Markdown text={item.exercise.prompt} />
      {!res ? <ExerciseForm exercise={item.exercise} busy={busy} onSubmit={submit} /> : null}
      <ErrorBox error={err} />
      {res ? (
        <section className={`attempt-result ${res.correct ? "ok" : "bad"}`} data-testid="attempt-result" aria-live="polite">
          <h4>{res.correct ? "✓ Recalled correctly" : "✗ Not recalled"}</h4>
          <TestsTable tests={res.tests} />
          <DiagnosisView d={res.diagnosis} />
          {res.xp_awarded.length ? <p className="xp-line">{xpSummary(res.xp_awarded)}</p> : null}
          <p>Next review: <strong>{fmtDate(res.next_due_at)}</strong> (in {res.next_interval_days} day(s)) · skill now {res.skill.state}</p>
          <button type="button" onClick={onDone}>Next</button>
        </section>
      ) : null}
    </article>
  );
}

export function Reviews({ embedded = false }: { embedded?: boolean }) {
  const due = useAsync(() => api.reviewsDue(), []);
  const upcoming = useAsync(() => api.reviewsUpcoming(), []);
  const refresh = () => {
    due.reload();
    upcoming.reload();
  };
  return (
    <div className={embedded ? "" : "screen"}>
      {embedded ? null : <h2>Reviews</h2>}
      <p className="muted">Spaced recall: short checks on skills you have learned, timed to fight forgetting.</p>
      <h3>Due now</h3>
      <ErrorBox error={due.error} />
      {due.loading && !due.data ? <Spinner label="Loading…" /> : null}
      {due.data && due.data.length === 0 ? <p>Nothing due.</p> : null}
      {due.data?.map((r) => <ReviewCard key={r.id} item={r} onDone={refresh} />)}
      <h3>Upcoming</h3>
      <ErrorBox error={upcoming.error} />
      {upcoming.data && upcoming.data.length === 0 ? <p className="muted">No upcoming reviews.</p> : null}
      {upcoming.data && upcoming.data.length ? (
        <table className="data-table">
          <thead><tr><th scope="col">Skill</th><th scope="col">Due</th><th scope="col">Interval</th></tr></thead>
          <tbody>
            {upcoming.data.map((u) => (
              <tr key={u.id}><td>{u.skill_name}</td><td>{fmtDate(u.due_at)}</td><td>{u.interval_days} day(s)</td></tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
