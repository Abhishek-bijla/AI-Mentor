import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
test.use({ viewport: { width: 1366, height: 768 } });
test.describe.configure({ mode: "serial" });

test("a note saves itself, survives a reload and becomes flashcards", async ({ page }) => {
  await page.goto("/#notes");
  await page.getByTestId("new-note").click();
  await page.getByTestId("note-title").fill("Dynamic programming");
  await page.getByTestId("note-body").fill("Row i-1 :: the earlier items only\nCapacity :: how much weight still fits\nPlain sentence.");
  await expect(page.getByTestId("note-state")).toHaveText("Saved");
  await page.getByTestId("note-cards").click();
  await expect(page.getByText("2 new cards added.")).toBeVisible();
  await shot(page, "notes");
  await page.reload();
  await expect(page.getByTestId("note-body")).toHaveValue(/earlier items only/);
  await page.getByTestId("cards-tab").click();
  await expect(page.getByTestId("flashcard")).toContainText("2 due");
  await expect(page.getByTestId("card-back")).toHaveCount(0);
  await page.getByRole("button", { name: "Show answer" }).click();
  await shot(page, "flashcards");
  await page.getByRole("button", { name: "I knew it" }).click();
  await expect(page.getByTestId("flashcard")).toContainText("1 due");
});

test("leaving a note straight after typing still saves it", async ({ page }) => {
  await page.goto("/#notes");
  await page.getByTestId("note-body").fill("typed just before leaving");
  await page.getByTestId("nav-home").click();
  await expect(page.getByTestId("home")).toBeVisible();
  await page.goto("/#notes");
  await expect(page.getByTestId("note-body")).toHaveValue("typed just before leaving");
});

test("an exam keeps answers over a reload and shows solutions only at the end", async ({ page }) => {
  await page.goto("/#practice");
  await page.getByTestId("open-exam").click();
  await page.getByLabel("Questions").fill("3");
  await page.getByLabel("Minutes").fill("5");
  await page.getByTestId("start-exam").click();
  const q = page.getByTestId("exam-question");
  await expect(q).toHaveCount(3);
  await expect(page.getByTestId("time-left")).toHaveText(/^[45]:\d\d$/);
  await expect(page.locator(".feedback")).toHaveCount(0);
  const saved = page.waitForResponse((r) => r.url().includes("/answer"));
  await q.first().locator("input").first().fill("7");
  await saved;
  await shot(page, "exam");
  await page.reload();
  await expect(q.first().locator("input").first()).toHaveValue("7");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: /of 3 correct/ })).toBeVisible();
  await expect(page.locator(".feedback")).toHaveCount(3);
  await shot(page, "exam-result");
});

test("a syllabus becomes a dated plan that remembers what is done", async ({ page }) => {
  await page.goto("/#plan");
  await page.getByTestId("plan-title").fill("Algorithms");
  const d = new Date(Date.now() + 12 * 864e5);
  await page.getByTestId("plan-date").fill(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  await page.getByTestId("plan-topics").fill("Recursion\nBFS and DFS\nKnapsack\nGreedy methods");
  await page.getByRole("button", { name: "Make plan" }).click();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await page.getByRole("checkbox").first().check();
  await expect(page.getByText("8 of 9 left.")).toBeVisible();
  await shot(page, "plan");
  await page.reload();
  await expect(page.getByRole("checkbox").first()).toBeChecked();
  await page.getByRole("button", { name: "Open lesson" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Each call waits");
});
