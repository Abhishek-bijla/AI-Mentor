import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Citation, DocumentInfo, QuizQuestion } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { ErrorBox, Skeleton, Spinner } from "../components/Common";
import { useDebounced } from "../lib/useDebounced";
import { PageReader, SourceList } from "../components/Sources";
import { QuizCard } from "../components/QuizCard";
import { TeachView } from "./Teach";
import { ChaptersView } from "./Chapters";
import { fmtBytes } from "../lib/format";
import { Icon } from "../components/Icon";

export const MAX_IMPORT_BYTES = 5_000_000_000;

/** What a failed import means for the learner, in place of a raw error. */
function importProblem(e: unknown, name: string): string {
  const text = errorText(e).replace(/ \[.*\]$/, "");
  return `“${name}” was not added. ${text} Your other books are unchanged.`;
}

const kind = (name: string) => /\.(pdf|txt|md)$/i.exec(name)?.[1].toUpperCase() ?? "";
const day = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { dateStyle: "medium" }); };
const count = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : one + "s"}`;

/** What was just opened comes into view, because a long shelf of books can push it off the screen. */
function Reveal({ on, children }: { on: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Braces matter: newer browsers return a promise from scrollIntoView, and React would try to call it as a cleanup.
  useEffect(() => { void ref.current?.scrollIntoView?.({ block: "start" }); }, [on]);
  return <div ref={ref} className="reveal">{children}</div>;
}

export function Library({ openBook, openChapters }: { openBook?: string; openChapters?: boolean }) {
  const [reading, setReading] = useState<{ id: string; page: number; highlight?: string } | null>(null);
  const [older, setOlder] = useState<{ added: DocumentInfo; old: { id: string; title: string }[] } | null>(null);
  useEffect(() => { if (openBook && !openChapters) setReading({ id: openBook, page: 1 }); }, [openBook, openChapters]);
  const [chaptersOf, setChaptersOf] = useState<string | null>(null);
  useEffect(() => { if (openBook && openChapters) setChaptersOf(openBook); }, [openBook, openChapters]);
  const docs = useAsync(() => api.documents(), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Citation[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [quiz, setQuiz] = useState<{ doc: DocumentInfo; qs: QuizQuestion[] } | null>(null);
  const [quizBusy, setQuizBusy] = useState<string | null>(null);
  const settings = useAsync(() => api.settings(), []);
  const [teachDoc, setTeachDoc] = useState<DocumentInfo | null>(null);
  const [teachOnly, setTeachOnly] = useState<number[] | undefined>(undefined);
  // One tutor chat session per document, reused when the Teach view is reopened.
  const [teachSessions, setTeachSessions] = useState<Record<string, number>>({});

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    setNotice(null);
    if (!/\.(pdf|txt|md)$/i.test(f.name)) {
      setErr("Only .pdf, .txt and .md files can be imported.");
      return;
    }
    if (f.size > MAX_IMPORT_BYTES) {
      setErr(`File is ${fmtBytes(f.size)}; the limit is 5 GB.`);
      return;
    }
    setImporting(true);
    try {
      const d = await api.importDocument(f);
      setNotice(`Added “${d.title}”, ${d.pages} ${d.pages === 1 ? "page" : "pages"}.${d.warning ? " " + d.warning : ""}`);
      docs.reload();
      const old = await api.documentVersions(d.id).catch(() => []);
      setOlder(old.length ? { added: d, old } : null);
    } catch (e) {
      setErr(importProblem(e, f.name));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const del = async (d: DocumentInfo) => {
    if (!window.confirm(`Remove “${d.title}”? The app deletes its copy and search index. New answers will no longer use it.`)) return;
    try {
      await api.deleteDocument(d.id);
      if (quiz?.doc.id === d.id) setQuiz(null);
      if (teachDoc?.id === d.id) setTeachDoc(null);
      if (reading?.id === d.id) setReading(null);
      if (chaptersOf === d.id) setChaptersOf(null);
      setResults((r) => r?.filter((c) => c.document_id !== d.id) ?? null);
      docs.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const running = useRef<{ text: string; stop: AbortController } | null>(null);
  const search = async (text: string) => {
    if (!text || running.current?.text === text) return;
    running.current?.stop.abort(); // only the newest search counts
    const mine = { text, stop: new AbortController() };
    running.current = mine;
    setSearching(true);
    setErr(null);
    try {
      setResults(await api.searchDocuments(text, 5, mine.stop.signal));
    } catch (e) {
      if (running.current === mine) { running.current = null; setErr(errorText(e)); }
    } finally {
      if (running.current === mine || !running.current) setSearching(false);
    }
  };
  const typed = useDebounced(q.trim(), 300);
  useEffect(() => {
    if (typed.length >= 3) void search(typed);
    else if (!typed) { running.current?.stop.abort(); running.current = null; setResults(null); setSearching(false); }
  }, [typed]);

  const quizMe = async (d: DocumentInfo) => {
    setQuizBusy(d.id);
    setErr(null);
    try {
      setQuiz({ doc: d, qs: await api.quiz(d.id, 3) });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setQuizBusy(null);
    }
  };

  const replaceOld = async () => {
    if (!older) return;
    try {
      for (const o of older.old) await api.deleteDocument(o.id);
      setNotice(`Now using “${older.added.title}” in place of the older copy.`);
      setOlder(null);
      docs.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const list = docs.data;
  const chapterDoc = list?.find((d) => d.id === chaptersOf);
  return (
    <div className="page wide library">
      <header className="screen-head">
        <span className="tile"><Icon name="library" /></span>
        <div><h1>Library</h1><p className="muted">PDF, text or Markdown, up to 5 GB. Files stay on this computer.</p></div>
        <label className={importing ? "button disabled" : "button primary"}>
          <Icon name="file" /> Open a book
          <input ref={fileRef} type="file" accept=".pdf,.txt,.md" className="sr-only" data-testid="import-file" disabled={importing} onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
      </header>
      {importing ? <Spinner label="Reading and indexing the book. You can keep using the app." /> : null}
      {notice ? <p role="status" className="notice good">{notice}</p> : null}
      {older ? (
        <div className="notice" role="alert" data-testid="older-version">
          <p>{older.old.length === 1 ? `“${older.old[0].title}” looks like` : "Some of your books look like"} another version of this book. With both, answers may mix editions.</p>
          <div className="row"><button type="button" onClick={() => void replaceOld()}>Replace the old one</button><button type="button" className="text" onClick={() => setOlder(null)}>Keep both</button></div>
        </div>
      ) : null}
      <ErrorBox error={err} />
      <ErrorBox error={docs.error} retry={docs.reload} />
      {!list && !docs.error ? <Skeleton lines={5} /> : null}
      {list?.length === 0 && !importing ? (
        <section className="panel empty-state" aria-label="Start your library">
          <span className="tile"><Icon name="library" /></span>
          <h2>No books yet</h2>
          <p className="muted">Open one and the tutor can answer from its pages and show you where.</p>
          <ul>
            <li><strong>Read</strong> <span className="muted">page by page, with search across every book</span></li>
            <li><strong>Teach me</strong> <span className="muted">explains one page at a time and takes questions</span></li>
            <li><strong>Chapters</strong> <span className="muted">shows which chapters you know and which need work</span></li>
            <li><strong>Quiz me</strong> <span className="muted">writes practice questions that quote the page</span></li>
          </ul>
          <button type="button" onClick={() => fileRef.current?.click()}>Choose a file</button>
        </section>
      ) : null}
      {list?.length ? (
        <>
          <dl className="facts">
            <div><dt>{list.length === 1 ? "book" : "books"}</dt><dd>{list.length.toLocaleString()}</dd></div>
            <div><dt>pages in all</dt><dd>{list.reduce((n, d) => n + d.pages, 0).toLocaleString()}</dd></div>
            <div><dt>size of your files</dt><dd>{fmtBytes(list.reduce((n, d) => n + d.bytes, 0))}</dd></div>
          </dl>
          <section className="panel" aria-label="Search">
          <form onSubmit={(e) => { e.preventDefault(); void search(q.trim()); }} className="row search">
            <label htmlFor="doc-search" className="sr-only">Search your books</label>
            <input id="doc-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search inside your books" />
            <button type="submit" disabled={!q.trim()}>Search</button>
          </form>
          {searching ? <Spinner label="Searching" /> : null}
          {results && results.length === 0 ? <p className="muted">No page contains these words. Try the book's own term, or fewer words.</p> : null}
          {results?.length ? <SourceList items={results} onOpen={(c) => setReading({ id: c.document_id, page: c.page, highlight: c.snippet })} /> : null}
          </section>
          <section className="panel" aria-label="Documents">
            <h2>Your books</h2>
            <ul className="lines long">
              {list.map((d) => (
                <li key={d.id} data-testid={`doc-${d.id}`} className="book">
                  <span className="tile file-kind" aria-hidden="true">{kind(d.filename) || <Icon name="file" />}</span>
                  <div className="book-text">
                    <strong>{d.title}</strong>
                    <p className="muted">{count(d.pages, "page")} · {count(d.chunks, "searchable passage")} · {fmtBytes(d.bytes)} · added {day(d.created_at)}</p>
                    {d.warning ? <p className="notice"><Icon name="warn" /> {d.warning}</p> : null}
                  </div>
                  <div className="row">
                    <button type="button" onClick={() => setReading({ id: d.id, page: 1 })} disabled={d.chunks === 0}>Read</button>
                    <button type="button" data-testid={`teach-${d.id}`} onClick={() => { setTeachOnly(undefined); setTeachDoc(d); }} disabled={d.chunks === 0 || (teachDoc?.id === d.id && !teachOnly)}>Teach me</button>
                    <button type="button" data-testid={`chapters-${d.id}`} onClick={() => setChaptersOf(d.id)} disabled={d.chunks === 0 || chaptersOf === d.id}>Chapters</button>
                    <button type="button" onClick={() => quizMe(d)} disabled={quizBusy != null || d.chunks === 0}>{quizBusy === d.id ? "Writing questions" : "Quiz me"}</button>
                    <button type="button" className="text" onClick={() => del(d)} aria-label={`Remove ${d.title}`}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
      {chapterDoc ? (
        <Reveal on={chapterDoc.id}><ChaptersView key={chapterDoc.id} doc={chapterDoc} onClose={() => setChaptersOf(null)} onStart={() => { setReading(null); setTeachDoc(null); setQuiz(null); setResults(null); }} onRead={(page, highlight) => setReading({ id: chapterDoc.id, page, highlight })}
          onTeach={(pages) => { setTeachOnly(pages); setTeachDoc(chapterDoc); }} /></Reveal>
      ) : null}
      {reading ? <Reveal on={`${reading.id}:${reading.page}`}><PageReader documentId={reading.id} page={reading.page} highlight={reading.highlight} onClose={() => setReading(null)} /></Reveal> : null}
      {teachDoc ? (
        <Reveal on={`${teachDoc.id}:${teachOnly ?? ""}`}><TeachView
          key={`${teachDoc.id}:${teachOnly ?? ""}`}
          only={teachOnly}
          doc={teachDoc}
          settings={settings.data}
          sessionId={teachSessions[teachDoc.id] ?? null}
          onSession={(sid) => setTeachSessions((m) => ({ ...m, [teachDoc.id]: sid }))}
          onClose={() => setTeachDoc(null)}
        /></Reveal>
      ) : null}
      {quiz ? (
        <Reveal on={quiz.qs[0]?.exercise_id ?? quiz.doc.id}><section aria-label="Quiz">
          <h2>Quiz: {quiz.doc.title}</h2>
          {quiz.qs.length === 0 ? <p className="muted">No questions could be written from this book. Try again, or pick a page in Teach me.</p> : null}
          {quiz.qs.map((qq, i) => <QuizCard key={qq.exercise_id} q={qq} index={i} />)}
        </section></Reveal>
      ) : null}
    </div>
  );
}
