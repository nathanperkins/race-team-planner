import { expect, type Locator, type Page } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { escapeRegExp } from './helpers'

const { Given, When, Then } = createBdd()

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

Given(
  'I have upcoming races with missing iRacing team membership, an insufficient license class, and an exact required license class with Safety Rating below 1.50',
  async () => {
    pendingDriverHub('seed upcoming races triggering pre-race readiness and eligibility warnings')
  }
)

When('I open my legacy registrations bookmark with an upcoming filter', async () => {
  pendingDriverHub('visit legacy registrations bookmark with upcoming filter')
})

When('I open my legacy signups bookmark', async () => {
  pendingDriverHub('visit legacy signups bookmark')
})

When('I open my Driver Hub', async () => {
  pendingDriverHub('open own Driver Hub')
})

When('I open my Driver Hub on the {string} tab', async ({ $testInfo }, tabLabel: string) => {
  pendingDriverHub(`${$testInfo.title}: open own Driver Hub on "${tabLabel}" tab`)
})

When(
  'I open my Driver Hub on the {string} tab with the {string} timeframe',
  async ({ $testInfo }, tabLabel: string, timeframeLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: open own Driver Hub on "${tabLabel}" tab (${timeframeLabel})`
    )
  }
)

When('I switch to the {string} Driver Hub tab', async ({ $testInfo }, tabLabel: string) => {
  pendingDriverHub(`${$testInfo.title}: switch to "${tabLabel}" Driver Hub tab`)
})

When('another club member views my Driver Hub', async () => {
  pendingDriverHub('view Driver Hub as another club member')
})

When("I open {string}'s Driver Hub", async ({ $testInfo }, memberName: string) => {
  pendingDriverHub(`${$testInfo.title}: open "${memberName}" Driver Hub as teammate`)
})

When("I open {string}'s Driver Hub as a club admin", async ({ $testInfo }, memberName: string) => {
  pendingDriverHub(`${$testInfo.title}: open "${memberName}" Driver Hub as club admin`)
})

When(
  'I switch the Completed timeframe across {string}, {string}, and {string} modes',
  async ({ $testInfo }, mode1: string, mode2: string, mode3: string) => {
    pendingDriverHub(
      `${$testInfo.title}: switch Completed timeframe across ${mode1}, ${mode2}, ${mode3}`
    )
  }
)

When('I open my Driver Hub using a legacy all-registrations bookmark', async () => {
  pendingDriverHub('open Driver Hub via legacy all-registrations bookmark')
})

When(
  'I narrow completed races by search, source, outcome, car class, or team and clear the filters',
  async () => {
    pendingDriverHub('apply secondary Completed filters and click Clear Filters')
  }
)

When(
  'I expand a completed card for a {string} or {string} outcome',
  async ({ $testInfo }, outcomeA: string, outcomeB: string) => {
    pendingDriverHub(`${$testInfo.title}: expand completed card for "${outcomeA}" or "${outcomeB}"`)
  }
)

When(
  'I toggle {string} and {string} on the Completed tab',
  async ({ $testInfo }, expandLabel: string, collapseLabel: string) => {
    pendingDriverHub(`${$testInfo.title}: toggle "${expandLabel}" and "${collapseLabel}"`)
  }
)

When(
  'I switch to the {string} Driver Hub tab and expand a completed race card',
  async ({ $testInfo }, tabLabel: string) => {
    pendingDriverHub(`${$testInfo.title}: switch to "${tabLabel}" tab and expand a completed card`)
  }
)

Then(
  'I am permanently redirected to my canonical Driver Hub on the {string} tab',
  async ({ $testInfo }, tabLabel: string) => {
    pendingDriverHub(`${$testInfo.title}: verify permanent redirect to Driver Hub "${tabLabel}"`)
  }
)

Then(
  'I am permanently redirected to my canonical Driver Hub with the {string} heading',
  async ({ $testInfo }, heading: string) => {
    pendingDriverHub(`${$testInfo.title}: verify permanent redirect with "${heading}" heading`)
  }
)

Then(
  'the Driver Hub header displays my identity, synced iRacing badges when available, and own-hub context',
  async () => {
    pendingDriverHub('verify Driver Hub header identity, badges, and own-hub context')
  }
)

Then(
  'the {string} KPI card displays my rolling 1-year rank and verified race count and links to the Hall of Fame',
  async ({ $testInfo }, cardTitle: string) => {
    pendingDriverHub(`${$testInfo.title}: verify ${cardTitle} KPI card and Hall of Fame link`)
  }
)

Then(
  'the {string} KPI card displays my podium totals with Gold-Silver-Bronze tier breakdown and double-award count and links to my awards in the Trophy Room',
  async ({ $testInfo }, cardTitle: string) => {
    pendingDriverHub(`${$testInfo.title}: verify ${cardTitle} KPI card and Trophy Room link`)
  }
)

Then(
  'the {string} KPI card displays my Dentistry Award totals with Gold-Silver-Bronze tier breakdown, an accessible tooltip explaining the clean-driving cutoffs, and a link to my Dentistry Awards in the Trophy Room',
  async ({ $testInfo }, cardTitle: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${cardTitle} KPI card tooltip and Trophy Room Dentistry link`
    )
  }
)

Then(
  'the Driver Hub offers only the {string}, {string}, and {string} tabs without an {string} tab',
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
  'the {string} tab displays upcoming races starting within the next 14 days ordered soonest-first, recent completed races from the past 14 days ordered newest-first, and a link to view all completed races',
  async ({ $testInfo }, tabLabel: string) => {
    pendingDriverHub(`${$testInfo.title}: verify ${tabLabel} ±14d window, ordering, and link`)
  }
)

Then(
  'all of my scheduled upcoming races regardless of how far ahead are displayed soonest-first with no filter options box under season or date dividers with status pills',
  async () => {
    pendingDriverHub('verify filter-free Scheduled tab displays all upcoming races with dividers')
  }
)

Then(
  'overlapping upcoming races display schedule overlap warnings while exact back-to-back races are not flagged',
  async () => {
    pendingDriverHub('verify schedule overlap warnings exclude exact back-to-back races')
  }
)

Then(
  'unlocked upcoming cards allow editing car class or timeslot, exporting to calendar, and dropping with confirmation',
  async () => {
    pendingDriverHub('verify unlocked upcoming self-service controls')
  }
)

Then(
  'team-assigned upcoming cards lock car class and timeslot edits with guidance, include available strategy and Discord thread links, and require a team-assignment warning confirmation before dropping',
  async () => {
    pendingDriverHub('verify locked team-assigned card controls, links, and drop warning')
  }
)

Then(
  'the affected upcoming cards display actionable readiness warnings for missing iRacing team membership, not qualified by license, and close to losing the required license',
  async () => {
    pendingDriverHub('verify pre-race readiness and eligibility warnings on own Driver Hub')
  }
)

Then(
  'the same pre-race readiness warnings remain visible on the read-only teammate view',
  async () => {
    pendingDriverHub('verify pre-race readiness and eligibility warnings on teammate Driver Hub')
  }
)

Then(
  'the Driver Hub displays a teammate heading and read-only indicator without inline edit, drop, or calendar actions',
  async () => {
    pendingDriverHub('verify teammate Driver Hub heading and read-only view for regular member')
  }
)

Then(
  'the Driver Hub remains strictly read-only without inline edit, drop, or calendar actions',
  async () => {
    pendingDriverHub('verify teammate Driver Hub remains strictly read-only for club admin')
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
  'the visible completed races and shareable view state update for each timeframe mode',
  async () => {
    pendingDriverHub('verify Completed race list and shareable state updates per timeframe mode')
  }
)

Then(
  'the {string} tab opens with the {string} timeframe selected',
  async ({ $testInfo }, tabLabel: string, timeframeLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify ${tabLabel} tab opens with ${timeframeLabel} timeframe`
    )
  }
)

Then(
  'all secondary filters clear and the Completed timeframe resets to {string} with {string} selected',
  async ({ $testInfo }, mode: string, windowLabel: string) => {
    pendingDriverHub(
      `${$testInfo.title}: verify Clear Filters resets timeframe to ${mode} / ${windowLabel}`
    )
  }
)

Then(
  'completed race cards display date, finish tile, track, aliased car class pill, team or Solo Entry, Registered or Spontaneous source indicator, outcome and award badges, and collapsed backup slot indicators when applicable',
  async () => {
    pendingDriverHub('verify compact completed race card fields')
  }
)

Then(
  'its inline telemetry drawer displays Strength of Field, laps completed, incidents, clean rate, crew telemetry, registration linkage, and relevant event, official result, or Trophy Room links',
  async () => {
    pendingDriverHub('verify expanded telemetry drawer fields and links')
  }
)

Then('all visible completed race telemetry drawers expand and collapse together', async () => {
  pendingDriverHub('verify Expand all / Collapse all toggles all drawers')
})

Then(
  'the Driver Hub header, KPI cards, and tab layout render cleanly without horizontal overflow',
  async () => {
    pendingDriverHub('verify mobile Driver Hub header, KPI cards, and tab layout')
  }
)

Then(
  'the expanded completed race telemetry drawer renders cleanly without horizontal overflow',
  async () => {
    pendingDriverHub('verify mobile expanded telemetry drawer without overflow')
  }
)
