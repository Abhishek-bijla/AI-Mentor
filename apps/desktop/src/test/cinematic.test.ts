import { describe, expect, it } from "vitest";
import type { Model3dFrame, Model3dPart } from "../api/contract";
import {
  closeness, DIM, explodeFor, explodeMoves, heroAt, inSilentBeat, LAND_AT, partDelays, shapedMove, soundKindFor,
} from "../viz/cinematic";
import { VOICES } from "../viz/sfx";

const f = (exploded: number, extra: Partial<Model3dFrame> = {}) => ({ exploded, ...extra }) as Model3dFrame;
const part = (id: string, explode: number[], material?: Record<string, number>) =>
  ({ id, name: id, explode, material }) as unknown as Model3dPart;

describe("shaped moves (ease, anticipation, late settle)", () => {
  it("starts at 0, ends exactly at 1, pulls back first, lands past 1 then settles", () => {
    expect(shapedMove(0)).toBe(0);
    expect(shapedMove(1)).toBeCloseTo(1, 10);
    expect(shapedMove(0.08)).toBeLessThan(0); // anticipation: a small pull back
    expect(shapedMove(0.08)).toBeGreaterThan(-0.1);
    expect(shapedMove(LAND_AT)).toBeGreaterThan(1); // overshoot on contact
    expect(shapedMove(0.95)).toBeLessThan(shapedMove(LAND_AT)); // then settles
  });
  it("is never one steady speed: slow at the ends of travel, fast in the middle", () => {
    const v = (p: number) => (shapedMove(p + 0.01) - shapedMove(p)) / 0.01;
    expect(v(0.49)).toBeGreaterThan(v(0.2) * 3);
    expect(v(0.49)).toBeGreaterThan(v(0.78) * 3);
  });
  it("finds explode moves and staggers parts so far-travelling parts land later", () => {
    const frames = [f(0), f(0), f(0.5), f(1), f(1), f(0.5), f(0)];
    expect(explodeMoves(frames)).toEqual([{ start: 1, end: 3, from: 0, to: 1 }, { start: 4, end: 6, from: 1, to: 0 }]);
    const d = partDelays([part("near", [0, 0.2, 0]), part("far", [0, 2, 0])]);
    expect(d.get("far")!).toBeGreaterThan(d.get("near")!);
    const moves = explodeMoves(frames);
    const near = explodeFor(frames, moves, 2.0, d.get("near")!).value; // half-way through the move
    const far = explodeFor(frames, moves, 2.0, d.get("far")!).value;
    expect(near).toBeGreaterThan(far); // the tail is behind
    expect(explodeFor(frames, moves, 3, d.get("far")!).value).toBeCloseTo(1, 6); // everyone home at the end
  });
});

describe("hero, camera and sound direction", () => {
  it("hero is the focus part, else the first caption part", () => {
    const frames = [f(0, { focus: "lens" }), f(0, { caption_parts: ["iris", "pupil"] }), f(0)];
    expect([heroAt(frames, 0), heroAt(frames, 1), heroAt(frames, 2)]).toEqual(["lens", "iris", null]);
  });
  it("camera goes from wide (0) to closest (1) across the steps", () => {
    expect(closeness([0, 12, 24], 0)).toBe(0);
    expect(closeness([0, 12, 24], 13)).toBe(0.5);
    expect(closeness([0, 12, 24], 30)).toBe(1);
  });
  it("other lights at least twice as dark as the hero", () => expect(DIM).toBeLessThanOrEqual(0.5));
  it("silence just before the payoff step", () => {
    expect(inSilentBeat([0, 12, 48], 44)).toBe(true);
    expect(inSilentBeat([0, 12, 48], 48)).toBe(false);
    expect(inSilentBeat([0, 12, 48], 20)).toBe(false);
  });
  it("sound matches the material", () => {
    expect(soundKindFor(part("a", [0, 0, 0], { metalness: 0.9 }))).toBe("metal");
    expect(soundKindFor(part("b", [0, 0, 0], { metalness: 0, opacity: 0.35 }))).toBe("glass");
    expect(soundKindFor(part("c", [0, 0, 0], { metalness: 0 }))).toBe("soft");
    expect(VOICES.glass.partials[0][0]).toBeGreaterThan(VOICES.metal.partials[0][0]);
    expect(VOICES.soft.partials[0][0]).toBeLessThan(200);
  });
});
