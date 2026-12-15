import { expect, type Page, type TestInfo } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import {
  cleanupE2eUsers,
  ensureNoSignupsE2eUser,
  ensureUnonboardedE2eUser,
  restoreE2eDatabaseState,
  temporarilyHideUpcomingEvents,
  temporarilyHideVerifiedTeamTrophies,
} from './e2e-db'
import { escapeRegExp, signInByUserId } from './helpers'

const { Given, When, Then, After } = createBdd()

const HOME_DASHBOARD_REGIONS = [
  'Next Up',
  'Your Schedule',
  'Open Signups',
  'Latest Team Honors',
] as const

const clickedTrophyIds = new WeakMap<Page, string>()
const dbMutatedTests = new WeakSet<TestInfo>()

After(async ({ $testInfo }) => {
  if (!dbMutatedTests.has($testInfo)) return
  try {
    await restoreE2eDatabaseState()
  } finally {
    await cleanupE2eUsers()
  }
})

Given('I am signed in as an unonboarded member', async ({ context, page, $testInfo }) => {
  dbMutatedTests.add($testInfo)
  const userId = await ensureUnonboardedE2eUser()
  await signInByUserId(context, page, userId)
})

Given(
  'I am signed in as a member with no upcoming signups',
  async ({ context, page, $testInfo }) => {
    dbMutatedTests.add($testInfo)
    const userId = await ensureNoSignupsE2eUser()
    await signInByUserId(context, page, userId)
  }
)

Given('there are no upcoming community events scheduled', async ({ $testInfo }) => {
  dbMutatedTests.add($testInfo)
  await temporarilyHideUpcomingEvents()
})

Given('there are no verified team trophies recorded', async ({ $testInfo }) => {
  dbMutatedTests.add($testInfo)
  await temporarilyHideVerifiedTeamTrophies()
})

When(
  'I open the first recent honor from the {string} section',
  async ({ page }, sectionName: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const honorLink = section.locator('a[href^="/trophy-room?trophy="]').first()
    await expect(honorLink).toBeVisible()

    const href = await honorLink.getAttribute('href')
    expect(href).toBeTruthy()
    const trophyId = new URL(href!, 'http://127.0.0.1').searchParams.get('trophy')
    expect(trophyId).toBeTruthy()
    clickedTrophyIds.set(page, trophyId!)

    await honorLink.click()
  }
)

Then('I remain on {string}', async ({ page }, expectedPath: string) => {
  const normalizedPath = expectedPath.startsWith('/') ? expectedPath : `/${expectedPath}`
  const urlPattern = new RegExp(`^https?:\\/\\/[^/]+${escapeRegExp(normalizedPath)}(?:\\?[^#]*)?$`)
  await expect(page).toHaveURL(urlPattern)
})

Then(
  'the sidebar highlights {string} above {string}',
  async ({ page }, primaryLabel: string, secondaryLabel: string) => {
    const nav = page.getByRole('navigation')
    await expect(nav).toBeVisible()

    const primaryLink = nav.getByRole('link', { name: primaryLabel, exact: true })
    const secondaryLink = nav.getByRole('link', { name: secondaryLabel, exact: true })

    await expect(primaryLink).toBeVisible()
    await expect(secondaryLink).toBeVisible()
    await expect(primaryLink).toHaveAttribute('href', '/')
    await expect(primaryLink).toHaveAttribute('aria-current', 'page')
    await expect(secondaryLink).not.toHaveAttribute('aria-current', 'page')

    const navLabels = await nav
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.textContent?.trim() ?? ''))
    const primaryIndex = navLabels.indexOf(primaryLabel)
    const secondaryIndex = navLabels.indexOf(secondaryLabel)

    expect(primaryIndex).toBeGreaterThanOrEqual(0)
    expect(secondaryIndex).toBe(primaryIndex + 1)
  }
)

Then(
  'the {string} section features my soonest upcoming race {string}',
  async ({ page }, sectionName: string, raceName: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()
    await expect(section).toContainText(raceName)
    await expect(section).toContainText(/\b(?:GT3|LMP2|GTP)\b/)
    await expect(section).toContainText(/team/i)
    await expect(section).toContainText(/crew|driver/i)

    const eventDetailLink = section.locator('a[href^="/events?eventId="]').first()
    await expect(eventDetailLink).toBeVisible()

    const planLink = section.getByRole('link', { name: /plan|iraceplan|strategy/i }).first()
    await expect(planLink).toBeVisible()
    await expect(planLink).toHaveAttribute('href', /^https:\/\//)
  }
)

Then(
  'the {string} section lists up to {int} upcoming signups with status indicators',
  async ({ page }, sectionName: string, maxCount: number) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const items = section.getByRole('listitem')
    await expect(items.first()).toBeVisible()

    const itemCount = await items.count()
    expect(itemCount).toBeGreaterThan(0)
    expect(itemCount).toBeLessThanOrEqual(maxCount)

    for (let i = 0; i < itemCount; i++) {
      await expect(items.nth(i)).toContainText(/Assigned team|Open|Overlap/)
    }

    await expect(
      section.locator('a[href^="/users/"][href*="/registrations"]').first()
    ).toBeVisible()
  }
)

Then(
  'the {string} section lists up to {int} upcoming community events',
  async ({ page }, sectionName: string, maxCount: number) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const items = section.getByRole('listitem')
    await expect(items.first()).toBeVisible()

    const itemCount = await items.count()
    expect(itemCount).toBeGreaterThan(0)
    expect(itemCount).toBeLessThanOrEqual(maxCount)

    await expect(section).toContainText(/\d+\s+(?:signups?|drivers?|registered)/i)
    await expect(section).toContainText(/Signed up/i)
    await expect(section.locator('a[href^="/events?eventId="]').first()).toBeVisible()
  }
)

Then(
  'the {string} section displays up to {int} recent trophy finishes and the Hall of Fame standing',
  async ({ page }, sectionName: string, maxCount: number) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const honorLinks = section.locator('a[href^="/trophy-room?trophy="]')
    await expect(honorLinks.first()).toBeVisible()

    const honorCount = await honorLinks.count()
    expect(honorCount).toBeGreaterThan(0)
    expect(honorCount).toBeLessThanOrEqual(maxCount)

    await expect(section).toContainText(/\bP\d+(?:\/\d+)?\b/)
    await expect(section).toContainText(/Podium|Dentistry|Gold|Silver|Bronze/i)
    await expect(section).toContainText(/(?:#\d+|Rank\s*#?\d+|Join a team race to rank)/i)
    await expect(section).toContainText(/\d+\s+(?:eligible\s+)?(?:team\s+)?races?/i)

    const hofLink = section.locator('a[href^="/hall-of-fame"]').first()
    await expect(hofLink).toBeVisible()
  }
)

Then(
  'the {string} section shows the empty schedule message {string}',
  async ({ page }, sectionName: string, message: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()
    await expect(section).toContainText(message)
  }
)

Then(
  'the {string} section shows the empty message {string}',
  async ({ page }, sectionName: string, message: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()
    await expect(section).toContainText(message)
    await expect(section.getByRole('listitem')).toHaveCount(0)
  }
)

Then(
  'the {string} section includes a/an {string} link to {string}',
  async ({ page }, sectionName: string, linkLabel: string, expectedHref: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const ctaLink = section.getByRole('link', { name: linkLabel })
    await expect(ctaLink).toBeVisible()
    await expect(ctaLink).toHaveAttribute('href', expectedHref)
  }
)

Then(
  'the {string} section includes a/an {string} link to my registrations',
  async ({ page }, sectionName: string, linkLabel: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const ctaLink = section.getByRole('link', { name: linkLabel })
    await expect(ctaLink).toBeVisible()
    await expect(ctaLink).toHaveAttribute('href', /^\/users\/[^/]+\/registrations$/)
  }
)

Then(
  'the {string} section previews the next upcoming community event',
  async ({ page }, sectionName: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()

    const previewEventLink = section.locator('a[href^="/events?eventId="]').first()
    await expect(previewEventLink).toBeVisible()
    await expect(previewEventLink).toContainText(/\S+/)
  }
)

Then(
  'the {string} section does not show a next community event preview',
  async ({ page }, sectionName: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()
    await expect(section.locator('a[href^="/events?eventId="]')).toHaveCount(0)
    await expect(section).not.toContainText('Next Community Event')
  }
)

Then(
  'the {string} section invites me to join a team race to rank',
  async ({ page }, sectionName: string) => {
    const section = page.getByRole('region', { name: sectionName })
    await expect(section).toBeVisible()
    await expect(section).toContainText(/Join a team race to rank/i)
    await expect(section.locator('a[href^="/hall-of-fame"]').first()).toBeVisible()
  }
)

Then('I am navigated to a Trophy Room deep link', async ({ page }) => {
  const expectedTrophyId = clickedTrophyIds.get(page)
  expect(expectedTrophyId).toBeTruthy()
  const pattern = new RegExp(
    `^https?:\\/\\/[^/]+\\/trophy-room\\?(?:[^#]*&)?trophy=${escapeRegExp(expectedTrophyId!)}(?:&|#|$)`
  )
  await expect(page).toHaveURL(pattern)
})

Then('the Trophy Room inspect modal is visible', async ({ page }) => {
  await expect(page.getByRole('dialog')).toBeVisible()
})

Then('the Home dashboard sections are visible without horizontal overflow', async ({ page }) => {
  for (const regionName of HOME_DASHBOARD_REGIONS) {
    await expect(page.getByRole('region', { name: regionName })).toBeVisible()
  }

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  )
  expect(hasHorizontalOverflow).toBe(false)
})
