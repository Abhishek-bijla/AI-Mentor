/** A timed exam. The server keeps the clock and the answers, so closing the app neither pauses nor loses it. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Exam as ExamT } from "../api/contract";
import { api, ApiError, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { fmtDate } from "../lib/format";
import { AnswerFields, type Draft } from "../components/Problem";
import { Icon } from "../components/Icon";
import { ErrorBox, Skeleton } from "../components/Common";
import { TextField } from "../components/TextField";
import type { Go } from "../App";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function Exam({ go }: { go: Go }) {
  const lessons = useAsync(() => api.lessons(), []);
  const past = useAsync(() => api.exams(), []);
  const [exam, setExam] = useState<ExamT | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [topics, setTopics] = useState<string[] | null>(null);
  const [n, setN] = useState("5");
  const [minutes, setMinutes] = useState("15");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [left, setLeft] = useState(0);
  const pending = useRef(new Map<number, { timer: number; run: () => Promise<unknown> }>());

  const show = useCallback((e: ExamT | null) => {
    setExam(e);
    setDrafts(e?.questions.map((q) => q.response) ?? []);
    setLeft(e?.seconds_left ?? 0);
  }, []);
  useEffect(() => {
    api.currentExam().then(show).catch((e) => setError(errorText(e))).finally(() => setLoaded(true));
  }, [show]);
  const flush = useCallback(async () => {
    const jobs = [...pending.current.values()];
    pending.current.clear();
    jobs.forEach((j) => window.clearTimeout(j.timer));
    await Promise.allSettled(jobs.map((j) => j.run()));
  }, []);
  useEffect(() => () => void flush(), [flush]);
  const finish = useCallback(async (id: number) => {
    await flush();
    try { show(await api.finishExam(id)); past.reload(); } catch (e) { setError(errorText(e)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flush, show]);

  const running = exam && !exam.finished_at ? exam : null;
  useEffect(() => {
    if (!running) return;
    const end = Date.now() + running.seconds_left * 1000;
    const t = window.setInterval(() => {
      const s = Math.max(0, Math.round((end - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) { window.clearInterval(t); void finish(running.id); }
    }, 500);
    return () => window.clearInterval(t);
  }, [running, finish]);

  const setDraft = (k: number, d: Draft) => {
    setDrafts((all) => all.map((x, i) => (i === k ? d : x)));
    window.clearTimeout(pending.current.get(k)?.timer);
    const run = () => api.answerExam(exam!.id, k, d).catch((e) => { if (!(e instanceof ApiError && e.code === "exam_over")) setError("Your last answer isn't saved yet. " + errorText(e)); });
    pending.current.set(k, { run, timer: window.setTimeout(() => { pending.current.delete(k); void run(); }, 400) });
  };
  const chosen = topics ?? lessons.data?.map((l) => l.id) ?? [];
  const start = async () => {
    setError(null);
    try { show(await api.startExam(chosen, Number(n), Number(minutes))); } catch (e) { setError(errorText(e)); }
  };

  const between = (low: number, high: number) => (v: string) => (/^\d+$/.test(v) && +v >= low && +v <= high ? null : `Enter a whole number from ${low} to ${high}.`);
  const badCount = between(1, 20);
  const badMinutes = between(1, 180);
  if (!loaded) return <div className="page"><Skeleton lines={6} label="Opening" /></div>;
  if (exam) {
    const done = exam.finished_at != null;
    return (
      <div className="page" data-testid="exam">
        <header className="page-head exam-head">
          <h1>{done ? `${exam.correct} of ${exam.questions.length} correct` : "Timed exam"}</h1>
          {done ? <button type="button" onClick={() => show(null)}>New exam</button> : (
            <div className="row"><strong className="tab-nums" role="timer" aria-label="Time left" data-testid="time-left">{clock(left)}</strong><button type="button" className="primary" onClick={() => void finish(exam.id)}>Finish</button></div>
          )}
        </header>
        {!done && left <= 60 ? <p className="notice" role="alert">Less than a minute left. Your answers are saved as you type.</p> : null}
        {error ? <p className="notice" role="alert">{error}</p> : null}
        {done && exam.helped ? <p className="notice">You asked the tutor something during this exam, so correct answers are saved as solved with help.</p> : null}
        <ol className="exam-list">
          {exam.questions.map((q, k) => (
            <li key={k} data-testid="exam-question">
              <p>{q.prompt}</p>
              {q.code ? <pre className="code-block"><code>{q.code}</code></pre> : null}
              <AnswerFields fields={q.fields} draft={drafts[k] ?? {}} setDraft={(d) => setDraft(k, d)} disabled={done} />
              {q.result ? (
                <div className={q.result.correct ? "feedback right" : "feedback"}>
                  <p>{q.result.correct ? <Icon name="check" /> : null} {q.result.correct ? "Correct." : q.result.answered ? `Not correct. ${q.result.note}` : q.result.note}</p>
                  {!q.result.correct ? <><p>{q.solution}</p><button type="button" className="text" onClick={() => go({ screen: "lesson", lesson: q.lesson_id })}>Open the {q.topic} lesson</button></> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <div className="page" data-testid="exam-setup">
      <h1>Timed exam</h1>
      {error ? <p className="notice" role="alert">{error}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <fieldset className="picks"><legend>Topics</legend>
          {lessons.data?.map((l) => <label key={l.id} className="check"><input type="checkbox" checked={chosen.includes(l.id)} onChange={() => setTopics(chosen.includes(l.id) ? chosen.filter((x) => x !== l.id) : [...chosen, l.id])} /> {l.concept}</label>)}
          {lessons.data && !chosen.length ? <span className="field-error" role="status">Choose at least one topic.</span> : null}
          <ErrorBox error={lessons.error} retry={lessons.reload} />
        </fieldset>
        <div className="row">
          <TextField label="Questions" type="number" min={1} max={20} value={n} onChange={setN} check={badCount} />
          <TextField label="Minutes" type="number" min={1} max={180} value={minutes} onChange={setMinutes} check={badMinutes} />
        </div>
        <button type="submit" className="primary" disabled={!chosen.length || !!badCount(n) || !!badMinutes(minutes)} data-testid="start-exam">Start</button>
      </form>
      {past.data?.length ? <section aria-label="Past exams"><h2>Past exams</h2><ul className="lines">{past.data.map((x) => (
        <li key={x.id}><button type="button" className="line" onClick={() => void api.exam(x.id).then(show)}><span>{x.correct} of {x.total} correct</span><small>{fmtDate(x.finished_at)}</small></button></li>
      ))}</ul></section> : null}
    </div>
  );
}
