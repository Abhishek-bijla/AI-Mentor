import { useSyncExternalStore } from "react";
import type { Flag } from "../api/contract";
import { api } from "../api/client";

/** Features that can be switched off in Settings. Everything counts as on until the server says otherwise. */
let on: Record<string, boolean> = {};
const listeners = new Set<() => void>();
export function setFlags(list: Flag[]): void {
  on = Object.fromEntries(list.map((f) => [f.name, f.on]));
  listeners.forEach((f) => f());
}
export const loadFlags = () => api.flags().then(setFlags).catch(() => { /* keep everything on */ });
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function useFlag(name: string): boolean {
  return useSyncExternalStore(subscribe, () => on[name] !== false);
}
