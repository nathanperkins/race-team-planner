import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { SEED_IDS } from '@/prisma/seed/ids'
import {
  cleanupE2eUsers,
  restoreE2eDatabaseState,
  temporarilyConfigureDriverHubReadinessWarnings,
  temporarilyShiftUpcomingEventsIntoWindow,
} from './e2e-db'
import { escapeRegExp, signInByUserId } from './helpers'

const { Given, When, Then, After } = createBdd()

const SEEDED_USER_IDS: Record<string, string> = SEED_IDS.users

const SEEDED_DISPLAY_NAMES: Record<string, string> = {
  alice: 'Mock Alice (AI)',
  bob: 'Mock Bob (Builder)',
}

const TAB_QUERY_BY_LABEL: Record<string, string | null> = {
  'Upcoming & Recent': null,
  Scheduled: 'scheduled',
  Completed: 'completed',
}

const dbMutatedTests = new WeakSet<TestInfo>()
const lastRedirectStatus = new WeakMap<Page, number>()
const lastExpandedCardName = new WeakMap<Page, string>()

After(async ({ $testInfo }) => {
  if (!dbMutatedTests.has($testInfo)) return
  try {
    await restoreE2eDatabaseState()
  } finally {
    await cleanupE2eUsers()
  }
})

function resolveUserId(name: string): string {
  const id = SEEDED_USER_IDS[name.trim().toLowerCase()]
  if (!id) {
    throw new Error(`Unknown seeded member "${name}"`)
  }
  return id
}

function getUpcomingCard(page: Page, eventName: string): Locator {
  return page.locator(`[data-testid="upcoming-race-card"][data-event-name="${eventName}"]`)
}

function getCompletedCard(page: Page, eventName: string): Locator {
  return page.locator(`[data-testid="completed-race-card"][data-event-name="${eventName}"]`)
}

async function resolveOwnDriverHubPath(page: Page): Promise<string> {
  const driverHubLink = page.locator('aside nav a[href^="/drivers/"]').first()
  await expect(driverHubLink).toBeAttached()
  const href = await driverHubLink.getAttribute('href')
  expect(href).toMatch(/^\/drivers\/[^/?#]+$/)
  return href!
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  )
  expect(hasHorizontalOverflow).toBe(false)
}

Given('I have upcoming races both within and beyond the next 14 days', async ({ $testInfo }) => {
  dbMutatedTests.add($testInfo)
  await temporarilyShiftUpcomingEventsIntoWindow([
    { eventId: SEED_IDS.events.sebringUpcoming, daysFromNow: 4 },
    { eventId: SEED_IDS.events.atlantaUpcoming, daysFromNow: 7 },
  ])
})

Given(
  'I have upcoming races with missing iRacing team membership, an insufficient license class, and an exact required license class with Safety Rating below 1.50',
  async ({ $testInfo }) => {
    dbMutatedTests.add($testInfo)
    await temporarilyConfigureDriverHubReadinessWarnings()
  }
)

When('I open my legacy registrations bookmark with an upcoming filter', async ({ page }) => {
  const legacyPath = `/users/${SEED_IDS.users.alice}/registrations?filter=upcoming`
  const probe = await page.request.get(legacyPath, { maxRedirects: 0 })
  lastRedirectStatus.set(page, probe.status())
  expect(probe.headers()['location']).toBe(`/drivers/${SEED_IDS.users.alice}?filter=upcoming`)

  await page.goto(legacyPath)
})

When('I open my legacy signups bookmark', async ({ page }) => {
  const legacyPath = `/users/${SEED_IDS.users.alice}/signups`
  const probe = await page.request.get(legacyPath, { maxRedirects: 0 })
  lastRedirectStatus.set(page, probe.status())
  expect(probe.headers()['location']).toBe(`/drivers/${SEED_IDS.users.alice}`)

  await page.goto(legacyPath)
})

When('I open my Driver Hub', async ({ page }) => {
  const href = await resolveOwnDriverHubPath(page)
  await page.goto(href)
  await expect(page.getByRole('heading', { name: 'Driver Hub', exact: true })).toBeVisible()
})

When('I open my Driver Hub on the {string} tab', async ({ page }, tabLabel: string) => {
  const baseHref = await resolveOwnDriverHubPath(page)
  const tabParam = TAB_QUERY_BY_LABEL[tabLabel]
  if (tabParam === undefined) {
    throw new Error(`Unknown Driver Hub tab "${tabLabel}"`)
  }
  const target = tabParam ? `${baseHref}?tab=${tabParam}` : baseHref
  await page.goto(target)
  await expect(page.getByRole('heading', { name: 'Driver Hub', exact: true })).toBeVisible()
  await expect(
    page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
  ).toHaveAttribute('aria-selected', 'true')
})

When(
  'I open my Driver Hub on the {string} tab with the {string} timeframe',
  async ({ page }, tabLabel: string, timeframeLabel: string) => {
    const baseHref = await resolveOwnDriverHubPath(page)
    const tabParam = TAB_QUERY_BY_LABEL[tabLabel] ?? 'completed'
    const tfParam = timeframeLabel.toLowerCase() === 'all-time' ? 'all' : 'rolling'
    await page.goto(`${baseHref}?tab=${tabParam}&timeframe=${tfParam}`)
    await expect(page.getByRole('heading', { name: 'Driver Hub', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: timeframeLabel, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  }
)

When('I switch to the {string} Driver Hub tab', async ({ page }, tabLabel: string) => {
  const tab = page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
  await expect(tab).toBeVisible()
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
})

When('another club member views my Driver Hub', async ({ context, page }) => {
  await signInByUserId(context, page, SEED_IDS.users.bob)
  await page.goto(`/drivers/${SEED_IDS.users.alice}?tab=scheduled`)
  await expect(
    page.getByRole('heading', { name: "Mock Alice (AI)'s Driver Hub", exact: true })
  ).toBeVisible()
})

When("I open {string}'s Driver Hub", async ({ page }, memberName: string) => {
  const targetId = resolveUserId(memberName)
  await page.goto(`/drivers/${targetId}?tab=scheduled`)
  const expectedName = SEEDED_DISPLAY_NAMES[memberName.trim().toLowerCase()] ?? memberName
  await expect(
    page.getByRole('heading', { name: `${expectedName}'s Driver Hub`, exact: true })
  ).toBeVisible()
})

When("I open {string}'s Driver Hub as a club admin", async ({ page }, memberName: string) => {
  const targetId = resolveUserId(memberName)
  await page.goto(`/drivers/${targetId}?tab=scheduled`)
  const expectedName = SEEDED_DISPLAY_NAMES[memberName.trim().toLowerCase()] ?? memberName
  await expect(
    page.getByRole('heading', { name: `${expectedName}'s Driver Hub`, exact: true })
  ).toBeVisible()
})

When(
  'I switch the Completed timeframe across {string}, {string}, and {string} modes',
  async ({ page }, mode1: string, mode2: string, mode3: string) => {
    const tfGroup = page.getByRole('group', { name: 'Timeframe filter' })
    for (const mode of [mode1, mode2, mode3]) {
      const btn = tfGroup.getByRole('button', { name: mode, exact: true })
      await expect(btn).toBeEnabled()
      await btn.click()
      await expect(btn).toHaveAttribute('aria-pressed', 'true')

      if (mode === 'All-Time') {
        await expect(page).toHaveURL(/[?&]timeframe=all(?:&|$)/)
        await expect(page.getByTestId('completed-race-card').first()).toBeVisible()
      } else if (mode === 'Year') {
        await expect(page).toHaveURL(/[?&]timeframe=year(?:&|$)/)
        await expect(page.getByLabel('Select calendar year')).toBeVisible()
      } else if (mode === 'iRacing Season') {
        await expect(page).toHaveURL(/[?&]timeframe=season(?:&|$)/)
        await expect(page.getByLabel('Select iRacing season')).toBeVisible()
      }
    }
  }
)

When('I open my Driver Hub using a legacy all-registrations bookmark', async ({ page }) => {
  await page.goto(`/users/${SEED_IDS.users.alice}/registrations?filter=all`)
  await expect(page).toHaveURL(
    new RegExp(`/drivers/${escapeRegExp(SEED_IDS.users.alice)}\\?filter=all$`)
  )
})

When(
  'I narrow completed races by search, source, outcome, car class, or team and clear the filters',
  async ({ page }) => {
    await page.getByLabel('Source').selectOption('registered')
    await page.getByLabel('Outcome').selectOption('verified')
    await page.getByLabel('Car Class').selectOption({ label: 'GTP' })
    await page.getByLabel('Team').selectOption({ label: 'Blue Motorsports' })
    await expect(page).toHaveURL(
      /(?=.*[?&]source=registered)(?=.*[?&]outcome=verified)(?=.*[?&]carClass=GTP)(?=.*[?&]team=Blue(?:\+|%20)Motorsports)/
    )

    const searchInput = page.getByLabel('Search')
    await searchInput.fill('Nonexistent Track XYZ')
    await searchInput.press('Enter')
    await expect(
      page.getByText('No completed races match the current filters.', { exact: true })
    ).toBeVisible()

    await page.getByRole('button', { name: 'Clear Filters', exact: true }).first().click()
  }
)

When(
  'I expand a completed card for a {string} or {string} outcome',
  async ({ page }, outcomeA: string, outcomeB: string) => {
    const cards = page.getByTestId('completed-race-card')
    const targetCard = cards
      .filter({
        hasText: new RegExp(`${escapeRegExp(outcomeA)}|${escapeRegExp(outcomeB)}`),
      })
      .first()
    await expect(targetCard).toBeVisible()

    const eventName = await targetCard.getAttribute('data-event-name')
    expect(eventName).toBeTruthy()
    lastExpandedCardName.set(page, eventName!)

    await targetCard.getByRole('button', { name: 'Details', exact: true }).click()
    await expect(
      getCompletedCard(page, eventName!).getByTestId('completed-telemetry-drawer')
    ).toBeVisible()
  }
)

When(
  'I toggle {string} and {string} on the Completed tab',
  async ({ page }, expandLabel: string, collapseLabel: string) => {
    const expandAllBtn = page.getByRole('button', { name: expandLabel, exact: true })
    await expect(expandAllBtn).toBeVisible()
    await expandAllBtn.click()

    const drawers = page.getByTestId('completed-telemetry-drawer')
    const expandedCount = await drawers.count()
    expect(expandedCount).toBeGreaterThanOrEqual(2)

    const collapseAllBtn = page.getByRole('button', { name: collapseLabel, exact: true })
    await expect(collapseAllBtn).toBeVisible()
    await collapseAllBtn.click()
  }
)

When(
  'I switch to the {string} Driver Hub tab and expand a completed race card',
  async ({ page }, tabLabel: string) => {
    const tab = page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')

    const firstExpandableCard = page
      .getByTestId('completed-race-card')
      .filter({ has: page.getByRole('button', { name: 'Details', exact: true }) })
      .first()
    await expect(firstExpandableCard).toBeVisible()
    const eventName = await firstExpandableCard.getAttribute('data-event-name')
    expect(eventName).toBeTruthy()

    await firstExpandableCard.getByRole('button', { name: 'Details', exact: true }).click()
    await expect(
      getCompletedCard(page, eventName!).getByTestId('completed-telemetry-drawer')
    ).toBeVisible()
  }
)

Then(
  'I am permanently redirected to my canonical Driver Hub on the {string} tab',
  async ({ page }, tabLabel: string) => {
    expect(lastRedirectStatus.get(page)).toBe(308)
    await expect(page).toHaveURL(
      new RegExp(`/drivers/${escapeRegExp(SEED_IDS.users.alice)}\\?filter=upcoming$`)
    )
    await expect(
      page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
    ).toHaveAttribute('aria-selected', 'true')
  }
)

Then(
  'I am permanently redirected to my canonical Driver Hub with the {string} heading',
  async ({ page }, heading: string) => {
    expect(lastRedirectStatus.get(page)).toBe(308)
    await expect(page).toHaveURL(new RegExp(`/drivers/${escapeRegExp(SEED_IDS.users.alice)}$`))
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
)

Then(
  'the Driver Hub header displays my identity, synced iRacing badges when available, and own-hub context',
  async ({ page }) => {
    const header = page.locator('header[aria-label="Driver Hub overview"]')
    await expect(header).toBeVisible()
    await expect(header.getByRole('heading', { name: 'Driver Hub', exact: true })).toBeVisible()
    await expect(header).toContainText('Mock Alice (AI)')
    await expect(header).toContainText('My Hub')
    await expect(header).toContainText(/Class A/)
    await expect(header).toContainText(/3,450 iR/)
  }
)

Then(
  'the {string} KPI card displays my rolling 1-year rank and verified race count and links to the Hall of Fame',
  async ({ page }, cardTitle: string) => {
    const hofCard = page.getByTestId('kpi-hall-of-fame')
    await expect(hofCard).toBeVisible()
    await expect(hofCard).toContainText(cardTitle)
    await expect(hofCard).toContainText(/#?\d+|Unranked/)
    await expect(hofCard).toContainText(/\d+\s+verified\s+races?/i)
    await expect(hofCard).toHaveAttribute('href', '/hall-of-fame')
  }
)

Then(
  'the {string} KPI card displays my podium totals with Gold-Silver-Bronze tier breakdown and double-award count and links to my awards in the Trophy Room',
  async ({ page }, cardTitle: string) => {
    const podiumCard = page.getByTestId('kpi-podiums')
    await expect(podiumCard).toBeVisible()
    await expect(podiumCard).toContainText(cardTitle)
    await expect(podiumCard).toContainText(/\d+G·\d+S·\d+B/)
    await expect(podiumCard).toContainText(/\d+\s+double\s+awards?/i)
    await expect(podiumCard).toHaveAttribute('href', /^\/trophy-room\?.*type=podium/)
  }
)

Then(
  'the {string} KPI card displays my Dentistry Award totals with Gold-Silver-Bronze tier breakdown, an accessible tooltip explaining the clean-driving cutoffs, and a link to my Dentistry Awards in the Trophy Room',
  async ({ page }, cardTitle: string) => {
    const dentistryCard = page.getByTestId('kpi-dentistry')
    await expect(dentistryCard).toBeVisible()
    await expect(dentistryCard).toContainText(cardTitle)
    await expect(dentistryCard).toContainText(/\d+G·\d+S·\d+B/)

    const dentistryLink = dentistryCard.getByRole('link')
    await expect(dentistryLink).toHaveAttribute('href', /^\/trophy-room\?.*type=dentistry/)

    const infoTrigger = dentistryCard.getByRole('img', { name: 'About Dentistry Awards' })
    await expect(infoTrigger).toBeVisible()
    await infoTrigger.focus()

    const tooltip = dentistryCard.getByRole('tooltip')
    await expect(tooltip).toBeVisible()
    await expect(tooltip).toContainText('Gold ≤ 2x/hr')
    await expect(tooltip).toContainText('Silver ≤ 3x/hr')
    await expect(tooltip).toContainText('Bronze ≤ 4x/hr')
  }
)

Then(
  'the Driver Hub offers only the {string}, {string}, and {string} tabs without an {string} tab',
  async ({ page }, tab1: string, tab2: string, tab3: string, removedTab: string) => {
    const tablist = page.getByRole('tablist', { name: 'Driver Hub views' })
    await expect(tablist).toBeVisible()

    const tabs = tablist.getByRole('tab')
    await expect(tabs).toHaveCount(3)

    const labels = await tabs.evaluateAll((els) =>
      els.map((el) => el.querySelector('span:first-child')?.textContent?.trim() ?? '')
    )
    expect(labels).toEqual([tab1, tab2, tab3])
    expect(labels).not.toContain(removedTab)
  }
)

Then(
  'the {string} tab is active by default with no filter options box',
  async ({ page }, tabLabel: string) => {
    await expect(
      page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
    ).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('region', { name: 'Completed race filters' })).toHaveCount(0)
  }
)

Then(
  'the {string} tab displays upcoming races starting within the next 14 days ordered soonest-first, recent completed races from the past 14 days ordered newest-first, and a link to view all completed races',
  async ({ page }, tabLabel: string) => {
    await expect(
      page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
    ).toHaveAttribute('aria-selected', 'true')
    const upcomingSection = page.getByRole('region', { name: 'Upcoming schedule' })
    await expect(upcomingSection).toBeVisible()

    const upcomingNames = await upcomingSection
      .getByTestId('upcoming-race-card')
      .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-event-name')))
    // Sebring (+4d) then Atlanta (+7d); Watkins Glen Sprint (+30d) stays out of the 14-day window
    expect(upcomingNames).toEqual(['[MOCK] Sebring 12hr', '[MOCK] Atlanta 6hr Endurance'])

    const recentSection = page.getByRole('region', { name: 'Recent completed races' })
    await expect(recentSection).toBeVisible()

    const recentNames = await recentSection
      .getByTestId('completed-race-card')
      .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-event-name')))
    expect(recentNames.slice(0, 5)).toEqual([
      '[MOCK] Suzuka 4hr',
      '[MOCK] Brands Hatch 2hr',
      '[MOCK] Silverstone 3hr',
      '[MOCK] Zolder 4hr Cup',
      '[MOCK] Nürburgring 4hr Solo',
    ])
    expect(recentNames).not.toContain('[MOCK] Bathurst 12hr')

    await expect(
      recentSection.getByRole('button', { name: 'View all completed races', exact: true })
    ).toBeVisible()
  }
)

Then(
  'all of my scheduled upcoming races regardless of how far ahead are displayed soonest-first with no filter options box under season or date dividers with status pills',
  async ({ page }) => {
    await expect(page.getByRole('region', { name: 'Completed race filters' })).toHaveCount(0)

    const seasonGroups = page.getByTestId('scheduled-season-group')
    await expect(seasonGroups.first()).toBeVisible()
    await expect(seasonGroups.first().getByRole('heading', { level: 2 })).toContainText(
      /^\d{4} Season [1-4]$/
    )

    const scheduledNames = await page
      .getByTestId('upcoming-race-card')
      .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-event-name')))
    expect(scheduledNames).toEqual([
      '[MOCK] Sebring 12hr',
      '[MOCK] Atlanta 6hr Endurance',
      '[MOCK] Watkins Glen Sprint',
    ])

    await expect(getUpcomingCard(page, '[MOCK] Sebring 12hr')).toContainText('Confirmed')
    await expect(getUpcomingCard(page, '[MOCK] Atlanta 6hr Endurance')).toContainText('Forming')
  }
)

Then(
  'overlapping upcoming races display schedule overlap warnings while exact back-to-back races are not flagged',
  async ({ page }) => {
    const sebringCard = getUpcomingCard(page, '[MOCK] Sebring 12hr')
    const atlantaCard = getUpcomingCard(page, '[MOCK] Atlanta 6hr Endurance')
    const watkinsCard = getUpcomingCard(page, '[MOCK] Watkins Glen Sprint')

    await expect(
      sebringCard.getByRole('status', { name: 'Schedule overlap warning' })
    ).toBeVisible()
    await expect(
      atlantaCard.getByRole('status', { name: 'Schedule overlap warning' })
    ).toBeVisible()
    await expect(watkinsCard.getByRole('status', { name: 'Schedule overlap warning' })).toHaveCount(
      0
    )
  }
)

Then(
  'unlocked upcoming cards allow editing car class or timeslot, exporting to calendar, and dropping with confirmation',
  async ({ page }) => {
    const atlantaCard = getUpcomingCard(page, '[MOCK] Atlanta 6hr Endurance')
    await expect(atlantaCard.locator('[data-control="car-class"] button')).toHaveCount(1)
    await expect(atlantaCard.getByRole('button', { name: 'Add to calendar' })).toBeVisible()

    const dropBtn = atlantaCard.getByRole('button', { name: 'Drop registration' })
    await expect(dropBtn).toBeVisible()
    await dropBtn.click()
    await expect(
      page.getByText('Are you sure you want to unregister from this event?')
    ).toBeVisible()
    await page.getByRole('button', { name: 'Cancel drop' }).click()
  }
)

Then(
  'team-assigned upcoming cards lock car class and timeslot edits with guidance, include available strategy and Discord thread links, and require a team-assignment warning confirmation before dropping',
  async ({ page }) => {
    const sebringCard = getUpcomingCard(page, '[MOCK] Sebring 12hr')
    await expect(sebringCard.locator('[data-control="race-time"] button')).toHaveCount(0)
    await expect(sebringCard.locator('[data-control="car-class"] button')).toHaveCount(0)
    await expect(
      sebringCard
        .locator('[role="tooltip"]', { hasText: 'Teams Assigned, contact an admin to change' })
        .first()
    ).toBeAttached()

    const strategyLink = sebringCard.getByRole('link', { name: /iRacePlan/i })
    await expect(strategyLink).toBeVisible()
    await expect(strategyLink).toHaveAttribute('href', /^https:\/\/iraceplan\.com\//)

    const dropBtn = sebringCard.getByRole('button', { name: 'Drop registration' })
    await dropBtn.click()
    await expect(page.getByText(/You are assigned to a team!/i)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel drop' }).click()
  }
)

Then(
  'the affected upcoming cards display actionable readiness warnings for missing iRacing team membership, not qualified by license, and close to losing the required license',
  async ({ page }) => {
    const sebringCard = getUpcomingCard(page, '[MOCK] Sebring 12hr')
    const atlantaCard = getUpcomingCard(page, '[MOCK] Atlanta 6hr Endurance')
    const watkinsCard = getUpcomingCard(page, '[MOCK] Watkins Glen Sprint')

    await expect(sebringCard.locator('[data-warning-code="MISSING_TEAM_MEMBERSHIP"]')).toBeVisible()
    await expect(atlantaCard.locator('[data-warning-code="NOT_QUALIFIED_LICENSE"]')).toBeVisible()
    await expect(watkinsCard.locator('[data-warning-code="LOW_SAFETY_RATING"]')).toBeVisible()
  }
)

Then(
  'the same pre-race readiness warnings remain visible on the read-only teammate view',
  async ({ page }) => {
    await expect(page.getByText('Read-Only Teammate View')).toBeVisible()
    await expect(
      getUpcomingCard(page, '[MOCK] Sebring 12hr').locator(
        '[data-warning-code="MISSING_TEAM_MEMBERSHIP"]'
      )
    ).toBeVisible()
    await expect(
      getUpcomingCard(page, '[MOCK] Atlanta 6hr Endurance').locator(
        '[data-warning-code="NOT_QUALIFIED_LICENSE"]'
      )
    ).toBeVisible()
    await expect(
      getUpcomingCard(page, '[MOCK] Watkins Glen Sprint').locator(
        '[data-warning-code="LOW_SAFETY_RATING"]'
      )
    ).toBeVisible()
    await expect(page.getByTestId('upcoming-self-service-controls')).toHaveCount(0)
  }
)

Then(
  'the Driver Hub displays a teammate heading and read-only indicator without inline edit, drop, or calendar actions',
  async ({ page }) => {
    await expect(page.getByText('Read-Only Teammate View')).toBeVisible()
    await expect(page.getByTestId('upcoming-race-card').first()).toBeVisible()
    await expect(page.getByTestId('upcoming-self-service-controls')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Drop registration' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add to calendar' })).toHaveCount(0)
  }
)

Then(
  'the Driver Hub remains strictly read-only without inline edit, drop, or calendar actions',
  async ({ page }) => {
    await expect(page.getByText('Read-Only Teammate View')).toBeVisible()
    await expect(page.getByTestId('upcoming-race-card').first()).toBeVisible()
    await expect(page.getByTestId('upcoming-self-service-controls')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Drop registration' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add to calendar' })).toHaveCount(0)
  }
)

Then(
  'the Completed timeframe filter defaults to {string} with {string} selected',
  async ({ page }, mode: string, windowLabel: string) => {
    const tfGroup = page.getByRole('group', { name: 'Timeframe filter' })
    await expect(tfGroup.getByRole('button', { name: mode, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    const rollingSelect = page.getByLabel('Select rolling time period')
    await expect(rollingSelect).toBeVisible()
    const selectedLabel = await rollingSelect.evaluate(
      (el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? ''
    )
    expect(selectedLabel).toBe(windowLabel)
  }
)

Then(
  'completed races are ordered newest-first under iRacing Season dividers with per-season race, verified, podium, and dentistry summary counts',
  async ({ page }) => {
    const groups = page.getByTestId('completed-season-group')
    await expect(groups.first()).toBeVisible()
    await expect(groups.first().getByRole('heading', { level: 2 })).toContainText(
      /^\d{4} Season [1-4]$/
    )
    await expect(groups.first()).toContainText(/\d+\s+races?/)
    await expect(groups.first()).toContainText(/\d+\s+verified/)
    await expect(groups.first()).toContainText(/\d+\s+podiums?/)
    await expect(groups.first()).toContainText(/\d+\s+dentistry/)
  }
)

Then(
  'the visible completed races and shareable view state update for each timeframe mode',
  async ({ page }) => {
    await expect(page.getByTestId('completed-race-card').first()).toBeVisible()
    await expect(page).toHaveURL(/[?&]timeframe=season(?:&|$)/)
  }
)

Then(
  'the {string} tab opens with the {string} timeframe selected',
  async ({ page }, tabLabel: string, timeframeLabel: string) => {
    await expect(
      page.getByRole('tab', { name: new RegExp(`^${escapeRegExp(tabLabel)}`) })
    ).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: timeframeLabel, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  }
)

Then(
  'all secondary filters clear and the Completed timeframe resets to {string} with {string} selected',
  async ({ page }, mode: string, windowLabel: string) => {
    await expect(page.getByLabel('Search')).toHaveValue('')
    await expect(page.getByLabel('Source')).toHaveValue('all')
    await expect(page.getByLabel('Outcome')).toHaveValue('all')
    await expect(page.getByLabel('Car Class')).toHaveValue('')
    await expect(page.getByLabel('Team')).toHaveValue('')

    await expect(
      page.getByRole('group', { name: 'Timeframe filter' }).getByRole('button', {
        name: mode,
        exact: true,
      })
    ).toHaveAttribute('aria-pressed', 'true')

    const rollingSelect = page.getByLabel('Select rolling time period')
    const selectedLabel = await rollingSelect.evaluate(
      (el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? ''
    )
    expect(selectedLabel).toBe(windowLabel)
    await expect(page).toHaveURL(
      new RegExp(`/drivers/${escapeRegExp(SEED_IDS.users.alice)}\\?tab=completed$`)
    )
  }
)

Then(
  'the Completed view includes a {string} link to {string}',
  async ({ page }, linkLabel: string, expectedHref: string) => {
    const filterRegion = page.getByRole('region', { name: 'Completed race filters' })
    const link = filterRegion.getByRole('link', { name: linkLabel, exact: true })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', expectedHref)
  }
)

Then(
  'completed entries display outcome badges for {string}, {string}, {string}, {string}, and {string}',
  async (
    { page },
    badge1: string,
    badge2: string,
    badge3: string,
    badge4: string,
    badge5: string
  ) => {
    const panel = page.getByRole('tabpanel')
    for (const badge of [badge1, badge2, badge3, badge4, badge5]) {
      await expect(panel.locator('article').filter({ hasText: badge }).first()).toBeVisible()
    }
  }
)

Then('the backup summary chip reports {string}', async ({ page }, expectedText: string) => {
  const filterRegion = page.getByRole('region', { name: 'Completed race filters' })
  await expect(filterRegion).toContainText(expectedText)
})

Then(
  'the completed race card for {string} displays {string} with a {string} badge',
  async ({ page }, eventName: string, sublineText: string, badgeLabel: string) => {
    const card = getCompletedCard(page, eventName)
    await expect(card).toHaveCount(1)
    await expect(card).toBeVisible()
    await expect(card).toContainText(sublineText)
    await expect(card).toContainText(badgeLabel)
  }
)

Then(
  'the spontaneous verified result {string} appears with a {string} badge and {string} link',
  async ({ page }, eventName: string, badgeLabel: string, linkLabel: string) => {
    const card = getCompletedCard(page, eventName)
    await expect(card).toHaveCount(1)
    await expect(card).toBeVisible()
    await expect(card).toContainText('Spontaneous')
    await expect(card).toContainText(badgeLabel)

    await card.getByRole('button', { name: 'Details', exact: true }).click()
    const resultLink = card.getByRole('link', { name: linkLabel })
    await expect(resultLink).toBeVisible()
    await expect(resultLink).toHaveAttribute('target', '_blank')
    await expect(resultLink).toHaveAttribute('href', /^https:\/\/members-ng\.iracing\.com\//)
  }
)

Then(
  'completed race cards display date, finish tile, track, aliased car class pill, team or Solo Entry, Registered or Spontaneous source indicator, outcome and award badges, and collapsed backup slot indicators when applicable',
  async ({ page }) => {
    const petitCard = getCompletedCard(page, '[MOCK] Petit Le Mans 6hr')
    await expect(petitCard).toBeVisible()
    await expect(petitCard.getByTestId('finish-tile')).toContainText(/P\d+/)
    await expect(petitCard).toContainText('Road Atlanta')
    await expect(petitCard).toContainText('GT3')
    await expect(petitCard).toContainText('Red Racing')
    await expect(petitCard).toContainText('Registered')
    await expect(petitCard).toContainText('Verified Result')
    await expect(petitCard).toContainText('Gold Podium')
    await expect(petitCard).toContainText('Gold Dentistry')

    const bathurstCard = getCompletedCard(page, '[MOCK] Bathurst 12hr')
    await expect(bathurstCard).toContainText('+1 backup timeslot collapsed')

    const soloCard = getCompletedCard(page, '[MOCK] Nürburgring 4hr Solo')
    await expect(soloCard).toContainText('Solo Race')
    await expect(soloCard).toContainText('Solo Entry')
  }
)

Then(
  'its inline telemetry drawer displays Strength of Field, laps completed, incidents, clean rate, crew telemetry, registration linkage, and relevant event, official result, or Trophy Room links',
  async ({ page }) => {
    const eventName = lastExpandedCardName.get(page)
    expect(eventName).toBeTruthy()
    const card = getCompletedCard(page, eventName!)
    const drawer = card.getByTestId('completed-telemetry-drawer')

    await expect(drawer).toBeVisible()
    await expect(drawer).toContainText('Strength of Field')
    await expect(drawer).toContainText(/\d[\d,]*\s*SOF/)
    await expect(drawer).toContainText('Laps Completed')
    await expect(drawer).toContainText('Incidents')
    await expect(drawer).toContainText(/\d+x/)
    await expect(drawer).toContainText('Clean Rate')
    await expect(drawer).toContainText(/\d+\.\d{2}x\/hr/)
    await expect(drawer).toContainText('Crew & Stint Telemetry')
    await expect(drawer).toContainText(/Linked to planner registration|Spontaneous iRacing/)

    const resultLink = drawer.getByRole('link', { name: /iRacing Result/i })
    await expect(resultLink).toBeVisible()
    await expect(resultLink).toHaveAttribute('target', '_blank')
    await expect(resultLink).toHaveAttribute('href', /^https:\/\/members-ng\.iracing\.com\//)
  }
)

Then(
  'all visible completed race telemetry drawers expand and collapse together',
  async ({ page }) => {
    await expect(page.getByTestId('completed-telemetry-drawer')).toHaveCount(0)
  }
)

Then('I see the empty registrations message {string}', async ({ page }, message: string) => {
  await expect(page.getByText(message, { exact: true })).toBeVisible()
})

Then('the outcome, car class, and team registration filters are disabled', async ({ page }) => {
  await expect(page.getByLabel('Outcome')).toBeDisabled()
  await expect(page.getByLabel('Car Class')).toBeDisabled()
  await expect(page.getByLabel('Team')).toBeDisabled()
})

Then(
  'the Driver Hub header, KPI cards, and tab layout render cleanly without horizontal overflow',
  async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Driver Hub', exact: true })).toBeVisible()
    await expect(page.getByTestId('kpi-hall-of-fame')).toBeVisible()
    await expect(page.getByTestId('kpi-podiums')).toBeVisible()
    await expect(page.getByTestId('kpi-dentistry')).toBeVisible()
    await expect(page.getByRole('tablist', { name: 'Driver Hub views' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  }
)

Then(
  'the expanded completed race telemetry drawer renders cleanly without horizontal overflow',
  async ({ page }) => {
    await expect(page.getByTestId('completed-telemetry-drawer').first()).toBeVisible()
    await expectNoHorizontalOverflow(page)
  }
)
