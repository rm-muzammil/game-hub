import { defineConfig, devices } from "@playwright/test";

const serverOrigin = "http://localhost:3567";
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
  webServer: [
    {
      command:
        "cd ../.. && PORT=3567 CORS_ALLOWED_ORIGINS=http://localhost:3001 pnpm dev:server",
      url: `${serverOrigin}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command:
        "cd ../.. && NEXT_PUBLIC_SERVER_URL=http://localhost:3567 pnpm --filter @game-hub/web exec next dev --hostname 0.0.0.0 --port 3001",
      url: webOrigin,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
