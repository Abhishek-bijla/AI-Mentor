import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MicButton, resetSttCache } from "../components/MicButton";

class FakeRecorder {
  static isTypeSupported = (m: string) => m === "audio/webm;codecs=opus";
  state = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_s: unknown, o?: { mimeType?: string }) { this.mimeType = o?.mimeType ?? ""; }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(4000)], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

function setup(sttAvailable: boolean, transcript = "mujhe recursion samjhao") {
  resetSttCache();
  const track = { stop: vi.fn() };
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    void init;
    if (url === "/api/voice/stt") return new Response(JSON.stringify(sttAvailable ? { available: true, model: "small" } : { available: false, detail: "not installed" }));
    if (url.startsWith("/api/voice/transcribe")) return new Response(JSON.stringify({ text: transcript, language: "hi", duration_s: 2, elapsed_s: 1, model: "small" }));
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchFn);
  return { fetchFn, track };
}

afterEach(() => vi.unstubAllGlobals());

describe("MicButton", () => {
  it("is hidden when offline speech-to-text isn't installed", async () => {
    setup(false);
    const { container } = render(<MicButton language="auto" onText={() => {}} />);
    await act(async () => {});
    expect(container.querySelector("[data-testid=mic-button]")).toBeNull();
  });

  it("records, sends audio with the language, and returns the text", async () => {
    const { fetchFn, track } = setup(true);
    const onText = vi.fn();
    render(<MicButton language="hinglish" onText={onText} />);
    const btn = await screen.findByTestId("mic-button");
    await act(async () => fireEvent.click(btn));
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    await act(async () => fireEvent.click(btn));
    await waitFor(() => expect(onText).toHaveBeenCalledWith("mujhe recursion samjhao"));
    const call = fetchFn.mock.calls.find((c) => String(c[0]).startsWith("/api/voice/transcribe"))!;
    expect(String(call[0])).toContain("language=hinglish");
    expect((call[1] as RequestInit).body).toBeInstanceOf(FormData);
    expect(track.stop).toHaveBeenCalled(); // mic released after recording
  });
});

describe("speech input status", () => {
  it("explains why the mic is hidden", async () => {
    setup(false);
    const { SpeechInputStatus } = await import("../screens/Settings");
    render(<SpeechInputStatus />);
    expect((await screen.findByTestId("stt-status")).textContent).toContain("not installed");
  });
});
