import { fireEvent, render, screen, within } from '@testing-library/react'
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
    id: 'user_1',
    name: 'Test User',
    role: 'USER',
    expectationsVersion: 1,
    iracingCustomerId: 12345,
  },
  expires: '2027-01-01T00:00:00Z',
}

const adminSession = {
  ...completeSession,
  user: {
    ...completeSession.user,
    id: 'admin_1',
    name: 'Admin User',
    role: 'ADMIN',
  },
}

function setup(pathname = '/events') {
  vi.mocked(usePathname).mockReturnValue(pathname)
  vi.mocked(useSession).mockReturnValue({ data: null, status: 'unauthenticated', update: vi.fn() })
}

const mobileUA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
const desktopUA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'

describe('Sidebar grouped navigation (#528)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('organizes navigation into Racing, Community, and App groups in exact order with optional external links', () => {
    setup('/')
    render(
      <Sidebar
        session={completeSession as any}
        userGuideUrl="https://www.youtube.com/watch?v=example"
        feedbackUrl="https://example.com/feedback"
      />
    )

    const nav = screen.getByRole('navigation')
    const groups = within(nav).getAllByRole('group')
    expect(groups).toHaveLength(3)

    const racingGroup = within(nav).getByRole('group', { name: 'Racing' })
    const communityGroup = within(nav).getByRole('group', { name: 'Community' })
    const appGroup = within(nav).getByRole('group', { name: 'App' })

    expect(groups).toEqual([racingGroup, communityGroup, appGroup])
    expect(within(nav).queryByRole('group', { name: 'Info' })).not.toBeInTheDocument()

    const racingLinks = within(racingGroup).getAllByRole('link')
    expect(racingLinks.map((el) => [el.textContent?.trim(), el.getAttribute('href')])).toEqual([
      ['Home', '/'],
      ['Events', '/events'],
      ['Driver Hub', '/drivers/user_1'],
    ])

    const communityLinks = within(communityGroup).getAllByRole('link')
    expect(communityLinks.map((el) => [el.textContent?.trim(), el.getAttribute('href')])).toEqual([
      ['Roster', '/roster'],
      ['Hall of Fame', '/hall-of-fame'],
      ['Trophy Room', '/trophy-room'],
      ['Team Expectations', '/expectations'],
    ])

    const appLinks = within(appGroup).getAllByRole('link')
    expect(appLinks.map((el) => [el.textContent?.trim(), el.getAttribute('href')])).toEqual([
      ['User Guide', 'https://www.youtube.com/watch?v=example'],
      ['Changelog', '/changelog'],
      ['Feedback', 'https://example.com/feedback'],
    ])

    const userGuideLink = within(appGroup).getByRole('link', { name: 'User Guide' })
    expect(userGuideLink).toHaveAttribute('target', '_blank')
    expect(userGuideLink).toHaveAttribute('rel', 'noopener noreferrer')

    const feedbackLink = within(appGroup).getByRole('link', { name: 'Feedback' })
    expect(feedbackLink).toHaveAttribute('target', '_blank')
    expect(feedbackLink).toHaveAttribute('rel', 'noopener noreferrer')

    expect(screen.queryByRole('link', { name: 'My Registrations' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Report Feedback / Bugs' })).not.toBeInTheDocument()
  })

  it('omits optional User Guide and Feedback links from App group when unconfigured', () => {
    setup('/events')
    render(<Sidebar session={completeSession as any} />)

    const appGroup = within(screen.getByRole('navigation')).getByRole('group', { name: 'App' })
    const appLinks = within(appGroup).getAllByRole('link')
    expect(appLinks.map((el) => el.textContent?.trim())).toEqual(['Changelog'])
    expect(screen.queryByRole('link', { name: 'User Guide' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Feedback' })).not.toBeInTheDocument()
  })

  it('preserves exact pinned footer order for standard drivers (Profile -> Sign Out, no Admin Panel)', () => {
    setup('/')
    const { container } = render(<Sidebar session={completeSession as any} />)

    const footer = container.querySelector('nav + div')
    expect(footer).not.toBeNull()

    const interactiveItems = Array.from(footer!.querySelectorAll('a, button')).map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: el.textContent?.trim(),
      href: el.getAttribute('href'),
    }))

    expect(interactiveItems).toEqual([
      { tag: 'a', text: 'Test User', href: '/profile' },
      { tag: 'button', text: 'Sign Out', href: null },
    ])
    expect(screen.getByRole('button', { name: 'Sign Out' })).toHaveAttribute('type', 'button')
    expect(screen.queryByRole('link', { name: 'Admin Panel' })).not.toBeInTheDocument()
  })

  it('preserves exact pinned footer order for admins (Profile -> Admin Panel -> Sign Out)', () => {
    setup('/')
    const { container } = render(<Sidebar session={adminSession as any} />)

    const footer = container.querySelector('nav + div')
    expect(footer).not.toBeNull()

    const interactiveItems = Array.from(footer!.querySelectorAll('a, button')).map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: el.textContent?.trim(),
      href: el.getAttribute('href'),
    }))

    expect(interactiveItems).toEqual([
      { tag: 'a', text: 'Admin User', href: '/profile' },
      { tag: 'a', text: 'Admin Panel', href: '/admin' },
      { tag: 'button', text: 'Sign Out', href: null },
    ])
  })

  it('invokes onLinkClick on internal and external navigation links', () => {
    setup('/')
    const onLinkClick = vi.fn()
    render(
      <Sidebar
        session={completeSession as any}
        onLinkClick={onLinkClick}
        userGuideUrl="https://www.youtube.com/watch?v=example"
        feedbackUrl="https://example.com/feedback"
      />
    )

    fireEvent.click(screen.getByRole('link', { name: 'Driver Hub' }))
    fireEvent.click(screen.getByRole('link', { name: 'User Guide' }))
    fireEvent.click(screen.getByRole('link', { name: 'Feedback' }))
    expect(onLinkClick).toHaveBeenCalledTimes(3)
  })
})

describe('Sidebar navigation icons (#539)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** The decorative icon rendered before an item's label, identified by its lucide class. */
  function leadingIconName(el: HTMLElement) {
    const icon = el.firstElementChild
    expect(icon?.tagName.toLowerCase()).toBe('svg')
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    return Array.from(icon!.classList).find((c) => c.startsWith('lucide-'))
  }

  it('shows a recognizable decorative icon before every destination without changing accessible names', () => {
    setup('/')
    render(
      <Sidebar
        session={adminSession as any}
        userGuideUrl="https://www.youtube.com/watch?v=example"
        feedbackUrl="https://example.com/feedback"
      />
    )

    const expected: Array<[string, string]> = [
      ['Home', 'lucide-house'],
      ['Events', 'lucide-calendar'],
      ['Driver Hub', 'lucide-flag'],
      ['Roster', 'lucide-users'],
      ['Hall of Fame', 'lucide-award'],
      ['Trophy Room', 'lucide-trophy'],
      ['Team Expectations', 'lucide-file-text'],
      ['User Guide', 'lucide-book-open'],
      ['Changelog', 'lucide-rotate-ccw-clock'],
      ['Feedback', 'lucide-message-square'],
      ['Admin Panel', 'lucide-shield-check'],
    ]
    for (const [name, iconClass] of expected) {
      const link = screen.getByRole('link', { name })
      expect(leadingIconName(link), name).toBe(iconClass)
    }

    expect(leadingIconName(screen.getByRole('button', { name: 'Sign Out' }))).toBe('lucide-log-out')

    // Without an avatar, Profile falls back to a generic user icon.
    const profileLink = screen.getByRole('link', { name: /Admin User/ })
    expect(profileLink.querySelector('svg.lucide-user-round')).toHaveAttribute(
      'aria-hidden',
      'true'
    )
  })

  it('keeps the avatar instead of an icon on Profile when the member has an image', () => {
    setup('/')
    render(
      <Sidebar
        session={
          {
            ...completeSession,
            user: { ...completeSession.user, image: 'https://cdn.example.com/a.png' },
          } as any
        }
      />
    )

    const profileLink = screen.getByRole('link', { name: /Test User/ })
    expect(within(profileLink).getByRole('img', { name: 'Test User' })).toBeInTheDocument()
    expect(profileLink.querySelector('svg')).toBeNull()
  })

  it('marks external links with a decorative trailing indicator and a new-tab description', () => {
    setup('/')
    render(
      <Sidebar
        session={completeSession as any}
        userGuideUrl="https://www.youtube.com/watch?v=example"
        feedbackUrl="https://example.com/feedback"
      />
    )

    for (const name of ['User Guide', 'Feedback']) {
      const link = screen.getByRole('link', { name })
      expect(link).toHaveAccessibleDescription('Opens in a new tab')
      const trailing = link.lastElementChild
      expect(trailing?.tagName.toLowerCase()).toBe('svg')
      expect(trailing).toHaveAttribute('aria-hidden', 'true')
      expect(trailing).toHaveClass('lucide-external-link')
    }

    const changelog = screen.getByRole('link', { name: 'Changelog' })
    expect(changelog).not.toHaveAttribute('aria-describedby')
    expect(changelog.querySelectorAll('svg')).toHaveLength(1)
  })

  it('omits the new-tab description element when no external links are configured', () => {
    setup('/')
    render(<Sidebar session={completeSession as any} />)

    expect(screen.queryByText('Opens in a new tab')).not.toBeInTheDocument()
  })

  it('shows icons on onboarding checklist steps', () => {
    setup('/expectations')
    render(
      <Sidebar
        session={
          { ...completeSession, user: { ...completeSession.user, expectationsVersion: 0 } } as any
        }
      />
    )

    expect(leadingIconName(screen.getByRole('link', { name: '1. Team Expectations' }))).toBe(
      'lucide-file-text'
    )
    expect(leadingIconName(screen.getByRole('link', { name: '2. Set Up Your Profile' }))).toBe(
      'lucide-user-pen'
    )
  })
})

describe('Sidebar segment-boundary active-route highlighting', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('highlights Home only on / and never on sub-routes', () => {
    setup('/')
    const { unmount } = render(<Sidebar session={completeSession as any} />)

    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Events' })).not.toHaveAttribute('aria-current')
    unmount()

    setup('/events')
    render(<Sidebar session={completeSession as any} />)

    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page')
  })

  it('highlights Driver Hub on own /drivers/user_1 and nested/trailing-slash paths, but NOT on /drivers/user_12 or /drivers/user_2', () => {
    setup('/drivers/user_1')
    const { unmount: unmountExact } = render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Driver Hub' })).toHaveAttribute('aria-current', 'page')
    unmountExact()

    setup('/drivers/user_1/')
    const { unmount: unmountTrailingSlash } = render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Driver Hub' })).toHaveAttribute('aria-current', 'page')
    unmountTrailingSlash()

    setup('/drivers/user_1/history')
    const { unmount: unmountNested } = render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Driver Hub' })).toHaveAttribute('aria-current', 'page')
    unmountNested()

    // Segment-boundary prefix collision: /drivers/user_12 must NOT match /drivers/user_1
    setup('/drivers/user_12')
    const { unmount: unmountPrefixCollision } = render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Driver Hub' })).not.toHaveAttribute('aria-current')
    unmountPrefixCollision()

    // Another member's hub must NOT match
    setup('/drivers/user_2')
    render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Driver Hub' })).not.toHaveAttribute('aria-current')
  })

  it('handles trailing slashes and URL-encoded user IDs safely', () => {
    setup('/events/')
    const { unmount: unmountEventsSlash } = render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page')
    unmountEventsSlash()

    const encodedSession = {
      ...completeSession,
      user: { ...completeSession.user, id: 'user+1' },
    }
    setup('/drivers/user%2B1')
    const { unmount: unmountEncoded } = render(<Sidebar session={encodedSession as any} />)
    const driverHubLink = screen.getByRole('link', { name: 'Driver Hub' })
    expect(driverHubLink).toHaveAttribute('href', '/drivers/user%2B1')
    expect(driverHubLink).toHaveAttribute('aria-current', 'page')
    unmountEncoded()

    setup('/drivers/user%2B12')
    render(<Sidebar session={encodedSession as any} />)
    expect(screen.getByRole('link', { name: 'Driver Hub' })).not.toHaveAttribute('aria-current')
  })

  it('highlights footer Profile and Admin Panel routes with segment-boundary safety', () => {
    setup('/profile')
    const { unmount: unmountProfile } = render(<Sidebar session={adminSession as any} />)
    expect(screen.getByRole('link', { name: 'Admin User' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Admin Panel' })).not.toHaveAttribute('aria-current')
    unmountProfile()

    setup('/admin')
    const { unmount: unmountAdmin } = render(<Sidebar session={adminSession as any} />)
    expect(screen.getByRole('link', { name: 'Admin Panel' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(screen.getByRole('link', { name: 'Admin User' })).not.toHaveAttribute('aria-current')
    unmountAdmin()

    setup('/admin-tools')
    render(<Sidebar session={adminSession as any} />)
    expect(screen.getByRole('link', { name: 'Admin Panel' })).not.toHaveAttribute('aria-current')
  })

  it('does not falsely match sibling path prefixes like /events-archive for /events', () => {
    setup('/events-archive')
    render(<Sidebar session={completeSession as any} />)
    expect(screen.getByRole('link', { name: 'Events' })).not.toHaveAttribute('aria-current')
  })
})

describe('Sidebar onboarding mode', () => {
  it('shows the Account Setup checklist without grouped navigation during incomplete onboarding and ignores clicks on disabled step', () => {
    setup('/expectations')
    const onLinkClick = vi.fn()
    render(
      <Sidebar
        onLinkClick={onLinkClick}
        session={
          {
            ...completeSession,
            user: { ...completeSession.user, expectationsVersion: 0 },
          } as any
        }
      />
    )

    const nav = screen.getByRole('navigation')
    expect(within(nav).getByText('Account Setup')).toBeInTheDocument()
    const expectationsStep = within(nav).getByRole('link', { name: '1. Team Expectations' })
    const profileStep = within(nav).getByRole('link', { name: '2. Set Up Your Profile' })
    expect(expectationsStep).toHaveAttribute('aria-current', 'page')
    expect(profileStep).toHaveAttribute('aria-disabled', 'true')

    fireEvent.click(profileStep)
    expect(onLinkClick).not.toHaveBeenCalled()

    fireEvent.click(expectationsStep)
    expect(onLinkClick).toHaveBeenCalledTimes(1)

    expect(within(nav).queryByRole('group')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Home' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Driver Hub' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Hall of Fame' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Trophy Room' })).not.toBeInTheDocument()

    // Pinned footer remains accessible so the user can still sign out
    expect(screen.getByRole('button', { name: 'Sign Out' })).toBeInTheDocument()
  })

  it('hides grouped links for admins during incomplete onboarding while keeping Admin Panel in footer', () => {
    setup('/profile')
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

    const nav = screen.getByRole('navigation')
    expect(within(nav).queryByRole('group')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Driver Hub' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Admin Panel' })).toBeInTheDocument()
  })
})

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
    expect(screen.getByRole('link', { name: 'Feedback' })).toHaveAttribute(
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
    expect(screen.getByRole('link', { name: 'Feedback' })).toHaveAttribute(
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
    expect(screen.getByRole('link', { name: 'Feedback' })).toHaveAttribute(
      'href',
      'https://discord.com/channels/guild-1/channel-1'
    )
  })

  it('leaves non-discord URLs unchanged', () => {
    setup()
    render(<Sidebar session={completeSession as any} feedbackUrl="https://example.com/feedback" />)
    expect(screen.getByRole('link', { name: 'Feedback' })).toHaveAttribute(
      'href',
      'https://example.com/feedback'
    )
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
