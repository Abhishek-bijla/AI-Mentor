/** Everything to practise: due checks with the reason they appear, then fresh problems, then the Python track's reviews. */
import { useState } from "react";
import type { LessonReview } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { fmtDay } from "../lib/format";
import { useFlag } from "../lib/useFlags";
import { ErrorBox, Skeleton } from "../components/Common";
import { Icon } from "../components/Icon";
import { Reviews } from "./Reviews";
import type { Go } from "../App";

/** Whole calendar days from today, in the laptop's own time zone. */
function inDays(iso: string): string {
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const n = (midnight(new Date(iso)) - midnight(new Date())) / 864e5;
  return n <= 0 ? "later today" : n === 1 ? "tomorrow" : `in ${n} days`;
}

const Head = () => (
  <header className="screen-head">
    <span className="tile"><Icon name="practice" /></span>
    <div><h1>Practice</h1><p className="muted">Checks come back after longer and longer gaps, so what you learn stays. Fresh problems are ready any time.</p></div>
  </header>
);

export function Practice({ go }: { go: Go }) {
  const reviews = useAsync(() => api.lessonReviews(), []);
  const lessons = useAsync(() => api.lessons(), []);
  const examsOn = useFlag("timed_exams");
  const [error, setError] = useState<string | null>(null);
  const due = reviews.data?.filter((r) => r.due) ?? [];
  const later = reviews.data?.filter((r) => !r.due) ?? [];
  const alone = lessons.data?.filter((l) => l.standing.level === "independent" || l.standing.level === "recalled").length ?? 0;
  const open = async (id: string) => {
    try {
      const v = await api.openLesson(id);
      if (v.problem?.status !== "open") await api.lessonAction(id, { type: "problem" });
      go({ screen: "lesson", lesson: id });
    } catch (e) { setError(errorText(e)); }
  };
  const row = (r: LessonReview) => (
    <li key={r.lesson_id} className="review-row">
      <div>
        <strong>{r.title}</strong>
        <p className="muted">{r.reason}</p>
        <small className="muted">{r.concept} · {r.due ? `due since ${fmtDay(r.due_at)}` : `${fmtDay(r.due_at)}, ${inDays(r.due_at)}`} · {r.interval_days}-day gap</small>
      </div>
      <div className="row">
        {r.due ? <button type="button" className="primary" onClick={() => void open(r.lesson_id)}>Start</button> : null}
        <button type="button" className="text" onClick={() => void api.lessonAction(r.lesson_id, { type: "postpone" }).then(reviews.reload).catch((e) => setError(errorText(e)))}>One day later</button>
      </div>
    </li>
  );
  // Everything appears together, so nothing moves down when the second answer arrives.
  if ((!reviews.data && !reviews.error) || (!lessons.data && !lessons.error)) return <div className="page wide"><Head /><Skeleton lines={10} /></div>;
  return (
    <div className="page wide" data-testid="practice">
      <Head />
      <ErrorBox error={error} />
      <ErrorBox error={reviews.error ?? lessons.error} retry={() => { reviews.reload(); lessons.reload(); }} />
      {reviews.data && lessons.data ? (
        <dl className="facts">
          <div><dt>{due.length === 1 ? "lesson check due" : "lesson checks due"}</dt><dd>{due.length}</dd></div>
          <div><dt>planned for later</dt><dd>{later.length}</dd></div>
          <div className="earned"><dt>of {lessons.data.length} topics solved alone</dt><dd>{alone}</dd></div>
        </dl>
      ) : null}
      <div className={examsOn ? "today" : "today single"}>
        <section className="panel" aria-label="Due now">
          <h2>Due now</h2>
          {reviews.data && !due.length ? (
            <p className="muted calm"><Icon name="check" /> <span>Nothing is due{later.length ? `. Next check: ${fmtDay(later[0].due_at)}` : ". Solve a problem and a check will be planned for later"}.</span></p>
          ) : null}
          {due.length ? <ul className="lines">{due.map(row)}</ul> : null}
        </section>
        {examsOn ? (
          <section className="panel side-panel" aria-label="Timed exam">
            <span className="tile" data-group="Exams and memory"><Icon name="timer" /></span>
            <h2>Timed exam</h2>
            <p className="muted">Mixed problems against the clock. Solutions appear only at the end.</p>
            <button type="button" onClick={() => go({ screen: "exam" })} data-testid="open-exam">Set up an exam</button>
          </section>
        ) : null}
      </div>
      {later.length ? <section className="panel" aria-label="Planned"><h2>Planned</h2><ul className="lines">{later.map(row)}</ul></section> : null}
      <section aria-label="Fresh problems">
        <h2>Fresh problems</h2>
        <p className="muted">New numbers each time. Solving one without hints counts as independent work.</p>
        <ul className="lesson-grid">{lessons.data?.map((l) => (
          <li key={l.id}><button type="button" className="lesson-card" onClick={() => void open(l.id)}>
            <small className="field-name">{l.field}</small><strong>{l.concept}</strong><small>{l.objective}</small>
            <small className={l.standing.level === "new" || l.standing.level === "started" ? "untried" : "standing"}>{l.standing.level === "new" ? "Not tried yet" : l.standing.label}</small>
          </button></li>
        ))}</ul>
      </section>
      <section className="panel python-track" aria-label="Python track"><h2>Python track</h2><Reviews embedded /></section>
    </div>
  );
}
