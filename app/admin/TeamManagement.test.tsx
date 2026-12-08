import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TeamManagement from './TeamManagement'
import {
  getTeamMembers,
  getTeams,
  setTeamRequiredForOnboarding,
  syncTeamMembers,
} from './teams/actions'

vi.mock('./teams/actions', () => ({
  getTeams: vi.fn(),
  createTeam: vi.fn(),
  updateTeam: vi.fn(),
  deleteTeam: vi.fn(),
  getTeamMembers: vi.fn(),
  syncTeamMembers: vi.fn(),
  setTeamRequiredForOnboarding: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}))

describe('TeamManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows Sync, Inspect, and Required controls for an empty official SRG team (isManualPlaceholder: false) while hiding them for manual placeholder teams', async () => {
    vi.mocked(getTeams).mockResolvedValue([
      {
        id: 'team-official-empty',
        name: 'SRG Retired GT3',
        alias: null,
        iracingTeamId: -330963,
        requiredForOnboarding: false,
        isManualPlaceholder: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        memberCount: 0,
      },
      {
        id: 'team-manual',
        name: 'Manual Reserve Squad',
        alias: null,
        iracingTeamId: -1,
        requiredForOnboarding: false,
        isManualPlaceholder: true,
        createdAt: new Date('2026-01-02T00:00:00Z'),
        updatedAt: new Date('2026-01-02T00:00:00Z'),
        memberCount: 0,
      },
    ])
    vi.mocked(syncTeamMembers).mockResolvedValue({ success: true, memberCount: 3 })
    vi.mocked(setTeamRequiredForOnboarding).mockResolvedValue({
      id: 'team-official-empty',
      requiredForOnboarding: true,
    })
    vi.mocked(getTeamMembers).mockResolvedValue({
      teamName: 'SRG Retired GT3',
      iracingTeamId: -330963,
      isManualPlaceholder: false,
      members: [],
      enrolledCount: 0,
      totalCount: 0,
    })

    const user = userEvent.setup()
    render(<TeamManagement />)

    await waitFor(() => {
      expect(screen.getByText('SRG Retired GT3')).toBeInTheDocument()
    })

    expect(screen.getByText('iRacing ID: 330963')).toBeInTheDocument()
    expect(screen.getByText('Manually added team')).toBeInTheDocument()

    // Only the official empty team renders Sync, Inspect, and Required controls (1 of each)
    const syncButtons = screen.getAllByTitle('Sync members from iRacing')
    const inspectButtons = screen.getAllByTitle('View team members')
    const requiredButton = screen.getByRole('button', {
      name: /mark srg retired gt3 as required for onboarding/i,
    })

    expect(syncButtons).toHaveLength(1)
    expect(inspectButtons).toHaveLength(1)
    expect(requiredButton).toBeInTheDocument()

    await user.click(syncButtons[0])
    expect(syncTeamMembers).toHaveBeenCalledWith('team-official-empty')

    await user.click(inspectButtons[0])
    await waitFor(() => {
      expect(
        screen.getByText(/iRacing ID: 330963 • 0 members • 0 enrolled in app/)
      ).toBeInTheDocument()
    })
  })
})
