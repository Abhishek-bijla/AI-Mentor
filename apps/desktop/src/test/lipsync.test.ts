import { describe, expect, it } from "vitest";
import { bandEnergies, CLOSED, mouthScale, smoothVisemes, visemesFrom, type Visemes } from "../lib/lipsync";
import vowels from "./fixtures/vowels.json";

type Sample = { db: number[]; level: number };
const shape = (s: Sample): Visemes => visemesFrom(bandEnergies(Float32Array.from(s.db), vowels.sampleRate, vowels.fftSize), s.level);
const top = (v: Visemes) => (["aa", "ih", "ou", "ee", "oh"] as const).reduce((a, b) => (v[b] > v[a] ? b : a));

describe("audio-driven lip-sync on synthesized vowels (formant model, same FFT as the browser analyser)", () => {
  it("'aa' (F1 750 / F2 1200) opens the jaw", () => {
    const v = shape(vowels.aa);
    expect(top(v)).toBe("aa");
    expect(mouthScale(v).h).toBeGreaterThan(mouthScale(shape(vowels.ee)).h);
  });
  it("'ee' (F1 280 / F2 2300) spreads the lips", () => {
    const v = shape(vowels.ee);
    expect(top(v)).toBe("ee");
    expect(mouthScale(v).w).toBeGreaterThan(0.116);
  });
  it("'oo' (F1 300 / F2 870) rounds the lips", () => {
    const v = shape(vowels.oo);
    expect(top(v)).toBe("ou");
    expect(mouthScale(v).w).toBeLessThan(0.116);
  });
  it("'s' keeps the teeth nearly together", () => {
    const s = shape(vowels.s), a = shape(vowels.aa);
    expect(s.open).toBeLessThan(a.open * 0.5);
    expect(mouthScale(s).h).toBeLessThan(mouthScale(a).h);
  });
  it("silence closes the lips", () => expect(shape(vowels.silence)).toEqual(CLOSED));
  it("opens fast and closes slower (no flicker)", () => {
    const open = { aa: 1, ih: 0, ou: 0, ee: 0, oh: 0, open: 1 };
    const up = smoothVisemes(CLOSED, open);
    const down = smoothVisemes(open, CLOSED);
    expect(up.aa).toBeGreaterThan(1 - down.aa);
  });
});
