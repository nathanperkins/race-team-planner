import { defineConfig, devices } from '@playwright/test'
import { defineBddConfig } from 'playwright-bdd'

const testDir = defineBddConfig({
  features: 'e2e/features/**/*.feature',
  steps: 'e2e/steps/**/*.ts',
  outputDir: '.features-gen',
})

const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL?.trim()
const baseURL = externalBaseURL || 'http://127.0.0.1:3100'

function buildWebServerEnv(url: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key !== 'K_SERVICE' && value !== undefined) {
      env[key] = value
    }
  }
  return {
    ...env,
    NEXTAUTH_URL: url,
    AUTH_URL: url,
    AUTH_TRUST_HOST: 'true',
    NODE_ENV: 'development',
    CLUB_NAME: '',
    IRACEPLAN_API_KEY: '',
  }
}

export default defineConfig({
  testDir,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: externalBaseURL
    ? undefined
    : {
        command: 'npx next dev --port 3100 --hostname 127.0.0.1',
        url: 'http://127.0.0.1:3100/login',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: buildWebServerEnv(baseURL),
      },
})
