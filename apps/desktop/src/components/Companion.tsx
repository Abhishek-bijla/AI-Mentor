/** Tutor-character companion: shared mood/bubble state and the docked bottom-right panel. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CharacterMood, TutorCharacter, TutorLanguage } from "../api/contract";
import { api } from "../api/client";
import { normalizeCharacter, DEFAULT_CHARACTER } from "../lib/character";
import { pickLine, resolveLineLanguage, type LineEvent, type LineLanguage } from "../lib/characterLines";
import { cleanForSpeech, isSpeaking, onSpeakingChange, splitSentences } from "../lib/voice";
import { Avatar } from "./Avatar";

/** What the app is doing right now (reactions like "happy" override it for a few seconds). */
export type CompanionActivity = "idle" | "listening" | "thinking" | "talking";

export interface CompanionApi {
  character: TutorCharacter;
  setCharacter: (c: TutorCharacter) => void;
  mood: CharacterMood;
  speaking: boolean;
  bubble: string | null;
  setActivity: (a: CompanionActivity) => void;
  say: (text: string | null) => void;
  /** Temporary mood + line, e.g. happy after a correct answer. */
  react: (mood: CharacterMood, line: string, ms?: number) => void;
  teachActive: boolean;
  setTeachActive: (v: boolean) => void;
  /** 1.3 language setting and the learner's last chat message (for "auto"). */
  language: TutorLanguage;
  setLanguage: (l: TutorLanguage) => void;
  noteUserMessage: (text: string) => void;
  lineLanguage: LineLanguage;
  /** Character line for an event in the current language, picked deterministically by `seed`. */
  line: (event: LineEvent, seed: number) => string;
}

const noop = () => {};
const DEFAULT_API: CompanionApi = {
  character: DEFAULT_CHARACTER, setCharacter: noop, mood: "idle", speaking: false, bubble: null,
  setActivity: noop, say: noop, react: noop, teachActive: false, setTeachActive: noop,
  language: "auto", setLanguage: noop, noteUserMessage: noop, lineLanguage: "english",
  line: (event, seed) => pickLine(DEFAULT_CHARACTER.personality, event, seed, DEFAULT_CHARACTER.name),
};
const Ctx = createContext<CompanionApi>(DEFAULT_API);
export const useCompanion = () => useContext(Ctx);

export const REACTION_MS = 3000;

/** Last sentence of a (markdown) answer, for the speech bubble. */
export function lastSentence(md: string, max = 140): string {
  const s = splitSentences(cleanForSpeech(md));
  const last = s[s.length - 1] ?? "";
  return last.length > max ? "…" + last.slice(last.length - max + 1) : last;
}

export function normalizeLanguage(l: unknown): TutorLanguage {
  return l === "english" || l === "hinglish" || l === "hindi" ? l : "auto";
}

export function CompanionProvider({ children, initialCharacter, initialLanguage }: { children: ReactNode; initialCharacter?: TutorCharacter; initialLanguage?: TutorLanguage }) {
  const [language, setLanguageState] = useState<TutorLanguage>(initialLanguage ?? "auto");
  const [lastUserText, setLastUserText] = useState<string>("");
  const langSet = useRef(false);
  const [character, setCharacterState] = useState<TutorCharacter>(initialCharacter ?? DEFAULT_CHARACTER);
  const [activity, setActivity] = useState<CompanionActivity>("idle");
  const [reaction, setReaction] = useState<CharacterMood | null>(null);
  const [bubble, setBubble] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState<boolean>(isSpeaking());
  const [teachActive, setTeachActive] = useState(false);
  const timer = useRef<number | null>(null);
  const userSet = useRef(false);

  useEffect(() => {
    if (initialCharacter) return;
    let alive = true;
    api
      .settings()
      .then((s) => {
        if (!alive) return;
        if (!userSet.current) setCharacterState(normalizeCharacter(s?.character));
        if (!langSet.current && initialLanguage == null) setLanguageState(normalizeLanguage(s?.language));
      })
      .catch(() => {}); // keep the default character offline/without backend
    return () => {
      alive = false;
    };
  }, [initialCharacter, initialLanguage]);

  useEffect(() => onSpeakingChange(setSpeaking), []);
  useEffect(() => () => { if (timer.current != null) window.clearTimeout(timer.current); }, []);

  const setCharacter = useCallback((c: TutorCharacter) => {
    userSet.current = true;
    setCharacterState(normalizeCharacter(c));
  }, []);
  const setLanguage = useCallback((l: TutorLanguage) => {
    langSet.current = true;
    setLanguageState(normalizeLanguage(l));
  }, []);
  const noteUserMessage = useCallback((t: string) => setLastUserText(t), []);
  const lineLanguage = resolveLineLanguage(language, lastUserText);
  const line = useCallback(
    (event: LineEvent, seed: number) => pickLine(character.personality, event, seed, character.name, lineLanguage),
    [character, lineLanguage],
  );
  const say = useCallback((t: string | null) => setBubble((b) => (b === t ? b : t)), []);
  const react = useCallback((m: CharacterMood, line: string, ms = REACTION_MS) => {
    setReaction(m);
    setBubble(line);
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setReaction(null);
    }, ms);
  }, []);

  const mood: CharacterMood =
    reaction ?? (speaking || activity === "talking" ? "talking" : activity === "thinking" ? "thinking" : activity === "listening" ? "listening" : "idle");

  const value = useMemo<CompanionApi>(
    () => ({
      character, setCharacter, mood, speaking: speaking || activity === "talking", bubble, setActivity, say, react, teachActive, setTeachActive,
      language, setLanguage, noteUserMessage, lineLanguage, line,
    }),
    [character, setCharacter, mood, speaking, activity, bubble, say, react, teachActive, language, setLanguage, noteUserMessage, lineLanguage, line],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function CompanionPanel({ onOpenChat, compact = false }: { onOpenChat: () => void; compact?: boolean }) {
  const c = useCompanion();
  const [open, setOpen] = useState(true);
  const text = c.bubble ?? c.line("greeting", 0);
  if (!open) {
    return (
      <aside className="companion collapsed" aria-label="Tutor companion">
        <button type="button" className="companion-toggle" onClick={() => setOpen(true)} aria-expanded="false">Show {c.character.name}</button>
      </aside>
    );
  }
  if (compact) {
    // Small docked avatar (no speech bubble) so it never covers wide content such as the visualization player.
    return (
      <aside className="companion compact" aria-label="Tutor companion" data-testid="companion-compact">
        <button type="button" className="companion-avatar" onClick={onOpenChat} title={text} aria-label={`Open tutor chat with ${c.character.name}. ${text}`}>
          <Avatar character={c.character} mood={c.mood} speaking={c.speaking} size={84} />
        </button>
      </aside>
    );
  }
  return (
    <aside className="companion" aria-label="Tutor companion">
      <p className="companion-bubble" data-testid="avatar-bubble" lang={c.lineLanguage === "english" ? "en" : "hi"} aria-live="polite">{text}</p>
      <button type="button" className="companion-avatar" onClick={onOpenChat} title={`Chat with ${c.character.name}`} aria-label={`Open tutor chat with ${c.character.name}`}>
        <Avatar character={c.character} mood={c.mood} speaking={c.speaking} size={160} />
      </button>
      <button type="button" className="companion-toggle" onClick={() => setOpen(false)} aria-expanded="true">Hide</button>
    </aside>
  );
}
