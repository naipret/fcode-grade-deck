import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4199",
    headless: true,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: {
    command:
      "node -e \"import('node:fs').then(async (fs) => { fs.rmSync('./data/e2e-run', { recursive: true, force: true }); await import('./dist-server/index.js'); })\"",
    url: "http://127.0.0.1:4199/api/health",
    reuseExistingServer: false,
    timeout: 15_000,
    env: {
      PORT: "4199",
      HOST: "127.0.0.1",
      DATA_DIR: "./data/e2e-run",
      AUTH_RATE_LIMIT_MAX: "200",
    },
  },
});
