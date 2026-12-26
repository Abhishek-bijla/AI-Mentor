import { useEffect, useState } from "react";
import { chime, clock, leftMs, settle, useFocus } from "../lib/focus";
import { useToast } from "./Toast";
import { Icon } from "./Icon";

/** Ends the session when its time is up. Always on the page, also when the menu is hidden. */
export function FocusEnds() {
  const running = useFocus().endsAt !== null;
  const toast = useToast();
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      const ended = settle();
      if (ended) { chime(); toast(ended === "focus" ? "Focus session finished. Take a five minute break." : "Break over. Ready for the next session?", "celebrate"); }
    }, 500);
    return () => window.clearInterval(t);
  }, [running, toast]);
  return null;
}

/** The running timer in the menu. */
export function FocusChip({ onOpen, hidden = false }: { onOpen: () => void; hidden?: boolean }) {
  const s = useFocus();
  const running = s.endsAt !== null;
  const [, tick] = useState(0);
  useEffect(() => { if (!running) return; const t = window.setInterval(() => tick((n) => n + 1), 500); return () => window.clearInterval(t); }, [running]);
  if (!running || hidden) return null;
  return <button type="button" className="focus-chip" onClick={onOpen} data-testid="focus-chip" title="Open the focus timer"><Icon name="timer" /> <span className="tab-nums">{clock(leftMs(s))}</span> <span className="nav-label">{s.kind === "focus" ? "focus" : "break"}</span></button>;
}
