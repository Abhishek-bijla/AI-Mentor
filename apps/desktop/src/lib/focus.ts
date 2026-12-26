/** One focus timer for the whole app. It keeps an end time, so it stays right when the page is hidden or reopened. */
import { useSyncExternalStore } from "react";

export interface FocusState { kind: "focus" | "break"; minutes: number; endsAt: number | null; left: number; day: string; done: number }
const KEY = "mentoros.focus";
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const idle = (): FocusState => ({ kind: "focus", minutes: 25, endsAt: null, left: 25 * 60_000, day: today(), done: 0 });

function read(): FocusState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<FocusState> | null;
    if (s && (s.kind === "focus" || s.kind === "break") && Number.isFinite(s.minutes) && Number.isFinite(s.left) && Number.isFinite(s.done) && (s.endsAt === null || Number.isFinite(s.endsAt))) return s as FocusState;
  } catch { /* start fresh */ }
  return idle();
}
let state = typeof localStorage === "undefined" ? idle() : read();
const listeners = new Set<() => void>();
const set = (next: Partial<FocusState>) => {
  state = { ...state, ...next };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* lasts until the page closes */ }
  listeners.forEach((f) => f());
};
/** Another tab may have moved the timer on, so every change starts from what is stored. */
const sync = () => { try { if (localStorage.getItem(KEY)) state = read(); } catch { /* storage is off: this tab only */ } };
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === KEY) { sync(); listeners.forEach((f) => f()); } });
/** Minutes focused today. A new day starts at zero. */
export const focusedToday = (s: FocusState, now = today()) => (s.day === now ? s.done : 0);
export const leftMs = (s: FocusState, now = Date.now()) => Math.max(0, s.endsAt === null ? s.left : s.endsAt - now);
export const clock = (ms: number) => { const t = Math.ceil(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };

export function choose(kind: FocusState["kind"], minutes: number) { sync(); set({ kind, minutes, endsAt: null, left: minutes * 60_000 }); }
export function start() { sync(); if (state.endsAt === null) { const left = state.left || state.minutes * 60_000; set({ endsAt: Date.now() + left, left }); } }
export function pause() { sync(); if (state.endsAt !== null && leftMs(state) > 0) set({ left: leftMs(state), endsAt: null }); }
export function reset() { sync(); set({ endsAt: null, left: state.minutes * 60_000 }); }
/** Ends the session when its time is up. Returns what finished, once. */
export function settle(now = Date.now()): FocusState["kind"] | null {
  sync();
  if (state.endsAt === null || state.endsAt > now) return null;
  const day = today(new Date(state.endsAt)); // the day it ended, even if the app was opened again later
  const was = state.kind;
  const next = was === "focus" ? { kind: "break" as const, minutes: 5 } : { kind: "focus" as const, minutes: 25 };
  set({ ...next, endsAt: null, left: next.minutes * 60_000, day, done: focusedToday(state, day) + (was === "focus" ? state.minutes : 0) });
  return was;
}
export const useFocus = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);

/** Two soft notes, made here so no sound file is needed. */
export function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((hz, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + i * 0.28;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.12, at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
      o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + 0.75);
    });
    window.setTimeout(() => void ctx.close(), 1800);
  } catch { /* the message on screen is enough */ }
}
