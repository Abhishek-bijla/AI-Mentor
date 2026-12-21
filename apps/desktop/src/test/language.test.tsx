import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Settings, VoiceCatalog } from "../api/contract";
import { CHARACTER_LINES, HINDI_LINES, HINGLISH_LINES, pickLine, resolveLineLanguage } from "../lib/characterLines";
import { isDevanagari, piperSegments, pickVoiceForSentence } from "../lib/voice";
import { CompanionPanel, CompanionProvider, useCompanion } from "../components/Companion";
import { DEFAULT_CHARACTER } from "../lib/character";
import { Settings as SettingsScreen } from "../screens/Settings";

afterEach(() => vi.unstubAllGlobals());

const voice = (name: string, lang: string, extra: Partial<SpeechSynthesisVoice> = {}) =>
  ({ name, voiceURI: name, lang, localService: true, default: false, ...extra }) as SpeechSynthesisVoice;

const HI = "यह एक वाक्य है।";
const HINGLISH = "Loop kya hai, samajh aaya?";
const EN = "A loop repeats code.";

describe("pickVoiceForSentence", () => {
  const piper: VoiceCatalog = { piper: { available: true, voices: [
    { id: "en_US-amy-medium", name: "Amy", language: "en_US" },
    { id: "hi_IN-pratham-medium", name: "Pratham", language: "hi_IN" },
  ] } };
  const s = (x: Partial<Settings>) => x as Partial<Settings>;

  it("detects Devanagari", () => {
    expect(isDevanagari(HI)).toBe(true);
    expect(isDevanagari(HINGLISH)).toBe(false);
  });

  it("Piper: Hindi voice for Devanagari, chosen voice otherwise", () => {
    const set = s({ voice_id: "en_US-amy-medium", language: "auto" });
    expect(pickVoiceForSentence(HI, set, piper, []).piperVoice).toBe("hi_IN-pratham-medium");
    expect(pickVoiceForSentence(HINGLISH, set, piper, []).piperVoice).toBe("en_US-amy-medium");
    expect(pickVoiceForSentence(EN, set, piper, []).piperVoice).toBe("en_US-amy-medium");
    const noHindi: VoiceCatalog = { piper: { available: true, voices: [piper.piper.voices[0]] } };
    const r = pickVoiceForSentence(HI, s({ voice_id: "" }), noHindi, []);
    expect(r).toMatchObject({ hindi: true, missingHindiPiper: true, piperVoice: "" });
  });

  it("Browser: hi voice for Devanagari; en-IN for Hinglish when no voice is chosen; only local voices", () => {
    const us = voice("US", "en-US", { default: true });
    const india = voice("India", "en-IN");
    const hindi = voice("Hindi", "hi-IN");
    const cloudHindi = voice("Cloud Hindi", "hi-IN", { localService: false });
    const all = [cloudHindi, us, india, hindi];
    expect(pickVoiceForSentence(HI, s({ language: "auto" }), null, all).browserVoice).toBe(hindi);
    expect(pickVoiceForSentence(HINGLISH, s({ language: "hinglish", voice_id: "" }), null, all).browserVoice).toBe(india);
    expect(pickVoiceForSentence(EN, s({ language: "auto", voice_id: "" }), null, all).browserVoice).toBe(india);
    expect(pickVoiceForSentence(EN, s({ language: "english", voice_id: "" }), null, all).browserVoice).toBe(us);
    expect(pickVoiceForSentence(HINGLISH, s({ language: "hinglish", voice_id: "US" }), null, all).browserVoice).toBe(us);
    // No local Hindi voice: default voice still speaks it and the gap is flagged.
    const r = pickVoiceForSentence(HI, s({ language: "hindi" }), null, [cloudHindi, us]);
    expect(r.browserVoice).toBe(us);
    expect(r.missingHindiBrowser).toBe(true);
  });

  it("groups Piper requests by voice", () => {
    const segs = piperSegments([EN, "Second one.", HI, "Back to English."], (x) => (isDevanagari(x) ? "hi" : "en"));
    expect(segs).toEqual([
      { text: `${EN} Second one.`, voiceId: "en" },
      { text: HI, voiceId: "hi" },
      { text: "Back to English.", voiceId: "en" },
    ]);
  });
});

describe("character lines by language", () => {
  it("has 3 Hinglish and 3 Hindi lines per personality and event", () => {
    for (const table of [HINGLISH_LINES, HINDI_LINES]) {
      expect(Object.keys(table).sort()).toEqual(Object.keys(CHARACTER_LINES).sort());
      for (const byEvent of Object.values(table)) {
        for (const ev of ["greeting", "correct", "incorrect", "levelup"] as const) expect(byEvent[ev].length).toBe(3);
      }
    }
    for (const byEvent of Object.values(HINDI_LINES)) for (const lines of Object.values(byEvent)) for (const l of lines) expect(isDevanagari(l)).toBe(true);
  });

  it("resolves the language, including auto detection", () => {
    expect(resolveLineLanguage("english", "मुझे समझाओ")).toBe("english");
    expect(resolveLineLanguage("hinglish", "")).toBe("hinglish");
    expect(resolveLineLanguage("hindi", "hello")).toBe("hindi");
    expect(resolveLineLanguage("auto", "What is a loop?")).toBe("english");
    expect(resolveLineLanguage("auto", "Loop kaise kaam karta hai?")).toBe("hinglish");
    expect(resolveLineLanguage("auto", "Mujhe NAHI samajh aaya")).toBe("hinglish");
    expect(resolveLineLanguage("auto", "लूप क्या है?")).toBe("hindi");
    expect(resolveLineLanguage("auto", "This is a hairy chain")).toBe("english"); // whole words only
    expect(resolveLineLanguage(undefined, null)).toBe("english");
  });

  it("picks deterministically per language", () => {
    expect(pickLine("calm_friend", "correct", 0, "Aiko", "hinglish")).toBe("Bilkul sahi! Dekha, tum kar sakte ho.");
    expect(pickLine("calm_friend", "incorrect", 3, "Aiko", "hinglish")).toBe("Koi baat nahi, galti se hi seekhte hain. Ek hint chahiye?");
    expect(pickLine("calm_friend", "greeting", 0, "Aiko", "hinglish")).toBe("Hi! Main Aiko hoon. Aaj kya seekhna hai?");
    expect(pickLine("calm_friend", "correct", 0, "Aiko", "hindi")).toBe("बहुत बढ़िया! ऐसे ही चलते रहो।");
    expect(pickLine("cheerful", "correct", 0)).toBe("Yatta! You got it!");
  });

  it("companion greets in Hinglish after a Hinglish chat message (auto)", () => {
    let api: ReturnType<typeof useCompanion> | null = null;
    function Grab() {
      api = useCompanion();
      return null;
    }
    render(<CompanionProvider initialCharacter={DEFAULT_CHARACTER} initialLanguage="auto"><Grab /><CompanionPanel onOpenChat={() => {}} /></CompanionProvider>);
    expect(screen.getByTestId("avatar-bubble").textContent).toBe("Hi, I'm Aiko. Let's take it one small step at a time.");
    act(() => api!.noteUserMessage("Recursion kya hai?"));
    expect(screen.getByTestId("avatar-bubble").textContent).toBe("Hi! Main Aiko hoon. Aaj kya seekhna hai?");
    act(() => api!.noteUserMessage("नमस्ते"));
    expect(screen.getByTestId("avatar-bubble").textContent).toBe("नमस्ते! मैं Aiko हूँ। आज क्या सीखना है?");
  });
});

describe("Language picker", () => {
  it("saves the language with PUT /api/settings", async () => {
    const puts: Record<string, unknown>[] = [];
    const settings = { explanation_style: "simple", num_ctx: 4096, think_level: "low", tts_enabled: false, learner_name: "",
      voice_engine: "browser", voice_id: "", voice_preset: "calm_friend", voice_rate: 0.9, voice_pitch: 1, character: DEFAULT_CHARACTER, language: "auto" };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/settings" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        puts.push(body);
        return new Response(JSON.stringify({ ...settings, ...body }));
      }
      if (url === "/api/settings") return new Response(JSON.stringify(settings));
      if (url === "/api/voice/voices") return new Response(JSON.stringify({ piper: { available: false, voices: [] } }));
      return new Response(JSON.stringify([]));
    }));
    render(<CompanionProvider initialCharacter={DEFAULT_CHARACTER}><SettingsScreen health={null} healthError={null} /></CompanionProvider>);
    const select = (await screen.findByTestId("language")) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Auto (match how I write)", "English", "Hinglish (Roman Hindi + English)", "हिन्दी (Hindi)",
    ]);
    fireEvent.change(select, { target: { value: "hinglish" } });
    await act(async () => fireEvent.click(screen.getByText("Save settings")));
    await waitFor(() => expect(puts.length).toBe(1));
    expect(puts[0].language).toBe("hinglish");
    expect(puts[0]).not.toHaveProperty("character");
    await waitFor(() => expect(screen.getByTestId("hindi-voice-note").textContent).toContain("Install a Hindi voice"));
  });
});
