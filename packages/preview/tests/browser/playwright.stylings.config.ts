// The styling switch's interaction test, in a browser against this package's
// development server serving a kit delivered in two stylings
// (`stylings-kit/`), built under `tests/browser/.kit-stylings` and served on
// PREVIEW_E2E_STYLINGS_PORT (default 6212). Run with `pnpm test:e2e:stylings`
// from the package; not part of `test` or `verify`. A kit and a server of
// its own, so it neither needs nor touches the interaction tests' fixture
// kit and its server. A server already on its port is reused outside CI.
import { defineConfig } from "@playwright/test";

const port = process.env.PREVIEW_E2E_STYLINGS_PORT ?? "6212";

export default defineConfig({
  testDir: ".",
  testMatch: /stylings\.spec\.ts$/,
  // Apart from the interaction tests', so a run of this one after them keeps
  // their failures' screenshots and traces.
  outputDir: "./test-results/stylings",
  // The dev server compiles a styling's components the first time a pane
  // shows it, so each test gets room.
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "line" : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "node tests/browser/support/stylings-server.mjs",
    url: `http://localhost:${port}/`,
    cwd: "../..",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
