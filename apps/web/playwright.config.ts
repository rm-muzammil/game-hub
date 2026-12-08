import { defineConfig, devices } from "@playwright/test";

const webOrigin = "http://localhost:3001";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: webOrigin,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command:
      "NEXT_BUILD_DIR=.next-playwright pnpm exec next dev --hostname 127.0.0.1 --port 3001",
    url: webOrigin,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
