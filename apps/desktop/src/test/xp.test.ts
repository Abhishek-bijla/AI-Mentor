import { describe, expect, it } from "vitest";
import { levelThreshold, xpBar } from "../lib/xp";

describe("XP math", () => {
  it("level thresholds follow 100*L*(L-1)/2", () => {
    expect([1, 2, 3, 4].map(levelThreshold)).toEqual([0, 100, 300, 600]);
  });
  it("computes progress within a level", () => {
    expect(xpBar(150, 100, 300)).toEqual({ inLevel: 50, span: 200, remaining: 150, fraction: 0.25 });
  });
  it("clamps out-of-range values and handles a zero span", () => {
    expect(xpBar(50, 100, 300).fraction).toBe(0);
    expect(xpBar(400, 100, 300)).toMatchObject({ fraction: 1, remaining: 0, inLevel: 200 });
    expect(xpBar(100, 100, 100).fraction).toBe(1);
  });
});
