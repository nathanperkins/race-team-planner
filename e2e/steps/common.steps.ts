import { expect } from '@playwright/test'
import { createBdd } from 'playwright-bdd'

const { Given, When, Then } = createBdd()

const SEEDED_USER_IDS: Record<string, string> = {
  alice: 'user_alice',
  bob: 'user_bob',
  charlie: 'user_charlie',
  david: 'user_david',
  emma: 'user_emma',
  frank: 'user_frank',
  grace: 'user_grace',
  henry: 'user_henry',
}

function resolveSeededUserId(displayName: string): string {
  const userId = SEEDED_USER_IDS[displayName.trim().toLowerCase()]
  if (!userId) {
    const knownUsers = Object.keys(SEEDED_USER_IDS)
      .map((name) => name[0].toUpperCase() + name.slice(1))
      .join(', ')
    throw new Error(`Unknown seeded user "${displayName}". Expected one of: ${knownUsers}`)
  }
  return userId
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

Given('I am signed out', async ({ context }) => {
  await context.clearCookies()
})

Given('I am signed in as {string}', async ({ context, page }, userName: string) => {
  const userId = resolveSeededUserId(userName)
  await context.clearCookies()
  await page.goto('/login')

  const userSelect = page.locator('select[name="id"]')
  await expect(userSelect).toBeVisible()
  await userSelect.selectOption(userId)

  await page.waitForURL((url) => url.pathname !== '/login' && url.pathname !== '/not-found', {
    timeout: 25_000,
  })
  await page.waitForLoadState('networkidle')
})

Given('I am using a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
})

When('I visit {string}', async ({ page }, path: string) => {
  await page.goto(path)
})

Then('I am redirected to {string}', async ({ page }, expectedPath: string) => {
  const normalizedPath = expectedPath.startsWith('/') ? expectedPath : `/${expectedPath}`
  const hasQueryOrHash = normalizedPath.includes('?') || normalizedPath.includes('#')
  const urlPattern = hasQueryOrHash
    ? new RegExp(`^https?:\\/\\/[^/]+${escapeRegExp(normalizedPath)}$`)
    : new RegExp(`^https?:\\/\\/[^/]+${escapeRegExp(normalizedPath)}(?:\\?[^#]*)?(?:#.*)?$`)

  await expect(page).toHaveURL(urlPattern)
})

Then('I see the heading {string}', async ({ page }, heading: string) => {
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
})
