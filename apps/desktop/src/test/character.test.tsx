import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CharacterMood, Progress, SkillSummary, TutorCharacter } from "../api/contract";
import { Avatar, avatarLabel } from "../components/Avatar";
import { CompanionPanel, CompanionProvider, lastSentence, useCompanion } from "../components/Companion";
import { GameProvider, Hud } from "../components/Hud";
import { SkillTree } from "../components/SkillTree";
import { ToastProvider } from "../components/Toast";
import { ACCESSORIES, CHARACTER_PRESETS, DEFAULT_CHARACTER, HAIR_STYLES, matchingVoice, normalizeCharacter, randomizeCharacter } from "../lib/character";
import { CHARACTER_LINES, pickLine } from "../lib/characterLines";
import { speak, stop } from "../lib/voice";
import { CharacterStudio } from "../screens/CharacterStudio";

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe("Avatar", () => {
  it("renders every hair style × accessory without throwing", () => {
    for (const hair_style of HAIR_STYLES) {
      for (const accessory of ACCESSORIES) {
        const ch: TutorCharacter = { ...DEFAULT_CHARACTER, hair_style, accessory };
        const { unmount, container } = render(<Avatar character={ch} mood="idle" />);
        expect(container.querySelector(".hair-back")).toBeTruthy();
        expect(container.querySelector(".hair-front")).toBeTruthy();
        if (accessory !== "none") expect(container.querySelector(`.acc-${accessory.replace("_", "-")}`)).toBeTruthy();
        unmount();
      }
    }
  });

  it("mood changes the aria-label and expression classes", () => {
    const ch = CHARACTER_PRESETS[0];
    const { rerender } = render(<Avatar character={ch} mood="idle" />);
    const svg = () => screen.getByTestId("avatar");
    expect(svg().getAttribute("aria-label")).toBe("Aiko, calm friend, idle");
    const cases: [CharacterMood, string, string][] = [
      ["thinking", "eyes-look_up", "mouth-flat"],
      ["happy", "eyes-happy", "mouth-big_smile"],
      ["encouraging", "eyes-open", "mouth-soft_smile"],
      ["surprised", "eyes-surprised", "mouth-o"],
      ["listening", "eyes-open", "mouth-neutral"],
    ];
    for (const [mood, eyes, mouth] of cases) {
      rerender(<Avatar character={ch} mood={mood} />);
      expect(svg().getAttribute("aria-label")).toBe(avatarLabel(ch, mood));
      expect(svg().getAttribute("class")).toContain(`mood-${mood}`);
      expect(svg().querySelector(`.${eyes}`)).toBeTruthy();
      expect(svg().querySelector(`.${mouth}`)).toBeTruthy();
    }
    expect(svg().querySelector(".av-sparkles")).toBeNull();
    rerender(<Avatar character={ch} mood="happy" />);
    expect(svg().querySelector(".av-sparkles")).toBeTruthy();
    rerender(<Avatar character={ch} mood="thinking" />);
    expect(svg().querySelector(".av-thought")).toBeTruthy();
    rerender(<Avatar character={ch} mood="talking" speaking />);
    expect(svg().querySelector(".av-mouth-talk")).toBeTruthy();
    rerender(<Avatar character={ch} mood="talking" speaking={false} />);
    expect(svg().querySelector(".av-mouth-talk")).toBeNull();
  });
});

describe("character data", () => {
  it("normalizes bad input and randomizes deterministically with an injected rng", () => {
    expect(normalizeCharacter(undefined)).toEqual(DEFAULT_CHARACTER);
    expect(normalizeCharacter({ name: "  Zed  ", hair_color: "red", accessory: "cape" as never })).toMatchObject({ name: "Zed", hair_color: DEFAULT_CHARACTER.hair_color, accessory: "none" });
    const r = randomizeCharacter(DEFAULT_CHARACTER, () => 0.99);
    expect(r.name).toBe("Aiko");
    expect(r.hair_style).toBe("bob");
  });
  it("suggests matching voices", () => {
    expect(matchingVoice("cheerful")).toMatchObject({ voice_preset: "cheerful_anime", voice_rate: 1.1, voice_pitch: 1.45 });
    expect(matchingVoice("playful_rival").voice_preset).toBe("energetic_coach");
    expect(matchingVoice("cool_senpai").voice_preset).toBe("storyteller");
    expect(matchingVoice("shy_genius")).toMatchObject({ voice_rate: 0.9, voice_pitch: 1.2 });
  });
});

describe("characterLines", () => {
  it("has 3–4 lines per personality per event and picks deterministically", () => {
    for (const byEvent of Object.values(CHARACTER_LINES)) {
      for (const lines of Object.values(byEvent)) expect(lines.length >= 3 && lines.length <= 4).toBe(true);
    }
    expect(pickLine("calm_friend", "incorrect", 0)).toBe("That's okay, mistakes help us learn. Want a hint?");
    expect(pickLine("cheerful", "correct", 0)).toBe("Yatta! You got it!");
    expect(pickLine("playful_rival", "correct", 4)).toBe("Not bad… but can you beat it without hints?");
    expect(pickLine("cheerful", "correct", 17)).toBe(pickLine("cheerful", "correct", 17));
    expect(pickLine("calm_friend", "greeting", 0, "Aiko")).toContain("Aiko");
  });
  it("lastSentence returns the final plain sentence", () => {
    expect(lastSentence("First **one**. Then `two`!")).toBe("Then two!");
  });
});

describe("Character studio", () => {
  it("sends the character in PUT /api/settings and offers the matching voice", async () => {
    const puts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        puts.push(body);
        return new Response(JSON.stringify({ ...body }));
      }
      return new Response(JSON.stringify({ character: DEFAULT_CHARACTER }));
    }));
    render(<CompanionProvider initialCharacter={DEFAULT_CHARACTER}><CharacterStudio /></CompanionProvider>);
    expect(screen.getByTestId("character-studio")).toBeTruthy();
    fireEvent.click(screen.getByTestId("character-preset-Haru"));
    fireEvent.change(screen.getByTestId("character-name"), { target: { value: "Hana" } });
    await act(async () => fireEvent.click(screen.getByTestId("character-save")));
    expect(puts[0]).toEqual({ character: { ...CHARACTER_PRESETS[1], name: "Hana" } });
    await act(async () => fireEvent.click(screen.getByTestId("character-voice")));
    expect(puts[1]).toEqual({ voice_preset: "cheerful_anime", voice_rate: 1.1, voice_pitch: 1.45 });
  });
});

describe("Companion moods", () => {
  it("voice start/end toggles talking", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}))));
    class Utt { onend: (() => void) | null = null; onerror: (() => void) | null = null; rate = 1; pitch = 1; voice: unknown; lang = ""; constructor(public text: string) {} }
    vi.stubGlobal("SpeechSynthesisUtterance", Utt);
    const pending: Utt[] = [];
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: { getVoices: () => [{ name: "L", voiceURI: "l", lang: "en", localService: true, default: true }], cancel: vi.fn(), speak: (u: Utt) => pending.push(u), addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    render(<CompanionProvider initialCharacter={DEFAULT_CHARACTER}><CompanionPanel onOpenChat={() => {}} /></CompanionProvider>);
    const label = () => screen.getByTestId("avatar").getAttribute("aria-label");
    expect(label()).toBe("Aiko, calm friend, idle");
    let done!: Promise<unknown>;
    await act(async () => {
      done = speak("Hello there.", { voice_engine: "browser" });
      await Promise.resolve();
    });
    expect(label()).toBe("Aiko, calm friend, talking");
    expect(screen.getByTestId("avatar").querySelector(".av-mouth-talk")).toBeTruthy();
    await act(async () => {
      pending.forEach((u) => u.onend?.());
      await done;
    });
    expect(label()).toBe("Aiko, calm friend, idle");
    delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  });

  it("reacts with a temporary mood and bubble line, then returns to idle", async () => {
    vi.useFakeTimers();
    let api: ReturnType<typeof useCompanion> | null = null;
    function Grab() {
      api = useCompanion();
      return null;
    }
    render(<CompanionProvider initialCharacter={CHARACTER_PRESETS[1]}><Grab /><CompanionPanel onOpenChat={() => {}} /></CompanionProvider>);
    act(() => api!.react("happy", pickLine("cheerful", "correct", 0)));
    expect(screen.getByTestId("avatar").getAttribute("aria-label")).toBe("Haru, cheerful, happy");
    expect(screen.getByTestId("avatar-bubble").textContent).toBe("Yatta! You got it!");
    act(() => api!.setActivity("thinking"));
    expect(screen.getByTestId("avatar").getAttribute("aria-label")).toBe("Haru, cheerful, happy");
    act(() => vi.advanceTimersByTime(3100));
    expect(screen.getByTestId("avatar").getAttribute("aria-label")).toBe("Haru, cheerful, thinking");
    vi.useRealTimers();
  });
});

describe("HUD and skill-tree badges", () => {
  const progress: Progress = { xp_total: 125, level: 2, level_floor_xp: 100, next_level_xp: 300, skills: [], recent_xp: [], speed: [],
    quests: [{ id: "a", title: "A", progress: 1, target: 1, done: true }, ...["b", "c", "d"].map((id) => ({ id, title: id, progress: 0, target: 1, done: false }))],
    attempts_total: 3, accuracy: 1, reviews_due: 2, error_breakdown: [] };
  it("shows level, XP, quests and reviews due", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(progress))));
    render(<ToastProvider><CompanionProvider initialCharacter={DEFAULT_CHARACTER}><GameProvider><Hud /></GameProvider></CompanionProvider></ToastProvider>);
    await waitFor(() => expect(screen.getByTestId("hud").textContent).toContain("Lv 2"));
    const t = screen.getByTestId("hud").textContent ?? "";
    expect(t).toContain("125 / 300 XP");
    expect(t).toContain("Quests 1/4");
    expect(screen.getByRole("button", { name: /Reviews due: 2/ })).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("125");
  });
  it("draws crown, star and ring badges, and the tree scales to its container", () => {
    const mk = (id: string, state: SkillSummary["state"], passes = 0): SkillSummary => ({ id, name: id, description: "", domain: "python", prerequisites: [], state, xp: 0,
      exercises_total: 1, exercises_solved: 0, mastery: { fresh_unaided_passes: passes, required_passes: 3, delayed_recall_passed: false } });
    const { container } = render(<SkillTree skills={[mk("m", "mastered"), mk("p", "proficient"), mk("u", "unlocked", 1), mk("l", "locked")]} onSelect={() => {}} />);
    expect(screen.getByTestId("skill-m").querySelector('[data-badge="crown"]')).toBeTruthy();
    expect(screen.getByTestId("skill-p").querySelector('[data-badge="star"]')).toBeTruthy();
    expect(screen.getByTestId("skill-u").querySelector('[data-badge="ring"]')?.textContent).toBe("1/3");
    expect(screen.getByTestId("skill-l").querySelector("[data-badge]")).toBeNull();
    const svg = container.querySelector("svg.skill-tree") as SVGElement;
    expect(svg.getAttribute("width")).toBeNull();
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMinYMin meet");
    expect(svg.style.width).toBe("100%");
  });
});
