import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 4,
  // Lessons run in real time, and a busy computer draws them late
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://localhost:5197', viewport: { width: 1440, height: 900 } },
  webServer: {
    // The built app, so this can run while `npm run dev` is open
    command: 'npm run build && npm run preview -- --port 5197 --strictPort',
    url: 'http://localhost:5197',
    reuseExistingServer: false,
  },
})
