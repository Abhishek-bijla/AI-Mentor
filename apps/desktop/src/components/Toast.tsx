import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

export type ToastKind = "default" | "celebrate";
interface ToastItem { id: number; text: string; kind: ToastKind }
type PushToast = (text: string, kind?: ToastKind) => void;
const ToastCtx = createContext<PushToast>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const push = useCallback<PushToast>((text, kind = "default") => {
    const id = next.current++;
    setItems((xs) => [...xs, { id, text, kind }]);
    window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "celebrate" ? 7000 : 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={t.kind === "celebrate" ? "toast toast-celebrate" : "toast"} data-testid={t.kind === "celebrate" ? "levelup-toast" : undefined}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}
