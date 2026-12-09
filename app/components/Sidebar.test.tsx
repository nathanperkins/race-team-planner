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
  default: (props: any) => <a href={props.href}>{props.children}</a>,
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

describe('Sidebar Hall of Fame link and Trophy Room admin preview link', () => {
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

  it('renders Hall of Fame (without Preview badge) and hides Trophy Room for non-admin users (empty or populated localStorage)', () => {
    setup()
    const { unmount } = render(<Sidebar session={completeSession as any} />)

    const hofLink = screen.getByRole('link', { name: 'Hall of Fame' })
    expect(hofLink).toBeInTheDocument()
    expect(hofLink).toHaveAttribute('href', '/hall-of-fame')
    expect(hofLink).toHaveTextContent('Hall of Fame')
    expect(hofLink).not.toHaveTextContent(/preview/i)
    expect(hofLink.querySelector('svg')).toBeNull()
    expect(screen.queryByRole('link', { name: /trophy room/i })).not.toBeInTheDocument()

    const hrefs = screen.getAllByRole('link').map((el) => el.getAttribute('href'))
    const rosterIdx = hrefs.indexOf('/roster')
    const hofIdx = hrefs.indexOf('/hall-of-fame')
    const expectationsIdx = hrefs.indexOf('/expectations')
    expect(rosterIdx).toBeGreaterThanOrEqual(0)
    expect(hofIdx).toBe(rosterIdx + 1)
    expect(expectationsIdx).toBeGreaterThan(hofIdx)
    unmount()

    window.localStorage.setItem(
      'rtp_admin_feature_previews_v1',
      JSON.stringify({
        showTrophyRoom: true,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
      })
    )
    render(<Sidebar session={completeSession as any} />)

    expect(screen.getByRole('link', { name: 'Hall of Fame' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /trophy room/i })).not.toBeInTheDocument()
  })

  it('renders Hall of Fame (no Preview badge) and Trophy Room (with Preview badge) by default for admins', () => {
    setup()
    render(<Sidebar session={adminSession as any} />)

    const hofLink = screen.getByRole('link', { name: 'Hall of Fame' })
    const trophyLink = screen.getByRole('link', { name: /trophy room/i })
    expect(hofLink).toBeInTheDocument()
    expect(hofLink).toHaveAttribute('href', '/hall-of-fame')
    expect(hofLink).not.toHaveTextContent(/preview/i)
    expect(hofLink.querySelector('svg')).toBeNull()
    expect(trophyLink).toBeInTheDocument()
    expect(trophyLink).toHaveAttribute('href', '/trophy-room')
    expect(trophyLink).toHaveTextContent(/preview/i)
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
  })

  it('keeps Hall of Fame visible and hides only Trophy Room for admins when preview toggle is explicitly turned off', () => {
    window.localStorage.setItem(
      'rtp_admin_feature_previews_v1',
      JSON.stringify({
        showTrophyRoom: false,
        showDentistryAwards: true,
        dentistryThresholds: { gold: 2, silver: 3, bronze: 4 },
      })
    )
    setup()
    render(<Sidebar session={adminSession as any} />)

    expect(screen.getByRole('link', { name: 'Hall of Fame' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /trophy room/i })).not.toBeInTheDocument()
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
