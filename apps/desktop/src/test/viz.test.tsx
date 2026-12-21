import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import playerSrc from "../viz/VizPlayer.tsx?raw";
import engines2dSrc from "../viz/engines2d.ts?raw";
import logicSrc from "../viz/logic.ts?raw";
import visualizeSrc from "../screens/Visualize.tsx?raw";
import exerciseSrc from "../components/Exercise.tsx?raw";
import appSrc from "../App.tsx?raw";
import model3dSrc from "../viz/Model3dView.tsx?raw";
import type { AttemptResult, Visualization } from "../api/contract";
import { ALL_VIZ, VIZ_ARRAY, VIZ_MODEL3D, VIZ_PLOT, VIZ_TEXT, VIZ_TRACE } from "./fixtures/viz";
import { drawFrame, LIGHT } from "../viz/engines2d";
import { askMessage, frameCount, frameDelay, isApiFileUrl, safeFileName, stepIndexAt, stepJump } from "../viz/logic";
import { PARAM_DEBOUNCE_MS, VizPlayer } from "../viz/VizPlayer";
import { AttemptResultView } from "../components/Exercise";

/** Recording 2D context: every method is a no-op that counts calls. */
function mockCtx() {
  const calls: Record<string, number> = {};
  const texts: string[] = [];
  const target: Record<string, unknown> = {
    measureText: (s: string) => ({ width: s.length * 7 }),
    fillText: (s: string) => { texts.push(String(s)); calls.fillText = (calls.fillText ?? 0) + 1; },
  };
  const ctx = new Proxy(target, {
    get(t, k: string) {
      if (k in t) return t[k];
      return () => { calls[k] = (calls[k] ?? 0) + 1; };
    },
    set(t, k: string, v) {
      t[k] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts };
}

let ctxRef: ReturnType<typeof mockCtx>;
beforeEach(() => {
  ctxRef = mockCtx();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => (kind === "2d" ? ctxRef.ctx : null)) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("2D engine renderers", () => {
  for (const viz of ALL_VIZ.filter((v) => !["model3d", "text"].includes(v.engine))) {
    it(`draws every ${viz.engine} frame`, () => {
      for (let f = 0; f < viz.frames.length; f++) {
        const m = mockCtx();
        drawFrame(m.ctx, viz, f, LIGHT);
        expect(m.calls.fillRect ?? 0).toBeGreaterThan(0);
        expect(m.texts.length).toBeGreaterThan(0);
      }
    });
  }
  it("labels pointers, cpu components and divergence", () => {
    const a = mockCtx();
    drawFrame(a.ctx, VIZ_ARRAY, 0, LIGHT);
    expect(a.texts).toEqual(expect.arrayContaining(["lo", "mid", "hi", "12"]));
    const t = mockCtx();
    drawFrame(t.ctx, VIZ_TRACE, 1, LIGHT);
    expect(t.texts).toContain("Diverged here");
    const c = mockCtx();
    drawFrame(c.ctx, ALL_VIZ.find((v) => v.engine === "cpu")!, 1, LIGHT);
    expect(c.texts).toEqual(expect.arrayContaining(["DECODE", "LOAD A, [0]"]));
  });
  it("survives malformed frames", () => {
    const bad = { ...VIZ_PLOT, scene: {}, frames: [{}] } as Visualization;
    expect(() => drawFrame(mockCtx().ctx, bad, 0, LIGHT)).not.toThrow();
  });
});

describe("player logic", () => {
  const steps = VIZ_ARRAY.steps;
  it("finds the step for a frame and jumps between steps", () => {
    expect(stepIndexAt(steps, 0)).toBe(0);
    expect(stepIndexAt(steps, 1)).toBe(1);
    expect(stepIndexAt([{ frame: 2, caption: "", narration: "" }], 1)).toBe(-1);
    expect(stepJump(steps, 0, 1, 3)).toBe(1);
    expect(stepJump(steps, 2, 1, 3)).toBe(2);
    expect(stepJump(steps, 2, -1, 3)).toBe(1);
    expect(frameCount(VIZ_TEXT)).toBe(2);
    expect(frameDelay(2, 4)).toBe(125);
    expect(frameDelay(2, 0.25)).toBe(2000);
    expect(askMessage("Binary search", 2, "Search right", "why?")).toBe('[Watching visualization "Binary search", step 2: Search right] why?');
    expect(safeFileName("dc motor/v2", "webm")).toBe("dc_motor_v2.webm");
    expect(isApiFileUrl("/api/viz/viz_1/files/a.png")).toBe(true);
    expect(isApiFileUrl("https://example.org/a.png")).toBe(false);
    expect(isApiFileUrl("/api/viz/viz_1/files/../../secret")).toBe(false);
  });
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response | undefined) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => handler(url, init) ?? new Response(JSON.stringify({ error: { code: "not_found", message: url } }), { status: 404 }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("VizPlayer", () => {
  it("renders every engine without throwing", async () => {
    stubFetch((url) => (url === "/api/viz/capabilities" ? new Response(JSON.stringify({ blender: { available: false, detail: "Blender not found" }, ffmpeg: false, recommended_quality: "low", memory_gb: 16 })) : undefined));
    for (const viz of ALL_VIZ) {
      const { unmount } = render(<VizPlayer viz={viz} />);
      expect(screen.getByTestId("viz-player")).toBeTruthy();
      expect(screen.getByTestId("viz-caption").textContent).toContain(viz.steps[0].caption);
      expect(screen.getByTestId("viz-accuracy").textContent).toBe(viz.accuracy === "computed" ? "Computed" : "Illustrative");
      if (viz.engine === "model3d") {
        // three is lazy: WebGL is unavailable in jsdom, so the text fallback lists the parts.
        await waitFor(() => expect(screen.getByText("Rotor (armature)")).toBeTruthy(), { timeout: 5000 });
        await waitFor(() => expect(screen.getByText("Blender not found")).toBeTruthy());
      }
      unmount();
    }
  }, 15000);

  it("translates captions on request and labels them AI-translated", async () => {
    const fetchFn = stubFetch((url, init) => {
      if (url === `/api/viz/${VIZ_ARRAY.id}/translate`) {
        expect(JSON.parse(String(init?.body)).language).toBe("hindi");
        const steps = VIZ_ARRAY.steps.map((s) => ({ ...s, caption: "बीच वाला element देखो 12." }));
        return new Response(JSON.stringify({ language: "hindi", steps, source: "model", label: "AI-translated" }));
      }
      return undefined;
    });
    render(<VizPlayer viz={VIZ_ARRAY} />);
    await act(async () => fireEvent.change(screen.getByTestId("viz-caption-lang"), { target: { value: "hindi" } }));
    await waitFor(() => expect(screen.getByTestId("viz-caption").textContent).toContain("बीच वाला element देखो 12."));
    expect(screen.getByText("AI-translated")).toBeTruthy();
    expect(fetchFn).toHaveBeenCalled();
    await act(async () => fireEvent.change(screen.getByTestId("viz-caption-lang"), { target: { value: "english" } }));
    expect(screen.getByTestId("viz-caption").textContent).toContain("Check the middle element 12.");
  });

  it("falls back to English captions when translation is unavailable", async () => {
    stubFetch((url) => (url.endsWith("/translate")
      ? new Response(JSON.stringify({ error: { code: "translation_unavailable", message: "Couldn't make a faithful translation" } }), { status: 503 })
      : undefined));
    render(<VizPlayer viz={VIZ_ARRAY} />);
    await act(async () => fireEvent.change(screen.getByTestId("viz-caption-lang"), { target: { value: "hinglish" } }));
    await waitFor(() => expect(screen.getByText(/faithful translation/)).toBeTruthy());
    expect((screen.getByTestId("viz-caption-lang") as HTMLSelectElement).value).toBe("english");
    expect(screen.getByTestId("viz-caption").textContent).toContain("Check the middle element 12.");
  });

  it("steps, updates the caption and pauses on a question", async () => {
    render(<VizPlayer viz={VIZ_ARRAY} />);
    expect(screen.getByTestId("viz-caption").textContent).toContain("Check the middle element 12.");
    await act(async () => fireEvent.click(screen.getByTestId("viz-step-next")));
    expect(screen.getByTestId("viz-caption").textContent).toContain("Search the right half.");
    const q = screen.getByTestId("viz-question");
    expect(q.textContent).toContain("Which half do we search next?");
    expect((screen.getByTestId("viz-play") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Left half"));
    expect(q.textContent).toContain("the answer is “Right half”");
    expect(q.textContent).toContain("no XP");
    await act(async () => fireEvent.click(screen.getByText("Continue")));
    expect(screen.queryByTestId("viz-question")).toBeNull();
  });

  it("plays frames on a timer and the question pauses playback", async () => {
    vi.useFakeTimers();
    render(<VizPlayer viz={VIZ_ARRAY} />);
    await act(async () => fireEvent.click(screen.getByTestId("viz-play")));
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(screen.getByTestId("viz-question")).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(screen.getByTestId("viz-caption").textContent).toContain("Search the right half.");
    fireEvent.click(screen.getByLabelText("Right half"));
    await act(async () => fireEvent.click(screen.getByText("Continue")));
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(screen.getByTestId("viz-caption").textContent).toContain("Found 23");
  });

  it("keyboard: Space plays, arrows step", async () => {
    render(<VizPlayer viz={VIZ_PLOT} />);
    const p = screen.getByTestId("viz-player");
    await act(async () => fireEvent.keyDown(p, { key: " " }));
    expect(screen.getByTestId("viz-play").getAttribute("aria-label")).toBe("Pause");
    await act(async () => fireEvent.keyDown(p, { key: " " }));
    expect(screen.getByTestId("viz-play").getAttribute("aria-label")).toBe("Play");
    await act(async () => fireEvent.keyDown(p, { key: "ArrowRight" }));
    expect((screen.getByTestId("viz-scrubber") as HTMLInputElement).value).toBe("1");
  });

  it("debounces parameter changes into one POST and swaps the viz", async () => {
    vi.useFakeTimers();
    const posts: unknown[] = [];
    stubFetch((url, init) => {
      if (/^\/api\/viz\/viz_a[12]\/params$/.test(url)) {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ ...VIZ_ARRAY, id: "viz_a2", title: "Binary search for 38", params: { target: 38, order: "asc" } }));
      }
      return undefined;
    });
    render(<VizPlayer viz={VIZ_ARRAY} />);
    const slider = screen.getByTestId("viz-param-target");
    fireEvent.change(slider, { target: { value: "30" } });
    fireEvent.change(slider, { target: { value: "35" } });
    fireEvent.change(slider, { target: { value: "38" } });
    await act(async () => { vi.advanceTimersByTime(PARAM_DEBOUNCE_MS - 50); });
    expect(posts.length).toBe(0);
    await act(async () => { vi.advanceTimersByTime(100); });
    vi.useRealTimers();
    await waitFor(() => expect(screen.getByText("Binary search for 38")).toBeTruthy());
    expect(posts).toEqual([{ params: { target: 38, size: 7 } }]);
    fireEvent.change(screen.getByTestId("viz-param-order"), { target: { value: "desc" } });
    await waitFor(() => expect(posts.length).toBe(2), { timeout: 2000 });
    expect(posts[1]).toEqual({ params: { target: 38, order: "desc" } });
  });

  it("ask while watching sends the friend role with step context and streams the answer", async () => {
    const bodies: Record<string, unknown>[] = [];
    stubFetch((url, init) => {
      if (url !== "/api/chat/stream") return undefined;
      bodies.push(JSON.parse(String(init?.body)));
      const sse = `event: meta\ndata: ${JSON.stringify({ request_id: "r1", session_id: 9, queue_position: 0, citations: [] })}\n\n` +
        `event: token\ndata: ${JSON.stringify({ text: "Because 23 > 12." })}\n\nevent: done\ndata: ${JSON.stringify({ message_id: 1, tokens: 3, first_token_ms: 1, total_ms: 2, tokens_per_sec: 1 })}\n\n`;
      return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(sse)); c.close(); } }), { status: 200 });
    });
    render(<VizPlayer viz={VIZ_ARRAY} />);
    await act(async () => fireEvent.click(screen.getByTestId("viz-ask")));
    fireEvent.change(screen.getByTestId("viz-ask-input"), { target: { value: "Why right?" } });
    await act(async () => fireEvent.click(screen.getByTestId("viz-ask-send")));
    await waitFor(() => expect(screen.getByTestId("viz-ask-answer").textContent).toContain("Because 23 > 12."));
    expect(bodies[0]).toEqual({
      message: '[Watching visualization "Binary search for 23", step 1: Check the middle element 12.] Why right?',
      role: "friend",
      use_documents: false,
    });
    // Esc closes the ask box.
    await act(async () => fireEvent.keyDown(screen.getByTestId("viz-ask-input"), { key: "Escape" }));
    expect(screen.queryByTestId("viz-ask-input")).toBeNull();
  });

  it("shows 3D parts via the lazily loaded Model3dView (mocked three renderer)", async () => {
    vi.doMock("three", async (orig) => {
      const real = await orig<typeof import("three")>();
      class FakeRenderer {
        domElement = document.createElement("canvas");
        localClippingEnabled = false;
        setPixelRatio() {}
        setSize() {}
        render() {}
        dispose() {}
      }
      return { ...real, WebGLRenderer: FakeRenderer };
    });
    vi.resetModules();
    const { VizPlayer: FreshPlayer } = await import("../viz/VizPlayer");
    stubFetch(() => new Response(JSON.stringify({ blender: { available: false, detail: "no blender" }, ffmpeg: false, recommended_quality: "low", memory_gb: 8 })));
    render(<FreshPlayer viz={VIZ_MODEL3D} />);
    await waitFor(() => expect(screen.getByTestId("viz-export-glb")).toBeTruthy(), { timeout: 8000 });
    expect(screen.getByTestId("viz-3d-host").querySelector("canvas")).toBeTruthy();
    fireEvent.click(screen.getByText("Brushes"));
    expect(screen.getByText("Carry current to the commutator.")).toBeTruthy();
    vi.doUnmock("three");
  }, 15000);
});

describe("lazy 3D boundary", () => {
  it("three is imported only by Model3dView, which the player loads with import()", () => {
    expect(playerSrc).toMatch(/lazy\(\(\) => import\("\.\/Model3dView"\)\)/);
    for (const src of [playerSrc, engines2dSrc, logicSrc, visualizeSrc, exerciseSrc, appSrc]) {
      expect(src).not.toMatch(/from "three/);
      expect(src).not.toMatch(/import .*Model3dView";/);
    }
    expect(model3dSrc).toMatch(/from "three"/);
  });
});

describe("Show my mistake visually", () => {
  const result = {
    attempt_id: 77, exercise_id: "py.loops.e1", correct: false, score: 0, tests: [], diagnosis: { category: "logic", detail: "wrong total" },
    aid_level: 0, first_attempt: true, xp_awarded: [],
    skill: { id: "py.loops", name: "Loops", description: "", domain: "python", prerequisites: [], state: "unlocked", xp: 0, exercises_total: 1, exercises_solved: 0,
      mastery: { fresh_unaided_passes: 0, required_passes: 3, delayed_recall_passed: false } },
  } as AttemptResult;
  it("posts from-attempt and opens the trace player in a modal", async () => {
    const calls: string[] = [];
    stubFetch((url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/viz/from-attempt/77") return new Response(JSON.stringify(VIZ_TRACE));
      return undefined;
    });
    render(<AttemptResultView result={result} kind="code" />);
    await act(async () => fireEvent.click(screen.getByTestId("show-mistake-visual")));
    await waitFor(() => expect(screen.getByRole("dialog", { name: /Your code vs reference/ })).toBeTruthy());
    expect(calls).toContain("POST /api/viz/from-attempt/77");
    expect(screen.getByTestId("viz-player")).toBeTruthy();
  });
  it("is only offered for incorrect code attempts", () => {
    const { rerender } = render(<AttemptResultView result={result} kind="mcq" />);
    expect(screen.queryByTestId("show-mistake-visual")).toBeNull();
    rerender(<AttemptResultView result={{ ...result, correct: true }} kind="code" />);
    expect(screen.queryByTestId("show-mistake-visual")).toBeNull();
  });
});
