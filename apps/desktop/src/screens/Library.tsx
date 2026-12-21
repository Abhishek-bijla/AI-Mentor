import { useRef, useState } from "react";
import type { Citation, DocumentInfo, QuizQuestion } from "../api/contract";
import { api, errorText } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { ErrorBox, Spinner } from "../components/Common";
import { Citations } from "./Chat";
import { QuizCard } from "../components/QuizCard";
import { TeachView } from "./Teach";
import { fmtBytes, fmtDate } from "../lib/format";

export const MAX_IMPORT_BYTES = 5_000_000_000;

export function Library() {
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
      setNotice(`Imported “${d.title}”: ${d.pages} pages, ${d.chunks} chunks.${d.warning ? " Warning: " + d.warning : ""}`);
      docs.reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const del = async (d: DocumentInfo) => {
    if (!window.confirm(`Delete “${d.title}” from your library? Its search index is removed too.`)) return;
    try {
      await api.deleteDocument(d.id);
      if (quiz?.doc.id === d.id) setQuiz(null);
      if (teachDoc?.id === d.id) setTeachDoc(null);
      docs.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const search = async () => {
    if (!q.trim()) return;
    setSearching(true);
    setErr(null);
    try {
      setResults(await api.searchDocuments(q.trim(), 5));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setSearching(false);
    }
  };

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

  return (
    <div className="screen">
      <h2>Library</h2>
      <section className="card" aria-label="Import document">
        <label htmlFor="import-file">Import a document (.pdf, .txt, .md — max 5 GB). Files stay on this computer.</label>
        <input id="import-file" ref={fileRef} type="file" accept=".pdf,.txt,.md" data-testid="import-file" disabled={importing} onChange={(e) => void onFile(e.target.files?.[0])} />
        {importing ? <Spinner label="Importing and indexing…" /> : null}
        {notice ? <p role="status">{notice}</p> : null}
      </section>
      <ErrorBox error={err} />
      <ErrorBox error={docs.error} />
      <section aria-label="Documents">
        <h3>Documents</h3>
        {docs.data && docs.data.length === 0 ? <p className="muted">No documents yet.</p> : null}
        {docs.data && docs.data.length ? (
          <table className="data-table">
            <thead><tr><th scope="col">Title</th><th scope="col">Pages</th><th scope="col">Chunks</th><th scope="col">Size</th><th scope="col">Added</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {docs.data.map((d) => (
                <tr key={d.id} data-testid={`doc-${d.id}`}>
                  <td>{d.title}<div className="muted">{d.filename}</div>{d.warning ? <div className="warning">⚠ {d.warning}</div> : null}</td>
                  <td>{d.pages}</td>
                  <td>{d.chunks}</td>
                  <td>{fmtBytes(d.bytes)}</td>
                  <td>{fmtDate(d.created_at)}</td>
                  <td className="row-actions">
                    <button type="button" data-testid={`teach-${d.id}`} onClick={() => setTeachDoc(d)} disabled={d.chunks === 0 || teachDoc?.id === d.id}>Teach me</button>
                    <button type="button" onClick={() => quizMe(d)} disabled={quizBusy != null || d.chunks === 0}>{quizBusy === d.id ? "Generating…" : "Quiz me"}</button>
                    <button type="button" className="danger" onClick={() => del(d)} aria-label={`Delete ${d.title}`}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
      {teachDoc ? (
        <TeachView
          key={teachDoc.id}
          doc={teachDoc}
          settings={settings.data}
          sessionId={teachSessions[teachDoc.id] ?? null}
          onSession={(sid) => setTeachSessions((m) => ({ ...m, [teachDoc.id]: sid }))}
          onClose={() => setTeachDoc(null)}
        />
      ) : null}
      <section className="card" aria-label="Search documents">
        <h3>Search</h3>
        <form onSubmit={(e) => { e.preventDefault(); void search(); }} className="inline-form">
          <label htmlFor="doc-search" className="sr-only">Search query</label>
          <input id="doc-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your documents" />
          <button type="submit" disabled={searching || !q.trim()}>Search</button>
        </form>
        {searching ? <Spinner label="Searching…" /> : null}
        {results && results.length === 0 ? <p className="muted">No matches.</p> : null}
        {results ? <Citations items={results} /> : null}
      </section>
      {quiz ? (
        <section aria-label="Quiz">
          <h3>Quiz: {quiz.doc.title}</h3>
          {quiz.qs.length === 0 ? <p className="muted">No questions could be generated.</p> : null}
          {quiz.qs.map((qq, i) => <QuizCard key={qq.exercise_id} q={qq} index={i} />)}
        </section>
      ) : null}
    </div>
  );
}
