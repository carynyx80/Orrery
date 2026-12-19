import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/**
 * Spec §12.2 E2E suite. Runs against a production build (`next build && next start`), never `next dev`.
 * Set E2E_SKIP_BUILD=1 to reuse an existing .next build. If the installed @playwright/test browser build is not
 * present, PW_CHROMIUM_PATH (default /opt/pw-browsers/chromium when it exists) supplies a preinstalled Chromium.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const chromiumPath = process.env.PW_CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const proxyServer = process.env.HTTPS_PROXY ?? process.env.https_proxy;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/.results",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "off",
    screenshot: "off",
    video: "off",
    ...(proxyServer ? { proxy: { server: proxyServer, bypass: "127.0.0.1,localhost" } } : {}),
    launchOptions: chromiumPath ? { executablePath: chromiumPath } : {},
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: process.env.E2E_SKIP_BUILD ? `pnpm exec next start -p ${PORT}` : `pnpm exec next build && pnpm exec next start -p ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 600_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
