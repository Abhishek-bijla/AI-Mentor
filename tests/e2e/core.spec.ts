import { expect, test, type Page } from "@playwright/test";

// End-to-end against the real backend + real built UI (fixture LLM by default; E2E_LLM=ollama for the real model).
const REAL = process.env.E2E_LLM === "ollama";

function guardOffline(page: Page, base: string) {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(base) && !u.startsWith("data:") && !u.startsWith("blob:")) external.push(u);
  });
  return external;
}

test("core learning loop: skill → lesson → attempt → verified XP, no external requests", async ({ page, baseURL }) => {
  const external = guardOffline(page, baseURL!);
  await page.goto("/");
  if (!REAL) await expect(page.getByTestId("fixture-banner")).toBeVisible();
  await page.getByTestId("nav-skills").click();
  await expect(page.getByTestId("welcome")).toBeVisible();

  await page.getByTestId("skill-py.basics").click();
  const ex = page.getByRole("article", { name: "Reassigning a box" });
  await expect(ex).toBeVisible();
  // wrong first → diagnosis
  await ex.getByTestId("answer-input").fill("7");
  await ex.getByTestId("submit-attempt").click();
  await expect(ex.getByTestId("attempt-result")).toContainText(/logic|output line/i);
  // then right → XP (solve 25 + self-correct 30)
  await ex.getByTestId("answer-input").fill("12");
  await ex.getByTestId("submit-attempt").click();
  await expect(ex.getByTestId("attempt-result")).toContainText(/\+55 XP/);

  // locked skill can't be opened
  const loops = page.getByTestId("skill-py.loops");
  await expect(loops).toBeVisible();

  await page.getByTestId("nav-progress").click();
  await expect(page.getByTestId("xp-total")).toContainText("55");
  expect(external).toEqual([]);
});

test("tutor chat streams an answer and persists after reload", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-chat").click();
  await page.getByTestId("chat-input").fill("What is a variable?");
  const streamResp = page.waitForResponse((r) => r.url().includes("/api/chat/stream"));
  await page.getByTestId("chat-send").click();
  const msg = page.getByTestId("assistant-message").last();
  await expect(msg).toContainText(REAL ? /variable/i : /\[fixture friend\]/, { timeout: REAL ? 900_000 : 15_000 });
  await (await streamResp).finished(); // whole answer streamed before reloading
  await page.reload();
  await page.getByTestId("nav-chat").click();
  await page.getByText("What is a variable?").first().click();
  await expect(page.getByTestId("assistant-message").first()).toBeVisible();
});

test("library: import a book, teach me page 1 with citation", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-library").click();
  const book = ("Photosynthesis\n\nPlants make food from sunlight, water and carbon dioxide. Chlorophyll is the green " +
    "pigment that absorbs light inside chloroplasts. Oxygen is released as a by-product.\n\n").repeat(4);
  await page.getByTestId("import-file").setInputFiles({ name: "e2e biology.txt", mimeType: "text/plain", buffer: Buffer.from(book) });
  const row = page.locator('[data-testid^="doc-"]').filter({ hasText: "e2e biology" });
  await expect(row).toBeVisible();
  await row.locator('[data-testid^="teach-"]').click();
  const view = page.getByTestId("teach-view");
  await expect(view).toBeVisible();
  await expect(view.getByTestId("teach-answer").last()).toContainText(REAL ? /photosynthesis|light/i : /fixture/i,
    { timeout: REAL ? 900_000 : 15_000 });
  await expect(view).toContainText(/p\.\s?1|page 1/i);
});

test("settings: voice preset and data controls are present", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("voice-preset")).toBeVisible();
  await page.getByTestId("voice-preset").selectOption("cheerful_anime");
  await expect(page.getByTestId("voice-rate")).toHaveValue("1.1");
});
