import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Model3dPart, PhysicsFrame } from "../api/contract";
import { decompose, interpolateTransforms, lerpAngle, model3dStateAt, resolveWorldMatrices } from "../viz/kinematics";
import { alongPolyline, splitPosition, tweenArray, tweenGraph, tweenPhysics, tweenPlot } from "../viz/tween";
import { drawFrame, drawPhysics, energyMax, LIGHT, DARK } from "../viz/engines2d";
import { qualityProfile } from "../viz/Model3dView";
import { VIZ_MODEL3D, VIZ_PENDULUM, VIZ_PHYSICS } from "./fixtures/viz";
import { CompanionPanel, CompanionProvider } from "../components/Companion";
import { DEFAULT_CHARACTER } from "../lib/character";
import { Visualize } from "../screens/Visualize";

afterEach(() => vi.unstubAllGlobals());

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));
const part = (id: string, position: [number, number, number], extra: Partial<Model3dPart> = {}): Model3dPart => ({
  id, name: id, description: "", shape: "box", size: [1, 1, 1], position, rotation: [0, 0, 0], color: "#888888", explode: [0, 0, 0], ...extra,
});

describe("3D kinematics", () => {
  it("applies a frame transform on top of the base pose", () => {
    const parts = [part("a", [1, 2, 3], { rotation: [0, 0, 0.5] })];
    const w = decompose(resolveWorldMatrices(parts, { a: { position: [1, 0, 0], rotation: [0, 0, 0.25] } }).get("a")!);
    close(w.position, [2, 2, 3]);
    close(w.rotation, [0, 0, 0.75]);
    const still = decompose(resolveWorldMatrices(parts, {}).get("a")!);
    close(still.position, [1, 2, 3]);
  });

  it("attached parts inherit the parent's motion (rotating about the parent's base)", () => {
    const parts = [part("rotor", [0, 0, 0]), part("arm", [2, 0, 0], { attached_to: "rotor" }), part("tip", [3, 0, 0], { attached_to: "arm" })];
    const world = resolveWorldMatrices(parts, { rotor: { rotation: [0, 0, Math.PI / 2] }, arm: { position: [0, 1, 0] } });
    // arm: own offset (0,1,0) → (2,1,0), then the rotor's 90° turn about the origin → (-1,2,0)
    close(decompose(world.get("arm")!).position, [-1, 2, 0]);
    // tip follows both arm and rotor: (3,0,0)+(0,1,0) → rotated 90° → (-1,3,0)
    close(decompose(world.get("tip")!).position, [-1, 3, 0]);
    close(decompose(world.get("tip")!).rotation, [0, 0, Math.PI / 2]);
  });

  it("ignores attachment cycles and unknown parents", () => {
    const parts = [part("a", [0, 0, 0], { attached_to: "b" }), part("b", [1, 0, 0], { attached_to: "a" }), part("c", [5, 0, 0], { attached_to: "missing" })];
    const world = resolveWorldMatrices(parts, { a: { position: [1, 0, 0] } });
    expect(world.size).toBe(3);
    close(decompose(world.get("c")!).position, [5, 0, 0]);
  });

  it("interpolates transforms (shortest angle) and frame state at fractional positions", () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    const mid = interpolateTransforms({ r: { rotation: [0, 0, 0] } }, { r: { rotation: [0, 0, 1], position: [2, 0, 0] } }, 0.25);
    close(mid.r.rotation!, [0, 0, 0.25]);
    close(mid.r.position!, [0.5, 0, 0]);
    const st = model3dStateAt(VIZ_MODEL3D.frames as never, 8.5);
    expect(st.exploded).toBeCloseTo(0.375, 6);
    close(st.transforms.rotor.rotation!, [0, 0, (8.5 * Math.PI) / 6]);
    expect(st.captionParts).toEqual(["brush", "stator"]);
  });

  it("quality profiles", () => {
    expect(qualityProfile("low")).toMatchObject({ shadows: 0, pmrem: false, maxPixelRatio: 1 });
    expect(qualityProfile("medium")).toMatchObject({ shadows: 1024, pmrem: true });
    expect(qualityProfile("high")).toMatchObject({ shadows: 2048, pmrem: true, antialias: true, maxPixelRatio: 2 });
  });
});

describe("2D tweening", () => {
  it("splits fractional positions", () => {
    expect(splitPosition(2.25, 5)).toEqual({ a: 2, b: 3, t: 0.25 });
    expect(splitPosition(9, 5)).toEqual({ a: 4, b: 4, t: 0 });
    expect(splitPosition(-1, 5)).toEqual({ a: 0, b: 1, t: 0 });
  });
  it("array bars slide to their new index and pointers glide", () => {
    const a = { array: [5, 1, 3], pointers: { i: 0, j: 1 }, highlight: [], sorted: [] };
    const b = { array: [1, 5, 3], pointers: { i: 1, j: 2 }, highlight: [], sorted: [] };
    const mid = tweenArray(a, b, 0.5);
    expect(mid.items.map((x) => [x.value, x.from, x.to])).toEqual([[5, 0, 1], [1, 1, 0], [3, 2, 2]]);
    expect(mid.items[0].pos).toBeCloseTo(0.5);
    expect(mid.items[1].pos).toBeCloseTo(0.5);
    expect(mid.pointers.i).toBeCloseTo(0.5);
    expect(tweenArray(a, b, 0).items.map((x) => x.pos)).toEqual([0, 1, 2]);
  });
  it("physics bodies, numbers and energy interpolate", () => {
    const a = VIZ_PHYSICS.frames[0] as PhysicsFrame;
    const b = VIZ_PHYSICS.frames[1] as PhysicsFrame;
    const m = tweenPhysics(a, b, 0.5);
    expect(m.t).toBeCloseTo((a.t + b.t) / 2);
    expect(m.bodies[0].x).toBeCloseTo((a.bodies[0].x + b.bodies[0].x) / 2);
    expect(m.energy!.total).toBeCloseTo((a.energy!.total + b.energy!.total) / 2);
  });
  it("graph nodes move and new nodes fade in; plots morph", () => {
    const g = tweenGraph({ nodes: [{ id: "a", label: "A", x: 0, y: 0 }], edges: [] }, { nodes: [{ id: "a", label: "A", x: 1, y: 0 }, { id: "b", label: "B", x: 0.5, y: 1 }], edges: [] }, 0.5);
    expect(g.nodes.find((n) => n.id === "a")!.x).toBeCloseTo(0.5);
    expect(g.alpha.b).toBeCloseTo(0.5);
    const p = tweenPlot({ series: [{ label: "s", points: [[0, 0], [1, 1]] }] }, { series: [{ label: "s", points: [[0, 2], [1, 3]] }] }, 0.5);
    expect(p.series[0].points).toEqual([[0, 1], [1, 2]]);
    expect(alongPolyline([[0, 0], [10, 0], [10, 10]], 0.75)).toEqual([10, 5]);
  });
});

function mockCtx() {
  const texts: string[] = [];
  const calls: Record<string, number> = {};
  const grad = { addColorStop: () => {} };
  const target: Record<string, unknown> = {
    measureText: (s: string) => ({ width: String(s).length * 7 }),
    fillText: (s: string) => { texts.push(String(s)); },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
  };
  const ctx = new Proxy(target, {
    get: (t, k: string) => (k in t ? t[k] : () => { calls[k] = (calls[k] ?? 0) + 1; }),
    set: (t, k: string, v) => { t[k] = v; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, calls };
}

describe("physics vectors and energy", () => {
  it("draws labelled vectors and energy bars at every in-between position", () => {
    for (const viz of [VIZ_PHYSICS, VIZ_PENDULUM]) {
      for (let pos = 0; pos < viz.frames.length - 1; pos += 0.37) {
        for (const theme of [LIGHT, DARK]) {
          const m = mockCtx();
          expect(() => drawFrame(m.ctx, viz, pos, theme)).not.toThrow();
          expect(m.texts).toEqual(expect.arrayContaining(["v", "mg", "Energy (J)", "kinetic", "potential", "total"]));
        }
      }
    }
    const pend = mockCtx();
    drawFrame(pend.ctx, VIZ_PENDULUM, 0, LIGHT);
    expect(pend.texts.some((s) => s.startsWith("θ = 28.6"))).toBe(true);
  });
  it("total energy stays level without damping (shared bar scale)", () => {
    const totals = (VIZ_PENDULUM.frames as PhysicsFrame[]).map((f) => f.energy!.total);
    for (const tot of totals) expect(tot).toBeCloseTo(totals[0], 6);
    expect(energyMax(VIZ_PENDULUM.frames)).toBeCloseTo(Math.max(...totals), 6);
  });
  it("tolerates frames without vectors or energy (backward compatible)", () => {
    const m = mockCtx();
    expect(() => drawPhysics(m.ctx, { t: 0, bodies: [{ id: "b", x: 1, y: 1, vx: 1, vy: 1 }], readouts: {} }, { kind: "projectile", bounds: {} }, LIGHT)).not.toThrow();
  });
});

describe("layout", () => {
  it("Visualize reserves room for the companion, which docks compact there", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([]))));
    render(<CompanionProvider initialCharacter={DEFAULT_CHARACTER}><Visualize /><CompanionPanel compact onOpenChat={() => {}} /></CompanionProvider>);
    expect(screen.getByTestId("visualize-screen").className).toContain("with-companion-pad");
    expect(screen.getByTestId("companion-compact")).toBeTruthy();
    expect(screen.queryByTestId("avatar-bubble")).toBeNull();
    expect(screen.getByTestId("avatar").getAttribute("width")).toBe("84");
  });
});
