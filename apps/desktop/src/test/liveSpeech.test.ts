import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Settings } from "../api/contract";
import { findSpoken } from "../lib/readAlong";
import { liveSpeech, pauseReading, resetVoiceCache, resumeReading, setReadSpeed, stop } from "../lib/voice";
import { greeting, speechThreshold, thinkingLine } from "../lib/useTutorCall";

const spoken: { text: string; voice_id: string; rate?: number }[] = [];
const players: { onended?: () => void; playbackRate?: number; playing?: boolean }[] = [];
const auto = { voice_engine: "auto", voice_id: "", language: "auto" } as Partial<Settings>;
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  spoken.length = players.length = 0;
  resetVoiceCache();
  vi.stubGlobal("Audio", class { onended?: () => void; playbackRate = 1; playing = false; constructor() { players.push(this); } play() { this.playing = true; return Promise.resolve(); } pause() { this.playing = false; } removeAttribute() {} });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/voice/voices") return new Response(JSON.stringify({ piper: { available: true, voices: [{ id: "en_US-amy", name: "Amy", language: "en_US" }] },
      kokoro: { available: true, voices: [{ id: "kokoro-heart", name: "Heart", language: "en-us" }, { id: "kokoro-hindi-alpha", name: "Alpha", language: "hi" }] } }));
    spoken.push(JSON.parse(String(init?.body)));
    return new Response(new Blob(["wav"]));
  }));
});
afterEach(() => { stop(); vi.unstubAllGlobals(); });

it("speaks the first sentence before the answer is finished, and has the next one ready", async () => {
  const live = liveSpeech(auto);
  live.push("A variable is a box. ");
  await settle();
  expect(spoken.map((s) => s.text)).toEqual(["A variable is a box."]);
  expect(players.length).toBe(1);
  live.push("A variable is a box. You put a value in it, and you can take the value out again later [1]. यह आसान है। ");
  await settle();
  expect(players.length).toBe(1); // still playing the first
  expect(spoken[1]).toMatchObject({ text: "You put a value in it, and you can take the value out again later .", voice_id: "kokoro-heart" });
  const done = live.finish("A variable is a box. You put a value in it, and you can take the value out again later [1]. यह आसान है। ");
  for (let i = 0; i < 3; i++) { players[i].onended?.(); await settle(); }
  expect((await done).stopped).toBe(false);
  expect(spoken[2]).toMatchObject({ text: "यह आसान है।", voice_id: "kokoro-hindi-alpha" });
});

it("stop ends it at once, even while waiting for more text", async () => {
  const live = liveSpeech(auto);
  live.push("A variable is a box. ");
  await settle();
  const done = live.finish();
  stop();
  expect((await done).stopped).toBe(true);
  live.push("A variable is a box. This must never be heard by anyone, whatever happens next in the answer. ");
  await settle();
  expect(players.length).toBe(1);
});

it("the call greets and thinks in the learner's language, and hears a quiet microphone", () => {
  expect(greeting("Aiko", "auto")).toContain("Aiko");
  expect(greeting("Aiko", "hinglish")).toContain("क्या सीखें");
  expect(thinkingLine("लूप क्या है")).toContain("सोचने");
  expect(speechThreshold(0.001)).toBe(0.008);
  expect(speechThreshold(0.05)).toBe(0.02);
});

it("reading waits for the whole text, then starts at the top, with the opening already prepared", async () => {
  const live = liveSpeech(auto, undefined, { hold: true });
  live.push("A variable is a box. ");
  await settle();
  expect(spoken.length).toBe(1); // prepared
  expect(players.length).toBe(0); // but silent until the learner can see all of it
  const done = live.finish("A variable is a box. You put a value in it.");
  await settle();
  expect(players.length).toBe(1);
  players[0].onended?.(); await settle(); players[1].onended?.();
  expect((await done).stopped).toBe(false);
});

it("speed and pause apply to the sentence being read, and speed to the next one", async () => {
  setReadSpeed(1);
  const live = liveSpeech(auto);
  live.push("A variable is a box. ");
  await settle();
  setReadSpeed(1.5);
  expect(players[0].playbackRate).toBe(1.5);
  pauseReading();
  expect(players[0].playing).toBe(false);
  resumeReading();
  expect(players[0].playing).toBe(true);
  void live.finish("A variable is a box. You put a value in it.");
  await settle();
  expect(spoken[1].rate! / spoken[0].rate!).toBeCloseTo(1.5); // the learner's own voice speed still counts
  setReadSpeed(1.15);
});

it("finds the sentence being read inside formatted text", () => {
  const box = document.createElement("div");
  box.innerHTML = "<p>First one. A <strong>loop</strong>, repeats <code>work</code>!</p>";
  expect(findSpoken(box, "A loop, repeats work!")?.toString()).toBe("A loop, repeats work");
  expect(findSpoken(box, "Not in the answer")).toBeNull();
});
