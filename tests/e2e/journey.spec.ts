import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

// The main learning journey on the real backend and built UI. E2E_SHOTS=<folder> also saves screenshots.
const SHOTS = process.env.E2E_SHOTS;
const NOTES = readFileSync(new URL("../eval/fixtures/algorithms_notes.md", import.meta.url));
const Q = "Why do we look at the previous row in 0/1 knapsack?";
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);


test.use({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: SHOTS ? 2 : 1 });

test("ask, inspect, get it wrong, recover, come back", async ({ page, context, baseURL }) => {
  const outside: string[] = [];
  context.on("request", (r) => { if (!r.url().startsWith(baseURL!) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
  await page.goto("/");
  await expect(page.getByTestId("sample-lesson")).toBeVisible();
  await expect(page.getByTestId("continue")).toHaveCount(0);
  await shot(page, "home-new");

  await page.getByTestId("nav-library").click();
  await expect(page.getByText("No books yet")).toBeVisible();
  await page.getByTestId("import-file").setInputFiles({ name: "Algorithms notes.md", mimeType: "text/markdown", buffer: NOTES });
  await expect(page.getByText("Added “Algorithms notes”")).toBeVisible();
  await shot(page, "library");

  // question → answer, the right cells, the right page
  await page.getByTestId("nav-home").click();
  await page.getByTestId("home-ask").fill(Q);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByTestId("workspace")).toBeVisible();
  await expect(page.getByTestId("turn")).toHaveAttribute("data-state", "done");
  await expect(page.getByTestId("step-id")).toHaveText("D[2,5]");
  await expect(page.locator(".dp-cell.now")).toContainText("7");
  await expect(page.locator(".dp-cell.skip")).toContainText("3");
  await expect(page.locator(".dp-cell.take")).toContainText("3");
  await shot(page, "workspace");
  await page.getByTestId("cite").first().click();
  await expect(page.getByTestId("page-reader")).toContainText("page 2 (page 4 of the file)");
  await expect(page.locator(".page-text")).toContainText(/previous row/i);
  await shot(page, "sources");

  // change capacity: text, table and result move together
  await page.getByRole("tab", { name: "Lab" }).click();
  await page.getByTestId("capacity").fill("4");
  await expect(page.getByTestId("step-id")).toHaveText("D[2,4]");
  await expect(page.locator(".dp-cell.now")).toContainText("4");
  await page.getByTestId("back").click();
  await expect(page.getByTestId("step-id")).toHaveText("D[2,3]");
  await page.getByTestId("next").click();

  // practice mode hides the value until it is predicted
  await page.getByTestId("mode").selectOption("practice");
  await expect(page.locator(".dp-cell.now")).not.toContainText("4");
  await page.getByTestId("guess").fill("4");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByTestId("prediction")).toContainText("is right");
  await shot(page, "prediction");
  await page.getByTestId("mode").selectOption("learn");

  // wrong answer → asked, not accused → retry is assisted
  await page.getByTestId("start-problem").click();
  await expect(page.getByTestId("problem")).toContainText("Capacity is 4");
  await page.getByTestId("answer-value").fill("10");
  await page.getByTestId("check-answer").click();
  await expect(page.getByTestId("feedback")).toContainText("Did you use the same item more than once?");
  await shot(page, "misconception");
  await page.getByTestId("confirm-reused_item").click();
  await expect(page.getByTestId("feedback")).toContainText("Each item is available once");
  await page.getByTestId("answer-value").fill("6");
  await page.getByTestId("check-answer").click();
  await expect(page.getByTestId("outcome")).toContainText("solved with help");

  // half-written answer survives closing the window
  await page.getByRole("button", { name: "Another problem" }).click();
  await page.getByTestId("answer-value").fill("12");
  await page.getByTestId("ask").fill("is this ri");
  await page.close();
  const again = await context.newPage();
  await again.goto("/");
  await expect(again.getByTestId("continue")).toContainText("Practice problem in progress");
  await shot(again, "home-return");
  await again.getByTestId("continue").click();
  await expect(again.getByTestId("answer-value")).toHaveValue("12");
  await expect(again.getByTestId("ask")).toHaveValue("is this ri");
  await again.getByTestId("nav-progress").click();
  await expect(again.getByTestId("evidence")).toContainText("With help: 1");
  await shot(again, "progress");
  await again.getByTestId("nav-practice").click();
  await expect(again.getByTestId("practice")).toContainText("This checks what you can do alone");
  await shot(again, "practice");
  expect(outside).toEqual([]);
});

test("books only: a missing topic is refused plainly", async ({ page }) => {
  await page.goto("/#lesson/dp.knapsack01");
  await page.getByTestId("source-mode").selectOption("book");
  await page.getByTestId("ask").fill("What does the chapter on Fourier transforms say?");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("turn").last()).toContainText("couldn't find a passage");
  await page.getByTestId("source-mode").selectOption("mixed");
});

test("the Python and matrix pictures follow their controls", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#lesson/py.references");
  for (let i = 0; i < 2; i++) await page.getByTestId("next").click();
  await expect(page.getByTestId("object-graph")).toContainText("[0, 9]");
  await expect(page.getByTestId("object-graph")).toContainText("shared by both");
  await shot(page, "python");
  await page.getByTestId("copy-kind").selectOption("deep");
  await expect(page.getByTestId("object-graph")).not.toContainText("shared by both");
  await page.goto("/#lesson/la.transform2d");
  await page.getByTestId("next").click();
  await expect(page.getByTestId("points-table")).toContainText("(2, 2)");
  await shot(page, "matrix");
  await page.getByTestId("scale").fill("0");
  await expect(page.getByText("The plane has collapsed")).toBeVisible();
  await page.getByTestId("scale").fill("-1.5");
  await expect(page.getByTestId("points-table")).toContainText("(−1.5, 2)");
});

test("narrow windows, phone and zoom keep everything usable", async ({ page }) => {
  await page.goto("/#lesson/dp.knapsack01");
  await expect(page.getByTestId("workspace")).toBeVisible();
  if (await page.getByText("Back to the lesson").count()) await page.getByText("Back to the lesson").click();
  for (const [name, width, height] of [["1440", 1440, 900], ["1024", 1024, 768], ["phone", 390, 844], ["zoom200", 683, 384]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    await noSideScroll(page);
    if (width < 1050) await page.getByRole("tab", { name: "Lesson" }).click();
    await expect(page.getByTestId("ask")).toBeAttached();
    await shot(page, `lesson-${name}`);
  }
  await page.setViewportSize({ width: 1024, height: 500 });
  const reading = page.locator("#pane-lesson");
  await page.getByTestId("ask").fill("half a thought");
  await reading.evaluate((el) => { el.scrollTop = 120; });
  const top = await reading.evaluate((el) => el.scrollTop);
  await page.getByRole("tab", { name: "Lab" }).click();
  await expect(page.getByTestId("dp-table")).toBeVisible();
  await page.getByRole("tab", { name: "Lesson" }).click();
  expect(await reading.evaluate((el) => el.scrollTop)).toBe(top);
  await expect(page.getByTestId("ask")).toHaveValue("half a thought");
});

test("keyboard only: palette, focus mode, tabs", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-home")).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("take and skip");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("workspace")).toBeVisible();
  await page.keyboard.press("Control+.");
  await expect(page.locator(".rail")).toHaveCount(0);
  await shot(page, "focus");
  await page.keyboard.press("Control+.");
  await page.getByRole("tab", { name: "Lab" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Sources" })).toBeFocused();
  const outline = await page.getByRole("tab", { name: "Sources" }).evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe("solid");
});

for (const scheme of ["light", "dark"] as const) {
  test(`text contrast is at least 4.5:1 (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    for (const hash of ["home", "lesson/dp.knapsack01", "library", "practice", "progress", "chat", "settings", "notes", "plan", "tools", "tools/explain", "tools/calculator", "tools/graph", "tools/focus", "lesson/py.references"]) {
      await page.goto("/#" + hash);
      await page.reload();
      await page.waitForTimeout(500);
      if (hash.startsWith("lesson/dp")) await shot(page, `lesson-${scheme}`);
      const low = await page.evaluate(() => {
        const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number);
        const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
        const out: string[] = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const el = walk.currentNode.parentElement!;
          const text = walk.currentNode.textContent!.trim();
          if (!text || !el.checkVisibility() || el.closest("svg, option, .sr-only, .skip-link, :disabled, .disabled, .avatar, .companion, .studio-preview")) continue;
          let bg = [255, 255, 255];
          for (let e: Element | null = el; e; e = e.parentElement) {
            const c = rgb(getComputedStyle(e).backgroundColor);
            if (c.length === 3 || (c[3] ?? 0) === 1) { bg = c; break; }
          }
          const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg);
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) out.push(`${text.slice(0, 40)} ${ratio.toFixed(2)}`);
        }
        return out;
      });
      expect(low, hash).toEqual([]);
    }
  });
}
