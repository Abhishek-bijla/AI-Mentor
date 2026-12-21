import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] }, locale: "en-US" });

test("offline 3D lab renders integrals and animates the transmission", async ({ page, baseURL }) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("http") && !url.startsWith(baseURL!)) external.push(url);
  });

  await page.goto("/");
  await page.getByTestId("nav-visualize").click();
  await page.getByRole("button", { name: "Open 3D lab" }).click();
  const lab = page.getByTestId("visualize-lab");
  const view = lab.getByTestId("lab-3d-viewport");
  const canvas = view.locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(lab.getByTestId("lab-exact")).toHaveText("2.666667");
  const subdivisions = lab.getByRole("slider", { name: "Subdivisions" });
  await subdivisions.press("Home");
  await expect(lab.getByTestId("lab-estimate")).toHaveText("2.5");
  await subdivisions.press("End");
  await expect(lab.getByTestId("lab-estimate")).toHaveText("2.666377");

  await lab.getByRole("button", { name: "Double integral" }).click();
  await expect(canvas).toBeVisible();
  await expect(lab.getByTestId("lab-exact")).toHaveText("6.666667");
  await lab.getByRole("slider", { name: "Upper x bound" }).press("End");
  await expect(lab.getByTestId("lab-exact")).toHaveText("12.5");
  const volumePath = test.info().outputPath("double-integral.png");
  const volume = await view.screenshot({ path: volumePath });
  await test.info().attach("double integral", { path: volumePath, contentType: "image/png" });
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.48);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.66, box.y + box.height * 0.58, { steps: 6 });
  await page.mouse.up();
  expect((await view.screenshot()).equals(volume)).toBe(false);
  await lab.getByRole("button", { name: "Reset view" }).click();

  const model = page.waitForResponse((response) => (
    /\/assets\/spur-transmission-[\w-]+\.glb$/.test(new URL(response.url()).pathname)
    && response.ok()
  ));
  await lab.getByRole("button", { name: "Spur gears" }).click();
  await model;
  await expect(canvas).toBeVisible();
  await expect(lab.getByRole("button", { name: "Run gears" })).toBeEnabled();
  await expect(lab.getByTestId("lab-gear-output")).toHaveText("Driven speed 6 rpm");
  await lab.getByRole("slider", { name: "Driver speed" }).press("End");
  await expect(lab.getByTestId("lab-gear-output")).toHaveText("Driven speed 24 rpm");
  const gearsPath = test.info().outputPath("spur-gears.png");
  const stationary = await view.screenshot({ path: gearsPath });
  await test.info().attach("spur gears", { path: gearsPath, contentType: "image/png" });
  await lab.getByRole("button", { name: "Run gears" }).click();
  await expect.poll(async () => (await view.screenshot()).equals(stationary)).toBe(false);
  await lab.getByRole("button", { name: "Reverse" }).click();
  await expect(lab.getByRole("button", { name: "Reverse" })).toHaveAttribute("aria-pressed", "true");
  await lab.getByRole("button", { name: "Pause gears" }).click();
  await page.getByRole("button", { name: "Close 3D lab" }).click();
  await expect(canvas).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

test("3D lab keeps integral results available without WebGL", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind: string, options?: unknown) {
      return kind.includes("webgl") ? null : Reflect.apply(original, this, [kind, options]);
    } as typeof original;
  });
  await page.goto("/");
  await page.getByTestId("nav-visualize").click();
  await page.getByRole("button", { name: "Open 3D lab" }).click();
  await expect(page.getByText("The 3D view needs WebGL 2.", { exact: false })).toBeVisible();
  await expect(page.getByTestId("lab-exact")).toBeVisible();
  await page.getByRole("button", { name: "Spur gears" }).click();
  await expect(page.getByRole("button", { name: "Run gears" })).toBeDisabled();
  await expect(page.getByTestId("lab-gear-output")).toBeVisible();
});

test("3D lab can still calculate gear speed when the model is unavailable", async ({ page }) => {
  await page.route("**/assets/spur-transmission-*.glb", (route) => route.abort());
  await page.goto("/");
  await page.getByTestId("nav-visualize").click();
  await page.getByRole("button", { name: "Open 3D lab" }).click();
  await page.getByRole("button", { name: "Spur gears" }).click();
  await expect(page.getByText("The gear model could not load.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run gears" })).toBeDisabled();
  await page.getByRole("slider", { name: "Driver speed" }).press("End");
  await expect(page.getByTestId("lab-gear-output")).toHaveText("Driven speed 24 rpm");
});
