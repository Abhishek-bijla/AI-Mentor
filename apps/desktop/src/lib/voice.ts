/**
 * Read-aloud for MentorOS. Offline only:
 *  - Piper (local engine behind POST /api/voice/speak) when chosen or, in "auto", when installed;
 *  - otherwise window.speechSynthesis restricted to voices with localService === true.
 * Network voices are never used.
 */
import { bandEnergies, CLOSED, smoothVisemes, visemesFrom, type Visemes } from "./lipsync";
import { useEffect, useState } from "react";
import { VOICE_PRESETS, type Settings, type VoiceCatalog, type VoicePreset } from "../api/contract";
import { api, ApiError } from "../api/client";

export const PIPER_MAX_CHARS = 2000;
export const TEST_PHRASE = "Hi! I'm your MentorOS study buddy. Let's learn together, one small step at a time.";

export type VoiceSettings = Pick<Settings, "tts_enabled" | "voice_engine" | "voice_id" | "voice_preset" | "voice_rate" | "voice_pitch" | "language">;
export const DEFAULT_VOICE: VoiceSettings = {
  tts_enabled: false,
  voice_engine: "auto",
  voice_id: "",
  voice_preset: "calm_friend",
  voice_rate: VOICE_PRESETS.calm_friend.rate,
  voice_pitch: VOICE_PRESETS.calm_friend.pitch,
  language: "auto",
};

const clamp = (n: number, lo: number, hi: number, dflt: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt);

/** Fill missing voice fields (older backend / partial settings) with defaults and clamp ranges. */
export function voiceSettingsOf(s: Partial<Settings> | null | undefined): VoiceSettings {
  const v = { ...DEFAULT_VOICE, ...(s ?? {}) };
  return {
    tts_enabled: v.tts_enabled === true,
    voice_engine: v.voice_engine === "kokoro" || v.voice_engine === "piper" || v.voice_engine === "browser" ? v.voice_engine : "auto",
    voice_id: typeof v.voice_id === "string" ? v.voice_id : "",
    voice_preset: v.voice_preset in VOICE_PRESETS || v.voice_preset === "custom" ? v.voice_preset : "calm_friend",
    voice_rate: clamp(Number(v.voice_rate), 0.5, 2, 1),
    voice_pitch: clamp(Number(v.voice_pitch), 0, 2, 1),
    language: v.language === "english" || v.language === "hinglish" || v.language === "hindi" ? v.language : "auto",
  };
}

/** Choosing a preset sets rate and pitch; "custom" keeps the current values. */
export function applyPreset<T extends Pick<Settings, "voice_preset" | "voice_rate" | "voice_pitch">>(s: T, preset: VoicePreset): T {
  if (preset === "custom") return { ...s, voice_preset: "custom" };
  const p = VOICE_PRESETS[preset];
  return { ...s, voice_preset: preset, voice_rate: p.rate, voice_pitch: p.pitch };
}

/** Editing a slider switches the preset to "custom" (unless the value still matches the preset). */
export function applySlider<T extends Pick<Settings, "voice_preset" | "voice_rate" | "voice_pitch">>(
  s: T,
  key: "voice_rate" | "voice_pitch",
  value: number,
): T {
  const next = { ...s, [key]: value };
  if (next.voice_preset !== "custom") {
    const p = VOICE_PRESETS[next.voice_preset];
    if (p.rate !== next.voice_rate || p.pitch !== next.voice_pitch) next.voice_preset = "custom";
  }
  return next;
}

/** Strip markdown, code blocks and links so the voice reads only prose. */
export function cleanForSpeech(md: string): string {
  let t = md.replace(/\r\n?/g, "\n");
  t = t.replace(/(```|~~~)[\s\S]*?(\1|$)/g, "\n"); // fenced code blocks (unterminated too)
  t = t.replace(/^(?: {4}|\t).*$/gm, ""); // indented code
  t = t.replace(/<[^>\n]+>/g, " "); // inline html tags
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1"); // images -> alt text
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"); // links -> label
  t = t.replace(/`([^`\n]*)`/g, "$1"); // inline code -> text
  t = t.replace(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/gm, (_m, h: string) => (/[.!?:…]$/.test(h) ? h : h + ".")); // headings become sentences
  t = t.replace(/^\s{0,3}>\s?/gm, ""); // blockquote markers
  t = t.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, ""); // list markers
  t = t.replace(/^\s*(?:[-*_]\s*){3,}$/gm, ""); // horizontal rules
  t = t.replace(/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/gm, ""); // table separator rows
  t = t.replace(/\|/g, ", ");
  t = t.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2"); // bold
  t = t.replace(/\*(?=\S)([^*\n]*?\S)\*/g, "$1"); // italic *x*
  t = t.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?![\w])/g, "$1$2"); // italic _x_ (not snake_case)
  t = t.replace(/~~(.*?)~~/g, "$1");
  t = t.replace(/[*_#`~]+/g, " ");
  t = t.replace(/\n{2,}/g, "\n").replace(/[ \t]+/g, " ");
  return t
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

/** Split text into sentences (also at line breaks). */
export function splitSentences(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?…])\s+(?=\S)/))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Group sentences into chunks of at most `max` chars; overlong sentences are split at spaces. */
export function chunkText(text: string, max = PIPER_MAX_CHARS): string[] {
  const pieces: string[] = [];
  for (const s of splitSentences(text)) {
    if (s.length <= max) {
      pieces.push(s);
      continue;
    }
    let rest = s;
    while (rest.length > max) {
      let cut = rest.lastIndexOf(" ", max);
      if (cut <= 0) cut = max;
      pieces.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) pieces.push(rest);
  }
  const out: string[] = [];
  let cur = "";
  for (const p of pieces) {
    if (!cur) cur = p;
    else if (cur.length + 1 + p.length <= max) cur += " " + p;
    else {
      out.push(cur);
      cur = p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// ---------- engines ----------

export function hasSpeechSynthesis(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance !== "undefined";
}

/** On-device browser voices only. */
export function localBrowserVoices(): SpeechSynthesisVoice[] {
  if (!hasSpeechSynthesis()) return [];
  return window.speechSynthesis.getVoices().filter((v) => v.localService === true);
}

export function useLocalVoices(): SpeechSynthesisVoice[] | null {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  useEffect(() => {
    if (!hasSpeechSynthesis()) {
      setVoices([]);
      return;
    }
    const update = () => setVoices(localBrowserVoices());
    update();
    window.speechSynthesis.addEventListener?.("voiceschanged", update);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", update);
  }, []);
  return voices;
}

let catalogPromise: Promise<VoiceCatalog | null> | null = null;
/** GET /api/voice/voices, cached. Resolves null when the endpoint is unavailable. */
export function voiceCatalog(refresh = false): Promise<VoiceCatalog | null> {
  if (refresh || !catalogPromise) catalogPromise = api.voices().catch(() => null);
  return catalogPromise;
}
export function resetVoiceCache(): void {
  catalogPromise = null;
}

// ---------- speaking events (for the avatar) ----------
type SpeakingListener = (speaking: boolean) => void;
const speakingListeners = new Set<SpeakingListener>();
let speakingNow = false;
function setSpeaking(v: boolean) {
  if (v === speakingNow) return;
  speakingNow = v;
  for (const l of Array.from(speakingListeners)) l(v);
}
/** True while speak() is playing audio or browser speech. */
export function isSpeaking(): boolean {
  return speakingNow;
}
/** Subscribe to speech start (true) / end (false). Returns an unsubscribe function. */
export function onSpeakingChange(l: SpeakingListener): () => void {
  speakingListeners.add(l);
  return () => {
    speakingListeners.delete(l);
  };
}

export type SpeakResult = { engine: "kokoro" | "piper" | "browser" | "none"; detail?: string; stopped?: boolean };

let generation = 0;
let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let currentAbort: AbortController | null = null;
let finishCurrent: (() => void) | null = null;

function releaseAudio() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.removeAttribute("src");
    currentAudio = null;
  }
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl);
    currentUrl = null;
  }
}

/** Stop any speech from either engine. */
export function stop(): void {
  generation++;
  currentAbort?.abort();
  currentAbort = null;
  releaseAudio();
  finishCurrent?.();
  finishCurrent = null;
  if (hasSpeechSynthesis()) window.speechSynthesis.cancel();
  setSpeaking(false);
}

export type Playback = {
  context: AudioContext;
  onLevel: (level: number | null) => void;
  /** Mouth shapes from the live voice spectrum (null when the voice stops). */
  onVisemes?: (v: Visemes | null) => void;
  /** Called when a clip actually starts sounding (for response-time measurement). */
  onPlay?: () => void;
};

// Read-aloud outside a call still gets the clarity chain (created on the first click, which allows audio).
let sharedCtx: AudioContext | null = null;
function sharedContext(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  try {
    sharedCtx ??= new AudioContext();
    if (sharedCtx.state === "suspended") void sharedCtx.resume().catch(() => {});
    return sharedCtx;
  } catch {
    return null;
  }
}

/** Voice clarity chain for laptop speakers: low-cut → presence lift → gentle compressor. Returns [input, output]. */
export function voiceChain(ctx: BaseAudioContext): [AudioNode, AudioNode] {
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass"; hp.frequency.value = 85; hp.Q.value = 0.7; // rumble/boom from small speakers
  const presence = ctx.createBiquadFilter();
  presence.type = "peaking"; presence.frequency.value = 3200; presence.Q.value = 1.0; presence.gain.value = 2.5; // consonant clarity
  const warmth = ctx.createBiquadFilter();
  warmth.type = "lowshelf"; warmth.frequency.value = 220; warmth.gain.value = 1.0;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -22; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.15;
  hp.connect(warmth).connect(presence).connect(comp);
  return [hp, comp];
}

function playBlob(blob: Blob, playback?: Playback): Promise<void> {
  return new Promise((resolve, reject) => {
    releaseAudio();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    currentUrl = url;
    let frame = 0;
    let source: MediaElementAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let chain: [AudioNode, AudioNode] | undefined;
    const ctx = playback?.context ?? sharedContext();
    if (ctx && ctx.state === "running") {
      try {
        source = ctx.createMediaElementSource(audio);
        chain = voiceChain(ctx);
        source.connect(chain[0]);
        chain[1].connect(ctx.destination);
        if (playback) {
          analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = 0.3;
          chain[1].connect(analyser);
          const samples = new Float32Array(analyser.fftSize);
          const spectrum = new Float32Array(analyser.frequencyBinCount);
          let mouth: Visemes = CLOSED;
          const readLevel = () => {
            analyser?.getFloatTimeDomainData(samples);
            let energy = 0;
            for (const sample of samples) energy += sample * sample;
            const level = Math.min(1, Math.max(0, Math.sqrt(energy / samples.length) - 0.012) * 7);
            playback.onLevel(level);
            if (playback.onVisemes && analyser) {
              analyser.getFloatFrequencyData(spectrum);
              mouth = smoothVisemes(mouth, visemesFrom(bandEnergies(spectrum, ctx.sampleRate, analyser.fftSize), level));
              playback.onVisemes(mouth);
            }
            frame = requestAnimationFrame(readLevel);
          };
          frame = requestAnimationFrame(readLevel);
        }
      } catch {
        // Routing failed (e.g. element already captured): fall back to plain playback.
        source = undefined;
        chain = undefined;
      }
    }
    const done = () => {
      cancelAnimationFrame(frame);
      source?.disconnect();
      chain?.[1].disconnect();
      analyser?.disconnect();
      playback?.onLevel(0);
      playback?.onVisemes?.(CLOSED);
      if (finishCurrent === done) finishCurrent = null;
      if (currentAudio === audio) releaseAudio();
      else URL.revokeObjectURL(url);
      resolve();
    };
    finishCurrent = done;
    audio.onended = done;
    const failed = () => {
      reject(new Error("Couldn’t play the tutor’s audio. Check the audio output and site sound permissions."));
      done();
    };
    audio.onerror = failed;
    audio.onplaying = () => playback?.onPlay?.();
    const p = audio.play();
    if (p && typeof p.catch === "function") p.catch(failed);
  });
}

// ---------- voice per sentence (script-aware) ----------

const DEVANAGARI = /[\u0900-\u097F]/;
export function isDevanagari(text: string): boolean {
  return DEVANAGARI.test(text);
}
const isHindiLang = (lang: string) => /^hi([-_]|$)/i.test(lang);
const isIndianEnglish = (lang: string) => /^en[-_]IN$/i.test(lang);

export interface SentenceVoice {
  /** True when the sentence contains Devanagari. */
  hindi: boolean;
  /** Devanagari sentence but no Hindi voice is installed for the engine in question (default voice is used). */
  missingHindiPiper: boolean;
  missingHindiBrowser: boolean;
  /** Piper voice id ("" = Piper's default). */
  piperVoice: string;
  /** On-device browser voice (null when none is installed). */
  browserVoice: SpeechSynthesisVoice | null;
}

/**
 * Choose voices for one sentence. Devanagari → a Hindi voice (Piper id "hi_*", browser lang "hi*").
 * Other text → the chosen voice; when none is chosen and language is "hinglish"/"auto",
 * prefer Indian English (en-IN / en_IN), which pronounces Roman Hindi better; else the default.
 * Browser voices are always restricted to localService === true.
 */
export function pickVoiceForSentence(
  sentence: string,
  settings: Partial<Settings> | null | undefined,
  catalog: VoiceCatalog | null | undefined,
  browserVoices: SpeechSynthesisVoice[] = localBrowserVoices(),
): SentenceVoice {
  const v = voiceSettingsOf(settings);
  const local = browserVoices.filter((x) => x.localService === true);
  const piperVoices = catalog?.piper.voices ?? [];
  const hindi = isDevanagari(sentence);
  const chosenPiper = piperVoices.some((x) => x.id === v.voice_id) ? v.voice_id : "";
  const chosenBrowser = v.voice_id ? local.find((x) => x.name === v.voice_id || x.voiceURI === v.voice_id) ?? null : null;
  const defaultBrowser = local.find((x) => x.default) ?? local[0] ?? null;
  const preferIndian = !chosenPiper && !chosenBrowser && (v.language === "hinglish" || v.language === "auto");

  if (hindi) {
    const hp = piperVoices.find((x) => x.id.startsWith("hi_"));
    const hb = local.find((x) => isHindiLang(x.lang));
    return {
      hindi: true,
      missingHindiPiper: !hp,
      missingHindiBrowser: !hb,
      piperVoice: hp?.id ?? chosenPiper,
      browserVoice: hb ?? chosenBrowser ?? defaultBrowser,
    };
  }
  const inPiper = preferIndian ? piperVoices.find((x) => /^en_IN/i.test(x.id)) : undefined;
  const inBrowser = preferIndian ? local.find((x) => isIndianEnglish(x.lang)) : undefined;
  return {
    hindi: false,
    missingHindiPiper: false,
    missingHindiBrowser: false,
    piperVoice: chosenPiper || inPiper?.id || "",
    browserVoice: chosenBrowser ?? inBrowser ?? defaultBrowser,
  };
}

/** Group sentences into Piper requests: consecutive sentences with the same voice, each ≤ max chars. */
export function piperSegments(sentences: string[], voiceOf: (s: string) => string, max = PIPER_MAX_CHARS): { text: string; voiceId: string }[] {
  const out: { text: string; voiceId: string }[] = [];
  let run: string[] = [];
  let runVoice: string | null = null;
  const flush = () => {
    if (run.length && runVoice != null) for (const c of chunkText(run.join(" "), max)) out.push({ text: c, voiceId: runVoice });
    run = [];
  };
  for (const s of sentences) {
    const id = voiceOf(s);
    if (runVoice !== null && id !== runVoice) flush();
    runVoice = id;
    run.push(s);
  }
  flush();
  return out;
}

async function speakLocal(segments: { text: string; voiceId: string }[], rate: number, gen: number, onStart: () => void, playback?: Playback): Promise<void> {
  const ctrl = new AbortController();
  currentAbort = ctrl;
  const fetchSeg = (sg: { text: string; voiceId: string }) => api.speak({ text: sg.text, voice_id: sg.voiceId, rate }, ctrl.signal);
  let next: Promise<Blob> | null = fetchSeg(segments[0]);
  for (let i = 0; i < segments.length; i++) {
    const blob: Blob = await next!;
    if (gen !== generation) return;
    // Prefetch the next segment while this one plays.
    next = i + 1 < segments.length ? fetchSeg(segments[i + 1]) : null;
    next?.catch(() => {}); // surfaced when awaited
    onStart();
    await playBlob(blob, playback);
    if (gen !== generation) return;
  }
}

function speakBrowser(sentences: string[], v: VoiceSettings, gen: number): Promise<SpeakResult> {
  const voices = localBrowserVoices();
  if (!voices.length) return Promise.resolve({ engine: "none", detail: "No on-device voice installed; network voices are never used." });
  window.speechSynthesis.cancel();
  let missingHindi = false;
  return new Promise((resolve) => {
    let left = sentences.length;
    const finish = () => {
      left--;
      if (left <= 0 || gen !== generation) {
        resolve({ engine: "browser", stopped: gen !== generation, detail: missingHindi ? HINDI_VOICE_NOTE : undefined });
      }
    };
    for (const s of sentences) {
      const pick = pickVoiceForSentence(s, v, null, voices);
      if (pick.missingHindiBrowser) missingHindi = true;
      const voice = pick.browserVoice ?? voices[0];
      const u = new SpeechSynthesisUtterance(s);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = v.voice_rate;
      u.pitch = v.voice_pitch;
      u.onend = finish;
      u.onerror = finish;
      window.speechSynthesis.speak(u);
    }
  });
}

export const HINDI_VOICE_NOTE =
  "Install a Hindi voice for Hindi text (scripts\\install.ps1 -Voice includes one; Windows: Settings → Time & language → Speech → add Hindi)";

/** Speak `text` (markdown allowed). Stops anything already playing. */
export async function speak(text: string, settings: Partial<Settings> | null | undefined, playback?: Playback): Promise<SpeakResult> {
  stop();
  const gen = generation;
  setSpeaking(true);
  try {
    return await speakInner(text, settings, gen, playback);
  } finally {
    if (gen === generation) setSpeaking(false);
  }
}

async function speakInner(text: string, settings: Partial<Settings> | null | undefined, gen: number, playback?: Playback): Promise<SpeakResult> {
  const v = voiceSettingsOf(settings);
  const clean = cleanForSpeech(text);
  if (!clean) return { engine: "none", detail: "Nothing to read." };
  const catalog = v.voice_engine === "browser" ? null : await voiceCatalog();
  if (gen !== generation) return { engine: "none", stopped: true };
  const kokoro = catalog?.kokoro;
  const chosenKokoro = kokoro?.voices.find((voice) => voice.id === v.voice_id);
  const useKokoro = kokoro?.available && (v.voice_engine === "kokoro"
    || (v.voice_engine === "auto" && (chosenKokoro || (!v.voice_id && v.language === "english"))));
  const usePiper = v.voice_engine === "piper" || (v.voice_engine !== "browser" && catalog?.piper.available === true);
  const sentences = splitSentences(clean);
  let fallbackNote: string | undefined;
  // Hindi Kokoro voices exist only when the local pack has them (backend filters the catalog).
  const hindiKokoro = useKokoro
    ? (chosenKokoro?.language === "hi" ? chosenKokoro : kokoro?.voices.find((voice) => voice.language === "hi"))
    : undefined;
  if (usePiper || (useKokoro && (hindiKokoro || !sentences.some(isDevanagari)))) {
    const defaultKokoro = (chosenKokoro && chosenKokoro.language !== "hi" ? chosenKokoro : undefined)
      ?? kokoro?.voices.find((voice) => voice.language !== "hi") ?? chosenKokoro;
    const neuralEngine = useKokoro && defaultKokoro && sentences.some((s) => !isDevanagari(s)) ? "kokoro" : "piper";
    let started = false;
    let missingHindi = false;
    const voiceOf = (s: string) => {
      if (useKokoro && hindiKokoro && isDevanagari(s)) return hindiKokoro.id; // Hindi text → Hindi Kokoro voice
      if (useKokoro && defaultKokoro && !isDevanagari(s)) return defaultKokoro.id;
      const p = pickVoiceForSentence(s, v, catalog, []);
      if (p.missingHindiPiper) missingHindi = true;
      return p.piperVoice;
    };
    try {
      playback?.onLevel(0);
      const budget = useKokoro ? 360 : PIPER_MAX_CHARS;
      const segments = playback
        ? [...piperSegments(sentences.slice(0, 1), voiceOf, Math.min(180, budget)), ...piperSegments(sentences.slice(1), voiceOf, budget)]
        : piperSegments(sentences, voiceOf, budget);
      await speakLocal(segments, v.voice_rate, gen, () => { started = true; }, playback);
      return { engine: neuralEngine, stopped: gen !== generation, detail: missingHindi ? HINDI_VOICE_NOTE : undefined };
    } catch (e) {
      if ((e as Error)?.name === "AbortError" || gen !== generation) return { engine: neuralEngine, stopped: true };
      if (!started && e instanceof ApiError && e.code === "voice_unavailable") {
        resetVoiceCache();
        fallbackNote = neuralEngine === "piper"
          ? "Piper is not installed; using an on-device browser voice."
          : "Kokoro is unavailable; using an on-device browser voice.";
      } else throw e;
    } finally {
      if (gen === generation) {
        currentAbort?.abort();
        currentAbort = null;
      }
    }
  }
  playback?.onLevel(null);
  playback?.onVisemes?.(null);
  const r = await speakBrowser(sentences, v, gen);
  return fallbackNote && r.engine === "browser" ? { ...r, detail: fallbackNote + (r.detail ? " " + r.detail : "") } : r;
}
