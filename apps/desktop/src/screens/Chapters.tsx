/** Chapters of one book: where the learner stands, a short check, the pages to learn again, and a later check. */
import { useEffect, useRef, useState } from "react";
import type { Chapter, ChapterCheck, DocumentInfo } from "../api/contract";
import { api, ApiError, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { ErrorBox, Skeleton, Spinner } from "../components/Common";

export const LEVEL: Record<Chapter["level"], string> = { new: "Not checked yet", weak: "Weak", unsure: "Not sure yet", good: "Good so far", strong: "Strong" };
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const span = (c: Chapter) => (c.first_page === c.last_page ? `Page ${c.first_page}` : `Pages ${c.first_page} to ${c.last_page}`);
export const pageList = (pages: number[]) => pages.map((p) => `p. ${p}`).join(", ");

export function chapterNote(c: Chapter): string {
  if (!c.checks) return "";
  const parts = [`${c.correct} of ${c.counted} right${c.helped ? ", with the book or tutor open" : ""}`];
  if (c.missed.length) parts.push(`missed ${pageList(c.missed)}`);
  if (c.due_at) parts.push(c.due ? "time to check again" : `check again ${when(c.due_at)}`);
  return parts.join(" · ");
}

export function LevelBadge({ level }: { level: Chapter["level"] }) {
  return <span className="level-badge" data-level={level}>{LEVEL[level]}</span>;
}

export function ChaptersView({ doc, onTeach, onRead, onStart, onClose }: {
  doc: DocumentInfo; onTeach: (pages: number[]) => void; onRead: (page: number, highlight?: string) => void; onClose: () => void;
  /** A check begins: put away open pages, so the answers come from memory. */
  onStart?: () => void;
}) {
  const book = useAsync(() => api.bookChapters(doc.id), [doc.id]);
  const [check, setCheck] = useState<ChapterCheck | null>(null);
  const [naming, setNaming] = useState<{ id: number; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = async (id: number) => {
    setBusy(true);
    setErr(null);
    try { setCheck(await api.startCheck(id)); onStart?.(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const rename = async () => {
    if (!naming) return;
    setErr(null);
    try { await api.renameChapter(naming.id, naming.title); setNaming(null); book.reload(); } catch (e) { setErr(errorText(e)); }
  };
  const b = book.data;
  return (
    <section className="panel chapters" data-testid="chapters" aria-label={`Chapters of ${doc.title}`}>
      <div className="page-head"><h2>{check ? check.chapter.title : `Chapters of ${doc.title}`}</h2>{check ? null : <button type="button" onClick={onClose}>Close</button>}</div>
      <ErrorBox error={err} />
      {check ? <CheckRun key={check.id} start={check} onTeach={onTeach} onRead={onRead} onDone={() => { setCheck(null); book.reload(); }} /> : (
        <>
          <p className="muted">A check asks about five questions. The AI on this computer writes them, so tell it when one is wrong. A chapter becomes strong when you pass again a few days later without help.</p>
          <ErrorBox error={book.error} retry={book.reload} />
          {!b && !book.error ? <Skeleton lines={4} label="Finding the chapters" /> : null}
          {b && b.found_by === "pages" && b.chapters.length ? <p className="muted">No chapter headings were found in this book, so it is split by pages. You can rename each part.</p> : null}
          {b && !b.chapters.length ? <p className="muted">This book has no readable text to check.</p> : null}
          <ul className="lines">
            {b?.chapters.map((c) => (
              <li key={c.id} className="chapter" data-testid={`chapter-${c.id}`}>
                {naming?.id === c.id ? (
                  <form className="row" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
                    <input aria-label="Chapter name" value={naming.title} maxLength={120} autoFocus onChange={(e) => setNaming({ id: c.id, title: e.target.value })} />
                    <button type="submit" disabled={!naming.title.trim()}>Save</button>
                    <button type="button" className="text" onClick={() => setNaming(null)}>Cancel</button>
                  </form>
                ) : (
                  <>
                    <div className="chapter-text">
                      <strong>{c.title}</strong> <LevelBadge level={c.level} />
                      <p className="muted">{[c.title.startsWith("Page") ? "" : span(c), chapterNote(c)].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div className="row">
                      {c.missed.length ? <button type="button" onClick={() => onTeach(c.missed)}>Teach me these pages</button> : null}
                      <button type="button" className={c.due ? "primary" : ""} disabled={busy || !c.can_check} title={c.can_check ? undefined : "Too little readable text on these pages"} onClick={() => void start(c.id)}>
                        {c.open_check ? "Continue check" : c.checks ? "Check again" : "Check me"}
                      </button>
                      <button type="button" className="text" aria-label={`Rename ${c.title}`} onClick={() => setNaming({ id: c.id, title: c.title })}>Rename</button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function CheckRun({ start, onTeach, onRead, onDone }: { start: ChapterCheck; onTeach: (pages: number[]) => void; onRead: (page: number, highlight?: string) => void; onDone: () => void }) {
  const [k, setK] = useState(start);
  const [choice, setChoice] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null); // the model could not write a question
  const [err, setErr] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const at = k.questions.findIndex((q) => q.choice === null);
  const written = k.questions.length;
  const done = k.finished_at !== null;

  // The next question is written while the learner answers, so an older reply may arrive last. Never lose a question already shown.
  const take = (next: ChapterCheck) => setK((old) => (next.questions.length < old.questions.length ? { ...old, questions: old.questions.map((q, i) => next.questions[i] ?? q) } : next));

  useEffect(() => {
    if (done || failed || written >= k.planned) return;
    const stop = new AbortController();
    api.writeQuestion(k.id, stop.signal).then((n) => { if (!stop.signal.aborted) take(n); }).catch((e) => { if (!stop.signal.aborted) setFailed(errorText(e)); });
    return () => stop.abort();
  }, [k.id, k.planned, written, done, failed]);

  const over = !done && written > 0 && written >= k.planned && at < 0;
  const finish = () => { setErr(null); api.finishCheck(k.id).then(setK).catch((e) => setErr(errorText(e))); };
  useEffect(() => { if (over) finish(); }, [over]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (done) heading.current?.focus(); }, [done]);

  const answer = async (value: number) => {
    setSaving(true);
    setErr(null);
    try { take(await api.answerCheck(k.id, at, value)); setChoice(null); } catch (e) { setErr(errorText(e)); } finally { setSaving(false); }
  };
  const stopCheck = async () => {
    try { await api.stopCheck(k.id); onDone(); } catch (e) { if (e instanceof ApiError && e.code === "not_found") onDone(); else setErr(errorText(e)); }
  };
  const dispute = async (index: number, wrong: boolean) => {
    setErr(null);
    try { setK(await api.disputeQuestion(k.id, index, wrong)); } catch (e) { setErr(errorText(e)); }
  };

  if (done) {
    const c = k.chapter;
    return (
      <div data-testid="check-result">
        <h3 ref={heading} tabIndex={-1}>{k.correct} of {k.counted} right <LevelBadge level={c.level} /></h3>
        <p>{c.level === "strong" ? "You passed a later check without help." : c.level === "good" ? "Good. Pass once more on a later day, without help, to make this chapter strong."
          : c.level === "weak" ? "Learn the missed pages again, then come back for new questions." : "That is too little to judge this chapter yet."}{c.due_at ? ` Check again ${c.due ? "now" : when(c.due_at)}.` : ""}</p>
        {k.helped ? <p className="notice">You opened the book or asked the tutor during this check, so it can't make the chapter strong.</p> : null}
        <div className="row">
          {k.missed.length ? <button type="button" className="primary" data-testid="teach-missed" onClick={() => onTeach(k.missed)}>Teach me {pageList(k.missed)}</button> : null}
          <button type="button" onClick={onDone}>Back to chapters</button>
        </div>
        <ErrorBox error={err} />
        <ol className="check-review">
          {k.questions.map((q, i) => (
            <li key={i} data-correct={q.correct}>
              <strong>{q.question}</strong>
              <p>{q.disputed ? "Not counted. " : ""}{q.correct ? "✓ Right: " : q.choice === -1 ? "You didn't know. Answer: " : `✗ You chose “${q.options[q.choice ?? 0]}”. Answer: `}{q.options[q.answer_index ?? 0]}</p>
              <p className="muted">The book says: <q>{q.evidence}</q></p>
              <div className="row">
                <button type="button" className="text" onClick={() => onRead(q.page ?? 1, q.evidence)}>Open page {q.page}</button>
                <button type="button" className="text" aria-pressed={q.disputed} onClick={() => void dispute(i, !q.disputed)}>{q.disputed ? "Count this question again" : "This question is wrong"}</button>
              </div>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  const q = at >= 0 ? k.questions[at] : null;
  return (
    <div data-testid="check-run">
      <p className="muted">Question {Math.min((at < 0 ? written : at) + 1, k.planned)} of {k.planned}. Try without the book or the tutor. You see the answers at the end.</p>
      {q ? (
        <form onSubmit={(e) => { e.preventDefault(); if (choice !== null) void answer(choice); }}>
          <fieldset disabled={saving}>
            <legend>{q.question}</legend>
            {q.options.map((o, i) => (
              <label key={i} className="mcq-option"><input type="radio" name={`check-${k.id}-${at}`} checked={choice === i} onChange={() => setChoice(i)} /> {o}</label>
            ))}
          </fieldset>
          <div className="row">
            <button type="submit" className="primary" disabled={saving || choice === null}>Save answer</button>
            <button type="button" disabled={saving} onClick={() => void answer(-1)}>I don't know</button>
          </div>
        </form>
      ) : over ? <Spinner label="Checking your answers" /> : failed ? null : <Spinner label={written ? "Writing the next question" : "Reading the chapter and writing the first question. This can take a minute."} />}
      {failed && !q ? <ErrorBox error={failed} retry={() => setFailed(null)} /> : null}
      <ErrorBox error={err} retry={over ? finish : undefined} />
      <p className="row"><button type="button" className="text" onClick={onDone}>Finish later</button><button type="button" className="text" onClick={() => void stopCheck()}>Stop and discard</button></p>
    </div>
  );
}
