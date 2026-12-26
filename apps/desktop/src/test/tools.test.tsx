import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { compile, show } from "../lib/calc";
import { ToastProvider } from "../components/Toast";
import { FocusChip, FocusEnds } from "../components/FocusChip";
import { Tools } from "../screens/Tools";
import { TOOLS } from "../lib/toolList";
import * as focus from "../lib/focus";

const calc = (s: string, o = {}) => show(compile(s, o)(0));

describe("calculator", () => {
  it.each([["2+3*4", "14"], ["(2+3)*4", "20"], ["2^3^2", "512"], ["-2^2", "-4"], ["2^-1", "0.5"], ["0.1+0.2", "0.3"], ["5!", "120"], ["20% × 50", "10"], ["2(3+4)", "14"], ["√(144)", "12"],
    ["2pi", "6.28318530718"], ["10 ÷ 4", "2.5"], ["log(1000)", "3"], ["ln(e)", "1"], ["1e3+1", "1001"], ["7−2", "5"], ["-1/0", "Minus infinity, or divided by zero"], ["sqrt(-1)", "Not a real number"], ["1.6e-19", "1.6 × 10^-19"], ["0.1+0.2-0.3", "0"], ["1234567*1234567", "1524155677489"], ["999999999999999", "999999999999999"], ["2(e)+3", "8.43656365692"], ["2^100", "1.26765060023 × 10^30"]])("%s = %s", (q, a) => expect(calc(q)).toBe(a));
  it("uses degrees when asked", () => { expect(calc("sin(30)", { degrees: true })).toBe("0.5"); expect(calc("asin(1)", { degrees: true })).toBe("90"); expect(calc("sin(180)", { degrees: true })).toBe("0"); expect(calc("tan(90)", { degrees: true })).toBe("Not a real number"); expect(calc("tan(45)", { degrees: true })).toBe("1"); });
  it.each(["2+", "(2", "2)", "foo(2)", "sin 2", "alert(1)", "x+1", "", "1,000", "1 000+1", "1.2.3", "2..3.", "constructor", "(".repeat(200)])("refuses %s", (q) => expect(() => compile(q)).toThrow());
  it("plots x", () => expect(compile("2x^2 - 3x + 1", { allowX: true })(3)).toBe(10));
});

describe("focus timer", () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-26T10:00:00") }); localStorage.clear(); focus.choose("focus", 25); });
  afterEach(() => vi.useRealTimers());
  it("keeps time while paused and counts a finished session once", () => {
    render(<ToastProvider><FocusChip onOpen={() => {}} /><FocusEnds /></ToastProvider>);
    const before = JSON.parse(localStorage.getItem("mentoros.focus")!) as focus.FocusState;
    act(() => focus.start());
    act(() => { vi.advanceTimersByTime(5 * 60_000); });
    expect(screen.getByTestId("focus-chip").textContent).toContain("20:00");
    act(() => focus.pause());
    act(() => { vi.advanceTimersByTime(60 * 60_000); });
    act(() => focus.start());
    act(() => { vi.advanceTimersByTime(20 * 60_000 + 600); });
    expect(screen.getByText(/Focus session finished/)).toBeTruthy();
    const s = JSON.parse(localStorage.getItem("mentoros.focus")!) as focus.FocusState;
    expect(focus.focusedToday(s) - focus.focusedToday(before)).toBe(25);
    expect([s.kind, s.minutes, s.endsAt]).toEqual(["break", 5, null]);
    expect(focus.settle()).toBeNull();
    expect(focus.focusedToday(s, "2026-12-27")).toBe(0);
  });
  it("counts a session on the day it ended, and keeps what another tab stored", () => {
    focus.start();
    const other = JSON.parse(localStorage.getItem("mentoros.focus")!) as focus.FocusState;
    localStorage.setItem("mentoros.focus", JSON.stringify({ ...other, day: "2026-12-26", done: 50 })); // written by a second tab
    vi.setSystemTime(new Date("2026-12-27T09:00:00"));
    expect(focus.settle()).toBe("focus");
    const s = JSON.parse(localStorage.getItem("mentoros.focus")!) as focus.FocusState;
    expect([focus.focusedToday(s, "2026-12-26"), focus.focusedToday(s, "2026-12-27")]).toEqual([75, 0]);
  });
});

describe("tools screen", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("shows twelve tools", () => {
    render(<ToastProvider><Tools go={() => {}} /></ToastProvider>);
    expect(TOOLS).toHaveLength(12);
    for (const t of TOOLS) expect(screen.getByTestId(`tool-${t.id}`)).toBeTruthy();
  });
  it("keeps only the chosen cards, and never saves one twice after a failure", async () => {
    const saved: string[] = [];
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/tools/cards") return new Response(JSON.stringify({ cards: ["A", "B", "C"].map((x) => ({ front: `${x}?`, back: x })) }));
      const c = JSON.parse(String(init?.body)) as { front: string };
      if (c.front === "C?" && fail) { fail = false; return new Response(JSON.stringify({ error: { code: "x", message: "no" } }), { status: 500 }); }
      saved.push(c.front);
      return new Response(JSON.stringify({ id: saved.length }));
    }));
    render(<ToastProvider><Tools go={() => {}} tool="cards" /></ToastProvider>);
    fireEvent.change(screen.getByTestId("card-text"), { target: { value: "letters" } });
    fireEvent.click(screen.getByTestId("make-cards"));
    fireEvent.click(await screen.findByLabelText(/B\?/));
    fireEvent.click(screen.getByTestId("save-cards"));
    await waitFor(() => expect(screen.getByText("Saved 1 card.", { exact: false })).toBeTruthy());
    fireEvent.click(screen.getByTestId("save-cards"));
    await waitFor(() => expect(saved).toEqual(["A?", "C?"]));
  });
  it("draws a graph and reports a bad formula", () => {
    render(<ToastProvider><Tools go={() => {}} tool="graph" /></ToastProvider>);
    expect(document.querySelectorAll(".curve-line")).toHaveLength(2);
    expect(screen.getByText(/x\^2 - 4 =/).textContent).toContain("-3");
    for (const big of ["18!", "5e15", "6e23", "5e15 + x"]) { // steps too small to add up once froze the page
      fireEvent.change(screen.getByTestId("fn-1"), { target: { value: big } });
      expect(document.querySelector(".curve-line")!.getAttribute("d")).toMatch(/^M0,[\d.]+L/);
    }
    fireEvent.change(screen.getByTestId("fn-1"), { target: { value: "x^" } });
    expect(screen.getByText("Something is missing at the end.")).toBeTruthy();
    expect(document.querySelectorAll(".curve-line")).toHaveLength(1);
  });
});
