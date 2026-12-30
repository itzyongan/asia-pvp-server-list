import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 4329",
    url: "http://127.0.0.1:4329",
  },
  use: { baseURL: "http://127.0.0.1:4329", launchOptions: { executablePath: process.env.CHROME_PATH } },
  projects: [{ name: "desktop" }, { name: "mobile", use: { viewport: { width: 375, height: 800 } } }],
});
