/** Theme, contrast, keyboard, scroll position, undo, layout shifts, lost server, feature switches, caching. */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1366, height: 768 } });
const SCREENS = ["home", "library", "practice", "progress", "chat", "notes", "plan", "exam", "skills", "visualize", "settings", "lesson/dp.knapsack01"];
const open = async (page: Page, s: string) => { await page.goto("/#" + s); await page.reload(); await page.waitForLoadState("networkidle"); };

/** Text whose contrast with what is behind it is under 4.5 (3 for large text). Skips disabled controls and text on pictures or gradients. */
const weakText = () => {
  const parse = (c: string) => (/rgba?\(([^)]+)\)/.exec(c)?.[1].split(/[ ,/]+/).map(Number) ?? [0, 0, 0, 0]) as number[];
  const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const out: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement!;
    if (!walk.currentNode.textContent!.trim() || e.closest(":disabled, .sr-only, svg, option, [aria-hidden=true]") || !e.checkVisibility()) continue;
    let under: Element | null = e, bg: number[] | null = null;
    for (; under; under = under.parentElement) {
      const s = getComputedStyle(under);
      if (s.backgroundImage !== "none") break;
      const c = parse(s.backgroundColor);
      if ((c[3] ?? 1) > 0.99) { bg = c; break; }
    }
    if (!bg) continue;
    const s = getComputedStyle(e), a = lum(parse(s.color).slice(0, 3)), b = lum(bg.slice(0, 3));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), size = parseFloat(s.fontSize);
    if (ratio < (size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5)) out.push(`${ratio.toFixed(2)} "${walk.currentNode.textContent!.trim().slice(0, 30)}" .${e.className}`);
  }
  return out;
};

for (const theme of ["light", "dark"]) {
  test(`text is easy to read on every screen, ${theme}`, async ({ page }) => {
    await page.goto("/#settings");
    await page.getByTestId(`theme-${theme}`).check();
    const weak: string[] = [];
    for (const s of SCREENS) {
      await open(page, s);
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      weak.push(...(await page.evaluate(weakText)).map((w) => `${s}: ${w}`));
    }
    expect(weak).toEqual([]);
    await page.evaluate(() => { const p = document.createElement("p"); p.textContent = "too weak"; p.style.color = "#888"; p.style.background = "#999"; document.querySelector("main")!.append(p); });
    expect((await page.evaluate(weakText)).join()).toContain("too weak"); // the check itself works
  });
}

test("screens don't jump while they load, and nothing breaks the content rules", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.addInitScript(() => {
    (window as never as { cls: number }).cls = 0;
    (window as never as { moved: string[] }).moved = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { const s = e as never as { value: number; hadRecentInput: boolean }; if (s.hadRecentInput) return; (window as never as { cls: number }).cls += s.value;
      for (const n of (e as never as { sources: { node: Element | null; previousRect: DOMRect; currentRect: DOMRect }[] }).sources) (window as never as { moved: string[] }).moved.push(`${s.value.toFixed(3)} ${n.node?.nodeName}.${n.node?.className} ${n.node?.textContent?.slice(0, 30)} ${Math.round(n.previousRect.y)}>${Math.round(n.currentRect.y)}`); })).observe({ type: "layout-shift", buffered: true });
  });
  // Answers arrive one after another, as on a busy computer.
  let n = 0;
  await page.route("**/api/**", async (r) => { await new Promise((ok) => setTimeout(ok, 80 * (n++ % 5))); await r.continue(); });
  const shifts: Record<string, number> = {};
  for (const s of SCREENS) { await open(page, s); await page.waitForTimeout(200); const moved = await page.evaluate(() => (window as never as { moved: string[] }).moved); if (moved.length > 1) console.log(s, moved.join(" | ")); shifts[s] = Math.round((await page.evaluate(() => (window as never as { cls: number }).cls)) * 1000) / 1000; }
  console.log("layout shift per screen", JSON.stringify(shifts));
  expect(Object.entries(shifts).filter(([, v]) => v > 0.1)).toEqual([]);
  expect(problems).toEqual([]);
});

test("the menu, a screen and a toast work with the keyboard alone", async ({ page }) => {
  await open(page, "home");
  await page.keyboard.press("Tab");
  await expect(page.locator(".skip-link")).toBeFocused();
  for (let i = 0; i < 20 && !(await page.getByTestId("nav-notes").evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  await expect(page.getByTestId("new-note")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("new-note")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByTestId("note-title").fill("To delete");
  await expect(page.getByTestId("note-state")).toHaveText("Saved");
  await page.getByTestId("note-delete").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("toast")).toContainText("Deleted “To delete”.");
  await page.getByRole("button", { name: "Undo" }).focus();
  await page.waitForTimeout(8500); // a toast in use stays
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("note-title")).toHaveValue("To delete");
});

test("Back returns to the same place on the page", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 500 });
  await open(page, "practice");
  const main = page.locator("main");
  await main.evaluate((m) => { m.scrollTop = 240; });
  await page.getByTestId("nav-notes").click();
  await expect(page.getByTestId("notes")).toBeVisible();
  expect(await main.evaluate((m) => m.scrollTop)).toBe(0);
  await page.goBack();
  await expect.poll(() => main.evaluate((m) => m.scrollTop)).toBe(240);
});

test("a lost server is reported, retried and recovered from", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("home")).toBeVisible();
  await page.route("**/api/notes?**", (r) => r.abort());
  await page.getByTestId("nav-notes").click();
  await expect(page.getByRole("alert").getByText("Try again")).toBeVisible();
  await page.unroute("**/api/notes?**");
  await page.getByRole("alert").getByText("Try again").click();
  await expect(page.getByRole("alert").filter({ hasText: "Cannot reach" })).toHaveCount(0);
  await page.route("**/assets/Exam-*.js", (r) => r.abort());
  await page.goto("/#exam");
  await page.reload();
  await expect(page.getByTestId("screen-error")).toContainText("couldn't be loaded");
  await expect(page.getByTestId("nav-home")).toBeVisible();
});

test("a feature can be switched off, and Health shows what was measured", async ({ page }) => {
  await open(page, "settings");
  await expect(page.getByTestId("nav-plan")).toBeVisible();
  await page.getByTestId("flag-study_plan").uncheck();
  await expect(page.getByTestId("nav-plan")).toHaveCount(0);
  await page.getByTestId("flag-study_plan").check();
  await expect(page.getByTestId("nav-plan")).toBeVisible();
  await page.getByTestId("diagnostics").locator("summary").click();
  await expect(page.getByTestId("diagnostics")).toContainText("GET /api/");
});

test("the second visit reads the app's files from the browser cache", async ({ page }) => {
  await open(page, "home");
  await page.goto("/#practice");
  await page.reload();
  await expect(page.getByTestId("practice")).toBeVisible();
  const sent = await page.evaluate(() => (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((e) => e.name.includes("/assets/")).map((e) => [e.name.split("/").pop(), e.transferSize]));
  expect(sent.length).toBeGreaterThan(2);
  expect(sent.filter(([, n]) => n !== 0)).toEqual([]);
});

test("motion is off when Windows asks for less motion", async ({ browser }) => {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.goto("/#home");
  await expect(page.getByTestId("home")).toBeVisible();
  expect(await page.locator(".screen-in").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  await page.close();
});
