import { expect, test } from "@playwright/test";

const SHOTS = process.env.E2E_SHOTS;
test.use({ viewport: { width: 1366, height: 768 }, launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] } });

function wav(seconds: number): Buffer {
  const n = 24000 * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  return b;
}

test("the whole text appears first, then it is read aloud with the sentence marked", async ({ page }) => {
  await page.route("**/api/voice/voices", (r) => r.fulfill({ json: { piper: { available: false, voices: [] }, kokoro: { available: true, voices: [{ id: "kokoro-aiko", name: "Aiko", language: "en-us" }] } } }));
  await page.route("**/api/voice/speak", (r) => r.fulfill({ contentType: "audio/wav", body: wav(4) }));
  await page.route("**/api/settings", async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const res = await r.fetch();
    return r.fulfill({ response: res, json: { ...(await res.json()), tts_enabled: true, voice_engine: "kokoro", voice_id: "kokoro-aiko" } });
  });
  await page.goto("/#chat");
  await page.getByTestId("chat-input").fill("What is a loop?");
  await page.getByTestId("chat-send").click();
  const bar = page.getByTestId("reading-bar");
  await expect(bar).toBeVisible();
  await expect(page.getByText("streaming…")).toHaveCount(0); // reading began after the text was complete
  expect(await page.evaluate(() => { const h = CSS.highlights.get("reading"); return h ? String([...h][0]) : ""; })).not.toBe("");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reading.png` });
  await page.getByTestId("read-speed").selectOption("1.5");
  await bar.getByRole("button", { name: "Pause reading" }).click();
  await expect(bar.getByRole("button", { name: "Continue reading" })).toBeVisible();
  await bar.getByRole("button", { name: "Continue reading" }).click();
  await bar.getByRole("button", { name: "Stop reading aloud" }).click();
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: "Save as note" }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/chat/stream"));
  await page.getByRole("button", { name: "Make it simpler" }).click();
  expect((await sent).postDataJSON().message).toContain("ten-year-old");
  await page.setViewportSize({ width: 375, height: 760 });
  await expect(bar).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reading-375.png` });
});
