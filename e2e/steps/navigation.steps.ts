import { expect, type Locator, type Page } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { SEED_IDS } from '@/prisma/seed/ids'
import { escapeRegExp } from './helpers'

const { When, Then } = createBdd()

interface ActiveSessionUser {
  id: string
  name: string
}

const expectedRedirectQuery = new WeakMap<Page, string>()

async function getActiveSessionUser(page: Page): Promise<ActiveSessionUser> {
  const user = await page.evaluate(async () => {
    const response = await fetch('/api/auth/session', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!response.ok) return null
    const data = (await response.json()) as {
      user?: { id?: string; name?: string | null }
    } | null
    if (!data?.user?.id) return null
    return {
      id: data.user.id,
      name: data.user.name ?? '',
    }
  })

  expect(user, 'Expected an authenticated session user from /api/auth/session').toBeTruthy()
  return user!
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  await expect
    .poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      { timeout: 10_000 }
    )
    .toBe(true)
}

async function getNavLinkLabels(container: Locator): Promise<string[]> {
  return container
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.textContent?.trim() ?? ''))
}

async function getNavGroupNames(nav: Locator): Promise<string[]> {
  return nav.getByRole('group').evaluateAll((groups) =>
    groups.map((group) => {
      const labelledBy = group.getAttribute('aria-labelledby')
      const labelEl = labelledBy ? document.getElementById(labelledBy) : null
      return labelEl?.textContent?.trim() ?? ''
    })
  )
}

function getSidebarFooter(page: Page): Locator {
  return page.locator('aside nav + div')
}

async function getFooterInteractiveItems(
  footer: Locator
): Promise<Array<{ tag: string; text: string; href: string | null }>> {
  return footer.locator('a, button').evaluateAll((elements) =>
    elements.map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: el.textContent?.trim() ?? '',
      href: el.getAttribute('href'),
    }))
  )
}

async function clickNavLinkAndWaitForNavigation(link: Locator, page: Page): Promise<void> {
  const href = await link.getAttribute('href')
  const startPath = new URL(page.url()).pathname
  await link.click()
  if (href && href.startsWith('/')) {
    const expectedPath = new URL(href, 'http://127.0.0.1').pathname
    if (expectedPath !== startPath) {
      await page.waitForURL((url) => url.pathname !== startPath, {
        timeout: 20_000,
        waitUntil: 'commit',
      })
    }
  }
}

async function expectOnOwnDriverHub(page: Page, expectedQuery?: string): Promise<void> {
  const user = await getActiveSessionUser(page)
  const expectedPath = `/drivers/${encodeURIComponent(user.id)}`
  const pattern = expectedQuery
    ? new RegExp(
        `^https?:\\/\\/[^/]+${escapeRegExp(expectedPath)}\\?${escapeRegExp(expectedQuery)}(?:#.*)?$`
      )
    : new RegExp(`^https?:\\/\\/[^/]+${escapeRegExp(expectedPath)}(?:\\?[^#]*)?(?:#.*)?$`)

  await expect(page).toHaveURL(pattern)
  await expect(page.getByRole('heading', { name: 'Driver Hub', exact: true })).toBeVisible()
}

When('I visit the sign-in page', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Sign In', exact: true })).toBeVisible()
})

When('I visit the Team Expectations page', async ({ page }) => {
  await page.goto('/expectations')
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/expectations(?:\?[^#]*)?(?:#.*)?$/)
})

When('I visit the Home page', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/(?:\?[^#]*)?(?:#.*)?$/)
  await expect(page.getByRole('heading', { name: 'Pit Wall', exact: true })).toBeVisible()
})

Then('the application navigation sidebar is not visible', async ({ page }) => {
  await expect(page.locator('aside')).toHaveCount(0)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open sidebar' })).toHaveCount(0)
})

Then(
  'the sidebar displays the onboarding setup steps instead of main navigation',
  async ({ page }) => {
    const nav = page.locator('aside nav')
    await expect(nav).toBeVisible()
    await expect(nav).toContainText('Account Setup')
    await expect(nav.getByRole('group')).toHaveCount(0)

    const expectationsStep = nav.getByRole('link', { name: '1. Team Expectations', exact: true })
    const profileStep = nav.getByRole('link', { name: '2. Set Up Your Profile', exact: true })

    await expect(expectationsStep).toBeVisible()
    await expect(expectationsStep).toHaveAttribute('href', '/expectations')
    await expect(expectationsStep).toHaveAttribute('aria-current', 'page')

    await expect(profileStep).toBeVisible()
    await expect(profileStep).toHaveAttribute('href', '/profile')
    await expect(profileStep).toHaveAttribute('aria-disabled', 'true')

    const navLabels = await getNavLinkLabels(nav)
    expect(navLabels).toEqual(['1. Team Expectations', '2. Set Up Your Profile'])
    await expectNoHorizontalOverflow(page)
  }
)

const EXPECTED_NAV_GROUPS = ['Racing', 'Community', 'App']

async function expectNavGroupLinks(
  page: Page,
  groupName: string,
  expectedLinks: string[]
): Promise<void> {
  const nav = page.locator('aside nav')
  await expect(nav).toBeVisible()
  expect(await getNavGroupNames(nav)).toEqual(EXPECTED_NAV_GROUPS)

  const group = nav.getByRole('group', { name: groupName, exact: true })
  await expect(group).toBeVisible()
  expect(await getNavLinkLabels(group)).toEqual(expectedLinks)

  if (groupName === 'Racing' && expectedLinks.includes('Driver Hub')) {
    const user = await getActiveSessionUser(page)
    await expect(group.getByRole('link', { name: 'Driver Hub', exact: true })).toHaveAttribute(
      'href',
      `/drivers/${encodeURIComponent(user.id)}`
    )
  }

  await expectNoHorizontalOverflow(page)
}

Then(
  'the sidebar displays the {string} navigation group with links {string}, {string}, and {string} in order',
  async ({ page }, groupName: string, firstLink: string, secondLink: string, thirdLink: string) => {
    await expectNavGroupLinks(page, groupName, [firstLink, secondLink, thirdLink])
  }
)

Then(
  'the sidebar displays the {string} navigation group with links {string}, {string}, {string}, and {string} in order',
  async (
    { page },
    groupName: string,
    firstLink: string,
    secondLink: string,
    thirdLink: string,
    fourthLink: string
  ) => {
    await expectNavGroupLinks(page, groupName, [firstLink, secondLink, thirdLink, fourthLink])
  }
)

Then(
  'the sidebar displays the {string} navigation group with {string} between optional {string} and {string} links when configured',
  async (
    { page },
    groupName: string,
    coreLink: string,
    optionalBefore: string,
    optionalAfter: string
  ) => {
    const nav = page.locator('aside nav')
    await expect(nav).toBeVisible()
    expect(await getNavGroupNames(nav)).toEqual(EXPECTED_NAV_GROUPS)

    const group = nav.getByRole('group', { name: groupName, exact: true })
    await expect(group).toBeVisible()

    const optionalSet = new Set([optionalBefore, optionalAfter])
    const allLabels = await getNavLinkLabels(group)
    const coreLabels = allLabels.filter((label) => !optionalSet.has(label))
    expect(coreLabels).toEqual([coreLink])

    const coreIdx = allLabels.indexOf(coreLink)

    const beforeIdx = allLabels.indexOf(optionalBefore)
    if (beforeIdx !== -1) {
      expect(beforeIdx).toBeLessThan(coreIdx)
      await expect(group.getByRole('link', { name: optionalBefore, exact: true })).toHaveAttribute(
        'target',
        '_blank'
      )
    }

    const afterIdx = allLabels.indexOf(optionalAfter)
    if (afterIdx !== -1) {
      expect(afterIdx).toBeGreaterThan(coreIdx)
      await expect(group.getByRole('link', { name: optionalAfter, exact: true })).toHaveAttribute(
        'target',
        '_blank'
      )
    }

    await expect(nav.getByRole('link', { name: 'My Registrations', exact: true })).toHaveCount(0)
    await expect(
      nav.getByRole('link', { name: 'Report Feedback / Bugs', exact: true })
    ).toHaveCount(0)

    await expectNoHorizontalOverflow(page)
  }
)

Then(
  'the sidebar footer displays my profile link and {string} in order without {string}',
  async ({ page }, signOutLabel: string, adminLabel: string) => {
    const user = await getActiveSessionUser(page)
    const footer = getSidebarFooter(page)
    await expect(footer).toBeVisible()

    const profileLink = footer.getByRole('link', { name: user.name })
    const signOutButton = footer.getByRole('button', { name: signOutLabel, exact: true })

    await expect(profileLink).toBeVisible()
    await expect(profileLink).toHaveAttribute('href', '/profile')
    await expect(signOutButton).toBeVisible()
    await expect(footer.getByRole('link', { name: adminLabel, exact: true })).toHaveCount(0)
    await expect(page.locator('aside a[href="/admin"]')).toHaveCount(0)

    const items = await getFooterInteractiveItems(footer)
    expect(items).toHaveLength(2)
    expect(items[0]?.tag).toBe('a')
    expect(items[0]?.href).toBe('/profile')
    expect(items[0]?.text).toContain(user.name)
    expect(items[1]).toEqual({ tag: 'button', text: signOutLabel, href: null })
  }
)

Then(
  'the sidebar footer displays my profile link, {string}, and {string} in order',
  async ({ page }, adminLabel: string, signOutLabel: string) => {
    const user = await getActiveSessionUser(page)
    const footer = getSidebarFooter(page)
    await expect(footer).toBeVisible()

    const profileLink = footer.getByRole('link', { name: user.name })
    const adminLink = footer.getByRole('link', { name: adminLabel, exact: true })
    const signOutButton = footer.getByRole('button', { name: signOutLabel, exact: true })

    await expect(profileLink).toBeVisible()
    await expect(profileLink).toHaveAttribute('href', '/profile')
    await expect(adminLink).toBeVisible()
    await expect(adminLink).toHaveAttribute('href', '/admin')
    await expect(signOutButton).toBeVisible()

    const items = await getFooterInteractiveItems(footer)
    expect(items).toHaveLength(3)
    expect(items[0]?.tag).toBe('a')
    expect(items[0]?.href).toBe('/profile')
    expect(items[0]?.text).toContain(user.name)
    expect(items[1]).toEqual({ tag: 'a', text: adminLabel, href: '/admin' })
    expect(items[2]).toEqual({ tag: 'button', text: signOutLabel, href: null })
  }
)

Then('I am on the Events page', async ({ page }) => {
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/events(?:\?[^#]*)?(?:#.*)?$/)
  await page.waitForLoadState('domcontentloaded')
  await expect(page.locator('main').first()).toBeVisible()
})

Then('I am on my Driver Hub', async ({ page }) => {
  await expectOnOwnDriverHub(page)
})

async function openLegacyLinkAndVerifyPermanentRedirect(
  page: Page,
  legacyUrl: string,
  expectedLocationPattern: RegExp,
  expectedQuery: string
): Promise<void> {
  expectedRedirectQuery.set(page, expectedQuery)
  const finalResponse = await page.goto(legacyUrl, { waitUntil: 'domcontentloaded' })
  const initialRequest = finalResponse?.request().redirectedFrom()
  expect(initialRequest, `Expected ${legacyUrl} to issue an HTTP redirect`).toBeTruthy()
  const redirectResponse = await initialRequest!.response()
  expect(redirectResponse?.status()).toBe(308)
  expect(redirectResponse?.headers()['location']).toMatch(expectedLocationPattern)
}

When('I open my legacy registrations link', async ({ page }) => {
  const user = await getActiveSessionUser(page)
  const encodedId = encodeURIComponent(user.id)
  const legacyUrl = `/users/${encodedId}/registrations?filter=upcoming`

  await openLegacyLinkAndVerifyPermanentRedirect(
    page,
    legacyUrl,
    new RegExp(`/drivers/${escapeRegExp(encodedId)}\\?filter=upcoming$`),
    'filter=upcoming'
  )
})

When('I open my legacy signups link', async ({ page }) => {
  const user = await getActiveSessionUser(page)
  const encodedId = encodeURIComponent(user.id)
  const legacyUrl = `/users/${encodedId}/signups?filter=all`

  await openLegacyLinkAndVerifyPermanentRedirect(
    page,
    legacyUrl,
    new RegExp(`/drivers/${escapeRegExp(encodedId)}\\?filter=all$`),
    'filter=all'
  )
})

Then('I am redirected to my Driver Hub', async ({ page }) => {
  const query = expectedRedirectQuery.get(page)
  expectedRedirectQuery.delete(page)
  await expectOnOwnDriverHub(page, query)
})

When("I open another member's Driver Hub", async ({ page }) => {
  const user = await getActiveSessionUser(page)
  const otherUserId = user.id === SEED_IDS.users.alice ? SEED_IDS.users.bob : SEED_IDS.users.alice
  await page.goto(`/drivers/${encodeURIComponent(otherUserId)}`)
  await expect(page).toHaveURL(
    new RegExp(
      `^https?:\\/\\/[^/]+\\/drivers\\/${escapeRegExp(encodeURIComponent(otherUserId))}(?:\\?[^#]*)?(?:#.*)?$`
    )
  )
  await expect(page.getByRole('heading', { name: /'s Driver Hub$/ })).toBeVisible()
})

When('I sign out from the sidebar footer', async ({ page }) => {
  const footer = getSidebarFooter(page)
  const signOutButton = footer.getByRole('button', { name: 'Sign Out', exact: true })
  await expect(signOutButton).toBeVisible()
  await signOutButton.click()
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 20_000 })
})

Then('I am on the sign-in page', async ({ page }) => {
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/login(?:\?[^#]*)?(?:#.*)?$/)
  await expect(page.getByRole('heading', { name: 'Sign In', exact: true })).toBeVisible()
})

Then(
  'the sidebar highlights {string} as the active navigation link',
  async ({ page }, expectedLabel: string) => {
    const nav = page.locator('aside nav')
    await expect(nav).toBeVisible()

    const targetLink = nav.getByRole('link', { name: expectedLabel, exact: true })
    await expect(targetLink).toBeVisible()
    await expect(targetLink).toHaveAttribute('aria-current', 'page')

    const activeLinks = nav.locator('a[aria-current="page"]')
    await expect(activeLinks).toHaveCount(1)
  }
)

Then(
  'the sidebar does not highlight {string} as active',
  async ({ page }, unexpectedLabel: string) => {
    const nav = page.locator('aside nav')
    await expect(nav).toBeVisible()

    const link = nav.getByRole('link', { name: unexpectedLabel, exact: true })
    await expect(link).toBeVisible()
    await expect(link).not.toHaveAttribute('aria-current', 'page')
  }
)

When('I click the {string} navigation link', async ({ page }, linkLabel: string) => {
  const nav = page.locator('aside nav')
  await expect(nav).toBeVisible()

  const link = nav.getByRole('link', { name: linkLabel, exact: true })
  await expect(link).toBeVisible()
  await clickNavLinkAndWaitForNavigation(link, page)
})

Then('the mobile navigation drawer is closed without horizontal overflow', async ({ page }) => {
  const sidebar = page.locator('aside')
  await expect(sidebar).not.toBeInViewport()
  await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeVisible()
  await expect(page.locator('main').first()).toHaveAttribute('aria-hidden', 'false')
  await expectNoHorizontalOverflow(page)
})

When('I open the mobile navigation drawer', async ({ page }) => {
  const openButton = page.getByRole('button', { name: 'Open sidebar' })
  await expect(openButton).toBeVisible()
  await openButton.click()
  await expect(page.locator('aside')).toBeInViewport({ ratio: 0.9 })
})

Then('the mobile navigation drawer is open without horizontal overflow', async ({ page }) => {
  const sidebar = page.locator('aside')
  await expect(sidebar).toBeInViewport({ ratio: 0.9 })
  await expect(sidebar.getByRole('button', { name: 'Close sidebar' })).toBeVisible()
  await expect(page.locator('main').first()).toHaveAttribute('aria-hidden', 'true')
  await expectNoHorizontalOverflow(page)
})

When('I close the mobile navigation drawer using the close button', async ({ page }) => {
  const closeButton = page.locator('aside').getByRole('button', { name: 'Close sidebar' })
  await expect(closeButton).toBeVisible()
  await closeButton.click()
  await expect(page.locator('aside')).not.toBeInViewport()
})

When('I close the mobile navigation drawer using the backdrop', async ({ page }) => {
  const overlay = page.locator('aside ~ header + div')
  await expect(overlay).toBeVisible()
  const box = await overlay.boundingBox()
  expect(box, 'Expected backdrop overlay bounding box').toBeTruthy()
  // Click in the uncovered strip to the right of the 280px mobile drawer.
  await overlay.click({
    position: {
      x: Math.max(box!.width - 24, 1),
      y: Math.min(Math.floor(box!.height / 2), 400),
    },
  })
  await expect(page.locator('aside')).not.toBeInViewport()
})

When('I select {string} from the mobile navigation drawer', async ({ page }, linkLabel: string) => {
  const nav = page.locator('aside nav')
  await expect(page.locator('aside')).toBeInViewport({ ratio: 0.9 })

  const link = nav.getByRole('link', { name: linkLabel, exact: true })
  await expect(link).toBeVisible()
  await clickNavLinkAndWaitForNavigation(link, page)
})

Then(
  'the mobile navigation drawer displays the {string}, {string}, and {string} groups with {string} without horizontal overflow',
  async ({ page }, group1: string, group2: string, group3: string, hubLabel: string) => {
    const sidebar = page.locator('aside')
    await expect(sidebar).toBeInViewport({ ratio: 0.9 })

    const nav = sidebar.locator('nav')
    const groups = nav.getByRole('group')
    await expect(groups).toHaveCount(3)
    expect(await getNavGroupNames(nav)).toEqual([group1, group2, group3])

    const g1 = nav.getByRole('group', { name: group1, exact: true })
    const g2 = nav.getByRole('group', { name: group2, exact: true })
    const g3 = nav.getByRole('group', { name: group3, exact: true })
    await expect(g1).toBeVisible()
    await expect(g2).toBeVisible()
    await expect(g3).toBeVisible()

    expect(await getNavLinkLabels(g1)).toEqual(['Home', 'Events', hubLabel])
    expect(await getNavLinkLabels(g2)).toEqual([
      'Roster',
      'Hall of Fame',
      'Trophy Room',
      'Team Expectations',
    ])

    const appCore = (await getNavLinkLabels(g3)).filter(
      (label) => label !== 'User Guide' && label !== 'Feedback'
    )
    expect(appCore).toEqual(['Changelog'])

    await expectNoHorizontalOverflow(page)
  }
)
