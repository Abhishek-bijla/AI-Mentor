import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the REAL backend (fixture LLM unless E2E_LLM=ollama) serving the REAL built UI.
const port = Number(process.env.E2E_PORT || 8798);
const dataDir = process.env.E2E_DATA_DIR || join(tmpdir(), `mentoros-e2e-${Date.now()}`);
const py = process.env.E2E_PYTHON || (process.platform === "win32" ? "..\\..\\.venv\\Scripts\\python.exe" : "../../.venv/bin/python");

export default defineConfig({
  testDir: ".",
  timeout: Number(process.env.E2E_TIMEOUT || 60_000),
  expect: { timeout: 10_000 }, // the laptop may be busy with the model
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    channel: process.env.E2E_CHANNEL || "chrome",
    headless: true,
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `${py} ../../backend/run.py`,
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: { MENTOROS_PORT: String(port), MENTOROS_DATA_DIR: dataDir, MENTOROS_LLM: process.env.E2E_LLM || "fixture" },
  },
});
