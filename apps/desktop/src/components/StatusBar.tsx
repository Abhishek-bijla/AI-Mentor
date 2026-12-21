import type { Health } from "../api/contract";

export function Banners({ health, error }: { health: Health | null; error: string | null }) {
  return (
    <>
      {error ? (
        <div className="banner banner-red" role="alert">Backend unreachable: {error}</div>
      ) : null}
      {health?.llm.mode === "fixture" ? (
        <div className="banner banner-yellow" role="alert" data-testid="fixture-banner">
          FIXTURE MODE — responses come from a deterministic test model, not GPT-OSS.
        </div>
      ) : null}
      {health && !health.llm.reachable ? (
        <div className="banner banner-red" role="alert">
          Model not reachable{health.llm.detail ? `: ${health.llm.detail}` : "."}
        </div>
      ) : null}
    </>
  );
}

export function StatusBar({ health, error, checkedAt }: { health: Health | null; error: string | null; checkedAt: Date | null }) {
  let text: string;
  if (error) text = "Backend: offline";
  else if (!health) text = "Checking backend…";
  else {
    const l = health.llm;
    const model = `${l.model} (${l.mode}) — ${l.reachable ? "reachable" : "unreachable"}, ${l.model_installed ? "installed" : "not installed"}, ${l.loaded ? "loaded" : "not loaded"}, ctx ${l.num_ctx}`;
    const queue = health.queue.busy ? `busy, ${health.queue.waiting} waiting` : "idle";
    text = `Backend ${health.status} · API v${health.api_version} · Model ${model} · Queue ${queue} · DB ${health.db_ok ? "ok" : "error"}`;
  }
  return (
    <footer className="status-bar" aria-label="Status">
      <span>{text}</span>
      {checkedAt ? <span className="muted">checked {checkedAt.toLocaleTimeString()}</span> : null}
    </footer>
  );
}
