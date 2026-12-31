import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Chapter, ChapterCheck, DocumentInfo } from "../api/contract";
import { chapterNote, ChaptersView } from "../screens/Chapters";
import { readPlace } from "../App";
import { Library } from "../screens/Library";

const doc: DocumentInfo = { id: "d1", title: "Algorithms", filename: "a.pdf", pages: 20, chunks: 40, bytes: 1, created_at: "2026-12-20T18:00:00Z" };
const chapter = (o: Partial<Chapter> = {}): Chapter => ({ id: 7, document_id: "d1", book: "Algorithms", title: "Chapter 3: Trees", first_page: 9, last_page: 14, can_check: true, level: "new", due_at: null, due: false,
  checks: 0, counted: 0, correct: 0, helped: false, missed: [], open_check: null, ...o });
const check = (o: Partial<ChapterCheck> = {}): ChapterCheck => ({ id: 3, chapter: chapter(), later: false, started_at: "2026-12-31T10:00:00Z", finished_at: null, helped: false, planned: 2, questions: [], counted: 0, correct: 0, missed: [], ...o });
const q = (n: number, choice: number | null = null) => ({ question: `Question ${n}?`, options: ["one", "two", "three", "four"], choice });

function serve(routes: Record<string, () => unknown>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push(key + (init?.body ? " " + String(init.body) : ""));
    const body = routes[key]?.();
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body ?? { error: { code: "not_found", message: key } }), { status: body ? 200 : 404 });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("chapters", () => {
  it("asks every question, hides answers until the end, then teaches the missed page and drops a wrong question", async () => {
    let n = 0;
    const answers: (number | null)[] = [null, null];
    const now = () => check({ questions: Array.from({ length: n }, (_, i) => q(i + 1, answers[i])) });
    const result = (disputed = false) => check({ finished_at: "2026-12-31T10:05:00Z", counted: disputed ? 1 : 2, correct: 1, missed: disputed ? [] : [11], chapter: chapter({ checks: 1, level: "unsure", due_at: "2027-01-02T10:05:00Z" }),
      questions: [{ ...q(1, 0), answer_index: 0, correct: true, evidence: "Trees have one root.", page: 9, disputed: false }, { ...q(2, -1), answer_index: 2, correct: false, evidence: "A leaf has no child.", page: 11, disputed }] });
    const calls = serve({
      "GET /api/documents/d1/chapters": () => ({ document_id: "d1", title: "Algorithms", found_by: "pages", chapters: [chapter()] }),
      "POST /api/chapters/7/check": now,
      "POST /api/checks/3/question": () => { n += 1; return now(); },
      "PUT /api/checks/3/answer": () => { const i = answers.indexOf(null); answers[i] = i === 0 ? 0 : -1; return now(); },
      "POST /api/checks/3/finish": () => result(),
      "PUT /api/checks/3/dispute": () => result(true),
    });
    const onTeach = vi.fn(), onRead = vi.fn(), onStart = vi.fn();
    render(<ChaptersView doc={doc} onTeach={onTeach} onRead={onRead} onStart={onStart} onClose={() => {}} />);
    expect(await screen.findByText(/split by pages/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Check me" })));
    expect(onStart).toHaveBeenCalled();
    expect(await screen.findByText("Question 1?")).toBeTruthy();
    expect(screen.queryByText(/The book says/)).toBeNull();
    fireEvent.click(screen.getByLabelText("one"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save answer" })));
    expect(await screen.findByText("Question 2?")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "I don't know" })));
    expect(await screen.findByTestId("check-result")).toBeTruthy();
    expect(calls.filter((c) => c.startsWith("POST /api/checks/3/question"))).toHaveLength(2);
    expect(calls).toContain('PUT /api/checks/3/answer {"index":1,"choice":-1}');
    fireEvent.click(screen.getByTestId("teach-missed"));
    expect(onTeach).toHaveBeenCalledWith([11]);
    fireEvent.click(screen.getByRole("button", { name: "Open page 11" }));
    expect(onRead).toHaveBeenCalledWith(11, "A leaf has no child.");
    await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "This question is wrong" })[1]));
    await waitFor(() => expect(screen.getByText(/1 of 1 right/)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Count this question again" })).toBeTruthy();
  });

  it("offers another try when the model writes nothing usable", async () => {
    let ok = false;
    serve({
      "GET /api/documents/d1/chapters": () => ({ document_id: "d1", title: "Algorithms", found_by: "headings", chapters: [chapter({ open_check: 3 }), chapter({ id: 8, can_check: false })] }),
      "POST /api/chapters/7/check": () => check(),
      "POST /api/checks/3/question": () => (ok ? check({ questions: [q(1)] }) : new Response(JSON.stringify({ error: { code: "no_question", message: "Try again." } }), { status: 502 })),
    });
    render(<ChaptersView doc={doc} onTeach={() => {}} onRead={() => {}} onClose={() => {}} />);
    const go = await screen.findByRole("button", { name: "Continue check" });
    await act(async () => fireEvent.click(go));
    const alert = await screen.findByRole("alert");
    ok = true;
    await act(async () => fireEvent.click(alert.querySelector("button")!));
    expect(await screen.findByText("Question 1?")).toBeTruthy();
  });

  it("says plainly what a check showed", () => {
    expect(chapterNote(chapter())).toBe("");
    expect(chapterNote(chapter({ checks: 1, counted: 5, correct: 3, missed: [41, 44], due_at: "2020-01-01T00:00:00Z", due: true }))).toBe("3 of 5 right · missed p. 41, p. 44 · time to check again");
  });

  it("opens a book's chapters from a link", () => {
    expect(readPlace("#library/d1/chapters")).toEqual({ screen: "library", book: "d1", chapters: true });
    expect(readPlace("#library/d1")).toEqual({ screen: "library", book: "d1" });
  });
});

it("leaving the Library after opening a chapter list does not crash when scrolling returns a promise", async () => {
  const before = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof before;
  try {
    serve({ "GET /api/documents": () => [doc], "GET /api/settings": () => ({ tts_enabled: false }), "GET /api/documents/d1/chapters": () => ({ document_id: "d1", title: "Algorithms", found_by: "headings", chapters: [chapter()] }) });
    const view = render(<Library openBook="d1" openChapters />);
    expect(await screen.findByTestId("chapter-7")).toBeTruthy();
    expect(() => view.unmount()).not.toThrow();
  } finally { Element.prototype.scrollIntoView = before; }
});
