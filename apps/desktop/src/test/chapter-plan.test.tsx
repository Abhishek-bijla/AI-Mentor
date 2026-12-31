import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Remembering } from "../api/contract";
import { Plan } from "../screens/Plan";
import { RememberingView } from "../screens/Progress";

afterEach(() => vi.unstubAllGlobals());
const chapter = (id: number, title: string, level: string) => ({ id, title, level, document_id: "d1", book: "Algorithms", first_page: 1, last_page: 5, can_check: true, due_at: null, due: false, checks: 0, counted: 0, correct: 0, helped: false, missed: [], open_check: null });

it("makes a plan from the chapters of a book and opens them from the plan", async () => {
  const bodies: unknown[] = [];
  const plan = { title: "DAA", exam_date: "2099-01-20", today: "2099-01-01", items: [
    { id: 0, date: "2099-01-01", topic: "Trees", kind: "study", lesson_id: null, done: false, chapter: { id: 2, document_id: "d1", level: "weak", first_page: 1, last_page: 5 } },
    { id: 1, date: "2099-01-04", topic: "Trees", kind: "review", lesson_id: null, done: false, chapter: { id: 2, document_id: "d1", level: "weak", first_page: 1, last_page: 5 } }] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/plan" && init?.method === "POST") { bodies.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ plan })); }
    if (url === "/api/plan") return new Response(JSON.stringify({ plan: null }));
    if (url === "/api/documents") return new Response(JSON.stringify([{ id: "d1", title: "Algorithms", filename: "a.pdf", pages: 9, chunks: 9, bytes: 1, created_at: "" }]));
    if (url === "/api/documents/d1/chapters") return new Response(JSON.stringify({ document_id: "d1", title: "Algorithms", found_by: "headings", chapters: [chapter(1, "Arrays", "new"), chapter(2, "Trees", "weak")] }));
    return new Response("{}", { status: 404 });
  }));
  const go = vi.fn();
  render(<Plan go={go} />);
  const book = await screen.findByLabelText("Book");
  await act(async () => fireEvent.change(book, { target: { value: "d1" } }));
  fireEvent.click(await screen.findByLabelText("Every chapter"));
  fireEvent.click(screen.getByLabelText("Arrays"));
  fireEvent.change(screen.getByTestId("plan-date"), { target: { value: "2099-01-20" } });
  expect(screen.getByText(/1 to study,/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Make plan" })));
  expect(bodies).toEqual([{ title: "", exam_date: "2099-01-20", topics: [""], chapter_ids: [2] }]);
  expect(await screen.findAllByText("(weak)")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Check chapter" }));
  expect(go).toHaveBeenCalledWith({ screen: "library", book: "d1", chapters: true });
});

const row = (n: number) => ({ title: `Chapter ${n}`, book: "A", document_id: "d1", first: { counted: 5, correct: 2 }, later: { counted: 5, correct: 5 }, later_at: "" });
const show = (o: Partial<Remembering>) => render(<RememberingView r={{ chapters: [], enough: false, needed: 3, first: null, later: null, lesson_reviews: { passed: 0, total: 0 }, ...o }} />).container.textContent;
it("claims a direction only when there is enough to compare", () => {
  expect(show({})).toContain("Nothing to compare yet");
  expect(show({ chapters: [row(1)], needed: 2, first: 0.4, later: 1 })).toContain("Too early to say. Check 2 more chapters");
  const all = [row(1), row(2), row(3)];
  expect(show({ chapters: all, enough: true, needed: 0, first: 0.4, later: 0.8 })).toContain("You remember more now: 40% right the first time, 80%");
  expect(show({ chapters: all, enough: true, needed: 0, first: 0.8, later: 0.6 })).toContain("You remember less now");
  expect(show({ chapters: all, enough: true, needed: 0, first: 0.8, later: 0.82 })).toContain("About the same");
});
