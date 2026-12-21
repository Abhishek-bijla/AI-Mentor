import { useEffect, useRef, useState } from "react";
import type { ChatMessage, Citation, Settings, TutorRole } from "../api/contract";
import { api, errorText, streamChat, type ChatStatusState, type DoneEvent } from "../api/client";
import { useAsync } from "../lib/useAsync";
import { Markdown } from "../lib/markdown";
import { ErrorBox, Spinner } from "../components/Common";
import { lastSentence, useCompanion } from "../components/Companion";
import { fmtDate, fmtMs } from "../lib/format";
import { speak, stop as stopVoice } from "../lib/voice";
import { MicButton } from "../components/MicButton";
import { TutorAvatar, readTutorArtStyle } from "../components/TutorAvatar";
import { useTutorCall } from "../lib/useTutorCall";
import { formatTimings } from "../lib/speechChunks";

const CALL_PHASE_LABEL = {
  connecting: "Connecting microphone…", listening: "Listening…", transcribing: "Transcribing…",
  thinking: "Thinking…", speaking: "Speaking…",
};

export const ROLES: TutorRole[] = ["friend", "teacher", "analyst", "examiner", "planner", "memory", "coach"];
export const ROLE_LABELS: Record<TutorRole, string> = {
  friend: "Friend (calm)",
  teacher: "teacher",
  analyst: "analyst",
  examiner: "examiner",
  planner: "planner",
  memory: "memory",
  coach: "coach",
};
export const DEFAULT_ROLE: TutorRole = "friend";
const STATUS_TEXT: Record<ChatStatusState, string> = {
  queued: "Queued",
  loading_model: "Loading model (first request can be slow)…",
  thinking: "Thinking…",
  generating: "Generating…",
};

interface UiMessage {
  key: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  tutorRole?: TutorRole;
  streaming?: boolean;
  stats?: DoneEvent;
  error?: string;
}

function fromServer(m: ChatMessage): UiMessage {
  return { key: "m" + m.id, role: m.role, content: m.content, citations: m.citations ?? [], tutorRole: m.tutor_role };
}

export function Citations({ items }: { items: Citation[] }) {
  if (!items.length) return null;
  return (
    <div className="citations" aria-label="Citations">
      {items.map((c) => (
        <details key={c.chunk_id} className="citation">
          <summary>[{c.title} p.{c.page}]</summary>
          <blockquote>{c.snippet}</blockquote>
          <span className="muted">score {c.score.toFixed(2)}</span>
        </details>
      ))}
    </div>
  );
}

/** Read-aloud button using the shared voice module (Piper or on-device browser voices only). */
export function ReadAloud({ text, settings }: { text: string; settings: Partial<Settings> | null | undefined }) {
  const [note, setNote] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const run = async () => {
    setNote(null);
    setSpeaking(true);
    try {
      const r = await speak(text, settings);
      if (r.detail) setNote(r.detail);
    } catch (e) {
      setNote(errorText(e));
    } finally {
      setSpeaking(false);
    }
  };
  return (
    <span className="read-aloud">
      {speaking ? (
        <button type="button" onClick={() => { stopVoice(); setSpeaking(false); }}>Stop reading</button>
      ) : (
        <button type="button" onClick={() => void run()}>Read aloud</button>
      )}
      {note ? <small className="muted" role="status"> {note}</small> : null}
    </span>
  );
}

export function Chat() {
  const companion = useCompanion();
  const { setActivity, say, noteUserMessage } = companion;
  const sessions = useAsync(() => api.sessions(), []);
  const skills = useAsync(() => api.skills(), []);
  const docs = useAsync(() => api.documents(), []);
  const settings = useAsync<Settings>(() => api.settings(), []);

  const [active, setActive] = useState<number | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [msgErr, setMsgErr] = useState<string | null>(null);
  const [loadedSession, setLoadedSession] = useState<number | null>(null);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [input, setInput] = useState("");
  const [role, setRole] = useState<TutorRole>(DEFAULT_ROLE);
  const [skillId, setSkillId] = useState("");
  const [useDocs, setUseDocs] = useState(false);
  const [docIds, setDocIds] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [manualMicBusy, setManualMicBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const skipLoadRef = useRef<number | null>(null);

  const nextTurn = useRef(0);
  const historyReady = active == null || active === loadedSession;

  useEffect(() => {
    if (active == null) return;
    if (skipLoadRef.current === active) {
      skipLoadRef.current = null; // session just created by our own stream; keep local messages
      return;
    }
    let alive = true;
    setMsgErr(null);
    api
      .messages(active)
      .then((ms) => {
        if (!alive) return;
        setMessages(ms.map(fromServer));
        setLoadedSession(active);
      })
      .catch((e) => alive && setMsgErr(errorText(e)));
    return () => {
      alive = false;
    };
  }, [active, historyRetry]);

  useEffect(() => () => { abortRef.current?.abort(); stopVoice(); setActivity("idle"); }, [setActivity]);

  const selectSession = (id: number | null) => {
    if (id === active) return;
    setMessages([]);
    setMsgErr(null);
    setLoadedSession(null);
    setActive(id);
  };

  const sendTurn = async (message: string, callSignal?: AbortSignal, onDelta?: (fullText: string) => void) => {
    const text = message.trim();
    if (!text || !historyReady || abortRef.current || callSignal?.aborted) return;
    setErr(null);
    if (!callSignal) setInput("");
    noteUserMessage(text);
    const turn = nextTurn.current++;
    const assistantKey = "a" + turn;
    const patchAssistant = (update: (m: UiMessage) => UiMessage) => {
      setMessages((ms) => ms.map((m) => m.key === assistantKey ? update(m) : m));
    };
    setMessages((ms) => [
      ...ms,
      { key: "u" + turn, role: "user", content: text, citations: [] },
      { key: assistantKey, role: "assistant", content: "", citations: [], tutorRole: role, streaming: true },
    ]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    requestIdRef.current = null;
    const cancelCallTurn = () => cancel();
    callSignal?.addEventListener("abort", cancelCallTurn, { once: true });
    let acc = "";
    let completed = false;
    setActivity("thinking");
    setStreaming(true);
    setStatus("Connecting…");
    try {
      await streamChat(
        {
          session_id: active ?? undefined,
          message: text,
          role,
          skill_id: skillId || undefined,
          use_documents: useDocs,
          document_ids: useDocs && docIds.length ? docIds : undefined,
        },
        {
          onMeta: (m) => {
            requestIdRef.current = m.request_id;
            patchAssistant((x) => ({ ...x, citations: m.citations ?? [] }));
            if (m.queue_position > 0) setStatus(`Queued (position ${m.queue_position})`);
            if (active == null) {
              skipLoadRef.current = m.session_id;
              setLoadedSession(m.session_id);
              setActive(m.session_id);
            }
          },
          onStatus: (s) => {
              setStatus(STATUS_TEXT[s.state] ?? s.state);
              if (s.state !== "generating") setActivity("thinking");
            },
          onToken: (t) => {
            acc += t.text;
            onDelta?.(acc);
            setActivity("talking");
            say(lastSentence(acc));
            patchAssistant((x) => ({ ...x, content: x.content + t.text }));
          },
          onDone: (d) => {
            completed = true;
            patchAssistant((x) => ({ ...x, streaming: false, stats: d }));
            setStatus(null);
          },
          onError: (e) => {
            patchAssistant((x) => ({ ...x, streaming: false, error: `${e.message} [${e.code}]` }));
            setStatus(null);
          },
        },
        ctrl.signal,
      );
      if (completed && !ctrl.signal.aborted) return acc;
    } catch (e) {
      if (ctrl.signal.aborted) patchAssistant((x) => ({ ...x, streaming: false, error: "Cancelled." }));
      else {
        patchAssistant((x) => ({ ...x, streaming: false, error: errorText(e) }));
        setErr(errorText(e));
      }
    } finally {
      callSignal?.removeEventListener("abort", cancelCallTurn);
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        requestIdRef.current = null;
        setActivity("idle");
        patchAssistant((x) => (x.streaming ? { ...x, streaming: false } : x));
        setStreaming(false);
        setStatus(null);
        sessions.reload();
      }
    }
  };

  const cancel = () => {
    const ctrl = abortRef.current;
    const rid = requestIdRef.current;
    if (!ctrl || ctrl.signal.aborted) return;
    ctrl.abort();
    if (rid) void api.chatCancel(rid).catch(() => {
      // The stream disconnect also cancels server-side generation.
    });
  };

  const deleteSession = async (id: number) => {
    if (!window.confirm("Delete this chat session and all its messages?")) return;
    try {
      await api.deleteSession(id);
      if (active === id) selectSession(null);
      sessions.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const call = useTutorCall(sendTurn, settings.data);
  const inCall = call.phase !== "idle";
  const [artStyle] = useState(readTutorArtStyle);
  const send = () => { if (!inCall) void sendTurn(input); };
  const tts = settings.data?.tts_enabled === true;

  return (
    <div className="screen chat-screen">
      <h2>Tutor chat</h2>
      <div className="chat-layout">
        <aside className="sessions card" aria-label="Chat sessions">
          <button type="button" onClick={() => { selectSession(null); setRole(DEFAULT_ROLE); }} disabled={streaming || inCall}>+ New session</button>
          <ErrorBox error={sessions.error} />
          <ul>
            {(sessions.data ?? []).map((s) => (
              <li key={s.id} className={active === s.id ? "active" : ""}>
                <button type="button" className="link-btn" aria-current={active === s.id ? "true" : undefined} onClick={() => selectSession(s.id)} disabled={streaming || inCall}>
                  {s.title || `Session ${s.id}`}
                  <small className="muted"> {fmtDate(s.updated_at)}</small>
                </button>
                <button type="button" className="icon-btn" aria-label={`Delete session ${s.title || s.id}`} onClick={() => deleteSession(s.id)} disabled={streaming || inCall}>✕</button>
              </li>
            ))}
          </ul>
        </aside>
        <section className="chat-main" aria-label="Conversation">
          <section className={inCall ? "card tutor-call tutor-call-active" : "card tutor-call"} aria-label="Tutor voice call">
            {inCall ? (
              <div className="tutor-call-avatar">
                <TutorAvatar character={companion.character} style={artStyle} speaking={call.phase === "speaking"} speechLevel={call.speechLevel} visemes={call.visemes}
                  phase={call.phase === "speaking" ? "speaking" : call.phase === "listening" ? "listening"
                    : call.phase === "idle" ? "idle" : "thinking"} />
              </div>
            ) : null}
            <div className="tutor-call-details">
              <strong>{inCall ? companion.character.name : "Tutor voice call"}</strong>
              {call.phase !== "idle" ? (
                <>
                  <p className="tutor-call-status" role="status">{CALL_PHASE_LABEL[call.phase]}</p>
                  <p className="muted">Say “end the call” when listening, or press End call anytime.</p>
                  <button type="button" className="end-call" onClick={call.end}>End call</button>
                </>
              ) : (
                <>
                <p className="muted tutor-call-intro">
                  Talk out loud in English, Hindi or Hinglish. {companion.character.name} listens, thinks and answers by
                  voice, all on this laptop.
                </p>
                <button type="button" onClick={() => void call.start()}
                  disabled={streaming || manualMicBusy || !historyReady || !settings.data}>Start call</button>
                </>
              )}
              {call.notice ? <p className="muted" role="status">{call.notice}</p> : null}
              {call.timings ? (
                <p className="muted tutor-call-timings" data-testid="call-timings"
                  title="Where the wait went on the last turn: turning your speech into text, the model's first word, and making the voice.">
                  {formatTimings(call.timings)}
                </p>
              ) : null}
            </div>
          </section>
          <ErrorBox error={msgErr} />
          {msgErr ? <button type="button" onClick={() => setHistoryRetry((n) => n + 1)}>Retry loading messages</button> : null}
          {!historyReady && !msgErr ? <Spinner label="Loading messages…" /> : null}
          <div className="messages" aria-live="polite">
            {historyReady && messages.length === 0 ? <p className="muted">{active == null ? "New session — ask anything about your skills or documents." : "No messages yet."}</p> : null}
            {messages.map((m) => (
              <div key={m.key} className={`msg msg-${m.role}`} data-testid={m.role === "assistant" ? "assistant-message" : undefined}>
                <div className="msg-head">
                  {m.role === "user" ? "You" : `${companion.character.name}${m.tutorRole ? ` (${ROLE_LABELS[m.tutorRole] ?? m.tutorRole})` : ""}`}
                  {m.streaming ? <span className="muted"> · streaming…</span> : null}
                </div>
                {m.role === "assistant" ? <Markdown text={m.content} /> : <p className="pre-wrap">{m.content}</p>}
                {m.error ? <p className="error-text">{m.error}</p> : null}
                <Citations items={m.citations} />
                {m.stats ? (
                  <p className="muted stats">
                    first token {fmtMs(m.stats.first_token_ms)} · {m.stats.tokens} tokens · {m.stats.tokens_per_sec.toFixed(1)} tokens/sec · total {fmtMs(m.stats.total_ms)}
                  </p>
                ) : null}
                {m.role === "assistant" && !inCall && tts && !m.streaming && m.content ? <ReadAloud text={m.content} settings={settings.data} /> : null}
              </div>
            ))}
          </div>
          {status ? <p className="status-line" role="status"><Spinner label={status} /></p> : null}
          <ErrorBox error={err} />
          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <div className="chat-options">
              <label>
                Role{" "}
                <select value={role} data-testid="chat-role" onChange={(e) => setRole(e.target.value as TutorRole)}>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
              </label>
              <label>
                Skill context{" "}
                <select value={skillId} onChange={(e) => setSkillId(e.target.value)}>
                  <option value="">(none)</option>
                  {(skills.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <label>
                <input type="checkbox" checked={useDocs} onChange={(e) => setUseDocs(e.target.checked)} /> Use my documents
              </label>
              {useDocs ? (
                <label>
                  Documents (none selected = all){" "}
                  <select
                    multiple
                    size={Math.min(4, Math.max(2, docs.data?.length ?? 2))}
                    value={docIds}
                    onChange={(e) => setDocIds(Array.from(e.target.selectedOptions).map((o) => o.value))}
                  >
                    {(docs.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                  </select>
                </label>
              ) : null}
            </div>
            <label htmlFor="chat-input" className="sr-only">Message</label>
            <textarea
              id="chat-input"
              data-testid="chat-input"
              rows={3}
              disabled={inCall}
              value={input}
              placeholder="Ask anything… (English, Hindi ya Hinglish, jaise aap chahein)"
              onChange={(e) => setInput(e.target.value)}
              onFocus={() => { if (!streaming) setActivity("listening"); }}
              onBlur={() => { if (!streaming) setActivity("idle"); }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="actions">
              <button type="submit" data-testid="chat-send" disabled={inCall || streaming || !historyReady || !input.trim()}>Send</button>
              <MicButton language={settings.data?.language} disabled={streaming || inCall} onBusyChange={setManualMicBusy}
                onText={(t) => setInput((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t))} />
              {streaming && !inCall ? <button type="button" onClick={cancel}>Cancel</button> : null}
              {settings.data && !tts && !inCall ? <small className="muted">Read-aloud is off (enable in Settings).</small> : null}
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
