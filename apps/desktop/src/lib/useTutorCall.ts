import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/client";
import type { Settings } from "../api/contract";
import { canRecord, pickMime, sttStatus } from "../components/MicButton";
import type { Visemes } from "./lipsync";
import { SpeechChunker, type TurnTimings } from "./speechChunks";
import { speak, stop as stopVoice, voiceCatalog } from "./voice";

type Phase = "idle" | "connecting" | "listening" | "transcribing" | "thinking" | "speaking";
/** Sends one turn; `onDelta(fullTextSoFar)` is called as the answer streams in. */
type SendTurn = (text: string, signal: AbortSignal, onDelta?: (fullText: string) => void) => Promise<string | undefined>;

export function isHangup(text: string): boolean {
  const command = text.toLowerCase().trim().replace(/[.!?।,]+/g, " ").trim().replace(/\s+/g, " ");
  return /^(?:please )?(?:(?:end|stop|disconnect) (?:the |this )?call|hang up(?: the call)?)(?: please)?$/.test(command)
    || /^(?:कॉल बंद कर(?:ो| दीजिए)?|call band karo)$/.test(command);
}

/** The recorder waits this long after your last sound before it decides you finished. */
export const END_OF_SPEECH_MS = 760;

function recordTurn(stream: MediaStream, analyser: AnalyserNode, signal: AbortSignal): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const mimeType = pickMime();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const samples = new Float32Array(analyser.fftSize);
    const chunks: Blob[] = [];
    const started = performance.now();
    let voiceMs = 0;
    let lastVoice = 0;
    let stopping = false;

    function cleanup() {
      window.clearInterval(timer);
      signal.removeEventListener("abort", abort);
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }

    function abort() {
      cleanup();
      resolve(null);
    }

    recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
    recorder.onstop = () => {
      cleanup();
      resolve(voiceMs >= 150 ? new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }) : null);
    };
    recorder.onerror = () => {
      cleanup();
      reject(new Error("Microphone recording failed. Check the audio input and restart the call."));
    };
    recorder.start();
    signal.addEventListener("abort", abort, { once: true });

    // Rotate quiet recordings locally to bound memory. Send audio only after sustained speech.
    const timer = window.setInterval(() => {
      const now = performance.now();
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      if (rms > 0.02) {
        voiceMs += 50;
        lastVoice = now;
      } else if (voiceMs < 150 && now - lastVoice > 350) {
        voiceMs = 0;
      }
      if (!stopping && ((voiceMs >= 150 && now - lastVoice > END_OF_SPEECH_MS) || now - started > (voiceMs ? 25_000 : 8_000))) {
        stopping = true;
        recorder.stop();
      }
    }, 50);
  });
}

export function useTutorCall(sendTurn: SendTurn, settings: Settings | null | undefined) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [notice, setNotice] = useState("");
  const current = useRef<AbortController | null>(null);
  const speechLevel = useRef<number | null>(null);
  const visemes = useRef<Visemes | null>(null);
  const [timings, setTimings] = useState<TurnTimings | null>(null);
  const timingHistory = useRef<TurnTimings[]>([]);
  const latestSend = useRef(sendTurn);

  useEffect(() => { latestSend.current = sendTurn; }, [sendTurn]);
  useEffect(() => () => {
    const controller = current.current;
    current.current = null;
    controller?.abort();
  }, []);

  async function start() {
    if (current.current || !settings) return;
    if (!canRecord() || typeof AudioContext === "undefined") {
      setNotice("Voice calls need microphone and Web Audio access. Open MentorOS on localhost in Chrome or Edge.");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    current.current = controller;
    let context: AudioContext | undefined;
    let stream: MediaStream | undefined;
    let tracks: MediaStreamTrack[] = [];
    const release = () => {
      tracks.forEach((track) => track.stop());
      if (context && context.state !== "closed") void context.close().catch(() => {});
      stopVoice();
      speechLevel.current = null;
      visemes.current = null;
    };
    signal.addEventListener("abort", release, { once: true });
    setNotice("");
    setPhase("connecting");
    try {
      stopVoice();
      context = new AudioContext();
      const audioReady = context.resume().then(() => true, () => false);
      if (settings.voice_engine !== "browser") void voiceCatalog();
      const status = await sttStatus(true);
      signal.throwIfAborted();
      if (!status?.available) throw new Error("Offline speech recognition is unavailable. Check the microphone setup in Settings.");
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      tracks = stream.getAudioTracks();
      signal.throwIfAborted();
      if (!tracks.length) throw new Error("No microphone input found.");
      if (!(await audioReady)) throw new Error("The browser blocked audio. Enable audio for MentorOS and retry.");
      signal.throwIfAborted();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const language = settings.language ?? "auto";
      while (!signal.aborted) {
        if (!tracks.some((track) => track.readyState === "live")) throw new Error("Microphone disconnected.");
        tracks.forEach((track) => { track.enabled = true; });
        setPhase("listening");
        const audio = await recordTurn(stream, analyser, signal);
        signal.throwIfAborted();
        if (!audio?.size) continue;
        const speechEnd = performance.now();
        tracks.forEach((track) => { track.enabled = false; });
        setPhase("transcribing");
        const { text } = await api.transcribe(audio, language, signal);
        signal.throwIfAborted();
        const transcribed = performance.now();
        if (!text.trim()) continue;
        if (isHangup(text)) {
          setNotice("Call ended.");
          return;
        }
        setPhase("thinking");
        // Speak while the answer is still being written: each finished sentence is voiced right away.
        const chunker = new SpeechChunker();
        const queue: string[] = [];
        let answerDone = false;
        let wake: (() => void) | null = null;
        const notify = () => { const w = wake; wake = null; w?.(); };
        let firstToken: number | null = null;
        let firstChunk: number | null = null;
        let firstAudio: number | null = null;
        const record = () => {
          const t: TurnTimings = {
            endOfSpeechMs: END_OF_SPEECH_MS,
            transcribeMs: transcribed - speechEnd,
            firstTokenMs: firstToken == null ? null : firstToken - transcribed,
            voiceMs: firstAudio == null || firstChunk == null ? null : firstAudio - firstChunk,
            totalMs: firstAudio == null ? null : firstAudio - speechEnd + END_OF_SPEECH_MS,
            at: Date.now(),
          };
          setTimings(t);
          timingHistory.current = [...timingHistory.current.slice(-19), t];
        };
        const enqueue = (chunks: string[]) => {
          if (chunks.length && firstChunk == null) firstChunk = performance.now();
          queue.push(...chunks);
          notify();
        };
        const playback = {
          context,
          onLevel: (level: number | null) => { speechLevel.current = level; },
          onVisemes: (v: Visemes | null) => { visemes.current = v; },
          onPlay: () => {
            if (firstAudio != null) return;
            firstAudio = performance.now();
            setPhase("speaking");
            record();
          },
        };
        const speaker = (async () => {
          let detail = "";
          while (!signal.aborted) {
            const chunk = queue.shift();
            if (chunk) {
              const result = await speak(chunk, settings, playback);
              detail = result.detail ?? detail;
              if (result.stopped) break;
              continue;
            }
            if (answerDone) break;
            await new Promise<void>((resolve) => { wake = resolve; });
          }
          return detail;
        })();
        let answer: string | undefined;
        try {
          answer = await latestSend.current(text, signal, (full) => {
            if (firstToken == null) firstToken = performance.now();
            enqueue(chunker.push(full));
          });
          signal.throwIfAborted();
          if (answer) enqueue(chunker.flush(answer));
        } finally {
          answerDone = true;
          notify();
        }
        signal.throwIfAborted();
        try {
          const detail = await speaker;
          signal.throwIfAborted();
          setNotice(detail);
        } catch (error) {
          signal.throwIfAborted();
          setNotice(errorText(error));
        }
        if (firstAudio == null) record();
        if (!answer?.trim()) {
          setNotice("The tutor didn’t finish its reply. You can try again.");
          continue;
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        const name = (error as Error)?.name;
        setNotice(name === "NotAllowedError" ? "Allow microphone access for MentorOS, then start the call again."
          : name === "NotFoundError" ? "No microphone found." : errorText(error));
      }
    } finally {
      signal.removeEventListener("abort", release);
      if (signal.aborted) {
        // Permission can resolve after cancellation. Release those late tracks too.
        tracks.forEach((track) => track.stop());
      } else {
        release();
      }
      if (current.current === controller) {
        current.current = null;
        setPhase("idle");
      }
    }
  }

  function end() {
    const controller = current.current;
    current.current = null;
    controller?.abort();
    setPhase("idle");
    setNotice("Call ended.");
  }

  return { phase, notice, start, end, speechLevel, visemes, timings, timingHistory };
}

