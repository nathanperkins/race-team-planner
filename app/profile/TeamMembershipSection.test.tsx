import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TeamMembershipSection from './TeamMembershipSection'
import { syncUserTeams } from '@/app/actions/sync-user-teams'
import { IRACING_MY_TEAMS_URL } from '@/lib/team-onboarding-utils'

const mockRefresh = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}))

vi.mock('@/app/actions/sync-user-teams', () => ({
  syncUserTeams: vi.fn(),
}))

vi.mock('lucide-react', () => ({
  AlertTriangle: () => <span data-testid="alert-icon" />,
  Check: () => <span data-testid="check-icon" />,
  CheckCircle2: () => <span data-testid="check-circle-icon" />,
  Copy: () => <span data-testid="copy-icon" />,
  ExternalLink: () => <span data-testid="external-link-icon" />,
  Loader2: () => <span data-testid="loader-icon" />,
  RefreshCw: () => <span data-testid="refresh-icon" />,
}))

describe('TeamMembershipSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows setup hint without sync button when customerId is null', () => {
    render(
      <TeamMembershipSection
        customerId={null}
        initialOverview={{
          requiredTeams: [],
          missingRequiredTeams: [],
          otherJoinedTeams: [],
        }}
      />
    )

    expect(screen.getByText(/save your iracing customer id above to check and sync/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /sync teams/i })).toBeNull()
  })

  it('renders unmistakable warning callout, iRacing invites link, checklist, and copies full Discord message when required teams are missing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    render(
      <TeamMembershipSection
        customerId={123456}
        iracingName="Alex Driver"
        initialOverview={{
          requiredTeams: [
            { id: 't1', name: 'SRG Main', iracingTeamId: -330963, isMember: true },
            { id: 't2', name: 'SRG Endurance', iracingTeamId: -330964, isMember: false },
          ],
          missingRequiredTeams: [{ id: 't2', name: 'SRG Endurance', iracingTeamId: -330964 }],
          otherJoinedTeams: [{ id: 't3', name: 'SRG LMP2', iracingTeamId: -330965 }],
        }}
      />
    )

    expect(screen.getByRole('alert').textContent).toContain('Action Required')
    expect(screen.getByRole('alert').textContent).toContain('Admins were notified')
    expect(screen.getByRole('alert').textContent).toContain('Teams → My Teams')
    expect(screen.getByRole('alert').textContent).toContain('Copy and paste the message below')
    expect(screen.getByText('1 missing')).toBeTruthy()
    expect(screen.getByText('Member')).toBeTruthy()
    expect(screen.getByText('Not joined yet')).toBeTruthy()
    expect(screen.getByText('SRG LMP2')).toBeTruthy()

    const invitesLink = screen.getByRole('link', { name: /check iracing team invites/i })
    expect(invitesLink).toHaveAttribute('href', IRACING_MY_TEAMS_URL)
    expect(invitesLink).toHaveAttribute('target', '_blank')
    expect(invitesLink).toHaveAttribute('rel', 'noopener noreferrer')

    const expectedMessage = [
      'Hi admins! Could someone please invite me to the required iRacing team for onboarding?',
      '- iRacing Driver: Alex Driver (Customer ID: 123456)',
      '- Missing team:',
      '  - SRG Endurance',
      '- iRacing Teams: https://members-ng.iracing.com/web/racing/teams/my-teams',
    ].join('\n')

    expect(screen.getByTestId('invite-message-preview').textContent).toBe(expectedMessage)

    fireEvent.click(screen.getByRole('button', { name: /copy discord message/i }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expectedMessage)
      expect(screen.getByRole('button', { name: /copied message!/i })).toBeTruthy()
    })
  })

  it('clears warning state and refreshes router when Sync Teams finds all required memberships', async () => {
    vi.mocked(syncUserTeams).mockResolvedValue({
      success: true,
      skippedCooldown: false,
      syncedTeamsCount: 2,
      totalTeamsCount: 2,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
      overview: {
        requiredTeams: [{ id: 't1', name: 'SRG Main', isMember: true }],
        missingRequiredTeams: [],
        otherJoinedTeams: [],
      },
    })

    render(
      <TeamMembershipSection
        customerId={123456}
        initialOverview={{
          requiredTeams: [{ id: 't1', name: 'SRG Main', isMember: false }],
          missingRequiredTeams: [{ id: 't1', name: 'SRG Main' }],
          otherJoinedTeams: [],
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /sync teams/i }))

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(
        "Synced! You're a member of all required iRacing teams."
      )
    })

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('link', { name: /check iracing team invites/i })).toBeNull()
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('shows cooldown notice when teams were synced recently', async () => {
    vi.mocked(syncUserTeams).mockResolvedValue({
      success: true,
      skippedCooldown: true,
      retryAfterSeconds: 95,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
      overview: {
        requiredTeams: [{ id: 't1', name: 'SRG Main', isMember: false }],
        missingRequiredTeams: [{ id: 't1', name: 'SRG Main' }],
        otherJoinedTeams: [],
      },
    })

    render(
      <TeamMembershipSection
        customerId={123456}
        initialOverview={{
          requiredTeams: [{ id: 't1', name: 'SRG Main', isMember: false }],
          missingRequiredTeams: [{ id: 't1', name: 'SRG Main' }],
          otherJoinedTeams: [],
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /sync teams/i }))

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(
        'Teams were synced recently — try again in 1m 35s.'
      )
    })
  })
})
