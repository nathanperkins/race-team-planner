import { expect, type Locator, type Page } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { escapeRegExp } from './helpers'

const { When, Then } = createBdd()

function getRegistrationRow(page: Page, eventName: string): Locator {
  const exactNamePattern = new RegExp(`^${escapeRegExp(eventName)}$`)
  return page.locator('tbody tr').filter({
    has: page
      .locator(
        'td[data-label="Event"] > div:first-child > a, td[data-label="Event"] > div:first-child > span'
      )
      .filter({ hasText: exactNamePattern }),
  })
}

When('I visit my registrations page', async ({ page }) => {
  const myRegLink = page.locator('a[href^="/users/"][href$="/registrations"]').first()
  await expect(myRegLink).toBeAttached()
  const href = await myRegLink.getAttribute('href')
  expect(href).toMatch(/^\/users\/[^/]+\/registrations$/)

  await page.goto(href!)
  await expect(page.getByRole('heading', { name: 'My Registrations', exact: true })).toBeVisible()
})

When('I select the {string} timeframe preset', async ({ page }, presetLabel: string) => {
  const group = page.getByRole('group', { name: 'Timeframe filter' })
  await expect(group).toBeVisible()
  await group.getByRole('button', { name: presetLabel, exact: true }).click()
})

When(
  'I filter registrations by outcome {string}, car class {string}, and team {string}',
  async ({ page }, outcomeLabel: string, carClass: string, team: string) => {
    const outcomeSelect = page.getByLabel('Outcome')
    const carClassSelect = page.getByLabel('Car Class')
    const teamSelect = page.getByLabel('Team')

    await expect(outcomeSelect).toBeEnabled()
    await outcomeSelect.selectOption({ label: outcomeLabel })

    await expect(carClassSelect).toBeEnabled()
    await carClassSelect.selectOption({ label: carClass })

    await expect(teamSelect).toBeEnabled()
    await teamSelect.selectOption({ label: team })
  }
)

When('I search registrations for {string}', async ({ page }, query: string) => {
  const searchInput = page.getByLabel('Event / Track')
  await expect(searchInput).toBeVisible()
  await searchInput.fill(query)
  await searchInput.press('Enter')
})

When('I clear the registration filters', async ({ page }) => {
  await page.getByRole('button', { name: 'Clear Filters', exact: true }).first().click()
})

Then('the {string} timeframe preset is active', async ({ page }, presetLabel: string) => {
  const group = page.getByRole('group', { name: 'Timeframe filter' })
  await expect(group).toBeVisible()
  await expect(group.getByRole('button', { name: presetLabel, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

Then('the registration summary count matches the visible registration rows', async ({ page }) => {
  const rows = page.locator('tbody tr')
  await expect(rows.first()).toBeVisible()
  const rowCount = await rows.count()
  expect(rowCount).toBeGreaterThanOrEqual(3)

  const filterRegion = page.getByRole('region', { name: 'Registration filters' })
  await expect(filterRegion).toContainText(`Showing ${rowCount} of ${rowCount}`)
})

Then(
  'the registration row for {string} shows a schedule overlap warning and locked team assignment controls',
  async ({ page }, eventName: string) => {
    const row = getRegistrationRow(page, eventName)
    await expect(row).toHaveCount(1)
    await expect(row).toBeVisible()

    const overlapBanner = row.getByRole('status', { name: 'Schedule overlap warning' })
    await expect(overlapBanner).toBeVisible()
    await expect(overlapBanner).toContainText('Schedule Overlap')

    await expect(row.locator('td[data-label="Race Time"] button')).toHaveCount(0)
    await expect(row.locator('td[data-label="Car Class"] button')).toHaveCount(0)
    await expect(
      row
        .locator('[role="tooltip"]', { hasText: 'Teams Assigned, contact an admin to change' })
        .first()
    ).toBeAttached()

    await expect(row.getByRole('button', { name: 'Drop registration' })).toBeVisible()
    await expect(row.getByRole('button', { name: 'Add to calendar' })).toBeVisible()
  }
)

Then(
  'the registration row for {string} shows a schedule overlap warning and editable upcoming controls',
  async ({ page }, eventName: string) => {
    const row = getRegistrationRow(page, eventName)
    await expect(row).toHaveCount(1)
    await expect(row).toBeVisible()

    const overlapBanner = row.getByRole('status', { name: 'Schedule overlap warning' })
    await expect(overlapBanner).toBeVisible()
    await expect(overlapBanner).toContainText('Schedule Overlap')

    await expect(row.locator('td[data-label="Car Class"] button')).toHaveCount(1)
    await expect(row.getByRole('button', { name: 'Drop registration' })).toBeVisible()
    await expect(row.getByRole('button', { name: 'Add to calendar' })).toBeVisible()
  }
)

Then(
  'the registration row for {string} does not show a schedule overlap warning',
  async ({ page }, eventName: string) => {
    const row = getRegistrationRow(page, eventName)
    await expect(row).toHaveCount(1)
    await expect(row).toBeVisible()
    await expect(row.getByRole('status', { name: 'Schedule overlap warning' })).toHaveCount(0)
  }
)

Then(
  'the registration row for {string} displays a {string} badge',
  async ({ page }, eventName: string, badgeLabel: string) => {
    const row = getRegistrationRow(page, eventName)
    await expect(row).toHaveCount(1)
    await expect(row).toBeVisible()
    await expect(row).toContainText(badgeLabel)
  }
)

Then(
  'the older completed race {string} is not shown in the registration list',
  async ({ page }, eventName: string) => {
    await expect(getRegistrationRow(page, eventName)).toHaveCount(0)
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
    const table = page.locator('table')
    await expect(table).toBeVisible()
    for (const badge of [badge1, badge2, badge3, badge4, badge5]) {
      await expect(table).toContainText(badge)
    }
  }
)

Then(
  'synced iRacing results include an external {string} link',
  async ({ page }, linkLabel: string) => {
    const resultLink = page.getByRole('link', { name: linkLabel }).first()
    await expect(resultLink).toBeVisible()
    await expect(resultLink).toHaveAttribute('target', '_blank')
    await expect(resultLink).toHaveAttribute('href', /^https:\/\/members-ng\.iracing\.com\//)
  }
)

Then('the URL reflects the {string} timeframe filter', async ({ page }, filterValue: string) => {
  await expect(page).toHaveURL(new RegExp(`[?&]filter=${escapeRegExp(filterValue)}(?:&|$)`))
})

Then(
  'the registrations page includes a {string} link to {string}',
  async ({ page }, linkLabel: string, expectedHref: string) => {
    const main = page.locator('main')
    const link = main.getByRole('link', { name: linkLabel, exact: true })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', expectedHref)
  }
)

Then('the backup summary chip reports {string}', async ({ page }, expectedText: string) => {
  const filterRegion = page.getByRole('region', { name: 'Registration filters' })
  await expect(filterRegion).toContainText(expectedText)
})

Then(
  'the registration row for {string} displays {string} with a {string} badge',
  async ({ page }, eventName: string, sublineText: string, badgeLabel: string) => {
    const row = getRegistrationRow(page, eventName)
    await expect(row).toHaveCount(1)
    await expect(row).toBeVisible()
    await expect(row).toContainText(sublineText)
    await expect(row).toContainText(badgeLabel)
  }
)

Then(
  'the spontaneous verified result {string} appears with a {string} badge and {string} link',
  async ({ page }, eventName: string, badgeLabel: string, linkLabel: string) => {
    const row = getRegistrationRow(page, eventName)
    await expect(row).toHaveCount(1)
    await expect(row).toBeVisible()
    await expect(row).toContainText(badgeLabel)

    const resultLink = row.getByRole('link', { name: linkLabel })
    await expect(resultLink).toBeVisible()
    await expect(resultLink).toHaveAttribute('href', /^https:\/\/members-ng\.iracing\.com\//)
  }
)

Then('the URL preserves the active registration filters', async ({ page }) => {
  await expect(page).toHaveURL(
    /(?=.*[?&]filter=all(?:&|$))(?=.*[?&]outcome=verified(?:&|$))(?=.*[?&]carClass=GTP(?:&|$))(?=.*[?&]team=Blue(?:\+|%20)Motorsports(?:&|$))/
  )
})

Then(
  'every visible registration row matches car class {string}, team {string}, and badge {string}',
  async ({ page }, carClass: string, team: string, badgeLabel: string) => {
    const rows = page.locator('tbody tr')
    await expect(rows.first()).toBeVisible()
    const count = await rows.count()
    expect(count).toBeGreaterThan(0)

    for (let i = 0; i < count; i++) {
      const row = rows.nth(i)
      await expect(row.locator('td[data-label="Car Class"]')).toContainText(carClass)
      await expect(row.locator('td[data-label="Team"]')).toContainText(team)
      await expect(row).toContainText(badgeLabel)
    }
  }
)

Then('I see the empty filter message {string}', async ({ page }, message: string) => {
  await expect(page.getByText(message, { exact: true })).toBeVisible()
})

const TIMEFRAME_QUERY_BY_LABEL: Record<string, string | null> = {
  'Upcoming & Recent': null,
  Upcoming: 'upcoming',
  Completed: 'completed',
  All: 'all',
}

Then(
  'the secondary registration filters are cleared while remaining on the {string} timeframe',
  async ({ page }, presetLabel: string) => {
    if (!(presetLabel in TIMEFRAME_QUERY_BY_LABEL)) {
      throw new Error(
        `Unknown timeframe preset "${presetLabel}". Expected one of: ${Object.keys(TIMEFRAME_QUERY_BY_LABEL).join(', ')}`
      )
    }
    const expectedFilter = TIMEFRAME_QUERY_BY_LABEL[presetLabel]

    await expect(page.getByLabel('Event / Track')).toHaveValue('')
    await expect(page.getByLabel('Outcome')).toHaveValue('all')
    await expect(page.getByLabel('Car Class')).toHaveValue('')
    await expect(page.getByLabel('Team')).toHaveValue('')

    const group = page.getByRole('group', { name: 'Timeframe filter' })
    await expect(group.getByRole('button', { name: presetLabel, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    if (expectedFilter === null) {
      await expect(page).toHaveURL(/\/registrations$/)
    } else {
      await expect(page).toHaveURL(new RegExp(`\\?filter=${escapeRegExp(expectedFilter)}$`))
    }
    await expect(page.locator('tbody tr').first()).toBeVisible()
  }
)

Then('the registration outcome filter is disabled', async ({ page }) => {
  await expect(page.getByLabel('Outcome')).toBeDisabled()
})

Then('only upcoming registrations are listed', async ({ page }) => {
  const rows = page.locator('tbody tr')
  await expect(rows.first()).toBeVisible()
  const count = await rows.count()
  expect(count).toBeGreaterThan(0)

  const table = page.locator('table')
  for (const completedBadge of [
    'Verified Result',
    'Solo Race',
    'No Club Teammate',
    'Did Not Race',
    'Pending Sync',
  ]) {
    await expect(table).not.toContainText(completedBadge)
  }
})

Then(
  'the registration list is read-only without edit, drop, or calendar actions',
  async ({ page }) => {
    const rows = page.locator('tbody tr')
    await expect(rows.first()).toBeVisible()

    await expect(page.locator('td[data-label="Car Class"] button')).toHaveCount(0)
    await expect(page.locator('td[data-label="Race Time"] button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Drop registration' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add to calendar' })).toHaveCount(0)
  }
)

Then('I see the empty registrations message {string}', async ({ page }, message: string) => {
  await expect(page.getByText(message, { exact: true })).toBeVisible()
  await expect(page.locator('tbody tr')).toHaveCount(0)
})

Then('the outcome, car class, and team registration filters are disabled', async ({ page }) => {
  await expect(page.getByLabel('Outcome')).toBeDisabled()
  await expect(page.getByLabel('Car Class')).toBeDisabled()
  await expect(page.getByLabel('Team')).toBeDisabled()
})

Then('the registrations page is visible without horizontal overflow', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'My Registrations', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Registration filters' })).toBeVisible()
  await expect(page.locator('tbody tr').first()).toBeVisible()

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  )
  expect(hasHorizontalOverflow).toBe(false)
})

const PENDING_DRIVER_HUB = 'Pending implementation (#446)'

function pendingDriverHub(detail?: string): never {
  throw new Error(detail ? `${PENDING_DRIVER_HUB}: ${detail}` : PENDING_DRIVER_HUB)
}

When('I visit my Driver Hub page', async () => {
  pendingDriverHub('visit Driver Hub page')
})

When('I select the {string} Driver Hub tab', async ({ $testInfo }, tabLabel: string) => {
  pendingDriverHub(`${$testInfo.title}: select Driver Hub tab "${tabLabel}"`)
})

When(
  'I switch the Completed timeframe filter across {string}, {string}, and {string} modes',
  async ({ $testInfo }, mode1: string, mode2: string, mode3: string) => {
    pendingDriverHub(
      `${$testInfo.title}: switch Completed timeframe across ${mode1}, ${mode2}, ${mode3}`
    )
  }
)

When(
  'I filter Completed races by source {string} and reset with Clear Filters',
  async ({ $testInfo }, sourceLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: filter Completed races by source "${sourceLabel}" and reset`
    )
  }
)

When(
  'I expand a completed race card for a {string} or {string} outcome',
  async ({ $testInfo }, outcomeA: string, outcomeB: string) => {
    pendingDriverHub(`${$testInfo.title}: expand completed card for "${outcomeA}" or "${outcomeB}"`)
  }
)

When(
  'I use the {string} and {string} controls on the Completed tab',
  async ({ $testInfo }, expandLabel: string, collapseLabel: string) => {
    pendingDriverHub(`${$testInfo.title}: toggle "${expandLabel}" and "${collapseLabel}" controls`)
  }
)

When(
  'I select the {string} Driver Hub tab and expand a completed race card',
  async ({ $testInfo }, tabLabel: string) => {
    pendingDriverHub(`${$testInfo.title}: select "${tabLabel}" tab and expand a completed card`)
  }
)

Then(
  'the sidebar displays labeled navigation sections {string}, {string}, and {string}',
  async ({ $testInfo }, section1: string, section2: string, section3: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify sidebar sections ${section1}, ${section2}, ${section3}`
    )
  }
)

Then(
  'the {string} sidebar section lists {string}, {string}, and {string} linking to my races page',
  async ({ $testInfo }, section: string, item1: string, item2: string, item3: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${section} sidebar links ${item1}, ${item2}, ${item3}`
    )
  }
)

Then(
  'the {string} sidebar section lists {string}, {string}, and {string}',
  async ({ $testInfo }, section: string, item1: string, item2: string, item3: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${section} sidebar links ${item1}, ${item2}, ${item3}`
    )
  }
)

Then(
  'the {string} sidebar section includes {string} and {string} while keeping profile and sign-out pinned in the footer',
  async ({ $testInfo }, section: string, item1: string, item2: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${section} sidebar links ${item1}, ${item2} and pinned footer`
    )
  }
)

Then(
  'the Driver Hub header displays member identity, iRacing badges when synced, and own-profile context',
  async () => {
    pendingDriverHub('verify Driver Hub header identity and badges')
  }
)

Then(
  'the {string} KPI card displays rolling 1-year rank and verified race count linking to {string}',
  async ({ $testInfo }, cardTitle: string, expectedHref: string) => {
    pendingDriverHub(`${$testInfo.title}: verify ${cardTitle} KPI card linking to ${expectedHref}`)
  }
)

Then(
  'the {string} KPI card displays podium totals with Gold-Silver-Bronze tier breakdown and double-award count linking to {string}',
  async ({ $testInfo }, cardTitle: string, expectedHref: string) => {
    pendingDriverHub(`${$testInfo.title}: verify ${cardTitle} KPI card linking to ${expectedHref}`)
  }
)

Then(
  'the {string} KPI card displays Dentistry Award totals with Gold-Silver-Bronze tier breakdown, an accessible clean-driving cutoffs tooltip, and a link to {string}',
  async ({ $testInfo }, cardTitle: string, expectedHref: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${cardTitle} KPI card tooltip and link to ${expectedHref}`
    )
  }
)

Then(
  'the Driver Hub displays exactly the three tabs {string}, {string}, and {string} without an {string} tab',
  async ({ $testInfo }, tab1: string, tab2: string, tab3: string, removedTab: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify tabs ${tab1}, ${tab2}, ${tab3} without ${removedTab}`
    )
  }
)

Then(
  'the {string} tab is active by default with no filter options box',
  async ({ $testInfo }, tab: string) => {
    pendingDriverHub(`${$testInfo.title}: verify ${tab} tab active without filter options box`)
  }
)

Then(
  'the {string} view displays upcoming schedule cards, recent 7-day completed races, and a {string} link into the {string} tab',
  async ({ $testInfo }, viewName: string, linkLabel: string, targetTab: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${viewName} layout and "${linkLabel}" link to ${targetTab}`
    )
  }
)

Then(
  'only upcoming schedule cards grouped into time buckets are displayed with strategy, Discord thread, calendar, and inline controls',
  async () => {
    pendingDriverHub('verify grouped Upcoming schedule cards and controls')
  }
)

Then(
  'the Completed timeframe filter defaults to {string} with {string} selected',
  async ({ $testInfo }, mode: string, windowLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify Completed timeframe default ${mode} / ${windowLabel}`
    )
  }
)

Then(
  'completed races are ordered newest-first under iRacing Season dividers with per-season race, verified, podium, and dentistry summary counts',
  async () => {
    pendingDriverHub('verify iRacing Season dividers and per-season summaries')
  }
)

Then(
  'the {string} Driver Hub tab is active with the {string} timeframe selected',
  async ({ $testInfo }, tabLabel: string, timeframeLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${tabLabel} tab active with ${timeframeLabel} timeframe`
    )
  }
)

Then(
  'the Completed race list and shareable URL update for each selected timeframe mode',
  async () => {
    pendingDriverHub('verify Completed race list and URL updates per timeframe mode')
  }
)

Then(
  'secondary filters clear and the Completed timeframe resets to {string} with {string} selected',
  async ({ $testInfo }, mode: string, windowLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify Clear Filters resets timeframe to ${mode} / ${windowLabel}`
    )
  }
)

Then(
  'completed race cards display date, finish tile, car class alias pill, team or Solo Entry, Registered or Spontaneous source indicator, and outcome badges',
  async () => {
    pendingDriverHub('verify compact completed race card fields')
  }
)

Then(
  'its inline telemetry drawer displays SOF, laps completed, incidents, clean rate, crew telemetry, registration linkage, and direct action links',
  async () => {
    pendingDriverHub('verify expanded telemetry drawer fields and links')
  }
)

Then('all visible completed race telemetry drawers open and close together', async () => {
  pendingDriverHub('verify Expand all / Collapse all toggles all drawers')
})

Then(
  'the Driver Hub header, KPI cards, and grouped mobile sidebar drawer render without horizontal overflow',
  async () => {
    pendingDriverHub('verify mobile Driver Hub header, KPI cards, and sidebar drawer')
  }
)

Then(
  'the expanded completed race telemetry drawer renders cleanly on mobile without horizontal overflow',
  async () => {
    pendingDriverHub('verify mobile expanded telemetry drawer without overflow')
  }
)
