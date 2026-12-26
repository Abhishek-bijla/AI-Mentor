import { expect, test } from "@playwright/test";

// The real model writes matrices, fractions and tables. The words here are an example of its output.
const ANSWER = "Write both as matrices:\n\n\\[\nA = \\begin{bmatrix} 2 & 1 \\\\ 0 & 3 \\end{bmatrix},\n\\qquad\nv = \\begin{bmatrix} 1 \\\\ 2 \\end{bmatrix}\n\\]\n\nRow 1: \\(2 \\times 1 + 1 \\times 2 = 4\\). One gradient step is \\(x_{t+1} = x_t - \\eta \\frac{\\partial f}{\\partial x}\\), and filling the table takes $O(nW)$.\n\n| Item | Weight | Value |\n|---|---|---|\n| A | 2 | 3 |\n| **B** | 3 | \\(2^2\\) |\n\n---\n\nIt costs $5 and $6.";

test("an answer shows formulas and tables, not their code", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  await page.route("**/api/chat/stream", (r) => r.fulfill({ contentType: "text/event-stream", body: [
    ["meta", { request_id: "r1", session_id: 1, queue_position: 0, citations: [], source_mode: "general", conflict: false, evidence: "general", intent: "explain", lesson_id: null }],
    ["token", { text: ANSWER }], ["done", { message_id: 1, tokens: 9, first_token_ms: 1, total_ms: 2, tokens_per_sec: 5, finish_reason: "stop", final_text: ANSWER, used: [], removed_refs: [], unknown_pages: [], step: null }],
  ].map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") }));
  await page.goto("/#lesson/la.transform2d");
  await page.getByTestId("ask").fill("Multiply the matrix by the vector");
  await page.getByTestId("send").click();
  const answer = page.locator(".md").last();
  await expect(answer.locator("math")).toHaveCount(5);
  await expect(answer.locator("mtable mtr")).toHaveCount(4);
  await expect(answer.locator("table tbody tr")).toHaveCount(2);
  await expect(answer).not.toContainText("\\");
  await expect(answer).toContainText("It costs $5 and $6.");
  // The matrix is drawn as rows, not as one line.
  expect((await answer.locator("math").first().boundingBox())!.height).toBeGreaterThan(35);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/formula.png` });
  expect(problems).toEqual([]);
});
