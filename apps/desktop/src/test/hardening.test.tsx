import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api, ApiError, request } from "../api/client";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ToastProvider } from "../components/Toast";
import { TextField } from "../components/TextField";
import { applyTheme, isDark, setTheme } from "../lib/theme";
import { Notes } from "../screens/Notes";
import { Library } from "../screens/Library";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const fail = (status: number, code: string, headers = {}) => new Response(JSON.stringify({ error: { code, message: code } }), { status, headers });
beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("requests", () => {
  it("shares one answer between identical reads, but not across a change", async () => {
    const f = vi.fn(async () => ok([1]));
    vi.stubGlobal("fetch", f);
    await Promise.all([request("/api/x"), request("/api/x")]);
    expect(f).toHaveBeenCalledTimes(1);
    const first = request("/api/x");
    const save = request("/api/y", { method: "POST" });
    const second = request("/api/x");
    await Promise.all([first, save, second]);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("tries reading again with growing pauses, three times at most", async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => { throw new TypeError("down"); });
    vi.stubGlobal("fetch", f);
    const p = request("/api/x").catch((e) => e);
    await vi.advanceTimersByTimeAsync(200);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(f).toHaveBeenCalledTimes(3);
    expect((await p) as ApiError).toMatchObject({ code: "network_error" });
  });

  it("repeats a save only when a key makes it safe, and keeps the key", async () => {
    vi.useFakeTimers();
    const keys: (string | null)[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_: string, o: RequestInit) => { keys.push(new Headers(o.headers).get("Idempotency-Key")); if (keys.length === 1) throw new TypeError("lost"); return ok({ id: 1 }); }));
    const p = api.addCard("a", "b");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toEqual({ id: 1 });
    expect(keys[0]).toMatch(/^[\w-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    const f = vi.fn(async () => { throw new TypeError("lost"); });
    vi.stubGlobal("fetch", f);
    await expect(request("/api/z", { method: "POST" })).rejects.toBeInstanceOf(ApiError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("waits as long as the server asks and gives up on a request that never ends", async () => {
    vi.useFakeTimers();
    const f = vi.fn().mockResolvedValueOnce(fail(429, "slow_down", { "Retry-After": "2" })).mockResolvedValue(ok(1));
    vi.stubGlobal("fetch", f);
    const p = request("/api/x");
    await vi.advanceTimersByTimeAsync(1900);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await p).toBe(1);
    vi.stubGlobal("fetch", vi.fn((_: string, o: RequestInit) => new Promise((_r, no) => o.signal!.addEventListener("abort", () => no(new DOMException("x", "AbortError"))))));
    const q = request("/api/slow").catch((e) => e);
    await vi.advanceTimersByTimeAsync(20_500);
    expect(((await q) as ApiError).code).toBe("timeout");
  });
});

it("one broken screen shows a way on and is noted without its message", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const f = vi.fn(async () => ok({}));
  vi.stubGlobal("fetch", f);
  let broken = true;
  const Bad = () => { if (broken) throw new RangeError("the learner's words"); return <p>fine</p>; };
  render(<ErrorBoundary><Bad /></ErrorBoundary>);
  expect(screen.getByTestId("screen-error")).toBeTruthy();
  const [path, sent] = f.mock.calls[0] as unknown as [string, RequestInit];
  expect(path).toBe("/api/diagnostics/client-error");
  expect(sent.body).toContain("RangeError");
  expect(sent.body).not.toContain("words");
  broken = false;
  fireEvent.click(screen.getByText("Try again"));
  expect(screen.getByText("fine")).toBeTruthy();
});

it("remembers the chosen theme and follows Windows otherwise", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  expect(isDark()).toBe(true);
  setTheme("light");
  expect(isDark()).toBe(false);
  delete document.documentElement.dataset.theme;
  applyTheme(); // the next start
  expect(document.documentElement.dataset.theme).toBe("light");
  setTheme("system");
  expect(document.documentElement.dataset.theme).toBeUndefined();
});

it("a field explains what is wrong only after it was used", () => {
  const check = (v: string) => (v ? null : "Write something.");
  const { rerender } = render(<TextField label="Name" value="" onChange={() => {}} check={check} />);
  expect(screen.queryByText("Write something.")).toBeNull();
  const input = screen.getByLabelText("Name");
  fireEvent.blur(input);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(input.getAttribute("aria-describedby")!)!.textContent).toBe("Write something.");
  rerender(<TextField label="Name" value="x" onChange={() => {}} check={check} />);
  expect(input.getAttribute("aria-invalid")).toBeNull();
});

describe("notes", () => {
  const note = { id: 1, title: "Mine", body: "text", lesson_id: null, created_at: "2026-12-20T18:00:00Z", updated_at: "2026-12-20T18:00:00Z" };
  function server(refuse = false) {
    let there = true;
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, o: RequestInit = {}) => {
      const m = `${o.method ?? "GET"} ${url.split("?")[0]}`;
      calls.push(m);
      if (m === "GET /api/notes") return ok(there ? [note] : []);
      if (m === "GET /api/notes/1") return ok(note);
      if (m === "DELETE /api/notes/1") { if (refuse) return fail(500, "broken"); there = false; return ok({ deleted: true }); }
      if (m === "POST /api/notes/1/restore") { there = true; return ok(note); }
      return fail(404, "nope");
    }));
    return calls;
  }
  it("deletes at once and brings the note back with Undo", async () => {
    const calls = server();
    render(<ToastProvider><Notes /></ToastProvider>);
    fireEvent.click(await screen.findByTestId("note-delete"));
    await waitFor(() => expect(screen.queryByTestId("note-body")).toBeNull());
    fireEvent.click(await screen.findByText("Undo"));
    await waitFor(() => expect((screen.getByTestId("note-body") as HTMLTextAreaElement).value).toBe("text"));
    expect(calls).toContain("POST /api/notes/1/restore");
  });
  it("puts the note back when the server refuses", async () => {
    server(true);
    render(<ToastProvider><Notes /></ToastProvider>);
    fireEvent.click(await screen.findByTestId("note-delete"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Not deleted"));
    await waitFor(() => expect(screen.getByTestId("note-body")).toBeTruthy());
  });
});

it("searching books waits for a pause in typing and ignores older answers", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/documents/search")) { asked.push(new URL(url, "http://x").searchParams.get("q")!); return ok([]); }
    if (url === "/api/documents") return ok([{ id: "d", title: "Book", filename: "b.pdf", pages: 1, chunks: 1, bytes: 1, created_at: "2026-12-20T18:00:00Z" }]);
    return ok({});
  }));
  render(<Library />);
  const box = await screen.findByPlaceholderText("Search inside your books");
  for (const v of ["t", "tr", "tre", "tree"]) fireEvent.change(box, { target: { value: v } });
  await waitFor(() => expect(asked).toEqual(["tree"]));
  fireEvent.submit(box.closest("form")!);
  expect(asked).toEqual(["tree"]);
});
