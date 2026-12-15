import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import Sidebar from './Sidebar'

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(),
}))

vi.mock('next-auth/react', () => ({
  useSession: vi.fn(),
  signOut: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}))

vi.mock('next/image', () => ({
  default: (props: any) => <img src={props.src} alt={props.alt} />,
}))

const completeSession = {
  user: {
    id: 'user-1',
    name: 'Test User',
    role: 'USER',
    expectationsVersion: 1,
    iracingCustomerId: 12345,
  },
  expires: '2027-01-01T00:00:00Z',
}

function setup() {
  vi.mocked(usePathname).mockReturnValue('/events')
  vi.mocked(useSession).mockReturnValue({ data: null, status: 'unauthenticated', update: vi.fn() })
}

const mobileUA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
const desktopUA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'

describe('Sidebar discord:// external links', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps discord://-/ href on desktop', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(desktopUA)
    setup()
    render(
      <Sidebar
        session={completeSession as any}
        feedbackUrl="discord://-/channels/guild-1/channel-1"
      />
    )
    expect(screen.getByRole('link', { name: 'Report Feedback / Bugs' })).toHaveAttribute(
      'href',
      'discord://-/channels/guild-1/channel-1'
    )
  })

  it('rewrites discord://-/ to https://discord.com on mobile', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(mobileUA)
    setup()
    render(
      <Sidebar
        session={completeSession as any}
        feedbackUrl="discord://-/channels/guild-1/channel-1"
      />
    )
    expect(screen.getByRole('link', { name: 'Report Feedback / Bugs' })).toHaveAttribute(
      'href',
      'https://discord.com/channels/guild-1/channel-1'
    )
  })

  it('rewrites discord://discord.com/ to https://discord.com on mobile', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(mobileUA)
    setup()
    render(
      <Sidebar
        session={completeSession as any}
        feedbackUrl="discord://discord.com/channels/guild-1/channel-1"
      />
    )
    expect(screen.getByRole('link', { name: 'Report Feedback / Bugs' })).toHaveAttribute(
      'href',
      'https://discord.com/channels/guild-1/channel-1'
    )
  })

  it('leaves non-discord URLs unchanged', () => {
    setup()
    render(<Sidebar session={completeSession as any} feedbackUrl="https://example.com/feedback" />)
    expect(screen.getByRole('link', { name: 'Report Feedback / Bugs' })).toHaveAttribute(
      'href',
      'https://example.com/feedback'
    )
  })
})

describe('Sidebar User Guide link', () => {
  it('shows User Guide link when userGuideUrl is provided', () => {
    setup()
    render(
      <Sidebar
        session={completeSession as any}
        userGuideUrl="https://www.youtube.com/watch?v=example"
      />
    )
    const link = screen.getByRole('link', { name: 'User Guide' })
    expect(link).toBeInTheDocument()
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=example')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('does not show User Guide link when userGuideUrl is not provided', () => {
    setup()
    render(<Sidebar session={completeSession as any} />)
    expect(screen.queryByRole('link', { name: 'User Guide' })).not.toBeInTheDocument()
  })

  it('User Guide link appears after Team Expectations and before Changelog', () => {
    setup()
    render(
      <Sidebar
        session={completeSession as any}
        userGuideUrl="https://www.youtube.com/watch?v=example"
      />
    )
    const links = screen.getAllByRole('link').map((el) => el.textContent)
    const expectationsIdx = links.indexOf('Team Expectations')
    const userGuideIdx = links.indexOf('User Guide')
    const changelogIdx = links.indexOf('Changelog')
    expect(expectationsIdx).toBeGreaterThanOrEqual(0)
    expect(userGuideIdx).toBeGreaterThan(expectationsIdx)
    expect(changelogIdx).toBeGreaterThan(userGuideIdx)
  })
})

describe('Sidebar Hall of Fame and Trophy Room links', () => {
  const adminSession = {
    ...completeSession,
    user: {
      ...completeSession.user,
      id: 'admin-1',
      name: 'Admin User',
      role: 'ADMIN',
    },
  }

  afterEach(() => {
    window.localStorage.clear()
  })

  it('renders Hall of Fame and Trophy Room (without Preview badge) directly below Hall of Fame for regular users and admins', () => {
    for (const session of [completeSession, adminSession]) {
      setup()
      const { unmount } = render(<Sidebar session={session as any} />)

      const hofLink = screen.getByRole('link', { name: 'Hall of Fame' })
      const trophyLink = screen.getByRole('link', { name: 'Trophy Room' })
      expect(hofLink).toBeInTheDocument()
      expect(hofLink).toHaveAttribute('href', '/hall-of-fame')
      expect(hofLink).not.toHaveTextContent(/preview/i)
      expect(hofLink.querySelector('svg')).toBeNull()

      expect(trophyLink).toBeInTheDocument()
      expect(trophyLink).toHaveAttribute('href', '/trophy-room')
      expect(trophyLink).toHaveTextContent('Trophy Room')
      expect(trophyLink).not.toHaveTextContent(/preview/i)
      expect(trophyLink.querySelector('svg')).toBeNull()

      const hrefs = screen.getAllByRole('link').map((el) => el.getAttribute('href'))
      const rosterIdx = hrefs.indexOf('/roster')
      const hofIdx = hrefs.indexOf('/hall-of-fame')
      const trophyIdx = hrefs.indexOf('/trophy-room')
      const expectationsIdx = hrefs.indexOf('/expectations')

      expect(rosterIdx).toBeGreaterThanOrEqual(0)
      expect(hofIdx).toBe(rosterIdx + 1)
      expect(trophyIdx).toBe(hofIdx + 1)
      expect(expectationsIdx).toBeGreaterThan(trophyIdx)
      unmount()
    }
  })

  it('hides Hall of Fame and Trophy Room links during incomplete onboarding for regular users and admins', () => {
    setup()
    const { unmount } = render(
      <Sidebar
        session={
          {
            ...completeSession,
            user: { ...completeSession.user, iracingCustomerId: null },
          } as any
        }
      />
    )
    expect(screen.queryByRole('link', { name: /hall of fame/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /trophy room/i })).not.toBeInTheDocument()
    unmount()

    render(
      <Sidebar
        session={
          {
            ...adminSession,
            user: { ...adminSession.user, iracingCustomerId: null },
          } as any
        }
      />
    )

    expect(screen.queryByRole('link', { name: /hall of fame/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /trophy room/i })).not.toBeInTheDocument()
  })
})

describe('Sidebar Home navigation link', () => {
  it('renders Home directly above Events and marks Home active only on /', () => {
    vi.mocked(usePathname).mockReturnValue('/')
    vi.mocked(useSession).mockReturnValue({
      data: null,
      status: 'unauthenticated',
      update: vi.fn(),
    })

    const { unmount } = render(<Sidebar session={completeSession as any} />)

    const homeLink = screen.getByRole('link', { name: 'Home' })
    const eventsLink = screen.getByRole('link', { name: 'Events' })

    expect(homeLink).toHaveAttribute('href', '/')
    expect(homeLink).toHaveAttribute('aria-current', 'page')
    expect(eventsLink).not.toHaveAttribute('aria-current')

    const labels = screen.getAllByRole('link').map((el) => el.textContent?.trim())
    const homeIdx = labels.indexOf('Home')
    const eventsIdx = labels.indexOf('Events')
    expect(homeIdx).toBe(0)
    expect(eventsIdx).toBe(homeIdx + 1)
    unmount()

    // On /events, Events is active and Home is NOT active
    vi.mocked(usePathname).mockReturnValue('/events')
    render(<Sidebar session={completeSession as any} />)

    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page')
  })

  it('hides Home link during incomplete onboarding', () => {
    vi.mocked(usePathname).mockReturnValue('/expectations')
    vi.mocked(useSession).mockReturnValue({
      data: null,
      status: 'unauthenticated',
      update: vi.fn(),
    })

    render(
      <Sidebar
        session={
          {
            ...completeSession,
            user: { ...completeSession.user, expectationsVersion: 0 },
          } as any
        }
      />
    )

    expect(screen.queryByRole('link', { name: 'Home' })).not.toBeInTheDocument()
  })
})

describe('Sidebar version footer', () => {
  it('displays the app version within the copyright message', async () => {
    const { appVersion } = await import('@/lib/version')
    setup()
    render(<Sidebar session={completeSession as any} />)
    expect(
      screen.getByText(new RegExp(`Nathan Perkins & Steven Case.*v${appVersion}`))
    ).toBeInTheDocument()
  })
})
