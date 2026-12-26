/** Light, dark, or whatever Windows uses. The colours themselves are light-dark() pairs in styles.css. */
import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
const KEY = "mentoros.theme";
const listeners = new Set<() => void>();
const system = () => typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;

export function readTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch { return "system"; }
}

export function isDark(): boolean {
  const t = readTheme();
  return t === "system" ? !!system()?.matches : t === "dark";
}

export function applyTheme(): void {
  const t = readTheme();
  if (t === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  listeners.forEach((f) => f());
}

export function setTheme(t: Theme): void {
  try { if (t === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); } catch { /* lasts until the page closes */ }
  applyTheme();
}

function subscribe(f: () => void) {
  listeners.add(f);
  system()?.addEventListener?.("change", f);
  return () => { listeners.delete(f); system()?.removeEventListener?.("change", f); };
}
export const useTheme = () => useSyncExternalStore(subscribe, readTheme);
/** Changes when the shown colours change, for drawings that pick their own colours. */
export const useDark = () => useSyncExternalStore(subscribe, isDark);
