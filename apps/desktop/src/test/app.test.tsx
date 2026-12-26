import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "../App";

const skill = { id: "py.vars", name: "Variables", description: "d", domain: "python", prerequisites: [], state: "unlocked", xp: 0,
  exercises_total: 1, exercises_solved: 0, mastery: { fresh_unaided_passes: 0, required_passes: 3, delayed_recall_passed: false } };
const lesson = { id: "x.y", title: "A lesson", concept: "An idea", field: "Field", objective: "Do it", updated_at: null,
  standing: { lesson_id: "x.y", title: "A lesson", concept: "An idea", field: "Field", level: "new", label: "Needs more evidence", message: "Not started.",
    counts: { exposure: 0, reviewed: 0, assisted: 0, independent: 0, recall: 0 }, first_error: null, durable: false } };
const routes: Record<string, unknown> = {
  "/api/health": { status: "ok", api_version: "1", db_ok: true, queue: { busy: false, waiting: 0 },
    llm: { mode: "fixture", model: "gpt-oss:20b", reachable: true, model_installed: true, loaded: true, num_ctx: 4096 },
    features: { rag: "fts5-bm25", code_runner: "minipy", native_python_runner: "disabled", voice_tts: "browser-local-voices", voice_stt: "not_available" } },
  "/api/skills": [skill],
  "/api/home": { today: { questions: 1, problems: 0, reviews: 0, notes: 0, streak: 1, week: [{ day: "2026-12-26", count: 1 }] }, continue: null, review: null, reviews_due: 0, books: [], lessons: [lesson] },
  "/api/lessons": [lesson],
  "/api/lessons/reviews": [],
  "/api/chat/sessions": [],
  "/api/documents": [{ id: "d1", title: "Notes", filename: "n.md", pages: 1, chunks: 2, bytes: 10, created_at: "2026-12-20T18:00:00Z" }],
  "/api/settings": { explanation_style: "simple", num_ctx: 4096, think_level: "low", tts_enabled: false, learner_name: "" },
  "/api/reviews/due": [],
  "/api/reviews/upcoming": [],
  "/api/progress": { xp_total: 150, level: 2, level_floor_xp: 100, next_level_xp: 300, skills: [skill], recent_xp: [], speed: [], quests: [],
    attempts_total: 4, accuracy: 0.5, reviews_due: 0, error_breakdown: [{ category: "logic", count: 2 }] },
  "/api/memory": [],
  "/api/data/backups": [],
};

afterEach(() => vi.unstubAllGlobals());

describe("App smoke", () => {
  it("renders every screen against a mocked API", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = routes[url.split("?")[0]];
      return body === undefined
        ? new Response(JSON.stringify({ error: { code: "not_found", message: "nope " + url } }), { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 });
    }));
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("fixture-banner")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("sample-lesson")).toBeTruthy());
    expect(screen.queryByTestId("continue")).toBeNull(); // a new learner sees no invented progress
    for (const s of ["chat", "practice", "library", "progress", "settings", "visualize", "tools", "home", "skills"]) {
      await act(async () => fireEvent.click(screen.getByTestId(`nav-${s}`)));
    }
    await waitFor(() => expect(screen.getByTestId("skill-py.vars")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByTestId("nav-library")));
    await waitFor(() => expect(screen.getByTestId("doc-d1")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByTestId("nav-progress")));
    await waitFor(() => expect(screen.getByTestId("xp-total").textContent).toBe("150"));
    await act(async () => fireEvent.click(screen.getByTestId("nav-chat")));
    expect(screen.getByTestId("chat-input")).toBeTruthy();
    expect(screen.getByTestId("chat-send")).toBeTruthy();
  });
});
