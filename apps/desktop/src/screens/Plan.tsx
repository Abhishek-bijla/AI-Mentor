/** Turns a syllabus and an exam date into dated study, review and exam entries. */
import { useState } from "react";
import type { Chapter, StudyPlan } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { fmtDay } from "../lib/format";
import { useFlag } from "../lib/useFlags";
import { ErrorBox, Skeleton } from "../components/Common";
import { TextField } from "../components/TextField";
import { LEVEL, LevelBadge } from "./Chapters";
import { Icon } from "../components/Icon";
import type { Go } from "../App";

const KIND = { study: "Study", review: "Review", exam: "Practice exam" } as const;

/** Whole days between two dates written as 2026-12-27. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** Pick chapters from the learner's own books. */
function BookPicker({ chosen, onChange }: { chosen: number[]; onChange: (ids: number[]) => void }) {
  const books = useAsync(() => api.documents(), []);
  const [open, setOpen] = useState<string>("");
  const chapters = useAsync<Chapter[]>(() => (open ? api.bookChapters(open).then((b) => b.chapters) : Promise.resolve([])), [open]);
  const list = books.data?.filter((b) => b.chunks > 0) ?? [];
  if (!list.length) return null;
  const shown = open ? chapters.data ?? [] : [];
  const all = shown.length > 0 && shown.every((c) => chosen.includes(c.id));
  return (
    <fieldset className="book-picker" data-testid="plan-books">
      <legend>Chapters from your books</legend>
      <select aria-label="Book" value={open} onChange={(e) => setOpen(e.target.value)}>
        <option value="">Choose a book</option>
        {list.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
      </select>
      <ErrorBox error={chapters.error} retry={chapters.reload} />
      {shown.length ? <label className="check"><input type="checkbox" checked={all} onChange={() => onChange(all ? chosen.filter((id) => !shown.some((c) => c.id === id)) : [...new Set([...chosen, ...shown.map((c) => c.id)])])} /> <span>Every chapter</span></label> : null}
      {shown.map((c) => (
        <label key={c.id} className="check"><input type="checkbox" checked={chosen.includes(c.id)} onChange={() => onChange(chosen.includes(c.id) ? chosen.filter((x) => x !== c.id) : [...chosen, c.id])} /> <span>{c.title} {c.level === "new" ? null : <LevelBadge level={c.level} />}</span></label>
      ))}
    </fieldset>
  );
}

export function Plan({ go }: { go: Go }) {
  const plan = useAsync(() => api.plan(), []);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [topics, setTopics] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Promise<StudyPlan | null>) => { setError(null); void p.then((x) => plan.setData(() => x as StudyPlan)).catch((e) => setError(errorText(e))); };
  const tick = (id: number, done: boolean) => {
    plan.setData((x) => (x ? { ...x, items: x.items.map((i) => (i.id === id ? { ...i, done } : i)) } : x)); // show it at once
    setError(null);
    api.tickPlan(id, done).catch((e) => { setError(errorText(e)); plan.reload(); });
  };
  const examsOn = useFlag("timed_exams");
  const p = plan.data;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const badDate = (v: string) => (!v ? "Choose the date of the exam." : v <= today ? "Choose a date after today." : null);
  const badTopics = (v: string) => (v.trim() || chosen.length ? null : "Write at least one topic, or choose a chapter.");
  const problem = error ?? plan.error;
  if (p) {
    const dates = [...new Set(p.items.map((i) => i.date))];
    const left = p.items.filter((i) => !i.done).length;
    const done = p.items.length - left;
    const late = p.items.filter((i) => !i.done && i.date < p.today).length;
    const next = p.items.find((i) => !i.done && i.date >= p.today);
    const toExam = daysBetween(p.today, p.exam_date);
    return (
      <div className="page wide" data-testid="plan">
        <header className="screen-head">
          <span className="tile"><Icon name="exam" /></span>
          <div><h1>{p.title}</h1><p className="muted">Exam {fmtDay(p.exam_date)}. {left ? `${left} of ${p.items.length} left.` : "Everything is done."}</p></div>
          <button type="button" className="text" onClick={() => { if (window.confirm("Remove this plan? Your lessons and results stay.")) set(api.dropPlan().then(() => null)); }}>Remove plan</button></header>
        {problem ? <p className="notice" role="alert">{problem}</p> : null}
        <section className="panel plan-progress" aria-label="Progress">
          <dl className="facts plain">
            <div><dt>{toExam > 0 ? `${toExam === 1 ? "day" : "days"} to the exam` : toExam === 0 ? "is exam day" : `${toExam === -1 ? "day" : "days"} since the exam`}</dt><dd>{toExam === 0 ? "Today" : Math.abs(toExam)}</dd></div>
            <div className="earned"><dt>finished</dt><dd>{done}</dd></div>
            <div><dt>behind schedule</dt><dd>{late}</dd></div>
          </dl>
          <progress max={p.items.length} value={done} aria-label="Plan finished" />
          {next ? <p className="next-up"><strong>Next:</strong> {KIND[next.kind].toLowerCase()}, {next.topic} <span className="muted">({next.date === p.today ? "today" : fmtDay(next.date)})</span></p> : null}
        </section>
        <div className="panel schedule">
        {dates.map((d) => (
          <section key={d} aria-label={fmtDay(d)} className="plan-day" data-today={d === p.today || undefined}>
            <h2>{d === p.today ? "Today" : fmtDay(d)}{d < p.today && p.items.some((i) => i.date === d && !i.done) ? <small className="late"> not finished</small> : null}</h2>
            <ul className="lines">{p.items.filter((i) => i.date === d).map((i) => (
              <li key={i.id} className="plan-item" data-done={i.done || undefined}>
                <label className="check"><input type="checkbox" checked={i.done} onChange={(e) => tick(i.id, e.target.checked)} /> <span><span className="kind" data-kind={i.kind}>{KIND[i.kind]}<span className="sr-only">:</span></span> {i.topic}{i.chapter && i.chapter.level !== "new" ? <> <span className="muted">({LEVEL[i.chapter.level].toLowerCase()})</span></> : null}</span></label>
                {i.kind === "exam" ? examsOn && <button type="button" className="text" onClick={() => go({ screen: "exam" })}>Set up</button>
                  : i.chapter ? <button type="button" className="text" onClick={() => go({ screen: "library", book: i.chapter!.document_id, chapters: true })}>{i.kind === "review" ? "Check chapter" : "Open chapters"}</button>
                  : i.lesson_id ? <button type="button" className="text" onClick={() => go({ screen: "lesson", lesson: i.lesson_id! })}>Open lesson</button> : null}
              </li>
            ))}</ul>
          </section>
        ))}
        </div>
      </div>
    );
  }
  const head = (
    <header className="screen-head">
      <span className="tile"><Icon name="exam" /></span>
      <div><h1>Study plan</h1><p className="muted">Chapters and topics are spread over your days, each comes back for review, and the last days are kept for revision.</p></div>
    </header>
  );
  if (plan.loading && !problem) return <div className="page wide">{head}<Skeleton lines={8} /></div>;
  const wanted = new Set(topics.split("\n").map((t) => t.trim()).filter(Boolean)).size + chosen.length;
  return (
    <div className="page wide" data-testid="plan">
      {head}
      <ErrorBox error={problem} retry={plan.error ? plan.reload : undefined} />
      <div className="today">
      <form className="panel plan-form" onSubmit={(e) => { e.preventDefault(); set(api.makePlan({ title, exam_date: date, topics: topics.split("\n"), chapter_ids: chosen })); }}>
        <label className="field">Course <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} data-testid="plan-title" /></label>
        <TextField label="Exam date" type="date" value={date} onChange={setDate} check={badDate} data-testid="plan-date" />
        <BookPicker chosen={chosen} onChange={setChosen} />
        <TextField className="field topics" label={chosen.length ? "Other topics, one per line" : "Topics, one per line"} rows={8} value={topics} onChange={setTopics} check={badTopics} data-testid="plan-topics" />
        {wanted || (date && !badDate(date)) ? <p className="muted tab-nums">{[wanted ? `${wanted} ${chosen.length ? "to study" : wanted === 1 ? "topic" : "topics"}` : "", date && !badDate(date) ? `${days(daysBetween(today, date))} until the exam` : ""].filter(Boolean).join(", ")}.</p> : null}
        <button type="submit" className="primary" disabled={!!badDate(date) || !!badTopics(topics)}>Make plan</button>
      </form>
      <section className="panel plan-how" aria-label="How the plan is made">
        <h2>How the plan is made</h2>
        <ol>
          <li><strong>Study</strong><span className="muted">Chapters and topics are shared out from today, in order. Longer and weak chapters get more time.</span></li>
          <li><strong>Review</strong><span className="muted">Each one comes back three days later, or the day before the exam if that is sooner. A strong chapter is only reviewed.</span></li>
          <li><strong>Practice exam</strong><span className="muted">The last fifth of the time has no new topics. A timed exam waits on the day before.</span></li>
        </ol>
        <p className="muted small-print">With fewer than three days left, the plan holds study days only. Topics that match a lesson link straight to it.</p>
      </section>
      </div>
    </div>
  );
}
