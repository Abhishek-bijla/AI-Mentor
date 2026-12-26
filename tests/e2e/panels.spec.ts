import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
test.use({ viewport: { width: 1366, height: 768 } });

const next = async (page: Page, n: number) => {
  for (let i = 0; i < n; i++) {
    const at = await page.getByTestId("step").getByText(/Step \d+ of/).innerText();
    await page.getByTestId("next").click();
    await expect(page.getByTestId("step").getByText(/Step \d+ of/)).not.toHaveText(at);
  }
};

test("five more lessons draw their steps and follow their controls", async ({ page }) => {
  await page.goto("/#lesson/rec.callstack");
  await next(page, 3);
  await expect(page.locator(".stack li").first()).toHaveText("f(0)");
  await expect(page.locator(".stack li")).toHaveCount(4);
  await shot(page, "recursion");

  await page.goto("/#lesson/graph.traversal");
  await next(page, 2);
  await expect(page.locator(".node.now")).toContainText("C");
  await shot(page, "graph");
  await page.getByTestId("control-method").getByRole("combobox").selectOption("DFS");
  await expect(page.locator(".node.now")).toContainText("D");

  await page.goto("/#lesson/cpu.pipeline");
  await next(page, 3);
  await expect(page.locator(".trace tbody tr").nth(1)).toContainText("IFwaitwaitID");
  await shot(page, "pipeline");
  await page.getByTestId("control-forwarding").getByRole("combobox").selectOption("on");
  await expect(page.locator(".trace").getByText("wait")).toHaveCount(0);

  await page.goto("/#lesson/db.joins");
  await next(page, 1);
  await expect(page.getByTestId("step")).toContainText("An inner join drops Bilal");
  await shot(page, "joins");
  await page.getByTestId("control-kind").getByRole("combobox").selectOption("left");
  await expect(page.locator(".trace").last()).toContainText("NULL");

  await page.goto("/#lesson/ml.descent");
  await next(page, 6);
  await shot(page, "descent");
  await page.getByTestId("control-lr").getByRole("slider").fill("1.1");
  await expect(page.getByTestId("step")).toContainText("no closer");
  await shot(page, "descent-diverging");
});

test("practice mode asks before it shows", async ({ page }) => {
  await page.goto("/#lesson/graph.traversal");
  await page.getByTestId("mode").selectOption("practice");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByTestId("step")).toContainText("Step 1 of");
  await next(page, 1);
  await expect(page.getByTestId("step")).toContainText("Visit number 2");
  await page.getByTestId("guess").fill("B");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByTestId("prediction")).toContainText("is right");
});
