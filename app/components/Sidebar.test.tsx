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

describe('Sidebar Hall of Fame link', () => {
  it('renders Hall of Fame link directly below Roster pointing to /hall-of-fame', () => {
    setup()
    render(<Sidebar session={completeSession as any} />)

    const hofLink = screen.getByRole('link', { name: 'Hall of Fame' })
    expect(hofLink).toBeInTheDocument()
    expect(hofLink).toHaveAttribute('href', '/hall-of-fame')
    expect(hofLink.querySelector('svg')).toBeNull()

    const links = screen.getAllByRole('link').map((el) => el.textContent)
    const rosterIdx = links.indexOf('Roster')
    const hofIdx = links.indexOf('Hall of Fame')
    expect(rosterIdx).toBeGreaterThanOrEqual(0)
    expect(hofIdx).toBe(rosterIdx + 1)
  })
})

describe('Sidebar Trophy Room link', () => {
  it('renders Trophy Room link directly below Hall of Fame and before Team Expectations', () => {
    setup()
    render(<Sidebar session={completeSession as any} />)

    const link = screen.getByRole('link', { name: 'Trophy Room' })
    expect(link).toBeInTheDocument()
    expect(link).toHaveAttribute('href', '/trophy-room')

    const links = screen.getAllByRole('link').map((el) => el.textContent)
    const rosterIdx = links.indexOf('Roster')
    const hofIdx = links.indexOf('Hall of Fame')
    const trophyIdx = links.indexOf('Trophy Room')
    const expectationsIdx = links.indexOf('Team Expectations')

    expect(rosterIdx).toBeGreaterThanOrEqual(0)
    expect(hofIdx).toBe(rosterIdx + 1)
    expect(trophyIdx).toBe(hofIdx + 1)
    expect(expectationsIdx).toBeGreaterThan(trophyIdx)
  })

  it('hides Trophy Room link during incomplete onboarding', () => {
    setup()
    render(
      <Sidebar
        session={
          {
            ...completeSession,
            user: { ...completeSession.user, iracingCustomerId: null },
          } as any
        }
      />
    )

    expect(screen.queryByRole('link', { name: 'Trophy Room' })).not.toBeInTheDocument()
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
