/** Home: continue one thing, ask, and see today at a glance. Every number is counted from stored work; nothing is estimated. */
import { useState } from "react";
import { api } from "../api/client";
import type { TodayView } from "../api/contract";
import { useAsync } from "../lib/useAsync";
import { focusedToday, useFocus } from "../lib/focus";
import { Avatar } from "../components/Avatar";
import { Skeleton } from "../components/Common";
import { Icon } from "../components/Icon";
import { ToolGrid } from "../components/ToolGrid";
import type { Go } from "../App";

const greeting = (h = new Date().getHours()) => (h < 5 ? "Studying late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
const weekday = (day: string, style: "short" | "long") => new Date(`${day}T12:00:00`).toLocaleDateString("en", { weekday: style });

function Today({ t, due, go }: { t: TodayView; due: number; go: Go }) {
  const minutes = focusedToday(useFocus());
  const goals: { label: string; done: boolean; run: () => void }[] = [
    { label: "Ask or learn one thing", done: t.questions > 0, run: () => document.getElementById("home-ask")?.focus() },
    { label: "Solve one problem", done: t.problems > 0, run: () => go({ screen: "practice" }) },
    { label: due ? `Finish ${due} due ${due === 1 ? "review" : "reviews"}` : "No reviews waiting", done: !due, run: () => go({ screen: "practice" }) },
    { label: minutes ? `Focused for ${minutes} minutes` : "Finish one focus session", done: minutes > 0, run: () => go({ screen: "tools", tool: "focus" }) },
  ];
  const n = goals.filter((g) => g.done).length;
  const top = Math.max(1, ...t.week.map((d) => d.count));
  return (
    <section className="today" aria-label="Today" data-testid="today">
      <div className="panel">
        <h2>Today <small className="muted tab-nums">{n} of {goals.length} done</small></h2>
        <ul className="goals">{goals.map((g) => (
          <li key={g.label}><button type="button" className="goal" data-done={g.done} onClick={g.run}><span className="tick">{g.done ? <Icon name="check" /> : null}</span>{g.label}{g.done ? <span className="sr-only"> (done)</span> : null}</button></li>
        ))}</ul>
      </div>
      <div className="panel">
        <h2>This week</h2>
        <p className="streak"><Icon name="flame" /> <strong className="tab-nums" data-testid="streak">{t.streak}</strong> {t.streak === 1 ? "day" : "days"} in a row</p>
        <ol className="week">{t.week.map((d, i) => (
          <li key={d.day} aria-current={i === t.week.length - 1 ? "date" : undefined}>
            <span className="bar" title={`${weekday(d.day, "long")}: ${d.count}`}><i style={{ height: d.count ? `${Math.max(12, (d.count / top) * 100)}%` : 0 }} /></span>
            <small aria-hidden="true">{weekday(d.day, "short").slice(0, 2)}</small><span className="sr-only">{weekday(d.day, "long")}: {d.count} study actions</span>
          </li>
        ))}</ol>
        <p className="muted small-print">Counts questions, solved problems, reviews and notes.</p>
      </div>
    </section>
  );
}

export function Home({ go }: { go: Go }) {
  const home = useAsync(() => api.home(), []);
  const settings = useAsync(() => api.settings(), []);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    const question = q.trim();
    if (!question) return;
    setBusy(true);
    const lesson = await api.matchLesson(question).then((m) => m.lesson_id).catch(() => null);
    go(lesson ? { screen: "lesson", lesson, question } : { screen: "chat", question });
  };
  const h = home.data;
  const fresh = h && !h.continue;
  const tutor = settings.data?.character;
  const name = settings.data?.learner_name?.trim();
  return (
    <div className="page wide home" data-testid="home">
      {home.error ? <p className="notice" role="alert">Your study desk couldn't load. {home.error.replace(/ \[.*\]$/, "")} <button type="button" className="text" onClick={home.reload}>Try again</button></p> : null}
      {!h && !home.error ? <Skeleton lines={8} label="Opening your study desk" /> : null}
      {h ? (
        <section className="hero" aria-label={fresh ? "Start" : "Continue"}>
          <div className="hero-main">
            <p className="hello">{greeting()}{name ? `, ${name}` : ""}</p>
            <h1>{fresh ? "Start with a question or a book" : "Pick up where you stopped"}</h1>
            {h.continue ? (
              <button type="button" className="continue" data-testid="continue" onClick={() => go({ screen: "lesson", lesson: h.continue!.lesson_id })}>
                <span><strong>Continue · {h.continue.title}</strong><small>{h.continue.where}</small></span><Icon name="next" />
              </button>
            ) : null}
            <form className="ask-home" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
              <label htmlFor="home-ask">{fresh ? "What do you want to understand?" : "Ask something else"}</label>
              <div className="row">
                <input id="home-ask" data-testid="home-ask" value={q} autoComplete="off" onChange={(e) => setQ(e.target.value)} placeholder="Why do we look at the previous row in 0/1 knapsack?" />
                <button type="submit" className={fresh ? "primary" : ""} disabled={busy || !q.trim()}>Ask</button>
              </div>
            </form>
            {fresh ? (
              <div className="row">
                <button type="button" onClick={() => go({ screen: "library" })}><Icon name="library" /> Open a book</button>
                <button type="button" data-testid="sample-lesson" onClick={() => go({ screen: "lesson", lesson: h.lessons[0].id })}><Icon name="learn" /> Try a sample lesson</button>
              </div>
            ) : null}
          </div>
          {tutor ? (
            <div className="hero-tutor">
              <Avatar character={tutor} mood="happy" size={150} />
              <button type="button" onClick={() => go({ screen: "chat" })}><Icon name="chat" /> Talk to {tutor.name}</button>
            </div>
          ) : null}
        </section>
      ) : null}
      {h?.review ? (
        <section className="due" aria-label="Review due" data-testid="due-review">
          <div><strong>Review due: {h.review.title}</strong><p className="muted">{h.review.reason}</p></div>
          <div className="row">
            <button type="button" onClick={() => go({ screen: "lesson", lesson: h.review!.lesson_id })}>Start review</button>
            <button type="button" className="text" onClick={() => void api.lessonAction(h.review!.lesson_id, { type: "postpone" }).then(home.reload)}>Tomorrow</button>
          </div>
        </section>
      ) : null}
      {h?.chapters_due?.length ? (
        <section className="due" aria-label="Chapter to check again" data-testid="due-chapter">
          <div><strong>Check again: {h.chapters_due[0].title}</strong><p className="muted">{h.chapters_due[0].book}{h.chapters_due.length > 1 ? ` · and ${h.chapters_due.length - 1} more` : ""}</p></div>
          <button type="button" onClick={() => go({ screen: "library", book: h.chapters_due![0].document_id, chapters: true })}>Open chapters</button>
        </section>
      ) : null}
      {h ? <Today t={h.today} due={h.reviews_due} go={go} /> : null}
      {h ? (
        <section aria-label="Study tools">
          <div className="page-head"><h2>Study tools</h2><button type="button" className="text" onClick={() => go({ screen: "tools" })}>All 12 tools</button></div>
          <ToolGrid go={go} only={["explain", "solve", "exam", "teachback", "cards", "graph"]} />
        </section>
      ) : null}
      {h ? (
        <section aria-label="Lessons">
          <h2>Lessons</h2>
          <ul className="lesson-grid">{h.lessons.map((l) => (
            <li key={l.id}><button type="button" className="lesson-card" data-testid={`lesson-${l.id}`} onClick={() => go({ screen: "lesson", lesson: l.id })}>
              <small className="field-name">{l.field}</small><strong>{l.title}</strong><small>{l.objective}</small>
              {l.standing.level !== "new" ? <small className="standing">{l.standing.label}</small> : null}
            </button></li>
          ))}</ul>
        </section>
      ) : null}
      {h?.books.length ? (
        <section aria-label="Recent books">
          <h2>Recent books</h2>
          <ul className="lines">{h.books.map((b) => (
            <li key={b.id}><button type="button" className="line" onClick={() => go({ screen: "library", book: b.id })}><Icon name="library" /><span>{b.title}<small>{b.pages} {b.pages === 1 ? "page" : "pages"}</small></span></button></li>
          ))}</ul>
        </section>
      ) : null}
    </div>
  );
}
