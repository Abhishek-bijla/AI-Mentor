import { chromium, expect, test, type Page } from "@playwright/test";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Everything beyond this computer is refused for both the backend and the browser, and each attempt is written down.
const NOTES = readFileSync(new URL("../eval/fixtures/algorithms_notes.md", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
const py = process.env.E2E_PYTHON || join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const locked = join(root, "tests/e2e/locked_server.py");
const port = Number(process.env.E2E_PORT || 8798) + 100;
const url = `http://127.0.0.1:${port}`;
const real = process.env.E2E_LLM === "ollama";

test("with outside networking blocked: import, ask, open the page, practise, restart", async () => {
  test.setTimeout(real ? 400_000 : 60_000);
  const dir = mkdtempSync(join(tmpdir(), "mentoros-offline-"));
  expect(execFileSync(py, [locked, join(dir, "self.log"), "--self-test"]).toString()).toContain("blocked"); // the block itself works
  const logs: string[] = [];
  const start = async (n: number): Promise<ChildProcess> => {
    logs.push(join(dir, `net${n}.log`));
    const p = spawn(py, [locked, logs[n]], { env: { ...process.env, MENTOROS_PORT: String(port), MENTOROS_DATA_DIR: join(dir, "data"), MENTOROS_LLM: real ? "ollama" : "fixture" }, stdio: "ignore" });
    await expect.poll(() => fetch(url + "/api/health").then((r) => r.ok, () => false), { timeout: 20_000 }).toBe(true);
    return p;
  };
  const stop = (p: ChildProcess) => new Promise((ok) => { p.once("exit", ok); p.kill(); });
  const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || "chrome", args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
  const context = await browser.newContext({ baseURL: url, viewport: { width: 1366, height: 768 } });
  const outside: string[] = [];
  context.on("request", (r) => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });

  let server = await start(0);
  try {
    let page: Page = await context.newPage();
    await page.goto("/#library");
    await page.getByTestId("import-file").setInputFiles({ name: "Algorithms notes.md", mimeType: "text/markdown", buffer: NOTES });
    await expect(page.getByText("Added “Algorithms notes”")).toBeVisible();
    await page.goto("/#lesson/dp.knapsack01");
    await page.getByTestId("ask").fill("Why do we look at the previous row?");
    await page.getByTestId("send").click();
    await expect(page.getByTestId("turn").last()).toHaveAttribute("data-state", "done", { timeout: real ? 300_000 : 10_000 });
    await page.getByTestId("cite").first().click();
    await expect(page.getByTestId("page-reader")).toContainText("Algorithms notes");
    await page.getByRole("tab", { name: "Lab" }).click();
    const answer = await page.getByTestId("turn").last().innerText();
    await page.getByTestId("start-problem").click();
    await page.getByTestId("answer-value").fill("12");
    await page.getByTestId("ask").fill("half a ques");
    await page.waitForTimeout(1000);
    await page.close();
    await stop(server);
    server = await start(1);

    page = await context.newPage();
    await page.goto("/");
    await page.getByTestId("continue").click();
    await expect(page.getByTestId("answer-value")).toHaveValue("12");
    await expect(page.getByTestId("ask")).toHaveValue("half a ques");
    await expect(page.getByTestId("turn").last()).toContainText(answer.split("\n").find((l) => l.length > 30)!.slice(0, 30));
  } finally {
    await stop(server);
    await browser.close();
  }
  const lines = logs.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean));
  const external = lines.filter((l) => l.startsWith("external"));
  console.log(`backend: ${external.length} external attempts, ${lines.length - external.length} loopback calls; browser: ${outside.length} external requests`);
  expect(external).toEqual([]);
  expect(outside).toEqual([]);
});

test("stopping an answer and asking something else never mixes the two", async ({ page }) => {
  await page.goto("/#lesson/dp.knapsack01");
  await page.getByTestId("ask").fill("__SLOW__ first question about apples");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("turn").last()).toContainText("[fixture", { timeout: 8000 });
  await page.getByTestId("stop").click();
  await page.getByTestId("ask").fill("second question about capacity");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("turn").last()).toHaveAttribute("data-state", "done");
  await page.waitForTimeout(1500); // longer than the stopped answer would have needed
  await expect(page.getByTestId("turn").last()).toContainText("capacity");
  await expect(page.getByTestId("turn").last()).not.toContainText("apples");
});
