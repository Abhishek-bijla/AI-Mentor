import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VOICE_PRESETS, type Settings } from "../api/contract";
import {
  setReadSpeed,
  applyPreset,
  applySlider,
  chunkText,
  cleanForSpeech,
  resetVoiceCache,
  speak,
  splitSentences,
  stop,
  voiceSettingsOf,
} from "../lib/voice";

describe("cleanForSpeech", () => {
  it("strips markdown, code blocks, links and list markers", () => {
    const md = [
      "# Loops",
      "A **for** loop repeats _work_ with `range`.",
      "",
      "```python",
      "for i in range(3):",
      "    print(i)",
      "```",
      "- first [item](docs/x.md)",
      "1. second *step*",
      "> quoted my_var_name",
    ].join("\n");
    const out = cleanForSpeech(md);
    expect(out).not.toMatch(/[`*#]|```|print\(i\)|docs\/x\.md/);
    expect(out).toContain("Loops.");
    expect(out).toContain("A for loop repeats work with range.");
    expect(out).toContain("first item");
    expect(out).toContain("second step");
    expect(out).toContain("quoted my");
  });
  it("drops an unterminated code fence", () => {
    expect(cleanForSpeech("Look:\n```\nx = 1")).toBe("Look:");
  });
});

describe("sentence splitting and chunking", () => {
  it("splits at sentence boundaries and newlines", () => {
    expect(splitSentences("Hi there! How are you? Fine.\nNext line")).toEqual(["Hi there!", "How are you?", "Fine.", "Next line"]);
  });
  it("chunks to <= max chars without cutting sentences when possible", () => {
    const s = "This is one sentence. ".repeat(200).trim(); // ~4400 chars
    const chunks = chunkText(s, 2000);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(2000);
      expect(c.endsWith(".")).toBe(true);
    }
    expect(chunks.join(" ")).toBe(s);
  });
  it("splits an overlong sentence at spaces", () => {
    const long = Array.from({ length: 600 }, () => "word").join(" "); // 2999 chars, no period
    const chunks = chunkText(long, 2000);
    expect(chunks.length).toBe(2);
    expect(chunks.every((c) => c.length <= 2000 && !c.startsWith(" "))).toBe(true);
  });
});

describe("presets", () => {
  const base = { voice_preset: "calm_friend" as const, voice_rate: 0.9, voice_pitch: 1 };
  it("choosing a preset sets rate and pitch", () => {
    const s = applyPreset(base, "cheerful_anime");
    expect(s).toEqual({ voice_preset: "cheerful_anime", voice_rate: VOICE_PRESETS.cheerful_anime.rate, voice_pitch: VOICE_PRESETS.cheerful_anime.pitch });
    expect(applyPreset({ ...s, voice_rate: 1.7 }, "custom")).toEqual({ ...s, voice_rate: 1.7, voice_preset: "custom" });
  });
  it("editing a slider switches to custom", () => {
    expect(applySlider(base, "voice_rate", 1.5)).toEqual({ voice_preset: "custom", voice_rate: 1.5, voice_pitch: 1 });
    expect(applySlider(base, "voice_pitch", 0.3).voice_preset).toBe("custom");
    expect(applySlider(base, "voice_rate", 0.9).voice_preset).toBe("calm_friend");
  });
  it("fills defaults for missing voice settings", () => {
    const v = voiceSettingsOf({ tts_enabled: true } as Partial<Settings>);
    expect(v).toMatchObject({ tts_enabled: true, voice_engine: "auto", voice_preset: "calm_friend", voice_rate: 0.9, voice_pitch: 1 });
    expect(voiceSettingsOf({ voice_rate: 9, voice_pitch: -1 } as Partial<Settings>)).toMatchObject({ voice_rate: 2, voice_pitch: 0 });
  });
});

describe("speak()", () => {
  const spoken: { text: string; rate: number; pitch: number; voice: unknown }[] = [];
  const localVoice = { name: "Local A", voiceURI: "a", lang: "en-US", localService: true, default: true };
  const netVoice = { name: "Cloud B", voiceURI: "b", lang: "en-US", localService: false, default: false };
  beforeEach(() => {
    spoken.length = 0;
    setReadSpeed(1);
    resetVoiceCache();
    class Utt {
      text: string; rate = 1; pitch = 1; voice: unknown = null; lang = "";
      onend: (() => void) | null = null; onerror: (() => void) | null = null;
      constructor(t: string) { this.text = t; }
    }
    vi.stubGlobal("SpeechSynthesisUtterance", Utt);
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => [netVoice, localVoice],
        cancel: vi.fn(),
        speak: (u: Utt) => { spoken.push({ text: u.text, rate: u.rate, pitch: u.pitch, voice: u.voice }); u.onend?.(); },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
  });
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    stop();
    cleanups.splice(0).forEach((f) => f());
    vi.unstubAllGlobals();
    delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  });

  it("browser engine uses only local voices, per sentence, with rate and pitch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await speak("**Hi!** Let's `go`.\n```\ncode()\n```", { voice_engine: "browser", voice_rate: 1.2, voice_pitch: 1.4, voice_id: "Cloud B" } as Partial<Settings>);
    expect(r.engine).toBe("browser");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(spoken.map((s) => s.text)).toEqual(["Hi!", "Let's go."]);
    expect(spoken.every((s) => s.voice === localVoice && s.rate === 1.2 && s.pitch === 1.4)).toBe(true);
  });

  it("auto engine uses Piper when available and plays wav chunks", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/voice/voices") return new Response(JSON.stringify({ piper: { available: true, voices: [{ id: "en_US-amy", name: "Amy", language: "en_US" }] } }));
      return new Response(new Blob(["RIFF"], { type: "audio/wav" }), { status: 200 });
    }));
    const created: string[] = [];
    const revoked: string[] = [];
    const orig = { c: URL.createObjectURL, r: URL.revokeObjectURL };
    URL.createObjectURL = () => { const u = "blob:x" + created.length; created.push(u); return u; };
    URL.revokeObjectURL = (u: string) => { revoked.push(u); };
    cleanups.push(() => { URL.createObjectURL = orig.c; URL.revokeObjectURL = orig.r; });
    class FakeAudio {
      onended: (() => void) | null = null; onerror: (() => void) | null = null;
      constructor(public src: string) {}
      play() { setTimeout(() => this.onended?.(), 0); return Promise.resolve(); }
      pause() {}
      removeAttribute() {}
    }
    vi.stubGlobal("Audio", FakeAudio);
    const long = "Sentence number one is here. ".repeat(100).trim(); // ~2900 chars -> 2 chunks
    const r = await speak(long, { voice_engine: "auto", voice_id: "en_US-amy", voice_rate: 0.9 } as Partial<Settings>);
    expect(r.engine).toBe("piper");
    const speakCalls = calls.filter((c) => c.url === "/api/voice/speak");
    expect(speakCalls.length).toBe(2);
    for (const c of speakCalls) {
      const b = c.body as { text: string; voice_id: string; rate: number };
      expect(b.text.length).toBeLessThanOrEqual(2000);
      expect(b.voice_id).toBe("en_US-amy");
      expect(b.rate).toBe(0.9);
    }
    expect(revoked.sort()).toEqual(created.sort());
    expect(spoken.length).toBe(0);
  });

  it("Kokoro: Hindi sentences use a Hindi Kokoro voice when the pack has one; English keeps the English voice", async () => {
    const calls: { voice_id: string; text: string }[] = [];
    const catalog = (hindi: boolean) => ({
      piper: { available: true, voices: [{ id: "hi_IN-pratham-medium", name: "Pratham", language: "hi_IN" }] },
      kokoro: { available: true, voices: [
        { id: "kokoro-heart", name: "Heart", language: "en-us" },
        ...(hindi ? [{ id: "kokoro-hindi-alpha", name: "Alpha · Hindi", language: "hi" }] : []),
      ] },
    });
    let withHindi = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/voice/voices") return new Response(JSON.stringify(catalog(withHindi)));
      calls.push(JSON.parse(String(init?.body)));
      return new Response(new Blob(["RIFF"], { type: "audio/wav" }), { status: 200 });
    }));
    const orig = { c: URL.createObjectURL, r: URL.revokeObjectURL };
    URL.createObjectURL = () => "blob:k";
    URL.revokeObjectURL = () => {};
    cleanups.push(() => { URL.createObjectURL = orig.c; URL.revokeObjectURL = orig.r; });
    class FakeAudio {
      onended: (() => void) | null = null; onerror: (() => void) | null = null; onplaying: (() => void) | null = null;
      constructor(public src: string) {}
      play() { setTimeout(() => { this.onplaying?.(); this.onended?.(); }, 0); return Promise.resolve(); }
      pause() {}
      removeAttribute() {}
    }
    vi.stubGlobal("Audio", FakeAudio);
    const text = "A loop repeats code. देखो, loop एक काम को बार-बार दोहराता है।";
    await speak(text, { voice_engine: "kokoro", voice_id: "kokoro-heart" } as Partial<Settings>);
    expect(calls.map((c) => c.voice_id)).toEqual(["kokoro-heart", "kokoro-hindi-alpha"]);
    // Pack without Hindi voices: Hindi falls back to the Piper Hindi voice, never to an English voice.
    calls.length = 0;
    withHindi = false;
    resetVoiceCache();
    await speak(text, { voice_engine: "kokoro", voice_id: "kokoro-heart" } as Partial<Settings>);
    expect(calls.map((c) => c.voice_id)).toEqual(["kokoro-heart", "hi_IN-pratham-medium"]);
  });

  it("falls back to browser voices when Piper answers voice_unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/voice/voices") return new Response(JSON.stringify({ piper: { available: false, voices: [] } }));
      return new Response(JSON.stringify({ error: { code: "voice_unavailable", message: "no piper" } }), { status: 503 });
    }));
    const r = await speak("Hello there.", { voice_engine: "piper" } as Partial<Settings>);
    expect(r.engine).toBe("browser");
    expect(r.detail).toMatch(/Piper is not installed/);
    expect(spoken.map((s) => s.text)).toEqual(["Hello there."]);
  });
});
