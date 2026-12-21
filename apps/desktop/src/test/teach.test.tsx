import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type { Settings as SettingsT } from "../api/contract";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Library } from "../screens/Library";
import { Chat } from "../screens/Chat";
import { Learn } from "../screens/Learn";
import { ToastProvider } from "../components/Toast";
import { GameProvider } from "../components/Hud";

const doc = { id: "d1", title: "Python Book", filename: "book.pdf", pages: 3, chunks: 6, bytes: 100, created_at: "2026-12-20T18:00:00Z" };
const settings = { explanation_style: "simple", num_ctx: 4096, think_level: "low", tts_enabled: false, learner_name: "",
  voice_engine: "browser", voice_id: "", voice_preset: "calm_friend", voice_rate: 0.9, voice_pitch: 1 };

function sse(sessionId: number, text: string): Response {
  const body = [
    `event: meta\ndata: ${JSON.stringify({ request_id: "r" + sessionId, session_id: sessionId, queue_position: 0, citations: [{ chunk_id: "d1:1:0", document_id: "d1", title: "Python Book", page: 1, snippet: "Variables hold values", score: 1 }] })}\n\n`,
    `event: token\ndata: ${JSON.stringify({ text })}\n\n`,
    `event: done\ndata: ${JSON.stringify({ message_id: 1, tokens: 3, first_token_ms: 5, total_ms: 9, tokens_per_sec: 10 })}\n\n`,
  ].join("");
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(body));
      c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("Teach me this book", () => {
  it("sends the teach payload, reuses the session, and moves to the next page", async () => {
    const chatBodies: Record<string, unknown>[] = [];
    const quizBodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/documents") return new Response(JSON.stringify([doc]));
      if (url === "/api/settings") return new Response(JSON.stringify(settings));
      if (url === "/api/documents/d1/pages") return new Response(JSON.stringify([
        { page: 1, heading: "Variables", chars: 900 },
        { page: 2, heading: "Loops", chars: 800 },
        { page: 3, heading: "Functions", chars: 700 },
      ]));
      if (url === "/api/chat/stream") {
        chatBodies.push(JSON.parse(String(init?.body)));
        return sse(42, "Think of a variable as a labelled box.");
      }
      if (url === "/api/documents/d1/quiz") {
        quizBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify([{ exercise_id: "q1", question: "What holds a value?", options: ["A variable", "A loop"], evidence: "Variables hold values",
          citation: { chunk_id: "d1:1:0", document_id: "d1", title: "Python Book", page: 1, snippet: "Variables hold values", score: 1 },
          label: "AI-generated practice — answer key is an estimate" }]));
      }
      return new Response(JSON.stringify({ error: { code: "not_found", message: url } }), { status: 404 });
    }));

    render(<Library />);
    await waitFor(() => expect(screen.getByTestId("teach-d1")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByTestId("teach-d1")));
    expect(screen.getByTestId("teach-view")).toBeTruthy();

    // First page is taught automatically.
    await waitFor(() => expect(chatBodies.length).toBe(1));
    expect(chatBodies[0]).toEqual({
      message: "Teach me page 1",
      role: "friend",
      use_documents: true,
      document_ids: ["d1"],
      teach: { document_id: "d1", page: 1 },
    });
    await waitFor(() => expect(screen.getByTestId("teach-answer").textContent).toContain("labelled box"));
    expect(screen.getByLabelText("Citations").textContent).toContain("Python Book p.1");

    // Follow-up in the same session with the same teach object.
    fireEvent.change(screen.getByTestId("teach-input"), { target: { value: "Why a box?" } });
    await act(async () => fireEvent.click(screen.getByTestId("teach-send")));
    await waitFor(() => expect(chatBodies.length).toBe(2));
    expect(chatBodies[1]).toMatchObject({ session_id: 42, message: "Why a box?", role: "friend", teach: { document_id: "d1", page: 1 } });

    // "I understood, next page"
    await waitFor(() => expect((screen.getByTestId("teach-next") as HTMLButtonElement).disabled).toBe(false));
    await act(async () => fireEvent.click(screen.getByTestId("teach-next")));
    await waitFor(() => expect(chatBodies.length).toBe(3));
    expect(chatBodies[2]).toMatchObject({ session_id: 42, message: "Teach me page 2", teach: { document_id: "d1", page: 2 }, document_ids: ["d1"] });

    // Quiz me on this page -> {n: 1}, label shown.
    await waitFor(() => expect((screen.getByTestId("teach-quiz") as HTMLButtonElement).disabled).toBe(false));
    await act(async () => fireEvent.click(screen.getByTestId("teach-quiz")));
    await waitFor(() => expect(screen.getByTestId("quiz-label").textContent).toBe("AI-generated practice — answer key is an estimate"));
    expect(quizBodies).toEqual([{ n: 1, page: 2 }]);
  });
});

describe("friend role", () => {
  it("is the default role in new chats and labelled Friend (calm)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const routes: Record<string, unknown> = { "/api/chat/sessions": [], "/api/skills": [], "/api/documents": [], "/api/settings": settings };
      return new Response(JSON.stringify(routes[url] ?? []));
    }));
    render(<Chat />);
    const select = screen.getByTestId("chat-role") as HTMLSelectElement;
    expect(select.value).toBe("friend");
    expect(select.selectedOptions[0].textContent).toBe("Friend (calm)");
    fireEvent.change(select, { target: { value: "teacher" } });
    expect(select.value).toBe("teacher");
    await act(async () => fireEvent.click(screen.getByText("+ New session")));
    expect(select.value).toBe("friend");
  });
});

describe("Learn friendliness", () => {
  it("greets a new learner", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/progress") return new Response(JSON.stringify({ xp_total: 0, level: 1, level_floor_xp: 0, next_level_xp: 100, skills: [], recent_xp: [], speed: [], quests: [],
        attempts_total: 0, accuracy: 0, reviews_due: 0, error_breakdown: [] }));
      return new Response(JSON.stringify([]));
    }));
    render(<ToastProvider><GameProvider><Learn /></GameProvider></ToastProvider>);
    await waitFor(() => expect(screen.getByTestId("welcome").textContent).toBe("Welcome! Pick a skill to start; every checked answer earns XP."));
  });
});

describe("level-up celebration", () => {
  it("shows a toast only when the level increases", async () => {
    const { useLevelUp } = await import("../lib/useLevelUp");
    function Probe({ level }: { level?: number }) {
      useLevelUp(level);
      return null;
    }
    const { rerender } = render(<ToastProvider><Probe level={2} /></ToastProvider>);
    expect(screen.queryByTestId("levelup-toast")).toBeNull();
    rerender(<ToastProvider><Probe level={2} /></ToastProvider>);
    expect(screen.queryByTestId("levelup-toast")).toBeNull();
    rerender(<ToastProvider><Probe level={3} /></ToastProvider>);
    expect(screen.getByTestId("levelup-toast").textContent).toContain("level 3");
  });
});

describe("Settings voice section", () => {
  it("preset sets sliders, slider edit switches to custom, piper disables pitch", async () => {
    const { VoiceSection } = await import("../screens/Settings");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ piper: { available: false, detail: "not installed", voices: [] } }))));
    function Host() {
      const [form, setForm] = useState(settings as unknown as SettingsT);
      return <VoiceSection form={form} onChange={setForm} />;
    }
    render(<Host />);
    const preset = screen.getByTestId("voice-preset") as HTMLSelectElement;
    const rate = screen.getByTestId("voice-rate") as HTMLInputElement;
    const pitch = screen.getByTestId("voice-pitch") as HTMLInputElement;
    fireEvent.change(preset, { target: { value: "robot" } });
    expect(rate.value).toBe("1");
    expect(pitch.value).toBe("0.4");
    fireEvent.change(rate, { target: { value: "1.5" } });
    expect(preset.value).toBe("custom");
    fireEvent.change(screen.getByTestId("voice-engine"), { target: { value: "piper" } });
    expect(pitch.disabled).toBe(true);
    expect(screen.getByTestId("voice-test")).toBeTruthy();
    expect(screen.getByText(/doesn't imitate specific real characters or people/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Piper not installed/)).toBeTruthy());
  });
});
