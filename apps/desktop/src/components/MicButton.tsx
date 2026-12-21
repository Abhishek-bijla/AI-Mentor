/** Push-to-talk: records from the microphone, transcribes offline (faster-whisper on the laptop), hands back text.
 * Hidden when speech-to-text isn't installed. Audio never leaves the laptop and isn't kept after transcription. */
import { useEffect, useRef, useState } from "react";
import type { SttStatus, TutorLanguage } from "../api/contract";
import { api, errorText } from "../api/client";

export const MAX_RECORD_MS = 115_000;

let statusCache: Promise<SttStatus | null> | null = null;
export function sttStatus(refresh = false): Promise<SttStatus | null> {
  if (!statusCache || refresh) statusCache = api.sttStatus().catch(() => null);
  return statusCache;
}
export function resetSttCache(): void {
  statusCache = null;
}

export function canRecord(): boolean {
  return typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

export function pickMime(): string {
  const MR = window.MediaRecorder;
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (MR.isTypeSupported?.(m)) return m;
  }
  return "";
}

type Phase = "idle" | "starting" | "recording" | "transcribing";

export function MicButton({ language, onText, disabled, onBusyChange }: {
  language: TutorLanguage | undefined;
  onText: (text: string) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | null>(null);
  const stopAt = useRef<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void sttStatus().then((s) => { if (mounted.current) setAvailable(!!s?.available && canRecord()); });
    return () => {
      mounted.current = false;
      cleanup();
      abort.current?.abort();
    };
  }, []);

  useEffect(() => { onBusyChange?.(phase !== "idle"); }, [onBusyChange, phase]);

  function cleanup() {
    if (timer.current != null) window.clearInterval(timer.current);
    if (stopAt.current != null) window.clearTimeout(stopAt.current);
    timer.current = stopAt.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }

  async function start() {
    setError(null);
    setPhase("starting");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!mounted.current) { s.getTracks().forEach((t) => t.stop()); return; }
      stream.current = s;
      const mime = pickMime();
      const r = mime ? new MediaRecorder(s, { mimeType: mime }) : new MediaRecorder(s);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      r.onstop = () => {
        cleanup();
        const blob = new Blob(chunks, { type: r.mimeType || mime || "audio/webm" });
        void send(blob);
      };
      rec.current = r;
      r.start();
      setSeconds(0);
      setPhase("recording");
      const t0 = Date.now();
      timer.current = window.setInterval(() => setSeconds(Math.floor((Date.now() - t0) / 1000)), 250);
      stopAt.current = window.setTimeout(() => stop(), MAX_RECORD_MS);
    } catch (e) {
      cleanup();
      setPhase("idle");
      const name = (e as { name?: string })?.name;
      setError(name === "NotAllowedError" ? "Microphone permission was blocked. Allow it in the browser's site settings."
        : name === "NotFoundError" ? "No microphone found." : `Couldn't start the microphone (${name ?? "error"}).`);
    }
  }

  function stop() {
    const r = rec.current;
    rec.current = null;
    if (r && r.state !== "inactive") r.stop();
  }

  async function send(blob: Blob) {
    if (!mounted.current) return;
    if (blob.size < 200) { setPhase("idle"); setError("Didn't catch anything — hold on a little longer."); return; }
    setPhase("transcribing");
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const lang = language === "english" || language === "hindi" || language === "hinglish" ? language : "auto";
      const t = await api.transcribe(blob, lang, ctl.signal);
      if (!mounted.current) return;
      if (t.text.trim()) onText(t.text.trim());
      else setError("Didn't hear any words. Try again a bit closer to the mic.");
    } catch (e) {
      if (mounted.current && !ctl.signal.aborted) setError(errorText(e));
    } finally {
      if (mounted.current) setPhase("idle");
    }
  }

  if (!available) return null;
  const label = phase === "recording" ? `Stop recording (${seconds}s)` : phase === "transcribing" ? "Writing down what you said…" : "Speak";
  return (
    <span className="mic">
      <button
        type="button"
        data-testid="mic-button"
        className={phase === "recording" ? "mic-btn recording" : "mic-btn"}
        aria-pressed={phase === "recording"}
        aria-label={label}
        title="Speak in English, Hindi or Hinglish — runs offline on this laptop"
        disabled={disabled || phase === "starting" || phase === "transcribing"}
        onClick={() => (phase === "recording" ? stop() : void start())}
      >
        {phase === "recording" ? `⏹ ${seconds}s` : phase === "transcribing" ? "✍️…" : "🎤 Speak"}
      </button>
      {phase === "transcribing" ? <small className="muted" role="status">Writing down what you said…</small> : null}
      {error ? <small className="error-text" role="alert">{error}</small> : null}
    </span>
  );
}
