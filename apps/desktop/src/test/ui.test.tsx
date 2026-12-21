import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SkillTree } from "../components/SkillTree";
import { Banners } from "../components/StatusBar";
import { speedTrendText } from "../screens/Progress";
import type { Health, SkillSummary } from "../api/contract";

const mk = (id: string, state: SkillSummary["state"], prerequisites: string[] = []): SkillSummary => ({
  id, name: id.toUpperCase(), description: "", domain: "python", prerequisites, state, xp: 0,
  exercises_total: 1, exercises_solved: 0, mastery: { fresh_unaided_passes: 0, required_passes: 3, delayed_recall_passed: false },
});

describe("SkillTree", () => {
  it("locked skills are not selectable and list prerequisites", () => {
    const onSelect = vi.fn();
    render(<SkillTree skills={[mk("a", "unlocked"), mk("b", "locked", ["a"])]} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId("skill-b"));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId("skill-b").getAttribute("aria-label")).toContain("Requires: A");
    fireEvent.keyDown(screen.getByTestId("skill-a"), { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("a");
  });
});

describe("Banners", () => {
  const health = (mode: "ollama" | "fixture", reachable: boolean): Health => ({
    status: "ok", api_version: "1", db_ok: true, queue: { busy: false, waiting: 0 },
    llm: { mode, model: "gpt-oss:20b", reachable, model_installed: true, loaded: false, num_ctx: 4096, detail: reachable ? undefined : "Start Ollama" },
    features: { rag: "fts5-bm25", code_runner: "minipy", native_python_runner: "disabled", voice_tts: "browser-local-voices", voice_stt: "not_available" },
  });
  it("shows the fixture banner only in fixture mode", () => {
    const { rerender } = render(<Banners health={health("fixture", true)} error={null} />);
    expect(screen.getByTestId("fixture-banner").textContent).toBe("FIXTURE MODE — responses come from a deterministic test model, not GPT-OSS.");
    rerender(<Banners health={health("ollama", true)} error={null} />);
    expect(screen.queryByTestId("fixture-banner")).toBeNull();
  });
  it("shows a red banner with detail when the model is unreachable", () => {
    render(<Banners health={health("ollama", false)} error={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Start Ollama");
  });
});

describe("speed trends", () => {
  it("only shows trends when accuracy >= 0.8", () => {
    const s = { skill_id: "a", difficulty: "easy" as const, samples: 5, median_ms: 1000, trend: "faster" as const };
    expect(speedTrendText({ ...s, accuracy: 0.79 })).toBe("insufficient data");
    expect(speedTrendText({ ...s, accuracy: 0.8 })).toBe("faster");
  });
});
