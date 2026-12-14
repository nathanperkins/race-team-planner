import { expect, type BrowserContext, type Page } from '@playwright/test'

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function signInByUserId(
  context: BrowserContext,
  page: Page,
  userId: string
): Promise<void> {
  await context.clearCookies()
  await page.goto('/login')

  const userSelect = page.locator('select[name="id"]')
  await expect(userSelect).toBeVisible()
  await userSelect.selectOption(userId)

  await page.waitForURL((url) => url.pathname !== '/login' && url.pathname !== '/not-found', {
    timeout: 25_000,
  })
  await page.waitForLoadState('networkidle')
}
