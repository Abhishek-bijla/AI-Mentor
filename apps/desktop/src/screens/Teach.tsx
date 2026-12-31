import { useCallback, useEffect, useRef, useState } from "react";
import type { Citation, DocumentInfo, DocumentPage, QuizQuestion, Settings } from "../api/contract";
import { api, errorText, streamChat, type ChatStatusState } from "../api/client";
import { Markdown } from "../lib/markdown";
import { liveSpeech, stop as stopVoice, useSpeaking } from "../lib/voice";
import { ErrorBox, Spinner } from "../components/Common";
import { lastSentence, useCompanion } from "../components/Companion";
import { QuizCard } from "../components/QuizCard";
import { MicButton } from "../components/MicButton";
import { Citations } from "./Chat";
import { ReadAloud } from "../components/ReadAloud";

const STATUS_TEXT: Record<ChatStatusState, string> = {
  queued: "Waiting for the tutor…",
  loading_model: "Waking up the model (the first answer can take a while)…",
  retrying: "Trying again with more room…",
  thinking: "Thinking about this page…",
  generating: "Explaining…",
};

interface TeachMsg {
  key: string;
  role: "user" | "assistant";
  page: number;
  content: string;
  citations: Citation[];
  streaming?: boolean;
  error?: string;
}

export function teachMessage(page: number): string {
  return `Teach me page ${page}`;
}

export interface TeachViewProps {
  doc: DocumentInfo;
  settings: Settings | undefined;
  /** Session id already used for this document (kept by the parent so it survives closing the view). */
  sessionId: number | null;
  onSession: (sessionId: number) => void;
  onClose: () => void;
  /** Teach only these pages, such as the ones missed in a chapter check. */
  only?: number[];
}

export function TeachView({ doc, settings, sessionId: initialSession, onSession, onClose, only }: TeachViewProps) {
  const companion = useCompanion();
  const { setActivity, say, setTeachActive, noteUserMessage } = companion;
  const [pages, setPages] = useState<DocumentPage[] | null>(null);
  const [pagesErr, setPagesErr] = useState<string | null>(null);
  const [idx, setIdx] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(initialSession);
  const [msgs, setMsgs] = useState<TeachMsg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [autoRead, setAutoRead] = useState(true);
  const [quiz, setQuiz] = useState<{ page: number; qs: QuizQuestion[] } | null>(null);
  const [quizBusy, setQuizBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const sessionRef = useRef<number | null>(initialSession);
  const startedRef = useRef(false);

  const tts = settings?.tts_enabled === true;
  const speaking = useSpeaking();
  const page = idx != null && pages ? pages[idx] : null;

  useEffect(() => {
    let alive = true;
    api
      .documentPages(doc.id)
      .then((ps) => alive && setPages(only ? ps.filter((p) => only.includes(p.page)) : ps))
      .catch((e) => alive && setPagesErr(errorText(e)));
    return () => {
      alive = false;
    };
    // The parent gives this view a new key when the pages change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  useEffect(() => {
    setTeachActive(true);
    return () => {
      abortRef.current?.abort();
      stopVoice();
      setActivity("idle");
      setTeachActive(false);
    };
  }, [setActivity, setTeachActive]);

  const patchLast = useCallback((fn: (m: TeachMsg) => TeachMsg) => {
    setMsgs((ms) => {
      if (!ms.length) return ms;
      const copy = ms.slice();
      copy[copy.length - 1] = fn(copy[copy.length - 1]);
      return copy;
    });
  }, []);

  const ask = useCallback(
    async (pageNo: number, text: string) => {
      if (abortRef.current) return;
      stopVoice();
      setErr(null);
      const now = Date.now();
      setMsgs((ms) => [
        ...ms,
        { key: "u" + now, role: "user", page: pageNo, content: text, citations: [] },
        { key: "a" + now, role: "assistant", page: pageNo, content: "", citations: [], streaming: true },
      ]);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      requestIdRef.current = null;
      setStreaming(true);
      setStatus("Connecting…");
      let answer = "";
      setActivity("thinking");
      let ok = false;
      const live = tts && autoRead ? liveSpeech(settings, undefined, { hold: true }) : null; // reads it all once the text is complete
      try {
        await streamChat(
          {
            session_id: sessionRef.current ?? undefined,
            message: text,
            role: "friend",
            use_documents: true,
            document_ids: [doc.id],
            teach: { document_id: doc.id, page: pageNo },
          },
          {
            onMeta: (m) => {
              requestIdRef.current = m.request_id;
              patchLast((x) => ({ ...x, citations: m.citations ?? [] }));
              if (m.queue_position > 0) setStatus(`Waiting in line (position ${m.queue_position})…`);
              if (sessionRef.current == null && typeof m.session_id === "number") {
                sessionRef.current = m.session_id;
                setSessionId(m.session_id);
                onSession(m.session_id);
              }
            },
            onStatus: (s) => {
              setStatus(STATUS_TEXT[s.state] ?? s.state);
              if (s.state !== "generating") setActivity("thinking");
            },
            onToken: (t) => {
              answer += t.text;
              live?.push(answer);
              setActivity("talking");
              say(lastSentence(answer));
              patchLast((x) => ({ ...x, content: x.content + t.text }));
            },
            onDone: () => {
              ok = true;
              patchLast((x) => ({ ...x, streaming: false }));
              setStatus(null);
            },
            onError: (e) => {
              patchLast((x) => ({ ...x, streaming: false, error: `${e.message} [${e.code}]` }));
              setStatus(null);
            },
          },
          ctrl.signal,
        );
      } catch (e) {
        stopVoice();
        if (ctrl.signal.aborted) patchLast((x) => ({ ...x, streaming: false, error: "Stopped." }));
        else {
          patchLast((x) => ({ ...x, streaming: false, error: errorText(e) }));
          setErr(errorText(e));
        }
      } finally {
        if (abortRef.current === ctrl) {
          abortRef.current = null;
          requestIdRef.current = null;
          setActivity("idle");
          patchLast((x) => (x.streaming ? { ...x, streaming: false } : x));
          setStreaming(false);
          setStatus(null);
        }
      }
      if (!ctrl.signal.aborted) live?.finish(ok ? answer : undefined).catch((e) => setErr(errorText(e)));
    },
    [doc.id, onSession, patchLast, tts, autoRead, settings, setActivity, say],
  );

  const teachPage = useCallback(
    (i: number) => {
      if (!pages || i < 0 || i >= pages.length || abortRef.current) return;
      setIdx(i);
      setQuiz(null);
      void ask(pages[i].page, teachMessage(pages[i].page));
    },
    [pages, ask],
  );

  // Start with the first page as soon as the table of contents is loaded.
  useEffect(() => {
    if (pages && pages.length && !startedRef.current) {
      startedRef.current = true;
      teachPage(0);
    }
  }, [pages, teachPage]);

  const followUp = () => {
    const text = input.trim();
    if (!text || !page || streaming) return;
    setInput("");
    noteUserMessage(text);
    void ask(page.page, text);
  };

  const cancel = () => {
    const ctrl = abortRef.current;
    const rid = requestIdRef.current;
    if (!ctrl || ctrl.signal.aborted) return;
    ctrl.abort();
    stopVoice();
    if (rid) void api.chatCancel(rid).catch(() => {
      // The stream disconnect also cancels server-side generation.
    });
  };

  const quizMe = async () => {
    if (!page) return;
    setQuizBusy(true);
    setErr(null);
    try {
      setQuiz({ page: page.page, qs: await api.quiz(doc.id, 1, page.page) });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setQuizBusy(false);
    }
  };

  const last = idx != null && pages ? idx >= pages.length - 1 : true;
  const visible = page ? msgs.filter((m) => m.page === page.page) : [];

  return (
    <section className="card teach" data-testid="teach-view" aria-label={`Teach me: ${doc.title}`}>
      <div className="teach-head">
        <h3>Learning “{doc.title}” together</h3>
        <p className="muted">Your study buddy explains one page at a time, calmly. Ask anything — there are no silly questions.</p>
        <div className="actions">
          <label>
            <input type="checkbox" checked={autoRead} onChange={(e) => { setAutoRead(e.target.checked); if (!e.target.checked) stopVoice(); }} disabled={!tts} /> Auto-read answers
          </label>
          {!tts ? <small className="muted">Turn on read-aloud in Settings to hear answers.</small> : null}
          <button type="button" onClick={() => { stopVoice(); onClose(); }}>Close</button>
        </div>
        {sessionId != null ? <small className="muted">Saved in chat session {sessionId}.</small> : null}
      </div>
      <ErrorBox error={pagesErr} />
      {!pages && !pagesErr ? <Spinner label="Loading pages…" /> : null}
      {pages && pages.length === 0 ? <p className="muted">This document has no readable pages to teach.</p> : null}
      {pages && pages.length ? (
        <div className="teach-layout">
          <nav className="teach-pages" aria-label="Pages">
            <ol>
              {pages.map((p, i) => (
                <li key={p.page} className={i === idx ? "active" : ""}>
                  <button type="button" className="link-btn" aria-current={i === idx ? "true" : undefined} onClick={() => teachPage(i)} disabled={streaming}>
                    p.{p.page} — {p.heading || "(untitled)"}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className="teach-main">
            <div className="teach-nav">
              <button type="button" data-testid="teach-prev" onClick={() => idx != null && teachPage(idx - 1)} disabled={streaming || idx == null || idx <= 0}>← Prev</button>
              <strong>{page ? `Page ${page.page}${page.heading ? ": " + page.heading : ""}` : ""}</strong>
              <button type="button" onClick={() => idx != null && teachPage(idx + 1)} disabled={streaming || last}>Next →</button>
            </div>
            <div className="messages" aria-live="polite">
              {visible.map((m) => (
                <div key={m.key} className={`msg msg-${m.role}`} data-testid={m.role === "assistant" ? "teach-answer" : undefined}>
                  <div className="msg-head">{m.role === "user" ? "You" : companion.character.name}{m.streaming ? <span className="muted"> · explaining…</span> : null}</div>
                  {m.role === "assistant" ? <Markdown text={m.content} /> : <p className="pre-wrap">{m.content}</p>}
                  {m.error ? <p className="error-text">{m.error}</p> : null}
                  <Citations items={m.citations} />
                  {m.role === "assistant" && tts && !m.streaming && m.content ? <ReadAloud text={m.content} settings={settings} /> : null}
                </div>
              ))}
            </div>
            {status ? <p className="status-line" role="status"><Spinner label={status} /></p> : null}
            <ErrorBox error={err} />
            <div className="actions">
              <button type="button" data-testid="teach-next" onClick={() => idx != null && teachPage(idx + 1)} disabled={streaming || last}>
                I understood, next page
              </button>
              <button type="button" data-testid="teach-quiz" onClick={quizMe} disabled={streaming || quizBusy || !page}>
                {quizBusy ? "Making a question…" : "Quiz me on this page"}
              </button>
              {streaming ? <button type="button" onClick={cancel}>Stop</button> : null}
              {speaking ? <button type="button" onClick={stopVoice}>Stop voice</button> : null}
              {last && page && !streaming ? <span className="muted">That was the last page — well done! 🎉</span> : null}
            </div>
            <form className="chat-form" onSubmit={(e) => { e.preventDefault(); followUp(); }}>
              <label htmlFor="teach-input">Ask a follow-up about this page</label>
              <textarea
                id="teach-input"
                data-testid="teach-input"
                rows={2}
                value={input}
                placeholder="e.g. Can you explain that with a simpler example?"
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    followUp();
                  }
                }}
              />
              <div className="actions">
                <button type="submit" data-testid="teach-send" disabled={streaming || !input.trim() || !page}>Ask</button>
                <MicButton language={settings?.language} disabled={streaming || !page}
                  onText={(t) => setInput((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t))} />
              </div>
            </form>
            {quiz ? (
              <div aria-label="Page quiz">
                <h4>Quick check (page {quiz.page})</h4>
                {quiz.qs.length === 0 ? <p className="muted">No question could be made for this page.</p> : null}
                {quiz.qs.map((q, i) => <QuizCard key={q.exercise_id} q={q} index={i} prominentLabel />)}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
