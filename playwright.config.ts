import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

const e2eEmail = process.env.LUME_E2E_DEMO_EMAIL ?? "e2e@lume.local";
const e2ePassword = process.env.LUME_E2E_DEMO_PASSWORD ?? randomBytes(18).toString("base64url");
process.env.LUME_E2E_DEMO_EMAIL = e2eEmail;
process.env.LUME_E2E_DEMO_PASSWORD = e2ePassword;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ["list"],
    ["json", { outputFile: "evidence/onda-5/e2e/playwright-results.json" }],
    ["html", { outputFolder: "evidence/onda-5/e2e/html", open: "never" }],
  ],
  outputDir: "evidence/onda-5/e2e/artifacts",
  use: {
    baseURL: process.env.LUME_E2E_URL ?? "http://127.0.0.1:8799",
    viewport: { width: 1366, height: 900 },
    locale: "en-US",
    timezoneId: "America/Sao_Paulo",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  webServer: process.env.LUME_E2E_URL
    ? undefined
    : {
        command: "bash scripts/e2e-server.sh",
        env: { ...process.env, LUME_SEED_EMAIL: e2eEmail, LUME_SEED_PASSWORD: e2ePassword },
        url: "http://127.0.0.1:8799/healthz",
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: "ignore",
        stderr: "pipe",
      },
});
