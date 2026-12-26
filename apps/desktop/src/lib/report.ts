/** Tells the local error list that the interface failed: the kind of error, the screen, and the place in the code. Never the message,
 *  because messages can contain what the learner typed. */
import { api } from "../api/client";

let sent = 0;
export function reportError(e: unknown): void {
  if (sent >= 20) return; // a loop of errors must not flood the server
  sent++;
  const kind = (e instanceof Error ? e.name : "Error").replace(/[^A-Za-z]/g, "").slice(0, 60) || "Error";
  const place = (e instanceof Error ? /([\w.-]+\.(?:js|tsx?)(?:\?[^:\s)]*)?:\d+:\d+)/.exec(e.stack ?? "")?.[1] ?? "" : "").replace(/\?[^:]*/, "").slice(0, 120);
  const screen = location.hash.replace(/^#/, "").split("/")[0].replace(/[^a-z0-9]/g, "").slice(0, 20);
  void api.clientError({ kind, screen, place }).catch(() => { /* the server may be what failed */ });
}

export function watchErrors(): void {
  window.addEventListener("error", (e) => { if (e.error) reportError(e.error); });
  window.addEventListener("unhandledrejection", (e) => { if ((e.reason as Error)?.name !== "AbortError") reportError(e.reason); });
}
