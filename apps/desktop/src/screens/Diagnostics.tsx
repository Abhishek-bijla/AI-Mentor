/** What the app measured about itself on this computer. Nothing here is sent anywhere. */
import { useState } from "react";
import { api, errorText } from "../api/client";
import { ALERTS } from "../lib/alerts";
import { useAsync } from "../lib/useAsync";
import { setFlags } from "../lib/useFlags";
import { setTheme, useTheme, type Theme } from "../lib/theme";
import { ErrorBox, Skeleton } from "../components/Common";
import { useToast } from "../components/Toast";
import { fmtDate, fmtMs } from "../lib/format";

export function Appearance() {
  const theme = useTheme();
  return (
    <div className="row toggle" role="radiogroup" aria-label="Theme">
      {(["system", "light", "dark"] as Theme[]).map((t) => (
        <label key={t} className="check"><input type="radio" name="theme" value={t} checked={theme === t} onChange={() => setTheme(t)} data-testid={`theme-${t}`} />
          <span>{t === "system" ? "Same as Windows" : t === "light" ? "Light" : "Dark"}</span></label>
      ))}
    </div>
  );
}

export function Features() {
  const flags = useAsync(() => api.flags(), []);
  const toast = useToast();
  const change = (name: string, on: boolean) => {
    flags.setData((l) => l?.map((f) => (f.name === name ? { ...f, on } : f))); // at once; put back if saving fails
    api.setFlag(name, on).then((l) => { flags.setData(() => l); setFlags(l); }).catch((e) => { toast("Not changed. " + errorText(e), "error"); flags.reload(); });
  };
  return (
    <>
      <p className="muted">Switch off a part you don't use, or one that misbehaves. Your data stays.</p>
      <ErrorBox error={flags.error} retry={flags.reload} />
      {!flags.data && !flags.error ? <Skeleton lines={4} /> : null}
      {flags.data?.map((f) => <label key={f.name} className="check"><input type="checkbox" checked={f.on} onChange={(e) => change(f.name, e.target.checked)} data-testid={`flag-${f.name}`} /> <span>{f.label}</span></label>)}
    </>
  );
}

export function HealthDetails() {
  const [open, setOpen] = useState(false);
  const d = useAsync(() => (open ? api.diagnostics() : Promise.resolve(undefined)), [open]);
  const toast = useToast();
  const x = d.data;
  const act = (p: Promise<unknown>, done: string) => void p.then(() => { toast(done); d.reload(); }).catch((e) => toast(errorText(e), "error"));
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} data-testid="diagnostics">
      <summary>Speed, errors and backups</summary>
      <ErrorBox error={d.error} retry={d.reload} />
      {open && !x && !d.error ? <Skeleton lines={6} /> : null}
      {x ? (
        <>
          {x.alerts.map((a) => <p key={a} className="notice">{ALERTS[a] ?? a}</p>)}
          <p>Last backup: {x.last_backup ? `${x.last_backup_hours! < 1 ? "less than an hour" : `${Math.round(x.last_backup_hours!)} hours`} ago` : "none yet"}. Free disk space: {x.free_disk_gb} GB. Running for {fmtMs(x.uptime_s * 1000)}.</p>
          {x.model_paused ? <p className="notice">The tutor model didn't answer several times, so the app waits a few seconds before trying again.</p> : null}
          <h4>Slowest actions since the start</h4>
          <div className="scroll-x"><table className="data-table">
            <thead><tr><th scope="col">Action</th><th scope="col">Times</th><th scope="col">Usual</th><th scope="col">95 of 100 within</th><th scope="col">Failed</th></tr></thead>
            <tbody>{x.routes.slice(0, 10).map((r) => <tr key={r.route}><td><code>{r.route}</code></td><td>{r.count}</td><td>{fmtMs(r.p50_ms)}</td><td>{fmtMs(r.p95_ms)}</td><td>{r.server_errors}</td></tr>)}</tbody>
          </table></div>
          <h4>Errors</h4>
          {x.errors.length ? <>
            <div className="scroll-x"><table className="data-table">
              <thead><tr><th scope="col">Where</th><th scope="col">Kind</th><th scope="col">Times</th><th scope="col">Last</th></tr></thead>
              <tbody>{x.errors.map((e) => <tr key={e.source + e.kind + e.place}><td><code>{e.place || e.source}</code></td><td>{e.kind}</td><td>{e.count}</td><td>{fmtDate(e.last_seen)}</td></tr>)}</tbody>
            </table></div>
            <button type="button" onClick={() => act(api.clearErrors(), "Error list cleared.")}>Clear the list</button>
          </> : <p className="muted">None recorded.</p>}
          {x.failed_jobs.length ? <>
            <h4>Renders that failed</h4>
            <ul className="lines">{x.failed_jobs.map((j) => <li key={j.id} className="book"><div>{j.reason}<p className="muted">{fmtDate(j.failed_at)}</p></div>
              <div className="row"><button type="button" onClick={() => act(api.retryFailed(j.id), "Trying again.")}>Try again</button><button type="button" className="text" onClick={() => act(api.dismissFailed(j.id), "Removed.")}>Remove</button></div></li>)}</ul>
          </> : null}
        </>
      ) : null}
    </details>
  );
}
