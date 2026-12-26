/** Shared player for every visualization engine: playback, narration, questions, ask-while-watching, params, export. */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Settings, Visualization, VizParamSpec, VizQuality, VizRender, VizJob } from "../api/contract";
import { api, errorText, requestRaw, streamChat } from "../api/client";
import { Markdown } from "../lib/markdown";
import { speak, stop as stopVoice } from "../lib/voice";
import { ErrorBox, Spinner } from "../components/Common";
import { CANVAS_ENGINES, currentTheme, drawFrame, H, W } from "./engines2d";
import { askMessage, frameCount, frameDelay, isApiFileUrl, safeFileName, SPEEDS, stepIndexAt, stepJump } from "./logic";

// three.js is only downloaded when a model3d visualization is opened.
const Model3dView = lazy(() => import("./Model3dView"));

export const PARAM_DEBOUNCE_MS = 400;

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function VizCanvas({ viz, frame, playing, getPosition, onCanvas }: {
  viz: Visualization; frame: number; playing: boolean; getPosition: () => number; onCanvas: (c: HTMLCanvasElement | null) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    onCanvas(ref.current);
    return () => onCanvas(null);
  }, [onCanvas]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    if (c.width !== W * dpr) {
      c.width = W * dpr;
      c.height = H * dpr;
    }
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = c.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    const theme = currentTheme();
    const paint = (pos: number) => {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFrame(ctx!, viz, pos, theme);
    };
    // Smooth tweening while playing (60 fps); a single static frame otherwise or with reduced motion.
    if (!playing || prefersReducedMotion() || typeof requestAnimationFrame === "undefined") {
      paint(frame);
      return;
    }
    let raf = 0;
    const loop = () => {
      paint(getPosition());
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [viz, frame, playing, getPosition]);
  return <canvas ref={ref} className="viz-canvas" data-testid="viz-canvas" role="img" aria-label={`${viz.title}, frame ${frame + 1}`} />;
}

function ParamControl({ spec, value, onChange }: { spec: VizParamSpec; value: number | string; onChange: (v: number | string) => void }) {
  const id = `viz-param-${spec.name}`;
  if (spec.kind === "choice") {
    return (
      <label className="viz-param">
        {spec.label}{" "}
        <select data-testid={id} value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {(spec.choices ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
    );
  }
  if (spec.kind === "number") {
    const slider = spec.min != null && spec.max != null;
    return (
      <label className="viz-param">
        {spec.label} <strong>{String(value)}</strong>{" "}
        <input
          data-testid={id}
          type={slider ? "range" : "number"}
          min={spec.min}
          max={spec.max}
          step={spec.step ?? "any"}
          value={Number(value)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </label>
    );
  }
  return (
    <label className="viz-param">
      {spec.label} <input data-testid={id} type="text" value={String(value)} maxLength={200} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

let capsPromise: ReturnType<typeof api.vizCapabilities> | null = null;
export function resetVizCapabilities() {
  capsPromise = null;
}

function BlenderPanel({ viz, onRender }: { viz: Visualization; onRender: (r: VizRender) => void }) {
  const [caps, setCaps] = useState<Awaited<ReturnType<typeof api.vizCapabilities>> | null>(null);
  const [capsErr, setCapsErr] = useState<string | null>(null);
  const [quality, setQuality] = useState<VizQuality>(viz.quality);
  const [job, setJob] = useState<VizJob | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [media, setMedia] = useState<{ kind: "png" | "mp4"; url: string } | null>(null);
  useEffect(() => {
    let alive = true;
    capsPromise ??= api.vizCapabilities();
    capsPromise.then((c) => alive && setCaps(c)).catch((e) => alive && setCapsErr(errorText(e)));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => () => { if (media) URL.revokeObjectURL(media.url); }, [media]);

  const show = useCallback(async (r: VizRender) => {
    if (!isApiFileUrl(r.url)) {
      setErr("Unexpected render location; only local MentorOS files are shown.");
      return;
    }
    const res = await requestRaw(r.url);
    const blob = await res.blob();
    setMedia({ kind: r.kind, url: URL.createObjectURL(blob) });
  }, []);

  useEffect(() => {
    if (!job || job.status === "done" || job.status === "failed" || job.status === "cancelled") return;
    const t = window.setTimeout(async () => {
      try {
        const j = await api.vizJob(job.id);
        setJob(j);
        if (j.status === "done" && j.render) {
          onRender(j.render);
          await show(j.render);
        }
      } catch (e) {
        setErr(errorText(e));
        setJob(null);
      }
    }, 1000);
    return () => window.clearTimeout(t);
  }, [job, onRender, show]);

  const start = async (kind: "png" | "mp4") => {
    setErr(null);
    try {
      setJob(await api.vizRender(viz.id, { quality, kind }));
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const cancel = async () => {
    if (!job) return;
    try {
      await api.vizJobCancel(job.id);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const running = job != null && (job.status === "queued" || job.status === "running");
  return (
    <section className="card viz-blender" aria-label="Blender render">
      <h4>Render with Blender</h4>
      <ErrorBox error={capsErr} />
      {caps && !caps.blender.available ? <p className="muted">{caps.blender.detail ?? "Blender is not installed."}</p> : null}
      {caps?.blender.available ? (
        <>
          <p className="muted small-print">Blender {caps.blender.version ?? ""} renders this trusted template on your computer.{caps.ffmpeg ? "" : " (MP4 needs ffmpeg.)"}</p>
          <div className="actions">
            <label>Quality <select value={quality} onChange={(e) => setQuality(e.target.value as VizQuality)} disabled={running}>
              <option value="low">low</option><option value="medium">medium</option><option value="high">high</option>
            </select></label>
            <button type="button" data-testid="viz-render-png" onClick={() => void start("png")} disabled={running}>Render image</button>
            <button type="button" onClick={() => void start("mp4")} disabled={running || !caps.ffmpeg}>Render video</button>
            {running ? <button type="button" onClick={() => void cancel()}>Cancel</button> : null}
          </div>
          {job ? (
            <p role="status">
              {job.status} · {Math.round(job.progress * 100)}% {job.message ? `· ${job.message}` : ""}
              {running ? <progress max={1} value={job.progress} aria-label="Render progress" /> : null}
            </p>
          ) : null}
          {viz.renders.length ? (
            <p className="muted">Earlier renders: {viz.renders.map((r, i) => (
              <button key={r.url + i} type="button" className="link-btn" onClick={() => void show(r).catch((e) => setErr(errorText(e)))}>{r.kind} ({r.quality})</button>
            ))}</p>
          ) : null}
        </>
      ) : null}
      <ErrorBox error={err} />
      {media?.kind === "png" ? <img loading="lazy" decoding="async" className="viz-render" src={media.url} alt={`Blender render of ${viz.title}`} /> : null}
      {media?.kind === "mp4" ? <video className="viz-render" src={media.url} controls aria-label={`Blender video of ${viz.title}`} /> : null}
    </section>
  );
}

export interface VizPlayerProps {
  viz: Visualization;
  settings?: Partial<Settings> | null;
  onVizChange?: (v: Visualization) => void;
}

export function VizPlayer({ viz: initial, settings, onVizChange }: VizPlayerProps) {
  const [viz, setViz] = useState<Visualization>(initial);
  useEffect(() => setViz(initial), [initial]);
  const total = frameCount(viz);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [autoNarrate, setAutoNarrate] = useState(false);
  const [narrating, setNarrating] = useState(false);
  const [pendingQ, setPendingQ] = useState<number | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [answered, setAnswered] = useState<Set<string>>(new Set());
  const [askOpen, setAskOpen] = useState(false);
  const [askText, setAskText] = useState("");
  const [askAnswer, setAskAnswer] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [params, setParams] = useState<Record<string, number | string>>(initial.params);
  const [paramBusy, setParamBusy] = useState(false);
  const [paramErr, setParamErr] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const wasPlaying = useRef(false);
  const askSession = useRef<number | null>(null);
  const askAbort = useRef<AbortController | null>(null);
  const paramTimer = useRef<number | null>(null);
  const paramAbort = useRef<AbortController | null>(null);
  const lastStep = useRef<number>(-2);
  // Fractional playback position for smooth tweening: frame + time since it was shown / frame delay.
  const frameShownAt = useRef(0);
  const posState = useRef({ frame: 0, total: 1, playing: false, delay: 500, held: false });

  // Caption language: computed captions are English; GPT-OSS can translate them (numbers verified server-side).
  const narrateLang = useRef<"english" | "hinglish" | "hindi">("english");
  const [capLang, setCapLang] = useState<"english" | "hinglish" | "hindi">("english");
  const [translated, setTranslated] = useState<{ id: string; lang: string; steps: Visualization["steps"] } | null>(null);
  const [translating, setTranslating] = useState(false);
  const [transErr, setTransErr] = useState<string | null>(null);
  const transAbort = useRef<AbortController | null>(null);
  const useTranslated = translated && translated.id === viz.id && translated.lang === capLang && translated.steps.length === viz.steps.length;
  const steps = useTranslated ? translated.steps : viz.steps;
  narrateLang.current = useTranslated ? capLang : "english";
  const changeCapLang = async (lang: "english" | "hinglish" | "hindi") => {
    setCapLang(lang);
    setTransErr(null);
    transAbort.current?.abort();
    if (lang === "english") return;
    const ctl = new AbortController();
    transAbort.current = ctl;
    setTranslating(true);
    try {
      const r = await api.vizTranslate(viz.id, lang, ctl.signal);
      if (!ctl.signal.aborted) setTranslated({ id: viz.id, lang, steps: r.steps });
    } catch (e) {
      if (!ctl.signal.aborted) { setTransErr(errorText(e)); setCapLang("english"); }
    } finally {
      if (transAbort.current === ctl) setTranslating(false);
    }
  };
  useEffect(() => () => transAbort.current?.abort(), []);
  useEffect(() => { setCapLang("english"); setTransErr(null); }, [viz.id]);
  const stepIdx = stepIndexAt(steps, frame);
  const step = stepIdx >= 0 ? steps[stepIdx] : null;
  const qKey = (i: number) => `${viz.id}:${i}`;

  // Reset when a different visualization is loaded.
  useEffect(() => {
    setFrame(0);
    setPlaying(false);
    setPendingQ(null);
    setChosen(null);
    setParams(viz.params);
    lastStep.current = -2;
    stopVoice();
  }, [viz.id, viz.params]);

  useEffect(() => () => {
    stopVoice();
    askAbort.current?.abort();
    paramAbort.current?.abort();
    if (paramTimer.current != null) window.clearTimeout(paramTimer.current);
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  // Translated captions: Hindi text already routes to a Hindi voice by script; Hinglish asks for an Indian voice.
  const narrate = useCallback((text: string) => {
    if (!text) return;
    setNarrating(true);
    const lang = narrateLang.current;
    speak(text, lang === "english" || !settings ? settings : { ...settings, language: lang })
      .catch(() => {})
      .finally(() => setNarrating(false));
  }, [settings]);

  // Entering a step: ask its question (pausing) or narrate it.
  useEffect(() => {
    if (stepIdx === lastStep.current) return;
    lastStep.current = stepIdx;
    if (stepIdx < 0 || exporting) return;
    const s = steps[stepIdx];
    if (s.question && !answered.has(qKey(stepIdx))) {
      wasPlaying.current = playing;
      setPlaying(false);
      stopVoice();
      setChosen(null);
      setPendingQ(stepIdx);
      return;
    }
    if (autoNarrate && playing) narrate(s.narration);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepIdx, viz.id]);

  const delay = frameDelay(viz.fps, exporting ? 1 : speed);
  useEffect(() => {
    frameShownAt.current = typeof performance !== "undefined" ? performance.now() : Date.now();
  }, [frame, playing]);
  posState.current = { frame, total, playing: playing && pendingQ == null && !askOpen, delay, held: false };
  const getPosition = useCallback(() => {
    const st = posState.current;
    if (!st.playing || st.frame >= st.total - 1) return st.frame;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    return st.frame + Math.max(0, Math.min(0.999, (now - frameShownAt.current) / st.delay));
  }, []);

  // Playback clock.
  useEffect(() => {
    if (!playing || pendingQ != null || askOpen) return;
    const id = window.setTimeout(() => {
      const next = frame + 1;
      if (next >= total) {
        setPlaying(false);
        if (exporting && recorderRef.current?.state === "recording") window.setTimeout(() => recorderRef.current?.stop(), 300);
        return;
      }
      // Auto-narrate: wait at a step boundary until the narration has finished.
      if (!exporting && autoNarrate && narrating && stepIndexAt(steps, next) !== stepIndexAt(steps, frame)) return;
      setFrame(next);
    }, delay);
    return () => window.clearTimeout(id);
  }, [playing, frame, total, delay, pendingQ, askOpen, narrating, autoNarrate, exporting, steps]);

  const play = () => {
    if (pendingQ != null) return;
    if (frame >= total - 1) setFrame(0);
    setPlaying(true);
    if (autoNarrate && step) narrate(step.narration);
  };
  const pause = () => {
    setPlaying(false);
    stopVoice();
  };
  const toggle = () => (playing ? pause() : play());
  const go = (f: number) => {
    stopVoice();
    setFrame(Math.max(0, Math.min(total - 1, f)));
  };
  const stepBy = (dir: 1 | -1) => go(stepJump(steps, frame, dir, total));
  const replay = () => {
    stopVoice();
    setPendingQ(null);
    setAnswered(new Set());
    lastStep.current = -2;
    setFrame(0);
    setPlaying(true);
  };

  const continueAfterQuestion = () => {
    if (pendingQ == null) return;
    setAnswered((s) => new Set(s).add(qKey(pendingQ)));
    const s = steps[pendingQ];
    setPendingQ(null);
    setChosen(null);
    if (wasPlaying.current) {
      setPlaying(true);
      if (autoNarrate) narrate(s.narration);
    }
  };

  // ---- ask while watching ----
  const openAsk = () => {
    wasPlaying.current = playing || wasPlaying.current;
    setPlaying(false);
    stopVoice();
    setAskOpen(true);
    setAskErr(null);
  };
  const closeAsk = () => {
    askAbort.current?.abort();
    setAskOpen(false);
  };
  const resume = () => {
    closeAsk();
    setPlaying(true);
  };
  const sendAsk = async () => {
    const q = askText.trim();
    if (!q || askBusy) return;
    setAskBusy(true);
    setAskErr(null);
    setAskAnswer("");
    const ctrl = new AbortController();
    askAbort.current = ctrl;
    try {
      await streamChat(
        {
          session_id: askSession.current ?? undefined,
          message: askMessage(viz.title, Math.max(1, stepIdx + 1), step?.caption ?? "", q),
          role: "friend",
          use_documents: false,
        },
        {
          onMeta: (m) => {
            if (askSession.current == null) askSession.current = m.session_id;
          },
          onToken: (t) => setAskAnswer((a) => a + t.text),
          onError: (e) => setAskErr(`${e.message} [${e.code}]`),
        },
        ctrl.signal,
      );
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setAskErr(errorText(e));
    } finally {
      setAskBusy(false);
      askAbort.current = null;
    }
  };

  // ---- params (debounced) ----
  const changeParam = (name: string, value: number | string) => {
    const next = { ...params, [name]: value };
    setParams(next);
    if (paramTimer.current != null) window.clearTimeout(paramTimer.current);
    paramTimer.current = window.setTimeout(async () => {
      paramTimer.current = null;
      paramAbort.current?.abort();
      const ctrl = new AbortController();
      paramAbort.current = ctrl;
      setParamBusy(true);
      setParamErr(null);
      try {
        const v = await api.vizParams(viz.id, next, ctrl.signal);
        setViz(v);
        onVizChange?.(v);
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") setParamErr(errorText(e));
      } finally {
        if (paramAbort.current === ctrl) {
          paramAbort.current = null;
          setParamBusy(false);
        }
      }
    }, PARAM_DEBOUNCE_MS);
  };

  // ---- export video ----
  const canRecord = typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined";
  const exportVideo = () => {
    const c = canvasRef.current as (HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }) | null;
    setExportErr(null);
    if (!c || typeof c.captureStream !== "function" || !canRecord) {
      setExportErr("Video export is not supported here.");
      return;
    }
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(c.captureStream(30), { mimeType: "video/webm" });
    } catch (e) {
      setExportErr("Video export failed: " + String((e as Error)?.message ?? e));
      return;
    }
    const chunks: Blob[] = [];
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    rec.onstop = () => {
      setExporting(false);
      recorderRef.current = null;
      const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = safeFileName(viz.template, "webm");
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    recorderRef.current = rec;
    stopVoice();
    setPendingQ(null);
    setAskOpen(false);
    setExporting(true);
    setFrame(0);
    rec.start(250);
    setPlaying(true);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (e.key === "Escape" && askOpen) {
      e.preventDefault();
      closeAsk();
      return;
    }
    if (typing) return;
    if (e.key === " " && tag !== "BUTTON") {
      e.preventDefault();
      toggle();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepBy(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepBy(-1);
    }
  };

  const onCanvas = useCallback((c: HTMLCanvasElement | null) => {
    canvasRef.current = c;
  }, []);
  const isCanvas = CANVAS_ENGINES.has(viz.engine);
  const q = pendingQ != null ? steps[pendingQ]?.question : undefined;
  const onRender = useCallback((r: VizRender) => setViz((v) => ({ ...v, renders: [...v.renders, r] })), []);
  const stepNumbers = useMemo(() => steps.map((s, i) => ({ i, frame: s.frame })), [steps]);

  return (
    <div className="viz-player" data-testid="viz-player" tabIndex={0} onKeyDown={onKey} aria-label={`Visualization: ${viz.title}`}>
      <div className="viz-head">
        <h3>{viz.title}</h3>
        <span className={`viz-badge acc-${viz.accuracy}`} data-testid="viz-accuracy" title={viz.accuracy_note}>
          {viz.accuracy === "computed" ? "Computed" : "Illustrative"}
        </span>
        <span className="muted small-print">{viz.accuracy_note}</span>
        <span className="badge">{viz.router === "model" ? "chosen by AI" : "chosen by keywords"}</span>
        {viz.fallback_reason ? <span className="badge aided">{viz.fallback_reason}</span> : null}
      </div>

      <div className="viz-stage">
        {isCanvas ? <VizCanvas viz={viz} frame={frame} playing={playing && pendingQ == null && !askOpen} getPosition={getPosition} onCanvas={onCanvas} /> : null}
        {viz.engine === "model3d" ? (
          <Suspense fallback={<Spinner label="Loading 3D view…" />}>
            <Model3dView viz={viz} frameIndex={frame} getPosition={getPosition} playing={playing && pendingQ == null && !askOpen}
              readAloud={autoNarrate} settings={settings} onCanvas={onCanvas} />
          </Suspense>
        ) : null}
        {viz.engine === "text" ? (
          <ol className="viz-text-steps">
            {steps.map((s, i) => (
              <li key={i} className={`card${i === stepIdx ? " current" : ""}`} aria-current={i === stepIdx ? "step" : undefined}>
                <strong>{s.caption}</strong>
                <p>{s.narration}</p>
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      <p className="viz-caption" data-testid="viz-caption" aria-live="polite">
        {step ? <><span className="muted">Step {stepIdx + 1}/{steps.length}:</span> {step.caption}</> : "\u00a0"}
      </p>

      {transErr ? <ErrorBox error={transErr} /> : null}
      <div className="viz-controls" role="group" aria-label="Playback">
        <button type="button" onClick={() => stepBy(-1)} aria-label="Previous step" data-testid="viz-step-prev">⏮</button>
        <button type="button" onClick={toggle} data-testid="viz-play" aria-label={playing ? "Pause" : "Play"} disabled={pendingQ != null || exporting}>
          {playing ? "⏸ Pause" : "▶ Play"}
        </button>
        <button type="button" onClick={() => stepBy(1)} aria-label="Next step" data-testid="viz-step-next">⏭</button>
        <button type="button" onClick={replay} disabled={exporting}>↺ Replay</button>
        <label>
          Speed{" "}
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </label>
        <input
          type="range"
          className="viz-scrubber"
          min={0}
          max={total - 1}
          value={frame}
          onChange={(e) => go(Number(e.target.value))}
          aria-label="Frame"
          aria-valuetext={`Frame ${frame + 1} of ${total}`}
          data-testid="viz-scrubber"
          list={`viz-steps-${viz.id}`}
        />
        <datalist id={`viz-steps-${viz.id}`}>{stepNumbers.map((s) => <option key={s.i} value={s.frame} />)}</datalist>
        <span className="muted">{frame + 1}/{total}</span>
      </div>
      <div className="viz-controls">
        <button type="button" onClick={() => step && narrate(step.narration)} disabled={!step}>🔊 Read aloud</button>
        <label><input type="checkbox" checked={autoNarrate} onChange={(e) => setAutoNarrate(e.target.checked)} /> Auto-narrate</label>
        <label>
          Captions{" "}
          <select value={capLang} data-testid="viz-caption-lang" aria-label="Caption language" disabled={translating}
            onChange={(e) => void changeCapLang(e.target.value as "english" | "hinglish" | "hindi")}>
            <option value="english">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hindi">हिंदी</option>
          </select>
        </label>
        {translating ? <span className="muted" role="status">Translating captions…</span> : null}
        {useTranslated ? <span className="badge" title="Translated by GPT-OSS on your laptop; every number was checked against the original">AI-translated</span> : null}
        <button type="button" data-testid="viz-ask" onClick={openAsk}>✋ Ask while watching</button>
        {isCanvas || viz.engine === "model3d" ? (
          <button type="button" data-testid="viz-export-video" onClick={exportVideo} disabled={exporting || !canRecord}>
            {exporting ? "Recording…" : "Export video (.webm)"}
          </button>
        ) : null}
        {narrating ? <span className="muted">Narrating…</span> : null}
      </div>
      <ErrorBox error={exportErr} />

      {q ? (
        <div className="card viz-question" data-testid="viz-question" role="dialog" aria-label="Question">
          <p><strong>Quick question:</strong> {q.prompt}</p>
          <fieldset disabled={chosen != null}>
            <legend className="sr-only">Options</legend>
            {q.options.map((o, i) => (
              <label key={i} className="mcq-option">
                <input type="radio" name={`vizq-${viz.id}-${pendingQ}`} checked={chosen === i} onChange={() => setChosen(i)} /> {o}
              </label>
            ))}
          </fieldset>
          {chosen != null ? (
            <div className={`attempt-result ${chosen === q.answer_index ? "ok" : "bad"}`} aria-live="polite">
              <p><strong>{chosen === q.answer_index ? "✓ Right!" : `✗ Not quite — the answer is “${q.options[q.answer_index]}”.`}</strong></p>
              <p>{q.explanation}</p>
              <p className="muted small-print">Practice only — no XP.</p>
            </div>
          ) : null}
          <button type="button" onClick={continueAfterQuestion} disabled={chosen == null}>Continue</button>
        </div>
      ) : null}

      {askOpen ? (
        <div className="card viz-askbox" role="dialog" aria-label="Ask while watching">
          <form onSubmit={(e) => { e.preventDefault(); void sendAsk(); }}>
            <label htmlFor="viz-ask-input">Ask about step {Math.max(1, stepIdx + 1)}</label>
            <textarea id="viz-ask-input" data-testid="viz-ask-input" rows={2} value={askText} autoFocus
              placeholder="e.g. Why did mid move right? / Yeh kyun hua?" onChange={(e) => setAskText(e.target.value)} />
            <div className="actions">
              <button type="submit" data-testid="viz-ask-send" disabled={askBusy || !askText.trim()}>Ask</button>
              <button type="button" data-testid="viz-resume" onClick={resume}>▶ Resume</button>
              <button type="button" onClick={closeAsk}>Close</button>
            </div>
          </form>
          {askBusy && !askAnswer ? <Spinner label="Thinking…" /> : null}
          {askAnswer ? <div className="viz-ask-answer" data-testid="viz-ask-answer"><Markdown text={askAnswer} /></div> : null}
          <ErrorBox error={askErr} />
        </div>
      ) : null}

      {viz.param_schema.length ? (
        <section className="viz-params" aria-label="Parameters">
          {viz.param_schema.map((p) => (
            <ParamControl key={p.name} spec={p} value={params[p.name] ?? p.default} onChange={(v) => changeParam(p.name, v)} />
          ))}
          {paramBusy ? <Spinner label="Updating…" /> : null}
          <ErrorBox error={paramErr} />
        </section>
      ) : null}

      {viz.engine === "model3d" ? <BlenderPanel viz={viz} onRender={onRender} /> : null}
    </div>
  );
}
