import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Visualization, VizQuality } from "../api/contract";
import { api, errorText } from "../api/client";
import { useFlag } from "../lib/useFlags";
import { useAsync } from "../lib/useAsync";
import { ErrorBox, Spinner } from "../components/Common";
import { useCompanion } from "../components/Companion";
import { VizPlayer } from "../viz/VizPlayer";
import { fmtDate } from "../lib/format";

const Lab3d = lazy(() => import("../viz/Lab3d"));

export function Visualize() {
  const labOn = useFlag("lab_3d");
  const companion = useCompanion();
  const { setActivity, say } = companion;
  const templates = useAsync(() => api.vizTemplates(), []);
  const saved = useAsync(() => api.vizList(), []);
  const settings = useAsync(() => api.settings(), []);
  const [prompt, setPrompt] = useState("");
  const [quality, setQuality] = useState<VizQuality>("medium");
  const [qualityTouched, setQualityTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [viz, setViz] = useState<Visualization | null>(null);
  const [labOpen, setLabOpen] = useState(false);
  const [openKey, setOpenKey] = useState(0); // remount the player only when a different viz is opened
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    api.vizCapabilities()
      .then((c) => alive && !qualityTouched && setQuality(c.recommended_quality))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => {
    abortRef.current?.abort();
    setActivity("idle");
  }, [setActivity]);

  const generate = async (opts: { template?: string; prompt?: string } = {}) => {
    const text = (opts.prompt ?? prompt).trim();
    if ((!text && !opts.template) || busy) return;
    setBusy(true);
    setErr(null);
    setActivity("thinking");
    say("Choosing the best way to show this…");
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const v = await api.vizGenerate({ prompt: text || opts.template || "", quality, template: opts.template }, ctrl.signal);
      setViz(v);
      setLabOpen(false);
      setOpenKey((k) => k + 1);
      say(v.steps[0]?.caption ?? v.title);
      saved.reload();
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setErr(errorText(e));
    } finally {
      setBusy(false);
      setActivity("idle");
      abortRef.current = null;
    }
  };

  const open = async (id: string) => {
    setErr(null);
    try {
      setViz(await api.vizGet(id));
      setLabOpen(false);
      setOpenKey((k) => k + 1);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const del = async (id: string, title: string) => {
    if (!window.confirm(`Delete the saved visualization “${title}”?`)) return;
    try {
      await api.vizDelete(id);
      if (viz?.id === id) setViz(null);
      saved.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <div className="screen visualize with-companion-pad" data-testid="visualize-screen">
      <h2>Visualize</h2>
      {labOn ? <section className="card" aria-label="3D lab">
        <button type="button" disabled={busy} aria-expanded={labOpen} aria-controls="visualize-lab-content" onClick={() => setLabOpen(!labOpen)}>
          {labOpen ? "Close 3D lab" : "Open 3D lab"}
        </button>
        <div id="visualize-lab-content" hidden={!labOpen}>
          {labOpen && <Suspense fallback={<Spinner label="Loading 3D lab…" />}><Lab3d /></Suspense>}
        </div>
      </section> : null}
      <section className="card" aria-label="Create a visualization">
        <form className="viz-form" onSubmit={(e) => { e.preventDefault(); void generate(); }}>
          <label htmlFor="viz-prompt">Kya dekhna hai? What do you want to see?</label>
          <input
            id="viz-prompt"
            data-testid="viz-prompt"
            type="text"
            maxLength={500}
            value={prompt}
            placeholder="e.g. binary search, pendulum, how a CPU runs code, DC motor"
            onChange={(e) => setPrompt(e.target.value)}
          />
          <label>
            Quality{" "}
            <select value={quality} onChange={(e) => { setQualityTouched(true); setQuality(e.target.value as VizQuality); }}>
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
            </select>
          </label>
          <button type="submit" data-testid="viz-generate" disabled={busy || !prompt.trim()}>🎬 Show me</button>
          {busy ? <button type="button" onClick={() => abortRef.current?.abort()}>Cancel</button> : null}
        </form>
        {busy ? <p role="status"><Spinner label="Choosing the best way to show this… (can take 30–60 s)" /></p> : null}
        <ErrorBox error={err} />
        <ErrorBox error={templates.error} />
        {templates.data?.length ? (
          <div className="viz-chips" role="group" aria-label="Templates">
            {templates.data.map((t) => (
              <button key={t.template} type="button" className="chip" data-testid={`viz-template-${t.template}`} disabled={busy}
                title={t.keywords.join(", ")} onClick={() => { setPrompt(t.title); void generate({ template: t.template, prompt: t.title }); }}>
                {t.title} <span className={`viz-dot acc-${t.accuracy}`} aria-label={t.accuracy} />
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {viz && !labOpen ? <VizPlayer key={openKey} viz={viz} settings={settings.data} onVizChange={(v) => { setViz(v); saved.reload(); }} /> : null}

      <section className="card" aria-label="Saved visualizations">
        <h3>Saved visualizations</h3>
        <ErrorBox error={saved.error} />
        {saved.data && saved.data.length === 0 ? <p className="muted">Nothing saved yet — your visualizations appear here and work offline.</p> : null}
        <ul className="viz-saved">
          {(saved.data ?? []).map((s) => (
            <li key={s.id} data-testid={`viz-saved-${s.id}`}>
              <button type="button" className="link-btn" onClick={() => void open(s.id)}>{s.title}</button>
              <span className="muted"> · {s.engine} · {fmtDate(s.created_at)}</span>{" "}
              <button type="button" className="icon-btn" aria-label={`Delete ${s.title}`} onClick={() => void del(s.id, s.title)}>✕</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
