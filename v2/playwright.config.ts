import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.E2E_PORT ?? 4273)
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    // The tests of the screens use the build with sample data, served here. The others start the
    // normal build, which is made first, by themselves.
    command: 'pnpm build && V2_BUILD_DIR=build/sample pnpm build:sample && node build/sample/server/main.js',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(port),
      // The screens must work without a database, so nothing listens here.
      DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
      // Made up: the built server does not start without them. No test goes to Google.
      GOOGLE_CLIENT_ID: 'made-up-id.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'made-up-secret',
      PUBLIC_ORIGIN: baseURL,
    },
  },
})
