/** Lesson state lives on the server. Actions run one at a time, in order, so the picture and the text can never disagree. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { LessonAction, LessonView } from "../api/contract";
import { api, errorText } from "../api/client";

export function useLesson(id: string) {
  const [view, setView] = useState<LessonView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef<{ action: LessonAction; done: (v: LessonView | null) => void }[]>([]);
  const running = useRef(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const v = await api.openLesson(id);
      if (alive.current) { setView(v); setFailed(null); }
    } catch (e) {
      if (alive.current) setFailed(errorText(e));
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    setView(null);
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const act = useCallback((action: LessonAction): Promise<LessonView | null> => new Promise((done) => {
    const last = waiting.current[waiting.current.length - 1];
    if (last && last.action.type === action.type && (action.type === "inputs" || action.type === "step")) {
      last.done(null); // dragging a slider: only the newest position matters
      waiting.current.pop();
    }
    waiting.current.push({ action, done });
    if (running.current) return;
    running.current = true;
    void (async () => {
      setBusy(true);
      for (let next = waiting.current.shift(); next; next = waiting.current.shift()) {
        try {
          const v = await api.lessonAction(id, next.action);
          if (alive.current) { setView(v); setError(null); }
          next.done(v);
        } catch (e) {
          if (alive.current) setError(errorText(e).replace(/ \[.*\]$/, ""));
          next.done(null);
        }
      }
      running.current = false;
      if (alive.current) setBusy(false);
    })();
  }), [id]);

  return { view, error, failed, busy, act, reload: load };
}
