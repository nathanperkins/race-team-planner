import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MissingTeamsBanner from './MissingTeamsBanner'

const mockUsePathname = vi.fn()

vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
}))

vi.mock('lucide-react', () => ({
  AlertTriangle: () => <span data-testid="alert-icon" />,
  ArrowRight: () => <span data-testid="arrow-icon" />,
}))

describe('MissingTeamsBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUsePathname.mockReturnValue('/events')
  })

  it('renders nothing when no required teams are missing', () => {
    const { container } = render(<MissingTeamsBanner missingTeams={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('hides itself on /profile, /login, and /expectations', () => {
    for (const path of ['/profile', '/login', '/expectations']) {
      mockUsePathname.mockReturnValue(path)
      const { container } = render(
        <MissingTeamsBanner missingTeams={[{ id: 't1', name: 'SRG Main' }]} />
      )
      expect(container.firstChild).toBeNull()
    }
  })

  it('renders a persistent warning alert with missing team names and a profile link', () => {
    render(
      <MissingTeamsBanner
        missingTeams={[
          { id: 't1', name: 'SRG Main' },
          { id: 't2', name: 'SRG Endurance' },
        ]}
      />
    )

    const banner = screen.getByRole('alert')
    expect(banner.textContent).toContain(
      'missing 2 required iRacing teams (SRG Main, SRG Endurance)'
    )
    expect(banner.textContent).toContain('poke an admin in Discord')
    expect(banner.textContent).toContain('Accept your pending invite in iRacing')

    const link = screen.getByRole('link', { name: /check & sync on profile/i })
    expect(link.getAttribute('href')).toBe('/profile#teams')
  })
})
