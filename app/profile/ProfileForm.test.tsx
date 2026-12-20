import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import ProfileForm from './ProfileForm'
import { updateProfile, validateCustomerId } from '../actions/update-profile'
import { syncUserTeams } from '@/app/actions/sync-user-teams'
import { getOnboardingStatus, OnboardingStatus } from '@/lib/onboarding'
import { IRACING_MY_TEAMS_URL } from '@/lib/team-onboarding-utils'
import { type SessionContextValue, useSession } from 'next-auth/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}))

vi.mock('next-auth/react', () => ({
  useSession: vi.fn(),
}))

vi.mock('@/app/actions/update-profile', () => ({
  updateProfile: vi.fn(),
  validateCustomerId: vi.fn(),
}))

vi.mock('@/app/actions/sync-user-teams', () => ({
  syncUserTeams: vi.fn(),
}))

vi.mock('lucide-react', () => ({
  Lock: () => <span data-testid="lock-icon" />,
  Loader2: () => <span data-testid="loader-icon" />,
  UserRoleBadge: () => <span data-testid="user-role-badge" />,
  Camera: () => <span data-testid="camera-icon" />,
  Upload: () => <span data-testid="upload-icon" />,
  AlertTriangle: () => <span data-testid="alert-icon" />,
  ArrowRight: () => <span data-testid="arrow-icon" />,
  Check: () => <span data-testid="check-icon" />,
  CheckCircle2: () => <span data-testid="check-circle-icon" />,
  Copy: () => <span data-testid="copy-icon" />,
  ExternalLink: () => <span data-testid="external-link-icon" />,
  RefreshCw: () => <span data-testid="refresh-icon" />,
}))

vi.mock('@/lib/onboarding', () => ({
  getOnboardingStatus: vi.fn(),
  OnboardingStatus: {
    COMPLETE: 'COMPLETE',
    NO_CUSTOMER_ID: 'NO_CUSTOMER_ID',
  },
}))

describe('ProfileForm', () => {
  const mockUpdateSession = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: 'user-123' } },
      update: mockUpdateSession,
      status: 'authenticated',
    } as unknown as SessionContextValue)
  })

  it('submits directly when Customer ID is unchanged', async () => {
    vi.mocked(updateProfile).mockResolvedValue({
      success: true,
      data: { iracingCustomerId: 123456, expectationsVersion: 1, missingRequiredTeams: [] },
    })

    render(
      <ProfileForm userId="user-123" initialCustomerId="123456" initialIracingName="Test User" />
    )

    const saveButton = screen.getByRole('button', { name: /save changes/i })

    // In JSDOM/RTL, clicking a submit button inside a form triggers submission
    fireEvent.click(saveButton)

    await waitFor(() => {
      expect(updateProfile).toHaveBeenCalled()
    })

    expect(validateCustomerId).not.toHaveBeenCalled()
  })

  it('shows confirmation modal when Customer ID is changed to a valid number', async () => {
    vi.mocked(validateCustomerId).mockResolvedValue({
      success: true,
      name: 'New Racer',
    })

    render(
      <ProfileForm userId="user-123" initialCustomerId="123456" initialIracingName="Test User" />
    )

    // Change input
    const input = screen.getByLabelText(/iracing customer id/i)
    fireEvent.change(input, { target: { value: '987654' } })

    // Click Save
    const saveButton = screen.getByRole('button', { name: /save changes/i })
    fireEvent.click(saveButton)

    // Wait for validation transition to complete and modal to render
    await waitFor(() => {
      expect(validateCustomerId).toHaveBeenCalledWith(987654)
      expect(screen.getByText(/confirm iracing identity/i)).toBeTruthy()
    })

    expect(screen.getByText(/New Racer/)).toBeTruthy()
    // The number might be split or formatted, but it should be present in the document text
    expect(screen.getByText((content) => content.includes('987654'))).toBeTruthy()

    // updateProfile should NOT have been called yet
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('calls updateProfile when confirmed in modal', async () => {
    vi.mocked(validateCustomerId).mockResolvedValue({
      success: true,
      name: 'New Racer',
    })

    // Mock updateProfile success
    vi.mocked(updateProfile).mockResolvedValue({
      success: true,
      data: { iracingCustomerId: 987654, expectationsVersion: 1, missingRequiredTeams: [] },
    })

    render(
      <ProfileForm userId="user-123" initialCustomerId="123456" initialIracingName="Test User" />
    )

    // Change input & Submit
    fireEvent.change(screen.getByLabelText(/iracing customer id/i), { target: { value: '987654' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    // Wait for modal
    await waitFor(() => expect(screen.getByText(/New Racer/)).toBeTruthy())

    // Click "Yes, That's Me"
    const confirmButton = screen.getByRole('button', { name: /yes, that's me/i })
    fireEvent.click(confirmButton)

    // Expect updateProfile to be called
    await waitFor(() => {
      expect(updateProfile).toHaveBeenCalled()
    })

    // Check arguments
    const formData = vi.mocked(updateProfile).mock.calls[0][0]
    expect(formData.get('customerId')).toBe('987654')
  })

  it('does NOT call updateProfile when cancelled', async () => {
    vi.mocked(validateCustomerId).mockResolvedValue({
      success: true,
      name: 'New Racer',
    })

    render(
      <ProfileForm userId="user-123" initialCustomerId="123456" initialIracingName="Test User" />
    )

    // Change input & Submit
    fireEvent.change(screen.getByLabelText(/iracing customer id/i), { target: { value: '987654' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    // Wait for modal
    await waitFor(() => expect(screen.getByText(/New Racer/)).toBeTruthy())

    // Click "Cancel"
    const cancelButton = screen.getByRole('button', { name: /cancel/i })
    fireEvent.click(cancelButton)

    // Modal should disappear
    await waitFor(() => {
      expect(screen.queryByText(/confirm iracing identity/i)).toBeNull()
    })

    // updateProfile should NOT have been called
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('shows loading overlay while saving', async () => {
    vi.mocked(updateProfile).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                success: true,
                data: {
                  iracingCustomerId: 123456,
                  expectationsVersion: 1,
                  missingRequiredTeams: [],
                },
              }),
            200
          )
        )
    )

    render(
      <ProfileForm userId="user-123" initialCustomerId="123456" initialIracingName="Test User" />
    )

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Saving profile...' })).toBeInTheDocument()
    })

    // Wait for pending transition to settle so the timer doesn't leak into subsequent tests
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Saving profile...' })).not.toBeInTheDocument()
    })
  })

  it('shows error if validation fails', async () => {
    vi.mocked(validateCustomerId).mockResolvedValue({
      success: false,
      error: 'ID Not Found',
    })

    render(
      <ProfileForm userId="user-123" initialCustomerId="123456" initialIracingName="Test User" />
    )

    // Change input & Submit
    fireEvent.change(screen.getByLabelText(/iracing customer id/i), { target: { value: '999999' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    // Wait for error message
    await waitFor(() => {
      expect(screen.getByText(/ID Not Found/i)).toBeTruthy()
    })

    // Modal should NOT appear
    expect(screen.queryByText(/confirm iracing identity/i)).toBeNull()
  })

  it('shows inline onboarding teams step after saving Customer ID when required teams are missing', async () => {
    vi.mocked(getOnboardingStatus).mockReturnValue(OnboardingStatus.NO_CUSTOMER_ID)
    vi.mocked(validateCustomerId).mockResolvedValue({
      success: true,
      name: 'New Racer',
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    vi.mocked(updateProfile).mockResolvedValue({
      success: true,
      data: {
        iracingCustomerId: 987654,
        expectationsVersion: 1,
        missingRequiredTeams: [{ id: 'team-1', name: 'SRG Main', iracingTeamId: -330963 }],
      },
    })
    vi.mocked(syncUserTeams).mockResolvedValue({
      success: true,
      skippedCooldown: false,
      syncedTeamsCount: 1,
      totalTeamsCount: 1,
      lastSyncedAt: '2026-12-05T18:00:00.000Z',
      overview: {
        requiredTeams: [{ id: 'team-1', name: 'SRG Main', iracingTeamId: -330963, isMember: true }],
        missingRequiredTeams: [],
        otherJoinedTeams: [],
      },
    })

    render(<ProfileForm userId="user-123" initialCustomerId="" initialIracingName="" />)

    fireEvent.change(screen.getByLabelText(/iracing customer id/i), { target: { value: '987654' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() => expect(screen.getByText(/New Racer/)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /yes, that's me/i }))

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-teams-step')).toBeTruthy()
    })

    expect(screen.getByText(/one last step: join our iracing teams/i)).toBeTruthy()
    expect(screen.getByText(/admins have been notified in discord/i)).toBeTruthy()
    expect(screen.getByTestId('onboarding-teams-step').textContent).toContain('Teams → My Teams')
    expect(screen.getAllByText('SRG Main').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('button', { name: /continue to dashboard/i })).toBeTruthy()

    const invitesLink = screen.getByRole('link', { name: /check iracing team invites/i })
    expect(invitesLink).toHaveAttribute('href', IRACING_MY_TEAMS_URL)
    expect(invitesLink).toHaveAttribute('target', '_blank')
    expect(invitesLink).toHaveAttribute('rel', 'noopener noreferrer')

    // Visible Discord invite preview matches the full copied message with ID, name, and My Teams URL
    const expectedMessage = [
      'Hi admins! Could someone please invite me to the required iRacing team for onboarding?',
      '- iRacing Driver: New Racer (Customer ID: 987654)',
      '- Missing team:',
      '  - SRG Main',
      '- iRacing Teams: https://members-ng.iracing.com/web/racing/teams/my-teams',
    ].join('\n')
    expect(screen.getByTestId('invite-message-preview').textContent).toBe(expectedMessage)

    fireEvent.click(screen.getByRole('button', { name: /copy discord message/i }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expectedMessage)
      expect(screen.getByRole('button', { name: /copied message!/i })).toBeTruthy()
    })

    // Clicking Sync Teams resolves the missing team and updates the step to complete
    fireEvent.click(screen.getByRole('button', { name: /sync teams/i }))

    await waitFor(() => {
      expect(screen.getByText(/you're all set on iracing teams/i)).toBeTruthy()
    })
    expect(screen.queryByRole('link', { name: /check iracing team invites/i })).toBeNull()
  })
})
