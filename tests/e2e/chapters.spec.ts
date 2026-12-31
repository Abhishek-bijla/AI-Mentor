import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;
test.use({ viewport: { width: 1366, height: 768 } });
const topics = ["stack", "queue", "tree", "graph", "heap", "array", "record", "string"];
const body = (name: string) => topics.map((t) => `The ${t} in ${name} keeps its ${t} items in the ${t} order. A ${t} of ${name} grows when a ${t} item is added to it. Every ${t} in ${name} has a ${t} limit that never moves.`).join("\n\n");

test("a chapter check finds the weak chapter, teaches its page and is remembered", async ({ page }) => {
  const crashes: string[] = [];
  page.on("pageerror", (e) => crashes.push(String(e)));
  await page.goto("/#library");
  await page.getByTestId("import-file").setInputFiles({ name: "structures.txt", mimeType: "text/plain", buffer: Buffer.from(`Chapter 1 Storage\n${body("storage")}\fChapter 2 Motion\n${body("motion")}`) });
  const row = page.locator("li.book", { hasText: "structures" });
  await row.getByRole("button", { name: "Chapters" }).click();
  const chapters = page.getByTestId("chapters");
  const second = chapters.locator("li.chapter", { hasText: "Chapter 2: Motion" });
  await expect(second).toContainText("Not checked yet");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/chapters.png` });
  await second.getByRole("button", { name: "Check me" }).click();
  for (let n = 1; n <= 5; n++) {
    await expect(chapters.getByText(`Question ${n} of 5`)).toBeVisible();
    await expect(chapters.locator("fieldset")).toBeVisible();
    if (n === 2) { // leaving in the middle loses nothing
      await page.reload();
      await page.locator("li.book", { hasText: "structures" }).getByRole("button", { name: "Chapters" }).click();
      await second.getByRole("button", { name: "Continue check" }).click();
      await expect(chapters.getByText("Question 2 of 5")).toBeVisible();
    }
    if (n < 3) await chapters.getByRole("button", { name: "I don't know" }).click();
    else {
      await chapters.locator(".mcq-option", { hasText: "in motion" }).or(chapters.locator(".mcq-option", { hasText: "of motion" })).first().click();
      await chapters.getByRole("button", { name: "Save answer" }).click();
    }
  }
  const result = page.getByTestId("check-result");
  await expect(result.getByRole("heading", { name: /3 of 5 right/ })).toBeVisible();
  await expect(result).toContainText("Weak");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/chapter-result.png` });
  await page.setViewportSize({ width: 375, height: 760 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/chapter-result-375.png` });
  await page.setViewportSize({ width: 1366, height: 768 });
  await result.getByTestId("teach-missed").click();
  const teach = page.getByTestId("teach-view");
  await expect(teach.locator(".teach-pages li")).toHaveCount(1);
  await expect(teach).toContainText("Page 2");
  await expect(teach.getByTestId("teach-answer")).toContainText("fixture");
  await page.goto("/#progress");
  await expect(page.getByTestId("book-chapters")).toContainText("Chapter 2: Motion");
  await page.getByTestId("book-chapters").getByRole("button", { name: "Open" }).click();
  await expect(second).toContainText("missed p. 2");
  expect(crashes).toEqual([]);
});

test("a study plan is made from the chapters of a book", async ({ page }) => {
  await page.goto("/#library");
  await page.getByTestId("import-file").setInputFiles({ name: "planbook.txt", mimeType: "text/plain", buffer: Buffer.from(`Chapter 1 Heat\n${body("heat")}\fChapter 2 Light\n${body("light")}`) });
  await expect(page.locator("li.book", { hasText: "planbook" })).toBeVisible();
  await page.goto("/#plan");
  await page.getByLabel("Book", { exact: true }).selectOption({ label: "planbook" });
  await page.getByLabel("Every chapter").check();
  const d = new Date(Date.now() + 12 * 864e5);
  await page.getByTestId("plan-date").fill(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  const box = await page.getByLabel("Chapter 1: Heat").boundingBox(), next = await page.getByLabel("Chapter 2: Light").boundingBox();
  expect(next!.y).toBeGreaterThan(box!.y); // one chapter per line
  expect(box!.width).toBeLessThan(30); expect(next!.y - box!.y).toBeLessThan(60);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/plan-form.png` });
  await page.getByRole("button", { name: "Make plan" }).click();
  await expect(page.locator(".plan-item", { hasText: "Chapter 2: Light" })).toHaveCount(2);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/plan-books.png` });
  await page.getByRole("button", { name: "Open chapters" }).first().click();
  await expect(page.getByTestId("chapters")).toContainText("Chapter 1: Heat");
  await page.goto("/#progress");
  await expect(page.getByTestId("remembering")).toContainText("Nothing to compare yet");
  if (SHOTS) { await page.getByTestId("book-chapters").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/progress.png` }); }
  await page.goto("/#plan");
  page.once("dialog", (x) => void x.accept());
  await page.getByRole("button", { name: "Remove plan" }).click();
  await expect(page.getByRole("button", { name: "Make plan" })).toBeVisible();
});
