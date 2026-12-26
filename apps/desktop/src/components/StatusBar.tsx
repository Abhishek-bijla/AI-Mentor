import type { Health } from "../api/contract";
import { ALERTS } from "../lib/alerts";

export function Banners({ health, error }: { health: Health | null; error: string | null }) {
  return (
    <>
      {error ? <div className="banner bad" role="alert">MentorOS lost contact with its local service. Restart the app if this stays. Anything you typed is still on this page.</div> : null}
      {error ? null : health?.alerts?.map((a) => <div key={a} className="banner" role="alert" data-testid={`alert-${a}`}>{ALERTS[a] ?? a}</div>)}
      {health?.llm.mode === "fixture" ? (
        <div className="banner" role="alert" data-testid="fixture-banner">Test mode: tutor replies are placeholders, not from the real model.</div>
      ) : null}
      {health && health.llm.mode !== "fixture" && (!health.llm.reachable || !health.llm.model_installed) ? (
        <div className="banner" role="alert" data-testid="no-model">
          {health.llm.reachable ? `The tutor model ${health.llm.model} isn't installed.` : "The tutor model isn't running."} Lessons, practice and books still work.
          {health.llm.detail ? <details><summary>How to fix it</summary>{health.llm.detail}</details> : null}
        </div>
      ) : null}
    </>
  );
}

/** One quiet line at the foot of the menu. */
export function LocalStatus({ health, error }: { health: Health | null; error: string | null }) {
  const l = health?.llm;
  const text = error ? "Service offline" : !l ? "Checking" : l.mode === "fixture" ? "Test model" : !l.reachable || !l.model_installed ? "Tutor model off"
    : health.queue.busy ? "Tutor is answering" : l.loaded ? "Tutor ready" : "Tutor asleep";
  return <p className="local-status" title="Everything runs on this computer"><span className={`dot ${!error && l?.reachable && l.model_installed ? "ok" : "off"}`} aria-hidden="true" /><span className="nav-label">On this computer<small>{text}</small></span></p>;
}

export function StatusBar({ health, error, checkedAt }: { health: Health | null; error: string | null; checkedAt: Date | null }) {
  let text: string;
  if (error) text = "Backend: offline";
  else if (!health) text = "Checking backend…";
  else {
    const l = health.llm;
    const model = `${l.model} (${l.mode}), ${l.reachable ? "reachable" : "unreachable"}, ${l.model_installed ? "installed" : "not installed"}, ${l.loaded ? "loaded" : "not loaded"}, context ${l.num_ctx}`;
    const queue = health.queue.busy ? `busy, ${health.queue.waiting} waiting` : "idle";
    text = `Backend ${health.status} · API v${health.api_version} · Model ${model} · Queue ${queue} · Database ${health.db_ok ? "ok" : "error"}`;
  }
  return (
    <footer className="status-bar" aria-label="Status">
      <span>{text}</span>
      {checkedAt ? <span className="muted">checked {checkedAt.toLocaleTimeString()}</span> : null}
    </footer>
  );
}
