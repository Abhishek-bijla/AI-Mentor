import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PHASE_GLOW, talkFlap } from "../components/TutorModel3d";
import { PHASE_EXPRESSION } from "../components/VrmTutor";
import { avatarModelChanged, TutorAvatar } from "../components/TutorAvatar";
import { OwnModel } from "../screens/CharacterStudio";
import { DEFAULT_CHARACTER } from "../lib/character";

afterEach(() => vi.unstubAllGlobals());

describe("3D tutor helpers", () => {
  it("fallback mouth rhythm stays within 0..1", () => {
    for (let ms = 0; ms < 3000; ms += 37) {
      const v = talkFlap(ms);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
  it("every state has a hologram colour and an expression", () => {
    for (const ph of ["idle", "listening", "thinking", "speaking"] as const) {
      expect(PHASE_GLOW[ph]).toMatch(/^#[0-9a-f]{6}$/);
      expect(PHASE_EXPRESSION[ph]).toBeTruthy();
    }
  });
});

describe("own VRM model", () => {
  it("uploads a model and falls back to the built-in tutor when WebGL is missing", async () => {
    let installed = false;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/avatar/model" && init?.method === "POST") {
        installed = true;
        return new Response(JSON.stringify({ available: true, name: "me.vrm", title: "My Sensei", vrm_version: "1.0", bytes: 2048 }));
      }
      if (url === "/api/avatar/model") return new Response(JSON.stringify(installed ? { available: true } : { available: false }));
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchFn);
    avatarModelChanged();
    render(<><OwnModel /><TutorAvatar character={DEFAULT_CHARACTER} style="anime" /></>);
    const input = await screen.findByTestId("own-model-input");
    const file = new File([new Uint8Array(64)], "me.vrm");
    await act(async () => fireEvent.change(input, { target: { files: [file] } }));
    await waitFor(() => expect(screen.getByTestId("own-model-status").textContent).toContain("My Sensei"));
    const post = fetchFn.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")!;
    expect((post[1] as RequestInit).body).toBeInstanceOf(FormData);
    // jsdom has no WebGL2: the VRM view reports an error and the built-in (2D) tutor is shown instead of a blank box.
    await waitFor(() => expect(screen.queryByTestId("vrm-tutor")).toBeNull());
  });
});
