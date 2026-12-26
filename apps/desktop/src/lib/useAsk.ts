/** One question at a time. Every event carries the ticket it was asked with, so a cancelled answer can never write into a newer one. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatRequest, Citation } from "../api/contract";
import { api, errorText, streamChat, type ChatStatusState, type DoneEvent, type MetaEvent } from "../api/client";

export interface Turn {
  key: string; question: string; answer: string; citations: Citation[]; meta?: MetaEvent; done?: DoneEvent;
  state: "waiting" | "writing" | "done" | "stopped" | "failed"; status?: string; error?: string;
}
const STATUS: Record<ChatStatusState, string> = {
  queued: "Waiting for the model", loading_model: "Loading the model. The first answer after a break takes longest.",
  thinking: "Working it out", generating: "Writing", retrying: "Trying again with more room",
};
const MARKS = /\n\n\*\((stopped|cut off at the length limit)\)\*$/;

export function useAsk(sessionId: number | null) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const live = useRef<{ ticket: number; ctrl: AbortController; requestId?: string } | null>(null);
  const ticket = useRef(0);
  const session = useRef<number | null>(null);

  useEffect(() => {
    if (sessionId == null || session.current === sessionId) return;
    session.current = sessionId;
    let alive = true;
    let loaded = false;
    api.messagePage(sessionId, 200).then((ms) => {
      if (!alive) return;
      loaded = true;
      const old: Turn[] = [];
      for (const m of ms) {
        if (m.role === "user") old.push({ key: `m${m.id}`, question: m.content, answer: "", citations: [], state: "stopped" });
        else if (old.length) {
          const t = old[old.length - 1];
          const mark = MARKS.exec(m.content)?.[1];
          t.answer = m.content.replace(MARKS, "");
          t.citations = m.citations;
          t.state = mark === "stopped" ? "stopped" : "done";
          if (mark && mark !== "stopped") t.done = { message_id: m.id, tokens: 0, first_token_ms: 0, total_ms: 0, tokens_per_sec: 0, finish_reason: "length" };
        }
      }
      setTurns((now) => [...old, ...now]);
    }).catch((e) => alive && setHistoryError(errorText(e)));
    return () => {
      alive = false;
      if (!loaded && session.current === sessionId) session.current = null;
    };
  }, [sessionId]);

  const stop = useCallback(() => {
    const cur = live.current;
    if (!cur) return;
    live.current = null;
    cur.ctrl.abort();
    if (cur.requestId) void api.chatCancel(cur.requestId).catch(() => {});
    setTurns((ts) => ts.map((t) => (t.key === `t${cur.ticket}` ? { ...t, state: "stopped", status: undefined } : t)));
  }, []);
  useEffect(() => stop, [stop]);
  /** Forget what is shown and start a new conversation with the next question. The old one stays in Tutor chat. */
  const reset = useCallback(() => { stop(); session.current = null; setTurns([]); }, [stop]);

  const ask = useCallback(async (req: Omit<ChatRequest, "session_id">): Promise<DoneEvent | null> => {
    stop();
    const mine = ++ticket.current;
    const key = `t${mine}`;
    const ctrl = new AbortController();
    live.current = { ticket: mine, ctrl };
    const current = () => live.current?.ticket === mine;
    const patch = (f: (t: Turn) => Partial<Turn>) => { if (current()) setTurns((ts) => ts.map((t) => (t.key === key ? { ...t, ...f(t) } : t))); };
    let result: DoneEvent | null = null;
    setTurns((ts) => [...ts, { key, question: req.message, answer: "", citations: [], state: "waiting", status: "Sending" }]);
    try {
      await streamChat({ ...req, session_id: session.current ?? undefined }, {
        onMeta: (m) => {
          if (!current()) return;
          live.current!.requestId = m.request_id;
          session.current = m.session_id;
          patch(() => ({ meta: m, citations: m.citations }));
        },
        onStatus: (s) => patch(() => ({ status: STATUS[s.state] })),
        onToken: (t) => patch((x) => ({ answer: x.answer + t.text, state: "writing" })),
        onDone: (d) => { result = d; patch((x) => ({ done: d, answer: d.final_text ?? x.answer, state: "done", status: undefined })); },
        onError: (e) => patch(() => ({ state: "failed", error: e.message, status: undefined })),
      }, ctrl.signal);
      patch((t) => (t.state === "done" || t.state === "failed" ? {} : { state: "failed", error: "The answer ended early. Ask again.", status: undefined }));
    } catch (e) {
      patch(() => ({ state: "failed", error: errorText(e).replace(/ \[.*\]$/, ""), status: undefined }));
    } finally {
      if (current()) live.current = null;
    }
    return result;
  }, [stop]);

  const active = turns.some((t) => t.state === "waiting" || t.state === "writing");
  return { turns, ask, stop, reset, active, historyError };
}
