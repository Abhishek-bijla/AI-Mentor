import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

function quietWav() {
  const rate = 16_000;
  const pcmBytes = rate / 4 * 2;
  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + pcmBytes, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(pcmBytes, 40);
  return wav;
}

test("browse original tutors and preview an expressive voice", async ({ page }) => {
  await page.route("**/api/voice/voices", (route) => route.fulfill({ json: {
    kokoro: { available: true, voices: [{ id: "kokoro-heart", name: "Heart", language: "en-us" }] },
    piper: { available: false, voices: [] },
  } }));
  let voiceId = "";
  await page.route("**/api/voice/speak", (route) => {
    voiceId = route.request().postDataJSON().voice_id;
    return route.fulfill({ contentType: "audio/wav", body: quietWav() });
  });

  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByText("Browse 200 original tutors").click();
  const results = page.getByRole("group", { name: "Tutor results" });
  await expect(results.getByRole("button")).toHaveCount(20);
  await page.getByRole("searchbox", { name: "Search tutors" }).fill("Shadow Archivists");
  await expect(results.getByRole("button")).toHaveCount(20);
  await results.getByRole("button", { name: "Eun-chae", exact: true }).click();
  await expect(page.getByRole("img", { name: "Eun-chae, 3D manhwa tutor" })).toBeVisible();
  await page.getByTestId("character-save").click();
  await expect(page.getByText("Saved! Eun-chae is ready to study with you.")).toBeVisible();
  await page.getByTestId("voice-engine").selectOption("kokoro");
  await page.getByTestId("voice-id").selectOption("kokoro-heart");
  await page.getByTestId("voice-test").click();
  await expect(page.getByText("Played with Kokoro.")).toBeVisible();
  expect(voiceId).toBe("kokoro-heart");
});

test("a JPEG tutor animates, survives reload and can be removed", async ({ page }) => {
  await page.route("**/api/voice/stt", (route) => route.fulfill({ json: { available: true } }));
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const stream = context.createMediaStreamDestination().stream;
      const track = stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); void context.close(); };
      return stream;
    };
  });
  await page.goto("/");
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 260;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#cf85c8";
    context.fillRect(0, 0, 180, 260);
    context.fillStyle = "#ffcd8a";
    context.fillRect(36, 65, 108, 140);
    context.fillStyle = "#52192a";
    context.fillRect(70, 125, 40, 12);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  });
  await page.getByTestId("nav-settings").click();
  const settings = page.getByRole("region", { name: "Photo tutor", exact: true });
  await settings.getByLabel("Choose a JPEG").setInputFiles({
    name: "invalid.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not an image"),
  });
  await expect(settings.getByText("Choose a JPEG image (.jpg or .jpeg).")).toBeVisible();
  await settings.getByLabel("Choose a JPEG").setInputFiles({
    name: "tutor.JPEG", mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64"),
  });
  const photo = page.getByRole("img", { name: "Your photo tutor" });
  await expect(photo).toBeVisible();
  expect(await photo.evaluate(async (image: HTMLImageElement) => {
    const source = await fetch(image.currentSrc);
    const bytes = new Uint8Array(await source.arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  })).toBe(jpeg);
  await settings.getByRole("button", { name: "Place mouth marker on the photo" }).click({ position: { x: 90, y: 132 } });
  await settings.getByLabel("Mouth movement").fill("48");
  await settings.getByRole("button", { name: "Save mouth position" }).click();
  await expect(settings.getByText("Mouth position saved.")).toBeVisible();
  const savedY = await settings.getByLabel("Top to bottom").inputValue();
  await page.getByTestId("tutor-phase-preview").selectOption("speaking");
  const layer = page.locator(".portrait-tutor canvas");
  await expect.poll(() => layer.evaluate((canvas: HTMLCanvasElement) => (
    canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data[3]
  ))).toBe(255);
  const firstFrame = await layer.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect.poll(() => layer.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toBe(firstFrame);
  await page.getByTestId("tutor-phase-preview").selectOption("idle");
  await expect(layer).toHaveCount(0);

  await page.reload();
  await page.getByTestId("nav-settings").click();
  await expect(photo).toBeVisible();
  await expect(settings.getByLabel("Top to bottom")).toHaveValue(savedY);
  await expect(settings.getByLabel("Mouth movement")).toHaveValue("48");
  await page.getByTestId("nav-chat").click();
  const call = page.getByRole("region", { name: "Tutor voice call" });
  await call.getByRole("button", { name: "Start call" }).click();
  await expect(call.getByRole("img", { name: "Your photo tutor" })).toBeVisible();
  await call.getByRole("button", { name: "End call", exact: true }).click();
  await page.getByTestId("nav-settings").click();
  const toggle = settings.getByLabel("Use photo in tutor calls");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(photo).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(photo).toBeVisible();
  await settings.getByRole("button", { name: "Remove photo" }).click();
  await expect(photo).toHaveCount(0);
  await page.reload();
  await page.getByTestId("nav-settings").click();
  await expect(settings.getByLabel("Choose a JPEG")).toBeVisible();
});

test("hands-free tutor call plays two turns, uses saved avatar and voice, and hangs up on command", async ({ page, baseURL }) => {
  const external: string[] = [];
  const spoken: { voice_id: string }[] = [];
  const transcripts = ["What is a variable?", "Can you give me an example?", "End the call."];
  let nextTranscript = 0;
  const chatTurns: { session_id?: number; message: string }[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith("http") && !request.url().startsWith(baseURL!)) external.push(request.url());
    if (request.url().endsWith("/api/chat/stream")) chatTurns.push(request.postDataJSON());
  });
  await page.addInitScript(() => {
    const inputs: MediaStreamTrack[] = [];
    Object.defineProperty(window, "testMicTracks", { value: inputs });
    Object.defineProperty(window, "testPlayback", { value: { ended: 0 } });
    const originalPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith("blob:")) {
        this.addEventListener("ended", () => {
          (window as unknown as { testPlayback: { ended: number } }).testPlayback.ended++;
        }, { once: true });
      }
      return originalPlay.call(this);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const output = context.createMediaStreamDestination();
      const track = output.stream.getAudioTracks()[0];
      const originalStop = track.stop.bind(track);
      track.stop = () => { originalStop(); if (context.state !== "closed") void context.close(); };
      inputs.push(track);
      return output.stream;
    };
    const frames = new WeakMap<Float32Array, number>();
    AnalyserNode.prototype.getFloatTimeDomainData = (samples) => {
      const frame = frames.get(samples) ?? 0;
      frames.set(samples, frame + 1);
      samples.fill(frame < 8 ? 0.06 : 0);
    };
  });
  await page.route("**/api/voice/stt", (route) => route.fulfill({ json: { available: true } }));
  await page.route("**/api/voice/transcribe?*", (route) => {
    expect(route.request().postDataBuffer()!.length).toBeGreaterThan(200);
    return route.fulfill({ json: { text: transcripts[nextTranscript++] ?? "" } });
  });
  await page.route("**/api/voice/voices", (route) => route.fulfill({ json: {
    piper: { available: true, voices: [
      { id: "en_US-ryan-high", name: "Ryan", language: "en_US" },
      { id: "en_US-tutor", name: "Tutor test voice", language: "en_US" },
    ] },
    browser: { supported: false },
  } }));
  await page.route("**/api/voice/speak", (route) => {
    spoken.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "audio/wav", body: quietWav() });
  });

  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("character-preset-Seo-jin").click();
  await expect(page.getByRole("img", { name: "Seo-jin, 3D manhwa tutor" })).toBeVisible();
  await page.getByTestId("character-save").click();
  await expect(page.getByText("Saved! Seo-jin is ready to study with you.")).toBeVisible();
  await page.getByTestId("character-voice").click();
  await expect(page.getByTestId("voice-id")).toHaveValue("en_US-ryan-high");
  await page.getByTestId("voice-id").selectOption("en_US-tutor");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT");
  await page.getByRole("button", { name: "Save settings" }).click();
  expect((await saved).ok()).toBeTruthy();

  await page.reload();
  await page.getByTestId("nav-chat").click();
  await page.getByTestId("chat-input").fill("An unfinished draft");
  const panel = page.getByRole("region", { name: "Tutor voice call" });
  await panel.getByRole("button", { name: "Start call" }).click();
  await expect(panel.getByRole("img", { name: "Seo-jin, 3D manhwa tutor" })).toBeVisible();
  await expect(panel.getByText("Call ended.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("assistant-message")).toHaveCount(2);
  await expect(page.getByTestId("chat-input")).toHaveValue("An unfinished draft");
  expect(chatTurns.map(({ message }) => message)).toEqual(transcripts.slice(0, 2));
  expect(chatTurns[1].session_id).toBeGreaterThan(0);
  expect(spoken.length).toBeGreaterThanOrEqual(2);
  expect(spoken.every((item) => item.voice_id === "en_US-tutor")).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { testPlayback: { ended: number } }).testPlayback.ended)).toBe(spoken.length);

  await panel.getByRole("button", { name: "Start call" }).click();
  await expect(panel.getByText("Listening…")).toBeVisible();
  await panel.getByRole("button", { name: "End call", exact: true }).click();
  await expect(panel.getByText("Call ended.")).toBeVisible();
  expect(await page.evaluate(() => (
    window as unknown as { testMicTracks: MediaStreamTrack[] }
  ).testMicTracks.map((track) => track.readyState))).toEqual(["ended", "ended"]);
  expect(external).toEqual([]);
});

