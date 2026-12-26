import { expect, test } from "@playwright/test";

test("Progress asks the tutor about the learner's own record", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-progress").click();
  const card = page.getByRole("region", { name: "Ask about your learning" });
  await expect(card).toBeVisible();
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/progress-ask.png` });
  const reply = page.waitForResponse((r) => r.url().endsWith("/api/chat/stream"));
  await card.getByRole("button", { name: "Analyse my learning" }).click();
  expect(await (await reply).text()).toContain('"evidence": "record"');
  await expect(page.getByTestId("assistant-message")).toHaveCount(1);
});
