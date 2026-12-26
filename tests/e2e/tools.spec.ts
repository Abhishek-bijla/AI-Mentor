import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
test.use({ viewport: { width: 1366, height: 768 } });

test("a tool answers, and the answer becomes a note", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("today")).toBeVisible();
  await expect(page.getByTestId("streak")).toHaveText(/\d/);
  await shot(page, "home-top");
  await page.getByTestId("nav-tools").click();
  await shot(page, "tools");
  await page.getByTestId("tool-explain").click();
  await page.getByRole("button", { name: "Use an example" }).click();
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/chat/stream"));
  await page.getByTestId("tool-run").click();
  expect((await sent).postDataJSON()).toMatchObject({ tool: "explain" });
  await expect(page.getByTestId("turn")).toHaveAttribute("data-state", "done");
  await page.getByRole("button", { name: "Save as note" }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
  await page.getByTestId("tool-run").click(); // a second run starts fresh
  await expect(page.getByTestId("turn")).toHaveCount(1);
  await page.goBack();
  await expect(page.getByTestId("tools")).toBeVisible();
  await page.getByTestId("nav-notes").click();
  await expect(page.getByText(/^Explain simply: How does an LLM/).first()).toBeVisible();
  await page.getByTestId("nav-home").click();
  await expect(page.getByTestId("streak")).toHaveText("1");
});

test("cards, calculator, graph and timer", async ({ page }) => {
  await page.goto("/#tools/cards");
  await page.getByTestId("card-text").fill("Stacks and queues");
  await page.getByTestId("make-cards").click();
  await page.getByTestId("save-cards").click();
  await expect(page.getByText("Saved 2 cards.")).toBeVisible();
  await page.goto("/#tools/calculator");
  await page.getByTestId("calc-in").fill("2^10 + sqrt(144)");
  await expect(page.getByTestId("calc-out")).toHaveText("= 1036");
  await page.getByRole("button", { name: "Keep in history" }).click();
  await shot(page, "calculator");
  await page.goto("/#tools/graph");
  await expect(page.locator(".curve-line")).toHaveCount(2);
  await shot(page, "graph");
  await page.goto("/#tools/focus");
  await page.getByTestId("focus-start").click();
  await shot(page, "focus");
  await page.getByTestId("nav-library").click();
  await expect(page.getByTestId("focus-chip")).toContainText(/2[45]:\d\d/);
  await page.reload();
  await expect(page.getByTestId("focus-chip")).toBeVisible();
});

test("every tool fits a phone and a small laptop window", async ({ page }) => {
  for (const width of [375, 800, 1100]) {
    await page.setViewportSize({ width, height: 760 });
    for (const t of ["home", "tools", "tools/exam", "tools/cards", "tools/calculator", "tools/graph", "tools/focus"]) {
      await page.goto("/#" + t);
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => { const m = document.querySelector("main")!; return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth); }), `${t} at ${width}`).toBeLessThanOrEqual(0);
      if (t === "home" || t === "tools/calculator") await shot(page, `${t.replace("/", "-")}-${width}`);
    }
  }
});
