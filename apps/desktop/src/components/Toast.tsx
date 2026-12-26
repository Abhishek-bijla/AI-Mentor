import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

export type ToastKind = "default" | "celebrate" | "warning" | "error";
interface Action { label: string; run: () => void }
interface ToastItem { id: number; text: string; kind: ToastKind; action?: Action }
type PushToast = (text: string, kind?: ToastKind, action?: Action) => void;
const ToastCtx = createContext<PushToast>(() => {});
const MS: Record<ToastKind, number> = { default: 5000, celebrate: 7000, warning: 9000, error: 12000 };

function Item({ t, close }: { t: ToastItem; close: () => void }) {
  const [held, setHeld] = useState(false); // stays while the pointer or the keyboard is on it
  const done = useRef(close);
  done.current = close;
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => done.current(), t.action ? Math.max(8000, MS[t.kind]) : MS[t.kind]);
    return () => window.clearTimeout(timer);
  }, [held, t]);
  return (
    <div className={`toast toast-${t.kind}`} data-testid={t.kind === "celebrate" ? "levelup-toast" : "toast"} role={t.kind === "error" ? "alert" : undefined}
      onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      {t.kind === "warning" || t.kind === "error" ? <Icon name="warn" /> : null}
      <span>{t.text}</span>
      {t.action ? <button type="button" onClick={() => { t.action!.run(); close(); }}>{t.action.label}</button> : null}
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={close}><Icon name="close" /></button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const push = useCallback<PushToast>((text, kind = "default", action) => {
    const id = next.current++;
    setItems((xs) => [...xs.slice(-3), { id, text, kind, action }]);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <Item key={t.id} t={t} close={() => setItems((xs) => xs.filter((x) => x.id !== t.id))} />)}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}
