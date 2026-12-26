import { expect, test } from "@playwright/test";

// Visualization engine end-to-end against the real backend + built UI (fixture LLM → keyword router).
test("visualize: prompt → computed animation → play/step → params → saved & reopened", async ({ page, baseURL }) => {
  const external: string[] = [];
  page.on("request", (r) => { const u = r.url(); if (!u.startsWith(baseURL!) && !u.startsWith("data:") && !u.startsWith("blob:")) external.push(u); });
  await page.goto("/");
  await page.getByTestId("nav-visualize").click();
  await page.getByTestId("viz-prompt").fill("show me binary search");
  await page.getByTestId("viz-generate").click();
  const player = page.getByTestId("viz-player");
  await expect(player).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("viz-accuracy")).toContainText(/computed/i);
  const first = await page.getByTestId("viz-caption").innerText();
  for (let i = 0; i < 4; i++) await page.getByTestId("viz-step-next").click();
  await expect(page.getByTestId("viz-caption")).not.toHaveText(first);
  // change the target → recomputed visualization
  const target = page.getByTestId("viz-param-target");
  await target.fill("77");
  await target.blur();
  await expect(page.getByTestId("viz-caption")).toBeVisible();
  await page.waitForTimeout(1200);
  // physics + 3D render without errors
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  for (const prompt of ["projectile motion", "pendulum", "how does a CPU run a program", "neural network", "dc motor"]) {
    await page.getByTestId("viz-prompt").fill(prompt);
    await page.getByTestId("viz-generate").click();
    await expect(page.getByTestId("viz-player")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("viz-play").click();
    await page.waitForTimeout(700);
  }
  expect(errors).toEqual([]);
  // saved list survives reload
  await page.reload();
  await page.getByTestId("nav-visualize").click();
  await expect(page.locator('[data-testid^="viz-saved-"]').first()).toBeVisible();
  expect(external).toEqual([]);
});

test("mistake → visual trace", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-skills").click();
  await page.getByTestId("skill-py.basics").click();
  const ex = page.getByRole("article", { name: "Seconds to minutes" });
  await ex.getByTestId("answer-input").fill("def to_minutes(seconds):\n    return str(seconds // 60)\n");
  await ex.getByTestId("submit-attempt").click();
  await expect(ex.getByTestId("attempt-result")).toBeVisible();
  await ex.getByTestId("show-mistake-visual").click();
  await expect(page.getByTestId("viz-player")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("viz-accuracy")).toContainText(/computed/i);
});
