import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ExercisePanel } from "../components/Exercise";
import type { AttemptResult, ExercisePublic } from "../api/contract";

const base: ExercisePublic = {
  id: "py.loops.e1", skill_id: "py.loops", title: "Sum a list", kind: "code", difficulty: "easy",
  prompt: "Write `total(xs)`.", starter_code: "def total(xs):\n", function_name: "total",
  hints_total: 2, hints_used: 0, solved: false, attempts: 0, is_transfer: false, source: "curated", xp_value: 20,
};
const result: AttemptResult = {
  attempt_id: 42, exercise_id: "py.loops.e1", correct: true, score: 1,
  tests: [{ name: "total([1,2])", passed: true, expected: "3", actual: "3" }],
  diagnosis: { category: "none", detail: "All tests passed." }, aid_level: 0, first_attempt: true,
  xp_awarded: [{ event_key: "k1", amount: 20, reason: "first solve", created_at: "2026-12-20T18:00:00Z" }],
  skill: { id: "py.loops", name: "Loops", description: "", domain: "python", prerequisites: [], state: "unlocked", xp: 20,
    exercises_total: 3, exercises_solved: 1, mastery: { fresh_unaided_passes: 1, required_passes: 3, delayed_recall_passed: false } },
};

afterEach(() => vi.unstubAllGlobals());

describe("ExercisePanel", () => {
  it("prefills starter code and posts the attempt payload", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const onResult = vi.fn();
    render(<ExercisePanel exercise={base} onResult={onResult} />);
    const input = screen.getByTestId("answer-input") as HTMLTextAreaElement;
    expect(input.value).toBe("def total(xs):\n");
    fireEvent.change(input, { target: { value: "def total(xs):\n    return sum(xs)\n" } });
    fireEvent.click(screen.getByTestId("submit-attempt"));
    await waitFor(() => expect(screen.getByTestId("attempt-result")).toBeTruthy());
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("/api/learning/attempts");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body);
    expect(body.exercise_id).toBe("py.loops.e1");
    expect(body.answer).toBe("def total(xs):\n    return sum(xs)\n");
    expect(Number.isInteger(body.duration_ms) && body.duration_ms >= 0).toBe(true);
    expect(Object.keys(body).sort()).toEqual(["answer", "duration_ms", "exercise_id"]);
    expect(onResult).toHaveBeenCalledWith(result);
    expect(screen.getByTestId("attempt-result").textContent).toContain("+20 XP");
  });

  it("Tab in the code editor inserts 4 spaces", () => {
    render(<ExercisePanel exercise={{ ...base, starter_code: "" }} />);
    const input = screen.getByTestId("answer-input") as HTMLTextAreaElement;
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("    ");
  });

  it("sends the option index for mcq", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...result, correct: false, score: 0 }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    render(<ExercisePanel exercise={{ ...base, kind: "mcq", options: ["a", "b", "c"], starter_code: undefined }} />);
    fireEvent.click(screen.getByLabelText("c"));
    fireEvent.click(screen.getByTestId("submit-attempt"));
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect(JSON.parse(f.mock.calls[0][1].body).answer).toBe("2");
  });

  it("shows the aided warning and requests hints", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ exercise_id: base.id, hint_index: 1, hints_total: 2, hint: "Use sum()", exhausted: false }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    render(<ExercisePanel exercise={base} />);
    expect(screen.getByText(/marks this attempt as aided \(half XP, no mastery credit\)/i)).toBeTruthy();
    fireEvent.click(screen.getByTestId("hint-button"));
    await waitFor(() => expect(screen.getByText(/Use sum\(\)/)).toBeTruthy());
    expect(f.mock.calls[0][0]).toBe("/api/learning/exercises/py.loops.e1/hint");
  });
});
