import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, getToken, request } from "../api/client";

function setMeta(token: string | null) {
  document.head.querySelectorAll('meta[name="mentoros-token"]').forEach((m) => m.remove());
  if (token !== null) {
    const m = document.createElement("meta");
    m.name = "mentoros-token";
    m.content = token;
    document.head.appendChild(m);
  }
}
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setMeta(null);
});

describe("api client", () => {
  it("deleteAll keeps backups unless asked to delete them too", async () => {
    const f = vi.fn().mockImplementation(async () => ok({ deleted: true }));
    vi.stubGlobal("fetch", f);
    await api.deleteAll();
    await api.deleteAll(true);
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ confirm: "DELETE", include_backups: false });
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ confirm: "DELETE", include_backups: true });
  });

  it("sends X-MentorOS-Token from the meta tag on /api calls", async () => {
    setMeta("tok-123");
    const f = vi.fn().mockResolvedValue(ok([]));
    vi.stubGlobal("fetch", f);
    await api.skills();
    expect(f.mock.calls[0][0]).toBe("/api/skills");
    expect(new Headers(f.mock.calls[0][1].headers).get("X-MentorOS-Token")).toBe("tok-123");
  });

  it("does not send the token to /api/health", async () => {
    setMeta("tok-123");
    const f = vi.fn().mockResolvedValue(ok({ status: "ok" }));
    vi.stubGlobal("fetch", f);
    await api.health();
    expect(new Headers(f.mock.calls[0][1].headers).has("X-MentorOS-Token")).toBe(false);
  });

  it("falls back to VITE_MENTOROS_TOKEN when the meta tag is empty", () => {
    setMeta("");
    vi.stubEnv("VITE_MENTOROS_TOKEN", "dev-token");
    expect(getToken()).toBe("dev-token");
  });

  it("throws a typed ApiError from the contract error body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: "skill_locked", message: "Locked", request_id: "r9" } }), { status: 403 })));
    const err = await request("/api/skills/x/lesson").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 403, code: "skill_locked", message: "Locked", requestId: "r9" });
  });

  it("produces an ApiError for non-JSON errors and network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oops", { status: 502 })));
    await expect(api.progress()).rejects.toMatchObject({ code: "http_502", status: 502 });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api.progress()).rejects.toMatchObject({ code: "network_error", status: 0 });
  });

  it("sends JSON bodies with content-type", async () => {
    const f = vi.fn().mockResolvedValue(ok({ ok: true, output: "", steps: 0, truncated: false }));
    vi.stubGlobal("fetch", f);
    await api.run("print(1)");
    const init = f.mock.calls[0][1];
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ tool: "minipy", code: "print(1)", trace: true });
  });
});
