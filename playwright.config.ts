import { defineConfig } from '@playwright/test';

/* End-to-end tests run against the static site built with a fake Supabase URL, and a tiny stand-in server that speaks the same REST API:
     NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test npx next build
     npx playwright install chromium     (once)
     npm run e2e
   Set PW_CHROMIUM_PATH to use an existing Chromium, and PW_NO_WEBSERVER=1 if both servers are already running. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.BASE_URL || 'http://localhost:3000', viewport: { width: 1360, height: 900 }, launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ['--no-sandbox'] } },
  webServer: process.env.PW_NO_WEBSERVER ? undefined : [
    { command: 'node e2e/fake-supabase.mjs', port: 54321, reuseExistingServer: true },
    { command: 'npx --yes serve@latest out -l 3000', port: 3000, reuseExistingServer: true },
  ],
});
